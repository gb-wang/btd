import { createHash } from 'node:crypto';
import { z } from 'zod';
import { createInput, HttpError, instant, operation } from './contract';
import type { TaskDatabase } from './store';
import type { BtdTask } from '@btd/shared/task';

export const HEARTBEAT_SECONDS = 10;
export const LEASE_SECONDS = 35;
/** A paused session that is not resumed within this long stops at the start of its pause. */
export const PAUSE_LIMIT_SECONDS = 8 * 3600;
const uuid = z.string().uuid();
const deviceId = z.string().trim().min(1).max(200);
const capture = createInput.pick({ title: true, notes: true, tags: true, due: true, repeat: true, importance: true, parentIds: true, childIds: true }).strict();
const timeZone = z.string().max(100).refine((zone) => { try { new Intl.DateTimeFormat('en-CA', { timeZone: zone }); return true; } catch { return false; } }, 'Invalid time zone');
export const startInput = operation.extend({ deviceId, taskId: uuid.optional(), createTask: capture.optional(), reopenDone: z.boolean().optional(), timeZone: timeZone.optional() }).strict()
  .refine((v) => Number(!!v.taskId) + Number(!!v.createTask) === 1, 'Choose exactly one of taskId and createTask');
export const actionInput = operation.extend({ sessionId: uuid, deviceId, reason: z.literal('away').optional() }).strict();
export const heartbeatInput = z.object({ sessionId: uuid, deviceId }).strict();
export const revisionInput = operation.extend({ sessionId: uuid, expectedRevision: z.number().int().positive() });
const segmentInput = z.object({ start: instant, end: instant }).strict();
export const editInput = revisionInput.extend({ taskId: uuid.optional(), segments: z.array(segmentInput).min(1).max(1000) }).strict();
export const splitInput = revisionInput.extend({ at: instant }).strict();
export const deleteInput = revisionInput.strict();
/** Records finished work on a task, for example a period assigned to it from the screen-time view. */
export const logInput = operation.extend({ deviceId, taskId: uuid, segments: z.array(segmentInput).min(1).max(1000) }).strict();
const historyPosition = z.object({
  startedAt: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
    .refine((s) => Number.isFinite(Date.parse(s)) && new Date(s).toISOString() === s),
  id: uuid,
}).strict();

export type TimerSegment = { start: string; end: string | null };
export type TimerSession = {
  id: string; taskId: string; taskTitle: string; deviceId: string;
  startedAt: string; endedAt: string | null; status: 'running' | 'paused' | 'stopped';
  lastHeartbeatAt: string; stopReason: null | 'manual' | 'disconnected' | 'taskChanged';
  /** Why a paused session is paused: the owner's choice, or sleep, lock or a lapsed lease. */
  pauseReason?: null | 'manual' | 'away';
  segments: TimerSegment[]; revision: number;
};
export type TimerState = { serverNow: string; heartbeatSeconds: 10; leaseSeconds: 35; active: TimerSession | null; sessions: TimerSession[]; affectedSessions?: TimerSession[] };
export type TimerHistory = { sessions: TimerSession[]; nextCursor: string | null };
type Row = { snapshot: string };

/** Account-scoped task-work ledger. All writes use server time. A paused session still owns
 * the account's one active slot. Lease expiry and server restart pause a running session at
 * its last acknowledged heartbeat (never at the lease deadline); the owner resumes it.
 * A pause that lasts PAUSE_LIMIT_SECONDS stops the session at the start of that pause.
 * Successful operation retries return fresh state, not a cached, possibly live session.
 */
