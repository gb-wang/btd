/**
 * The calendar offline (docs/CALENDAR.md, Offline). Reading needs nothing here: the service
 * worker answers the calendar's reads from its last copy when the network fails (public/sw.js).
 * Writes made without a connection (a new, changed or deleted event or Google Task) wait in
 * this outbox, kept in the browser, and show on the calendar at once, marked as waiting. When
 * the device is back online they go to the server in the order they were made; one the server
 * refuses is dropped and named, so nothing waits forever.
 */
import { BtdApiError, type BtdClient, type EventDraft, type TaskDraft } from '../../api';
import { addDays, localDayOf, type CalendarDay, type CalendarEvent, type GoogleTask } from './model';

export type OutboxOp =
  | { id: string; kind: 'createEvent'; tempId: string; draft: EventDraft }
  | { id: string; kind: 'updateEvent'; calendarId: string; eventId: string; patch: Partial<EventDraft>; before?: CalendarEvent }
  | { id: string; kind: 'deleteEvent'; calendarId: string; eventId: string; scope: 'one' | 'following' | 'all' }
  | { id: string; kind: 'createTask'; tempId: string; draft: TaskDraft & { title: string }; listId: string }
  | { id: string; kind: 'updateTask'; listId: string; taskId: string; patch: TaskDraft }
  | { id: string; kind: 'deleteTask'; listId: string; taskId: string };
type NewOp = OutboxOp extends infer T ? T extends OutboxOp ? Omit<T, 'id'> : never : never;
export type OutboxState = { ops: OutboxOp[]; online: boolean; flushing: boolean; failed: { label: string; error: string }[] };

const KEY = 'btd.calendar.outbox.v1';
export const LOCAL = 'local-';
/** A write that failed for want of a network, not because the server said no. */
export const isOffline = (error: unknown) => !(error instanceof BtdApiError) || error.status === 0 || error.status >= 502 && error.status <= 504;

export class CalendarOutbox {
  private state: OutboxState;
  private listeners = new Set<() => void>();
  private api: (() => BtdClient) | null = null;
  /** Called after a flush sent anything, so the calendar reloads what the server now holds. */
  onSynced: (() => void) | null = null;
  constructor(private readonly storage: Pick<Storage, 'getItem' | 'setItem'> | null = typeof localStorage === 'undefined' ? null : localStorage) {
    let ops: OutboxOp[] = [];
    try { ops = JSON.parse(storage?.getItem(KEY) ?? '[]') as OutboxOp[]; } catch { /* A broken copy is dropped. */ }
    this.state = { ops, online: typeof navigator === 'undefined' ? true : navigator.onLine !== false, flushing: false, failed: [] };
  }
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  snapshot = () => this.state;
  private set(patch: Partial<OutboxState>) {
    this.state = { ...this.state, ...patch };
    if (patch.ops) { try { this.storage?.setItem(KEY, JSON.stringify(patch.ops)); } catch { /* Full storage: kept for this tab. */ } }
    for (const l of this.listeners) l();
  }

  /** Connects the outbox to the server and to the device's online state. Returns a detach. */
  attach(api: () => BtdClient) {
    this.api = api;
    if (typeof window === 'undefined') return () => {};
    const online = () => { this.set({ online: true }); void this.flush(); };
    const offline = () => this.set({ online: false });
    window.addEventListener('online', online);
    window.addEventListener('offline', offline);
    if (this.state.online && this.state.ops.length) void this.flush();
    // The server may be up while Google is not; what waits is tried again each minute.
    const retry = setInterval(() => { if (this.state.ops.length && navigator.onLine !== false) void this.flush(); }, 60_000);
    return () => { window.removeEventListener('online', online); window.removeEventListener('offline', offline); clearInterval(retry); };
  }
  dismissFailed() { this.set({ failed: [] }); }

