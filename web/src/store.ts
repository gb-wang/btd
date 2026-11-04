/**
 * The web client's state.
 *
 * The browser client is thin: it holds the tasks it fetched, writes changes
 * straight to the server, and refetches. There is no local queue, no offline
 * store and no second copy of task state (D3, and the product's local-first
 * rule belongs to the native apps, which keep a full local copy).
 */
import type { BtdTask } from '@btd/shared/types';
import { nextStage } from './tasks';
import { BtdClient, BtdConflictError, type HealthReport, type BtdWriteResult, type ProjectRangeTotals, type ProjectsState } from './api';
import { clientFromSession, clearSession, newStoredSession, readSession, writeSession, type StoredSession } from './session';

export type Route = 'dashboard' | 'tasks' | 'screentime' | 'settings';

export type TaskMode = 'list' | 'matrix' | 'board';

export function parseRoute(hash: string): { route: Route; taskMode: TaskMode } {
  const [name, mode] = hash.replace(/^#/, '').split('/');
  const route = name === 'tasks' || name === 'screentime' || name === 'settings' ? name : 'dashboard';
  return { route, taskMode: route === 'tasks' && (mode === 'matrix' || mode === 'board') ? mode : 'list' };
}

export type Toast = { message: string; kind: 'info' | 'error' };

export type AppState = {
  route: Route;
  taskMode: TaskMode;
  session: StoredSession | null;
  tasks: BtdTask[];
  health: HealthReport | null;
  screenTime: { date: string; day: Awaited<ReturnType<BtdClient['screenTimeDay']>>; loading: boolean; error: string | null } | null;
  loading: boolean;
  error: string | null;
  toast: Toast | null;
  /** The tag the owner picked in the sidebar, or null for every task. */
  tagFilter: string | null;
  /** Projects and rules, and this week's project time for the tag chips; null until loaded. */
  projects: ProjectsState | null;
  projectWeek: ProjectRangeTotals | null;
};

type Listener = (state: AppState) => void;

export class Store {
  private state: AppState = {
    route: 'dashboard',
    taskMode: 'list',
    session: null,
    tasks: [],
    health: null,
    screenTime: null,
    loading: false,
    error: null,
    toast: null,
    tagFilter: null,
    projects: null,
    projectWeek: null,
  };

  private listeners: Listener[] = [];
  private client: BtdClient;
  private toastTimer: ReturnType<typeof setTimeout> | null = null;
  private generation = 0;
  private screenRequest: Promise<void> | null = null;
  private healthRequest: Promise<void> | null = null;
  private writes = 0;
  get busy(): boolean { return this.writes > 0 || this.state.loading; }

  constructor(options: { session?: StoredSession | null; client?: BtdClient } = {}) {
    const session = options.session === undefined ? readSession() : options.session;
    this.client = options.client ?? clientFromSession(session);
    this.state = { ...this.state, session };
  }

  get current(): AppState {
    return this.state;
  }

  get api(): BtdClient {
    return this.client;
  }

  subscribe(listener: Listener): () => void {
    this.listeners.push(listener);
    return () => {
      this.listeners = this.listeners.filter((l) => l !== listener);
    };
  }

  private set(patch: Partial<AppState>): void {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) listener(this.state);
  }

  // ── Session ────────────────────────────────────────────────────────────

  /** Signs in and keeps the session in the browser for thirty days. */
  async signIn(username: string, password: string, endpoint: string): Promise<void> {
    const generation = ++this.generation;
    this.set({ loading: true, error: null });
    const base = endpoint.trim() || this.client.baseUrl;
    const fresh = new BtdClient(base);
    try {
      const session = await fresh.login(username, password);
      if (generation !== this.generation) return;
      const stored = newStoredSession(session, base);
      writeSession(stored);
      this.client = fresh;
      this.screenRequest = null; this.healthRequest = null;
      this.set({ session: stored, loading: false });
      await this.refresh();
      await this.refreshHealth();
    } catch (error) {
      if (generation !== this.generation) return;
      this.set({ loading: false, error: error instanceof Error ? error.message : String(error) });
      throw error;
    }
  }

  /** Registers the owner on a fresh server, then signs in like signIn. */
  async register(username: string, password: string, endpoint: string): Promise<void> {
    const generation = ++this.generation;
    this.set({ loading: true, error: null });
    const base = endpoint.trim() || this.client.baseUrl;
    const fresh = new BtdClient(base);
    try {
      const session = await fresh.register(username, password);
      if (generation !== this.generation) return;
      const stored = newStoredSession(session, base);
      writeSession(stored);
      this.client = fresh;
      this.set({ session: stored, loading: false });
      await this.refresh();
    } catch (error) {
      if (generation !== this.generation) return;
      this.set({ loading: false, error: error instanceof Error ? error.message : String(error) });
      throw error;
    }
  }

  /** Signs out and forgets the token. */
  async signOut(): Promise<void> {
    const previous = this.client;
    ++this.generation;
    this.screenRequest = null; this.healthRequest = null;
    if (this.toastTimer !== null) clearTimeout(this.toastTimer);
    clearSession();
    this.client = clientFromSession(null);
    this.set({ session: null, tasks: [], health: null, screenTime: null, loading: false, error: null, toast: null, tagFilter: null, route: 'dashboard', taskMode: 'list', projects: null, projectWeek: null });
    await previous.logout();
  }

  // ── Navigation ─────────────────────────────────────────────────────────

  navigate(route: Route, taskMode: TaskMode = 'list'): void {
    if (route === this.state.route && taskMode === this.state.taskMode) return;
    this.set({ route, taskMode, tagFilter: null });
    if (route === 'dashboard' || route === 'screentime') void this.refreshHealth();
    if (route === 'screentime') void this.refreshScreenTime();
  }

  setTagFilter(tag: string | null): void {
    this.set({ tagFilter: this.state.tagFilter === tag ? null : tag, route: 'tasks', taskMode: 'list' });
  }

  // ── Data ───────────────────────────────────────────────────────────────

  /** Projects and this week's totals. Best effort: tag chips simply show no time without them. */
  async refreshProjects(now = new Date()): Promise<void> {
    if (!this.state.session) return;
    const generation = this.generation;
    try {
      const projects = await this.client.projects();
      if (generation !== this.generation) return;
      this.set({ projects });
      const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      const start = new Date(now); start.setDate(now.getDate() - ((now.getDay() + 6) % 7));
      const key = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const projectWeek = projects.projects.length ? await this.client.projectTotals(key(start), key(now), timeZone) : null;
      if (generation === this.generation) this.set({ projectWeek });
    } catch {
      // An older server or a token without screen-time access: keep what we had.
    }
  }

  /** Applies a projects write and keeps the state it returns. */
  async writeProjects(route: string, body: unknown): Promise<ProjectsState> {
    const projects = await this.client.projectsWrite(route, body);
    this.set({ projects });
    if (route === 'rename') void this.refresh();
    else void this.refreshProjects();
    return projects;
  }

  /** Fetches every task and the health report. */
  async refresh(): Promise<void> {
    if (!this.state.session) return;
    const generation = this.generation;
    this.set({ loading: true, error: null });
    try {
      const { tasks } = await this.client.bootstrapTasks();
      if (generation === this.generation) this.set({ tasks, loading: false });
      void this.refreshProjects();
    } catch (error) {
      if (generation !== this.generation) return;
      this.set({ loading: false, error: error instanceof Error ? error.message : String(error) });
    }
  }

  /** Coalesces health reads and ignores responses from a signed out session. */
  refreshHealth(): Promise<void> {
    if (!this.state.session) return Promise.resolve();
    if (this.healthRequest) return this.healthRequest;
    const generation = this.generation;
    const request = (async () => {
      try {
        const health = await this.client.health();
        if (generation === this.generation) this.set({ health });
      } catch (error) {
        if (generation !== this.generation) return;
        this.set({ health: { parts: [], checkedAt: new Date().toISOString() } });
        this.toast(error instanceof Error ? error.message : String(error), 'error');
      }
    })();
    this.healthRequest = request;
    void request.finally(() => { if (this.healthRequest === request) this.healthRequest = null; });
    return request;
  }

  /** A view reads this snapshot; only explicit navigation or refresh fetches it. */
  /** One day's report; the dialog holds it, not the store. */
  screenReport(date: string) { return this.client.screenTimeReport(date); }
  rewriteScreenReport(date: string) { return this.client.rewriteScreenTimeReport(date); }

  refreshScreenTime(now = new Date()): Promise<void> {
    if (!this.state.session) return Promise.resolve();
    if (this.screenRequest) return this.screenRequest;
    const generation = this.generation;
    const date = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    this.set({ screenTime: { date, day: null, loading: true, error: null } });
    const request = (async () => {
      try {
        const day = await this.client.screenTimeDay(date);
        if (generation === this.generation) this.set({ screenTime: { date, day, loading: false, error: null } });
      } catch (error) {
        if (generation === this.generation) this.set({ screenTime: { date, day: null, loading: false, error: error instanceof Error ? error.message : String(error) } });
      }
    })();
    this.screenRequest = request;
    void request.finally(() => { if (this.screenRequest === request) this.screenRequest = null; });
    return request;
  }

  // ── Writes ─────────────────────────────────────────────────────────────

  /** All writes reconcile identity, conflict and session lifetime in one place. */
  private async mutate(write: (client: BtdClient) => Promise<BtdWriteResult>): Promise<BtdTask | null> {
    if (!this.state.session) return null;
    const generation = this.generation;
    this.writes++;
    try {
      const result = await write(this.client);
      if (generation !== this.generation) return null;
      if (result.ok) {
        this.acceptTask(result.task);
        if (result.successor) this.acceptTask(result.successor);
        return result.task;
      }
    } catch (error) {
      if (generation !== this.generation) return null;
      if (error instanceof BtdConflictError) {
        this.acceptTask(error.current);
        this.toast('This task changed on another device. Review it before trying again.', 'error');
      } else this.toast(error instanceof Error ? error.message : String(error), 'error');
    }
    finally { this.writes--; }
    return null;
  }

  private acceptTask(task: BtdTask): void {
    const exists = this.state.tasks.some((t) => t.portableId === task.portableId);
    this.set({ tasks: exists
      ? this.state.tasks.map((t) => t.portableId === task.portableId ? task : t)
      : [...this.state.tasks, task] });
  }

  createTask(input: Parameters<BtdClient['createTask']>[0]): Promise<BtdTask | null> {
    return this.mutate((client) => client.createTask(input));
  }

  advanceTask(task: BtdTask): Promise<BtdTask | null> {
    return this.patchTask(task, { stage: nextStage(task.stage) });
  }

  patchTask(task: BtdTask, patch: Parameters<BtdClient['updateTask']>[2]): Promise<BtdTask | null> {
    return this.mutate((client) => client.updateTask(task.portableId, task.revision, patch));
  }

  deleteTask(task: BtdTask): Promise<BtdTask | null> {
    return this.mutate((client) => client.deleteTask(task.portableId, task.revision));
  }

  restoreTask(task: BtdTask): Promise<BtdTask | null> {
    return this.mutate((client) => client.restoreTask(task.portableId, task.revision));
  }

  linkTask(childId: string, parentId: string, direction: 'subtask-of' | 'parent-of' = 'subtask-of'): Promise<BtdTask | null> {
    const child = direction === 'subtask-of' ? childId : parentId;
    const parent = direction === 'subtask-of' ? parentId : childId;
    return this.mutate((client) => client.linkTask(child, parent));
  }

  // ── Toast ──────────────────────────────────────────────────────────────

  toast(message: string, kind: 'info' | 'error' = 'info'): void {
    if (this.toastTimer !== null) clearTimeout(this.toastTimer);
    this.set({ toast: { message, kind } });
    this.toastTimer = setTimeout(() => this.set({ toast: null }), 5000);
  }
}