export class TaskTimerDatabase {
  constructor(private readonly store: TaskDatabase) {
    store.db.exec(`CREATE TABLE IF NOT EXISTS task_timer_sessions(
      account INTEGER NOT NULL REFERENCES accounts(id),id TEXT NOT NULL,snapshot TEXT NOT NULL,
      status TEXT NOT NULL,started TEXT NOT NULL,PRIMARY KEY(account,id));
      CREATE UNIQUE INDEX IF NOT EXISTS task_timer_active ON task_timer_sessions(account) WHERE status != 'stopped';
      CREATE INDEX IF NOT EXISTS task_timer_recent ON task_timer_sessions(account,started DESC);
      CREATE INDEX IF NOT EXISTS task_timer_history ON task_timer_sessions(account,started DESC,id DESC);`);
    // A new server process must never implicitly continue work from its predecessor.
    store.db.transaction(() => {
      for (const row of this.activeRows()) {
        const session: TimerSession = JSON.parse(row.snapshot);
        if (session.status === 'running') this.away(row.account, session);
      }
    })();
  }
  private activeRows(account?: number) {
    return (account === undefined
      ? this.store.db.query("SELECT account,snapshot FROM task_timer_sessions WHERE status!='stopped'").all()
      : this.store.db.query("SELECT account,snapshot FROM task_timer_sessions WHERE account=? AND status!='stopped'").all(account)) as { account: number; snapshot: string }[];
  }
  private save(account: number, session: TimerSession) {
    this.store.db.query(`INSERT INTO task_timer_sessions(account,id,snapshot,status,started) VALUES (?,?,?,?,?)
      ON CONFLICT(account,id) DO UPDATE SET snapshot=excluded.snapshot,status=excluded.status,started=excluded.started`)
      .run(account, session.id, JSON.stringify(session), session.status, session.startedAt);
  }
  private get(account: number, id: string): TimerSession {
    const row = this.store.db.query('SELECT snapshot FROM task_timer_sessions WHERE account=? AND id=?').get(account, id) as Row | null;
    if (!row) throw new HttpError(404, 'Timer session not found');
    return JSON.parse(row.snapshot);
  }
  private title(account: number, session: TimerSession): TimerSession {
    const row = this.store.db.query('SELECT snapshot FROM tasks WHERE account=? AND portable=?').get(account, session.taskId) as Row | null;
    return { ...session, taskTitle: row ? (JSON.parse(row.snapshot) as BtdTask).title : session.taskTitle };
  }
  /** Pauses at the last confirmed contact, so unconfirmed time is never counted. */
  private away(account: number, session: TimerSession) {
    const open = session.segments.at(-1);
    if (open && open.end === null) open.end = Date.parse(session.lastHeartbeatAt) > Date.parse(open.start) ? session.lastHeartbeatAt : open.start;
    session.segments = session.segments.filter((s) => s.end === null || Date.parse(s.end) > Date.parse(s.start));
    if (!session.segments.length) session.segments = [{ start: session.startedAt, end: session.startedAt }];
    session.status = 'paused'; session.pauseReason = 'away'; session.revision++;
    this.save(account, session);
  }
  private pausedSince(session: TimerSession) { return Date.parse(session.segments.at(-1)?.end ?? session.lastHeartbeatAt); }
  private finish(account: number, session: TimerSession, reason: NonNullable<TimerSession['stopReason']>) {
    // An automatic stop of a paused session ends where its pause began.
    const at = session.status === 'paused' && reason !== 'manual' ? new Date(this.pausedSince(session)).toISOString()
      : reason === 'disconnected' ? session.lastHeartbeatAt : this.store.now().toISOString();
    const open = session.segments.at(-1);
    if (open && open.end === null) open.end = at;
    session.status = 'stopped'; session.endedAt = at; session.stopReason = reason; session.pauseReason = null; session.revision++;
    this.save(account, session);
  }
  /** May be called periodically and on reads; expiry is inclusive at exactly 35s and at 8h paused. */
  sweep(account?: number) {
    this.store.db.transaction(() => {
      for (const row of this.activeRows(account)) {
        const session: TimerSession = JSON.parse(row.snapshot);
        const now = this.store.now().valueOf();
        if (session.status === 'running' && now - Date.parse(session.lastHeartbeatAt) >= LEASE_SECONDS * 1000) this.away(row.account, session);
        if (session.status === 'paused' && now - this.pausedSince(session) >= PAUSE_LIMIT_SECONDS * 1000) {
          this.finish(row.account, session, 'disconnected');
          continue;
        }
        const task = this.store.db.query('SELECT snapshot FROM tasks WHERE account=? AND portable=?').get(row.account, session.taskId) as Row | null;
        const value = task ? JSON.parse(task.snapshot) as BtdTask : null;
        if (!value || value.stage === 'done' || value.deletedAt) this.finish(row.account, session, 'taskChanged');
      }
    })();
  }
  // Observe task changes at their server acceptance time, not an offline editedAt.
  // Hooked into task persistence so a Done -> reopened transition between polls is not missed.
  observeTask(account: number, task: BtdTask) {
    if (task.stage === 'done' || task.deletedAt) this.sweep(account);
  }
  state(account: number): TimerState {
    this.sweep(account);
    const activeRow = this.activeRows(account)[0];
    const rows = this.store.db.query('SELECT snapshot FROM task_timer_sessions WHERE account=? ORDER BY started DESC,id DESC LIMIT 200').all(account) as Row[];
    return { serverNow: this.store.now().toISOString(), heartbeatSeconds: HEARTBEAT_SECONDS, leaseSeconds: LEASE_SECONDS,
      active: activeRow ? this.title(account, JSON.parse(activeRow.snapshot)) : null,
      sessions: rows.map((r) => this.title(account, JSON.parse(r.snapshot))) };
  }
  /** Read APIs share state polling's expiry and live-title semantics, but not its recent-200 bound. */
  session(account: number, id: unknown): TimerSession {
    const parsed = uuid.parse(id);
    this.sweep(account);
    return this.title(account, this.get(account, parsed));
  }
  /** Sessions that may hold work between two instants (milliseconds), oldest first. */
  work(account: number, from: number, to: number): TimerSession[] {
    this.sweep(account);
    // One session per task per day, and an 8 hour pause limit, keep sessions short; a week covers any overlap.
    const rows = this.store.db.query('SELECT snapshot FROM task_timer_sessions WHERE account=? AND started>=? AND started<? ORDER BY started,id')
      .all(account, new Date(from - 7 * 86400000).toISOString(), new Date(to).toISOString()) as Row[];
    const now = this.store.now().valueOf();
    return rows.map((r) => JSON.parse(r.snapshot) as TimerSession)
      .filter((s) => s.segments.some((x) => Date.parse(x.start) < to && (x.end ? Date.parse(x.end) : now) > from));
  }
  /** Opaque, bounded keyset cursor; never an offset or SQL fragment. Equal starts sort by id DESC.
   * Newer inserts do not shift later pages. Edits that change startedAt may change page membership.
   */
  history(account: number, cursor?: string): TimerHistory {
    let position: z.infer<typeof historyPosition> | undefined;
    if (cursor !== undefined) {
      const encoded = z.string().min(1).max(512).regex(/^[A-Za-z0-9_-]+$/).parse(cursor);
      try {
        const bytes = Buffer.from(encoded, 'base64url');
        if (bytes.toString('base64url') !== encoded) throw new Error('Noncanonical cursor');
        position = historyPosition.parse(JSON.parse(bytes.toString('utf8')));
      } catch { throw new HttpError(400, 'Invalid timer history cursor'); }
    }
    this.sweep(account);
    const rows = (position
      ? this.store.db.query(`SELECT snapshot FROM task_timer_sessions WHERE account=? AND (started < ? OR (started = ? AND id < ?))
          ORDER BY started DESC,id DESC LIMIT 201`).all(account, position.startedAt, position.startedAt, position.id)
      : this.store.db.query('SELECT snapshot FROM task_timer_sessions WHERE account=? ORDER BY started DESC,id DESC LIMIT 201').all(account)) as Row[];
    const sessions = rows.slice(0, 200).map((r) => this.title(account, JSON.parse(r.snapshot)));
    const last = sessions.at(-1);
    return { sessions, nextCursor: rows.length > 200 && last
      ? Buffer.from(JSON.stringify({ startedAt: last.startedAt, id: last.id })).toString('base64url') : null };
  }
  /** Affected IDs are durable operation metadata, never cached snapshots or inferred from recent state.
   * Replies (including retries) resolve current account-owned records; deleted IDs stay recorded but
   * produce no session. Legacy {timer:true} operations deliberately resolve to an empty array.
   */
  private affectedState(account: number, ids: string[]): TimerState {
    const state = this.state(account);
    return { ...state, affectedSessions: ids.flatMap((id) => {
      const row = this.store.db.query('SELECT snapshot FROM task_timer_sessions WHERE account=? AND id=?').get(account, id) as Row | null;
      return row ? [this.title(account, JSON.parse(row.snapshot))] : [];
    }) };
  }
  private mutate(account: number, kind: string, input: { operationId: string }, work: () => string[]): TimerState {
    // Commit invalidation even if the requested action subsequently conflicts.
    this.sweep(account);
    const ids = this.store.db.transaction(() => {
      const fingerprint = createHash('sha256').update(JSON.stringify({ kind: 'timer/' + kind, input })).digest('hex');
      const old = this.store.db.query('SELECT fingerprint,result FROM operations WHERE account=? AND id=?').get(account, input.operationId) as { fingerprint: string; result: string } | null;
      if (old) {
        if (old.fingerprint !== fingerprint) throw new HttpError(409, 'Operation id reused for another request');
        return (JSON.parse(old.result) as { affectedSessionIds?: string[] }).affectedSessionIds ?? [];
      }
      const affectedSessionIds = work();
      this.store.db.query('INSERT INTO operations VALUES (?,?,?,?)').run(account, input.operationId, fingerprint, JSON.stringify({ timer: true, affectedSessionIds }));
      return affectedSessionIds;
    })();
    return this.affectedState(account, ids);
  }
  start(account: number, value: unknown) {
    const input = startInput.parse(value);
    return this.mutate(account, 'start', input, () => {
      if (this.activeRows(account).length) throw new HttpError(409, 'Stop the active timer before starting another');
      let task: BtdTask;
      if (input.createTask) {
        const result = this.store.create(account, { ...input.createTask, stage: 'doing', portableId: crypto.randomUUID(), operationId: crypto.randomUUID() });
        if (!result.ok) throw new HttpError(409, 'Task changed');
        task = result.task;
      } else {
        task = this.store.task(account, input.taskId!);
        if (task.deletedAt) throw new HttpError(409, 'Cannot start a deleted task');
        if (task.stage === 'done' && !input.reopenDone) throw new HttpError(409, 'Explicitly reopen this Done task before starting');
        if (task.stage !== 'doing') {
          const result = this.store.update(account, { operationId: crypto.randomUUID(), portableId: task.portableId, expectedRevision: task.revision, patch: { stage: 'doing' } });
          if (!result.ok) throw new HttpError(409, 'Task changed');
          task = result.task;
        }
      }
      const now = this.store.now().toISOString(), id = crypto.randomUUID();
      // One session per task per local day: starting it again continues that day's session.
      const continuing = input.taskId && input.timeZone ? this.today(account, task.portableId, input.timeZone) : undefined;
      if (continuing) {
        continuing.segments.push({ start: now, end: null });
        Object.assign(continuing, { taskTitle: task.title, deviceId: input.deviceId, endedAt: null, status: 'running', lastHeartbeatAt: now,
          stopReason: null, pauseReason: null, revision: continuing.revision + 1 });
        this.save(account, continuing);
        return [continuing.id];
      }
      this.save(account, { id, taskId: task.portableId, taskTitle: task.title, deviceId: input.deviceId,
        startedAt: now, endedAt: null, status: 'running', lastHeartbeatAt: now, stopReason: null, segments: [{ start: now, end: null }], revision: 1 });
      return [id];
    });
  }
  /** The newest stopped session of this task that started on the current local day. */
  private today(account: number, taskId: string, zone: string): TimerSession | undefined {
    const day = (iso: string | number) => new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
    const now = this.store.now(), since = new Date(now.valueOf() - 26 * 3600 * 1000).toISOString();
    const rows = this.store.db.query("SELECT snapshot FROM task_timer_sessions WHERE account=? AND status='stopped' AND started>=? ORDER BY started DESC,id DESC").all(account, since) as Row[];
    return rows.map((r) => JSON.parse(r.snapshot) as TimerSession)
      .find((s) => s.taskId === taskId && day(s.startedAt) === day(now.valueOf()) && s.segments.every((x) => x.end !== null && Date.parse(x.end) <= now.valueOf()));
  }
  private ownedActive(account: number, id: string, device: string, crossDevice = false) {
    const session = this.get(account, id);
    if (!crossDevice && session.deviceId !== device) throw new HttpError(403, 'This timer belongs to another device');
    if (session.status === 'stopped') throw new HttpError(409, 'This timer has stopped; start a new session');
    return session;
  }
  heartbeat(account: number, value: unknown) {
    const input = heartbeatInput.parse(value);
    this.sweep(account);
    this.store.db.transaction(() => {
      const session = this.ownedActive(account, input.sessionId, input.deviceId);
      session.lastHeartbeatAt = this.store.now().toISOString(); session.revision++;
      this.save(account, session);
    })();
    return this.affectedState(account, [input.sessionId]);
  }
  action(account: number, action: 'pause' | 'resume' | 'stop', value: unknown) {
    const input = actionInput.parse(value);
    return this.mutate(account, action, input, () => {
      const session = this.ownedActive(account, input.sessionId, input.deviceId, action === 'stop');
      if (action === 'stop') { this.finish(account, session, 'manual'); return [session.id]; }
      if (session.status !== (action === 'pause' ? 'running' : 'paused')) throw new HttpError(409, 'Timer is already ' + session.status);
      const now = this.store.now().toISOString();
      if (action === 'pause') session.segments.at(-1)!.end = now;
      else session.segments.push({ start: now, end: null });
      session.status = action === 'pause' ? 'paused' : 'running';
      session.pauseReason = action === 'pause' ? input.reason ?? 'manual' : null;
      session.lastHeartbeatAt = now; session.revision++;
      this.save(account, session);
      return [session.id];
    });
  }
  private stopped(account: number, input: { sessionId: string; expectedRevision: number }) {
    const session = this.get(account, input.sessionId);
    if (session.status !== 'stopped') throw new HttpError(409, 'Stop the timer before editing it');
    if (session.revision !== input.expectedRevision) throw new HttpError(409, 'Timer revision changed');
    return session;
  }
  private validateSegments(account: number, id: string, segments: { start: string; end: string }[]) {
    let previousEnd = -Infinity;
    const normalized = segments.map((s) => {
      const start = Date.parse(s.start), end = Date.parse(s.end);
      if (!Number.isFinite(start) || !Number.isFinite(end) || start >= end || start < previousEnd || end > this.store.now().valueOf()) {
        throw new HttpError(400, 'Segments must be ordered, disjoint, positive intervals with no future time');
      }
      previousEnd = end;
      return { start: new Date(start).toISOString(), end: new Date(end).toISOString() };
    });
    const others = this.store.db.query('SELECT snapshot FROM task_timer_sessions WHERE account=? AND id!=?').all(account, id) as Row[];
    for (const row of others) {
      const other: TimerSession = JSON.parse(row.snapshot);
      for (const a of normalized) for (const b of other.segments) {
        if (Date.parse(a.start) < (b.end ? Date.parse(b.end) : this.store.now().valueOf()) && Date.parse(b.start) < Date.parse(a.end)) {
          throw new HttpError(409, 'Segments overlap another task-work session');
        }
      }
    }
    return normalized;
  }
  edit(account: number, value: unknown) {
    const input = editInput.parse(value);
    return this.mutate(account, 'edit', input, () => {
      const session = this.stopped(account, input);
      if (input.taskId) {
        const task = this.store.task(account, input.taskId);
        session.taskId = task.portableId; session.taskTitle = task.title;
      }
      session.segments = this.validateSegments(account, session.id, input.segments);
      session.startedAt = session.segments[0]!.start; session.endedAt = session.segments.at(-1)!.end;
      session.lastHeartbeatAt = session.endedAt!; session.revision++;
      this.save(account, session);
      return [session.id];
    });
  }
  split(account: number, value: unknown) {
    const input = splitInput.parse(value);
    return this.mutate(account, 'split', input, () => {
      const session = this.stopped(account, input), at = Date.parse(input.at);
      if (!Number.isFinite(at) || at > this.store.now().valueOf()) throw new HttpError(400, 'Invalid split time');
      const left: { start: string; end: string }[] = [], right: { start: string; end: string }[] = [];
      const iso = new Date(at).toISOString();
      for (const s of session.segments) {
        if (Date.parse(s.start) < at && Date.parse(s.end!) > Date.parse(s.start)) left.push({ start: s.start, end: Date.parse(s.end!) <= at ? s.end! : iso });
        if (Date.parse(s.end!) > at && Date.parse(s.end!) > Date.parse(s.start)) right.push({ start: Date.parse(s.start) >= at ? s.start : iso, end: s.end! });
      }
      if (!left.length || !right.length) throw new HttpError(400, 'Split must leave work on both sides');
      const first = this.validateSegments(account, session.id, left), second = this.validateSegments(account, session.id, right);
      this.save(account, { ...session, segments: first, startedAt: first[0]!.start, endedAt: first.at(-1)!.end, lastHeartbeatAt: first.at(-1)!.end, revision: session.revision + 1 });
      const id = crypto.randomUUID();
      this.save(account, { ...session, id, segments: second, startedAt: second[0]!.start, endedAt: second.at(-1)!.end, lastHeartbeatAt: second.at(-1)!.end, revision: 1 });
      return [session.id, id];
    });
  }
  log(account: number, value: unknown) {
    const input = logInput.parse(value);
    return this.mutate(account, 'log', input, () => {
      const task = this.store.task(account, input.taskId);
      if (task.deletedAt) throw new HttpError(409, 'Cannot log time on a deleted task');
      const id = crypto.randomUUID(), segments = this.validateSegments(account, id, [...input.segments].sort((a, b) => Date.parse(a.start) - Date.parse(b.start)));
      this.save(account, { id, taskId: task.portableId, taskTitle: task.title, deviceId: input.deviceId, startedAt: segments[0]!.start, endedAt: segments.at(-1)!.end,
        status: 'stopped', lastHeartbeatAt: segments.at(-1)!.end, stopReason: 'manual', pauseReason: null, segments, revision: 1 });
      return [id];
    });
  }
  delete(account: number, value: unknown) {
    const input = deleteInput.parse(value);
    return this.mutate(account, 'delete', input, () => {
      this.stopped(account, input);
      this.store.db.query('DELETE FROM task_timer_sessions WHERE account=? AND id=?').run(account, input.sessionId);
      return [input.sessionId];
    });
  }
}
