/**
 * The calendar's days from the server: events, weather, screen time and the day score.
 * A range shows its last copy at once and is fetched again only when that copy is over a
 * minute old, or on an explicit refresh (docs/CALENDAR.md, Loading). Writes waiting in the
 * outbox (offline) are laid over the days, so they show at once (outbox.ts).
 */
import type { BtdClient } from '../../api';
import type { CalendarDay, GoogleTask } from './model';
import { outbox as sharedOutbox, type CalendarOutbox } from './outbox';

const FRESH = 60_000;
export type DaysState = { days: Map<string, CalendarDay>; loading: boolean; error: string | null };

export class DaysStore {
  private raw = new Map<string, CalendarDay>();
  private state: DaysState = { days: new Map(), loading: false, error: null };
  private listeners = new Set<() => void>();
  private fetched = new Map<string, number>();
  constructor(private readonly api: () => BtdClient, private readonly timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone,
    private readonly outbox: CalendarOutbox = sharedOutbox) {
    outbox.subscribe(() => this.set({}));
  }
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  snapshot = () => this.state;
  private set(patch: Partial<Omit<DaysState, 'days'>>) {
    this.state = { ...this.state, ...patch, days: this.outbox.overlayDays(this.raw, this.timeZone) };
    for (const l of this.listeners) l();
  }

  async load(from: string, to: string, force = false): Promise<void> {
    const key = `${from}|${to}`;
    if (!force && Date.now() - (this.fetched.get(key) ?? 0) < FRESH) return;
    this.fetched.set(key, Date.now());
    this.set({ loading: true });
    try {
      const { days } = await this.api().calendarDays(from, to, this.timeZone);
      const next = new Map(this.raw);
      for (const day of days) next.set(day.date, day);
      this.raw = next;
      this.set({ loading: false, error: null });
    } catch (error) {
      this.fetched.delete(key);
      this.set({ loading: false, error: error instanceof Error ? error.message : String(error) });
    }
  }
  /** Forgets when ranges were fetched, so the next load of each asks the server again. */
  stale() { this.fetched.clear(); }
}

export type TasksState = { available: boolean; lists: { id: string; title: string }[]; tasks: GoogleTask[]; loading: boolean; error: string | null };
/**
 * Google Tasks beside the calendar: the server's copy, with writes waiting in the outbox laid
 * over it. A task's box completes or reopens it at once; offline, the change waits.
 */
export class TasksStore {
  private raw: GoogleTask[] = [];
  private state: TasksState = { available: false, lists: [], tasks: [], loading: false, error: null };
  private listeners = new Set<() => void>();
  private at = 0;
  constructor(private readonly api: () => BtdClient, private readonly outbox: CalendarOutbox = sharedOutbox) {
    outbox.subscribe(() => this.set({}));
  }
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  snapshot = () => this.state;
  private set(patch: Partial<Omit<TasksState, 'tasks'>>) {
    this.state = { ...this.state, ...patch, tasks: this.outbox.overlayTasks(this.raw) };
    for (const l of this.listeners) l();
  }
  async load(force = false) {
    if (!force && Date.now() - this.at < FRESH) return;
    this.at = Date.now();
    this.set({ loading: true });
    try {
      const { available, lists, tasks } = await this.api().googleTasks();
      this.raw = tasks;
      this.set({ available, lists, loading: false, error: null });
    } catch (error) { this.at = 0; this.set({ loading: false, error: error instanceof Error ? error.message : String(error) }); }
  }
  private replace(task: GoogleTask, was?: { listId: string; id: string }) {
    this.raw = [...this.raw.filter((t) => !(t.id === (was?.id ?? task.id) && t.listId === (was?.listId ?? task.listId))), task];
    this.set({});
  }
  async create(draft: { title: string; due?: string | null; notes?: string | null; listId?: string }) {
    const listId = draft.listId ?? this.state.lists[0]?.id ?? '@default';
    const tempId = `local-${crypto.randomUUID()}`;
    const made = await this.outbox.run({ kind: 'createTask', tempId, listId, draft: { ...draft, listId } }, () => this.api().createGoogleTask({ ...draft, listId }));
    if (made !== 'queued') this.replace(made);
    return made;
  }
  async update(task: GoogleTask, patch: { title?: string; notes?: string | null; due?: string | null; done?: boolean; listId?: string }) {
    // Shown at once; the server's answer replaces it, and a refusal puts it back.
    const before = this.raw.find((t) => t.id === task.id && t.listId === task.listId);
    if (before) this.replace({ ...before, ...patch, ...(patch.done !== undefined ? { completedAt: patch.done ? new Date().toISOString() : null } : {}) } as GoogleTask, task);
    try {
      const saved = await this.outbox.run({ kind: 'updateTask', listId: task.listId, taskId: task.id, patch }, () => this.api().updateGoogleTask(task.listId, task.id, patch));
      if (saved !== 'queued') this.replace(saved, { listId: patch.listId ?? task.listId, id: task.id });
      return saved;
    } catch (error) {
      if (before) this.replace(before, { listId: patch.listId ?? task.listId, id: task.id });
      throw error;
    }
  }
  async remove(task: GoogleTask) {
    const result = await this.outbox.run({ kind: 'deleteTask', listId: task.listId, taskId: task.id }, () => this.api().deleteGoogleTask(task.listId, task.id));
    this.raw = this.raw.filter((t) => !(t.id === task.id && t.listId === task.listId));
    this.set({});
    return result;
  }
}
