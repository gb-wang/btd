/**
 * The browser's session and the little state shared across pages: the health board and
 * the projects. Work items, the calendar, screen time and the timer keep their own stores
 * in ui/. Every read ignores answers that arrive after the owner signed out.
 */
import { BtdClient, isAccessToken, type HealthReport, type ProjectRangeTotals, type ProjectsState } from './api';
import { clientFromSession, clearSession, newStoredSession, readSession, writeSession, type StoredSession } from './session';

export type AppState = {
  session: StoredSession | null;
  health: HealthReport | null;
  /** Projects and rules, and this week's project time; null until loaded. */
  projects: ProjectsState | null;
  projectWeek: ProjectRangeTotals | null;
  loading: boolean;
  error: string | null;
};

type Listener = (state: AppState) => void;
const EMPTY: Omit<AppState, 'session'> = { health: null, projects: null, projectWeek: null, loading: false, error: null };

export class Store {
  private state: AppState;
  private listeners: Listener[] = [];
  private client: BtdClient;
  private generation = 0;
  private healthRequest: Promise<void> | null = null;
  private writes = 0;
  /** True while signing in or writing, so an update waits. */
  get busy(): boolean { return this.writes > 0 || this.state.loading; }

  constructor(options: { session?: StoredSession | null; client?: BtdClient } = {}) {
    const session = options.session === undefined ? readSession() : options.session;
    this.client = options.client ?? clientFromSession(session);
    this.state = { ...EMPTY, session };
  }
  get current(): AppState { return this.state; }
  get api(): BtdClient { return this.client; }
  subscribe(listener: Listener): () => void {
    this.listeners.push(listener);
    return () => { this.listeners = this.listeners.filter((l) => l !== listener); };
  }
  private set(patch: Partial<AppState>): void {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) listener(this.state);
  }

  // ── Session ────────────────────────────────────────────────────────────

  private async begin(base: string, run: (client: BtdClient) => Promise<Parameters<typeof newStoredSession>[0]>): Promise<void> {
    const generation = ++this.generation;
    this.set({ loading: true, error: null });
    const fresh = new BtdClient(base);
    try {
      const session = await run(fresh);
      if (generation !== this.generation) return;
      const stored = newStoredSession(session, base);
      writeSession(stored);
      this.client = fresh; this.healthRequest = null;
      this.set({ ...EMPTY, session: stored });
    } catch (error) {
      if (generation !== this.generation) return;
      this.set({ loading: false, error: error instanceof Error ? error.message : String(error) });
      throw error;
    }
  }
  /** Signs in and keeps the session in the browser for thirty days. */
  /** A password, or a pasted access token in its place. */
  signIn(username: string, password: string, endpoint: string): Promise<void> {
    return this.begin(endpoint.trim() || this.client.baseUrl, (client) => isAccessToken(password) ? client.useToken(password.trim()) : client.login(username, password));
  }
  /** Registers the owner on a fresh server, then signs in. */
  register(username: string, password: string, endpoint: string): Promise<void> {
    return this.begin(endpoint.trim() || this.client.baseUrl, (client) => client.register(username, password));
  }
  /** Signs out at once and forgets the token; late answers are dropped. */
  async signOut(): Promise<void> {
    const previous = this.client;
    ++this.generation;
    this.healthRequest = null;
    clearSession();
    this.client = clientFromSession(null);
    this.set({ ...EMPTY, session: null });
    await previous.logout();
  }

  // ── Shared data ────────────────────────────────────────────────────────

  /** Projects and this week's totals. Best effort: an older server or a narrow token keeps what was there. */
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
    } catch { /* Keep what we had. */ }
  }
  /** Applies a projects write and keeps the state it returns; a refusal throws and changes nothing. */
  async writeProjects(route: string, body: unknown): Promise<ProjectsState> {
    const generation = this.generation;
    this.writes++;
    try {
      const projects = await this.client.projectsWrite(route, body);
      if (generation === this.generation) { this.set({ projects }); void this.refreshProjects(); }
      return projects;
    } finally { this.writes--; }
  }
  /** Coalesces health reads. */
  refreshHealth(): Promise<void> {
    if (!this.state.session) return Promise.resolve();
    if (this.healthRequest) return this.healthRequest;
    const generation = this.generation;
    const request = (async () => {
      try {
        const health = await this.client.health();
        if (generation === this.generation) this.set({ health });
      } catch {
        if (generation === this.generation) this.set({ health: { parts: [], checkedAt: new Date().toISOString() } });
      }
    })();
    this.healthRequest = request;
    void request.finally(() => { if (this.healthRequest === request) this.healthRequest = null; });
    return request;
  }
}