  /**
   * Sends a write now. Offline, or when the network fails, it waits here instead and the
   * answer is `queued`; the calendar shows it from the outbox until it is sent.
   */
  async run<T>(op: NewOp, send: () => Promise<T>): Promise<T | 'queued'> {
    if (this.state.online && !this.state.ops.length) {
      try { return await send(); }
      catch (error) { if (!isOffline(error)) throw error; this.set({ online: false }); }
    }
    this.queue(op);
    return 'queued';
  }
  queue(op: NewOp) {
    const id = crypto.randomUUID();
    // A change to something made offline folds into making it; deleting it forgets both.
    const made = (temp: string) => this.state.ops.find((o) => (o.kind === 'createEvent' || o.kind === 'createTask') && o.tempId === temp);
    if (op.kind === 'updateEvent' && op.eventId.startsWith(LOCAL)) {
      const create = made(op.eventId);
      if (create?.kind === 'createEvent') { this.set({ ops: this.state.ops.map((o) => o === create ? { ...create, draft: { ...create.draft, ...op.patch } } : o) }); return; }
    }
    if (op.kind === 'updateTask' && op.taskId.startsWith(LOCAL)) {
      const create = made(op.taskId);
      if (create?.kind === 'createTask') {
        const { done: _, listId, ...rest } = op.patch;
        this.set({ ops: this.state.ops.map((o) => o === create ? { ...create, listId: listId ?? create.listId, draft: { ...create.draft, ...rest } } : o) });
        if (op.patch.done === undefined) return;
      }
    }
    if ((op.kind === 'deleteEvent' && op.eventId.startsWith(LOCAL)) || (op.kind === 'deleteTask' && op.taskId.startsWith(LOCAL))) {
      const temp = op.kind === 'deleteEvent' ? op.eventId : op.taskId;
      this.set({ ops: this.state.ops.filter((o) => !('tempId' in o && o.tempId === temp) && !('eventId' in o && o.eventId === temp) && !('taskId' in o && o.taskId === temp)) });
      return;
    }
    this.set({ ops: [...this.state.ops, { ...op, id } as OutboxOp] });
  }

  /** Sends what waits, in order. Ids of things made offline are swapped for Google's as they come back. */
  async flush(): Promise<void> {
    if (this.state.flushing || !this.api || !this.state.ops.length) return;
    this.set({ flushing: true });
    const ids = new Map<string, string>();
    const real = (id: string) => ids.get(id) ?? id;
    let sent = false;
    try {
      while (this.state.ops.length) {
        const op = this.state.ops[0]!;
        try {
          const api = this.api();
          if (op.kind === 'createEvent') ids.set(op.tempId, (await api.createCalendarEvent(op.draft)).id);
          else if (op.kind === 'updateEvent') await api.updateCalendarEvent(op.calendarId, real(op.eventId), op.patch);
          else if (op.kind === 'deleteEvent') await api.deleteCalendarEvent(op.calendarId, real(op.eventId), op.scope);
          else if (op.kind === 'createTask') ids.set(op.tempId, (await api.createGoogleTask({ ...op.draft, listId: op.listId })).id);
          else if (op.kind === 'updateTask') await api.updateGoogleTask(op.listId, real(op.taskId), op.patch);
          else await api.deleteGoogleTask(op.listId, real(op.taskId));
          sent = true;
        } catch (error) {
          if (isOffline(error)) { this.set({ online: false }); return; }
          sent = true;
          this.set({ failed: [...this.state.failed, { label: describe(op), error: error instanceof Error ? error.message : String(error) }] });
        }
        this.set({ ops: this.state.ops.slice(1), online: true });
      }
    } finally {
      this.set({ flushing: false });
      if (sent) this.onSynced?.();
    }
  }

  /** The days with what waits here laid over them: made events added, changed ones changed, deleted ones gone. */
  overlayDays(days: Map<string, CalendarDay>, timeZone: string): Map<string, CalendarDay> {
    const ops = this.state.ops.filter((o) => o.kind === 'createEvent' || o.kind === 'updateEvent' || o.kind === 'deleteEvent');
    if (!ops.length) return days;
    const next = new Map([...days].map(([date, day]) => [date, { ...day, events: [...(day.events ?? [])] }]));
    const find = (calendarId: string, id: string) => { for (const day of next.values()) { const e = day.events!.find((x) => x.id === id && x.calendarId === calendarId); if (e) return e; } return null; };
    const remove = (calendarId: string, id: string) => { for (const day of next.values()) day.events = day.events!.filter((x) => !(x.id === id && x.calendarId === calendarId)); };
    const place = (event: CalendarEvent) => { for (const date of eventDays(event, timeZone)) next.get(date)?.events!.push(event); };
    for (const op of ops) {
      if (op.kind === 'createEvent') place({ ...fromDraft(op.tempId, op.draft), pending: true });
      else if (op.kind === 'deleteEvent') remove(op.calendarId, op.eventId);
      else {
        const known = find(op.calendarId, op.eventId) ?? op.before;
        if (!known) continue;
        remove(op.calendarId, op.eventId);
        place({ ...known, ...fromPatch(op.patch), pending: true });
      }
    }
    return next;
  }

  /** Google Tasks with what waits here laid over them. */
  overlayTasks(tasks: GoogleTask[]): GoogleTask[] {
    let list = tasks;
    for (const op of this.state.ops) {
      if (op.kind === 'createTask') list = [...list, { id: op.tempId, listId: op.listId, title: op.draft.title, notes: op.draft.notes ?? null, due: op.draft.due ?? null,
        done: false, completedAt: null, link: null, parent: null, position: '~', pending: true }];
      else if (op.kind === 'deleteTask') list = list.filter((t) => t.id !== op.taskId);
      else if (op.kind === 'updateTask') list = list.map((t) => t.id !== op.taskId ? t : { ...t, ...(op.patch.title !== undefined ? { title: op.patch.title } : {}),
        ...(op.patch.notes !== undefined ? { notes: op.patch.notes } : {}), ...(op.patch.due !== undefined ? { due: op.patch.due } : {}),
        ...(op.patch.listId ? { listId: op.patch.listId } : {}), ...(op.patch.done !== undefined ? { done: op.patch.done, completedAt: op.patch.done ? new Date().toISOString() : null } : {}), pending: true });
    }
    return list;
  }
}

function describe(op: OutboxOp) {
  if (op.kind === 'createEvent') return `New event “${op.draft.title || 'Untitled'}”`;
  if (op.kind === 'updateEvent') return 'A changed event';
  if (op.kind === 'deleteEvent') return 'A deleted event';
  if (op.kind === 'createTask') return `New task “${op.draft.title}”`;
  if (op.kind === 'updateTask') return 'A changed task';
  return 'A deleted task';
}
const fromPatch = (patch: Partial<EventDraft>): Partial<CalendarEvent> => ({
  ...(patch.title !== undefined ? { title: patch.title } : {}), ...(patch.calendarId ? { calendarId: patch.calendarId } : {}),
  ...(patch.location !== undefined ? { location: patch.location ?? null } : {}), ...(patch.description !== undefined ? { description: patch.description ?? null } : {}),
  ...(patch.allDay !== undefined ? { allDay: patch.allDay, start: patch.start!, end: patch.end! } : {}),
});
export const fromDraft = (id: string, draft: EventDraft): CalendarEvent => ({ id, calendarId: draft.calendarId, title: draft.title || (draft.kind === 'focusTime' ? 'Focus time' : draft.kind === 'outOfOffice' ? 'Out of office' : 'New event'),
  start: draft.start, end: draft.end, allDay: draft.allDay, location: draft.location ?? null, link: null, description: draft.description ?? null,
  ...(draft.kind && draft.kind !== 'event' ? { kind: draft.kind } : {}),
  ...(draft.workingLocation ? { workingLocation: { type: draft.workingLocation.type, label: draft.workingLocation.label ?? null } } : {}),
  ...(draft.attendees?.length ? { attendees: draft.attendees.map((a) => ({ email: a.email, name: null, response: 'needsAction' as const, ...(a.resource ? { resource: true } : {}) })) } : {}) });
/** The local days an event is on. */
export function eventDays(event: Pick<CalendarEvent, 'allDay' | 'start' | 'end'>, timeZone: string): string[] {
  const first = event.allDay ? event.start : localDayOf(event.start, timeZone);
  const last = event.allDay ? addDays(event.end, -1) : localDayOf(new Date(Math.max(Date.parse(event.start), Date.parse(event.end) - 1)).toISOString(), timeZone);
  const out: string[] = [];
  for (let d = first; d <= last && out.length < 62; d = addDays(d, 1)) out.push(d);
  return out.length ? out : [first];
}

/** One outbox for the browser, shared by the calendar, its column and the menu bar panel. */
export const outbox = new CalendarOutbox();
