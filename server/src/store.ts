import { Database } from 'bun:sqlite';
import { createHash, pbkdf2, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { btdTaskSchema, linkWouldCycle, shouldAutoArchive, shouldPurge, withStage, withDeleted, withRestored, type BtdTask } from '@btd/shared/task';
import { advanceRepeat, formatRepeat, parseRepeat } from '@btd/shared/schedule';
import { createInput, updateInput, taskInput, linkInput, eventSchema, historySchema, HttpError } from './contract';
import { z } from 'zod';
import { TaskTimerDatabase } from './timer';

export const TOKEN_SCOPES = ['tasks:read','tasks:write','files:read','files:write','analytics:read','settings:read','settings:write','screentime:read','screentime:write','calendar:read','brief:read','brief:write'] as const;
/** What each scope allows, shown when a token is created and in the API docs. */
export const TOKEN_SCOPE_INFO: Record<(typeof TOKEN_SCOPES)[number], string> = {
  'tasks:read': 'List, read and follow tasks, their history and the project timer.',
  'tasks:write': 'Create, edit, complete, link, delete and restore tasks; drive the project timer.',
  'files:read': 'Download task attachments.',
  'files:write': 'Upload task attachments.',
  'analytics:read': 'Read task analytics and word frequency.',
  'settings:read': 'Read settings, access tokens and whether an AI key is set. Secrets stay hidden.',
  'settings:write': 'Change settings, create and revoke access tokens, and set the AI key.',
  'screentime:read': 'Read Mac screen time, day reports, devices and app icons.',
  'screentime:write': 'Upload screen time days and app icons, and rewrite day reports.',
  'calendar:read': 'Read Google Calendar events and the per-day calendar; each day includes only what the token\'s other scopes allow.',
  'brief:read': 'Read morning briefs and their weather by day.',
  'brief:write': 'Save a morning brief for a day, or build today\'s now.',
};
/** Tokens that never expire are stored with this date. */
const NEVER = '9999-12-31T00:00:00.000Z';
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const derivePassword = promisify(pbkdf2);
export type Write = { protocol: number; ok: true; task: BtdTask; replayed: boolean; successor?: BtdTask } | { protocol: number; ok: false; conflict: BtdTask };
const readTask = (snapshot: string): BtdTask => {
  const task = JSON.parse(snapshot) as BtdTask;
  return { ...task, priorityScore: task.priorityScore ?? 0, priorityCalculatedAt: task.priorityCalculatedAt ?? null, lastOpenedAt: task.lastOpenedAt ?? null };
};
export class TaskDatabase {
  readonly db: Database;
  readonly epoch: string;
  readonly timer: TaskTimerDatabase;
  readonly listeners = new Map<number, Set<() => void>>();
  constructor(path = ':memory:', readonly now: () => Date = () => new Date()) {
    this.db = new Database(path, { create: true, strict: true });
    this.db.exec(`PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY,value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS accounts(id INTEGER PRIMARY KEY AUTOINCREMENT,name TEXT UNIQUE NOT NULL,password TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS sessions(hash TEXT PRIMARY KEY,account INTEGER NOT NULL REFERENCES accounts(id),expires TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS tasks(id INTEGER PRIMARY KEY AUTOINCREMENT,account INTEGER NOT NULL REFERENCES accounts(id),portable TEXT NOT NULL,snapshot TEXT NOT NULL,UNIQUE(account,portable));
      CREATE TABLE IF NOT EXISTS changes(seq INTEGER PRIMARY KEY AUTOINCREMENT,account INTEGER NOT NULL,taskId INTEGER NOT NULL,portable TEXT NOT NULL,snapshot TEXT);
      CREATE INDEX IF NOT EXISTS changes_owner ON changes(account,seq);
      CREATE TABLE IF NOT EXISTS operations(account INTEGER NOT NULL,id TEXT NOT NULL,fingerprint TEXT NOT NULL,result TEXT NOT NULL,PRIMARY KEY(account,id));
      CREATE TABLE IF NOT EXISTS tombstones(account INTEGER NOT NULL,portable TEXT NOT NULL,PRIMARY KEY(account,portable));
      CREATE TABLE IF NOT EXISTS audit(seq INTEGER PRIMARY KEY AUTOINCREMENT,account INTEGER NOT NULL,id TEXT NOT NULL,task TEXT NOT NULL,kind TEXT NOT NULL,payload TEXT NOT NULL,UNIQUE(account,id));
      CREATE TABLE IF NOT EXISTS files(id INTEGER PRIMARY KEY AUTOINCREMENT,account INTEGER NOT NULL,name TEXT NOT NULL,type TEXT NOT NULL,bytes BLOB NOT NULL);
      CREATE TABLE IF NOT EXISTS settings(account INTEGER NOT NULL,key TEXT NOT NULL,value TEXT NOT NULL,PRIMARY KEY(account,key));`);
    const sessionColumns = this.db.query('PRAGMA table_info(sessions)').all() as { name: string }[];
    if (!sessionColumns.some((c) => c.name === 'scopes')) this.db.exec("ALTER TABLE sessions ADD COLUMN scopes TEXT NOT NULL DEFAULT 'all'");
    // Named access tokens: sessions from a web sign-in are kind 'session'.
    for (const [column, type] of [['name', 'TEXT'], ['kind', "TEXT NOT NULL DEFAULT 'session'"], ['created', 'TEXT'], ['lastUsed', 'TEXT']] as const) {
      if (!sessionColumns.some((c) => c.name === column)) this.db.exec(`ALTER TABLE sessions ADD COLUMN ${column} ${type}`);
    }
    const columns = this.db.query('PRAGMA table_info(files)').all() as { name: string }[];
    if (!columns.some((c) => c.name === 'operation')) this.db.exec('ALTER TABLE files ADD COLUMN operation TEXT');
    this.db.exec('CREATE UNIQUE INDEX IF NOT EXISTS files_operation ON files(account,operation)');
    this.db.query('INSERT OR IGNORE INTO meta VALUES (?,?)').run('epoch', crypto.randomUUID());
    this.grantCalendarScopes();
    this.epoch = (this.db.query('SELECT value FROM meta WHERE key=?').get('epoch') as { value: string }).value;
    this.timer = new TaskTimerDatabase(this);
  }
  /**
   * Calendar and brief routes first shipped under tasks:read and settings:write. Tokens
   * made before their own scopes existed keep exactly that access, once.
   */
  private grantCalendarScopes() {
    if (this.db.query('SELECT 1 FROM meta WHERE key=?').get('scopes-calendar')) return;
    this.db.transaction(() => {
      for (const row of this.db.query("SELECT hash,scopes FROM sessions WHERE scopes!='all'").all() as { hash: string; scopes: string }[]) {
        const scopes = new Set(JSON.parse(row.scopes) as string[]);
        if (scopes.has('tasks:read')) { scopes.add('calendar:read'); scopes.add('brief:read'); }
        if (scopes.has('settings:write')) scopes.add('brief:write');
        this.db.query('UPDATE sessions SET scopes=? WHERE hash=?').run(JSON.stringify([...scopes]), row.hash);
      }
      this.db.query('INSERT INTO meta VALUES (?,?)').run('scopes-calendar', '1');
    })();
  }
  close() { this.db.close(); }
  async addAccount(name: string, password: string): Promise<number> {
    const existing = this.db.query('SELECT id FROM accounts WHERE name=?').get(name) as { id: number } | null;
    if (existing) return existing.id;
    const encoded = await Bun.password.hash(password);
    return Number(this.db.query('INSERT INTO accounts(name,password) VALUES (?,?)').run(name, encoded).lastInsertRowid);
  }
  async login(name: string, password: string) {
    const owner = this.db.query('SELECT * FROM accounts WHERE name=?').get(name) as { id: number; name: string; password: string } | null;
    let valid = false;
    if (owner?.password.startsWith('pbkdf2:')) {
      const legacy = /^pbkdf2:([0-9a-f]{32}):([0-9a-f]{128})$/.exec(owner.password);
      if (legacy) valid = timingSafeEqual(await derivePassword(password, legacy[1], 1000, 64, 'sha512'), Buffer.from(legacy[2], 'hex'));
      if (valid) this.db.query('UPDATE accounts SET password=? WHERE id=?').run(await Bun.password.hash(password), owner.id);
    } else if (owner) valid = await Bun.password.verify(password, owner.password);
    if (!owner || !valid) throw new HttpError(401, 'Invalid credentials');
    return this.session(owner);
  }
  /** A web session after a password sign-in or registration. */
  private session(owner: { id: number; name: string }) {
    const token = `btd_${crypto.randomUUID()}${crypto.randomUUID()}`;
    const expires = new Date(this.now().valueOf() + 30 * 86400000).toISOString();
    this.mint(owner.id, token, expires, TOKEN_SCOPES, { name: 'Web browser', kind: 'session' });
    return { id: owner.id, name: owner.name, token, expires, user: { id: owner.id, name: owner.name } };
  }
  accountCount() { return (this.db.query('SELECT COUNT(*) n FROM accounts').get() as { n: number }).n; }
  /** btd is single tenant: the first visitor on the web registers the owner, then registration closes. */
  async register(name: string, password: string) {
    if (this.accountCount() > 0) throw new HttpError(409, 'Registration is closed. Sign in instead.');
    const id = await this.addAccount(name, password);
    return this.session({ id, name });
  }
  mint(account: number, token: string, expires = new Date(this.now().valueOf() + 30 * 86400000).toISOString(), scopes: readonly string[] = TOKEN_SCOPES,
    label: { name?: string; kind?: 'session' | 'token' } = {}) {
    this.db.query(`INSERT INTO sessions(hash,account,expires,scopes,name,kind,created) VALUES (?,?,?,?,?,?,?)
      ON CONFLICT(hash) DO UPDATE SET account=excluded.account,expires=excluded.expires,scopes=excluded.scopes,name=excluded.name,kind=excluded.kind`)
      .run(hash(token), account, expires, JSON.stringify(scopes), label.name ?? null, label.kind ?? 'token', this.now().toISOString());
  }
  authenticate(token: string) {
    const row = this.db.query('SELECT a.id,a.name,s.hash,s.expires,s.scopes,s.kind,s.lastUsed FROM sessions s JOIN accounts a ON a.id=s.account WHERE s.hash=?').get(hash(token)) as { id: number; name: string; hash: string; expires: string; scopes: string; kind: string; lastUsed: string | null } | null;
    if (!row || Date.parse(row.expires) <= this.now().valueOf()) throw new HttpError(401, 'Sign in again');
    // Last use is coarse (five minutes) so reads do not write on every request.
    const now = this.now();
    if (!row.lastUsed || now.valueOf() - Date.parse(row.lastUsed) > 300000) this.db.query('UPDATE sessions SET lastUsed=? WHERE hash=?').run(now.toISOString(), row.hash);
    const { hash: _hash, lastUsed: _used, ...account } = row;
    return { ...account, scopes: row.scopes === 'all' ? [...TOKEN_SCOPES] : JSON.parse(row.scopes) as string[] };
  }
  logout(token: string) { this.db.query('DELETE FROM sessions WHERE hash=?').run(hash(token)); }
  tokens(account: number, current: string) {
    return (this.db.query('SELECT hash,name,kind,scopes,expires,created,lastUsed FROM sessions WHERE account=? AND expires>? ORDER BY created IS NULL, created, rowid')
      .all(account, this.now().toISOString()) as { hash: string; name: string | null; kind: string; scopes: string; expires: string; created: string | null; lastUsed: string | null }[])
      .map((r) => ({ id: r.hash, preview: r.hash.slice(0, 8), name: r.name ?? (r.kind === 'session' ? 'Web browser' : 'Access token'), kind: r.kind,
        scopes: r.scopes === 'all' ? [...TOKEN_SCOPES] : JSON.parse(r.scopes) as string[], createdAt: r.created, lastUsedAt: r.lastUsed,
        expiresAt: r.expires === NEVER ? null : r.expires, current: r.hash === hash(current) }));
  }
  revoke(account: number, id: string) { this.db.query('DELETE FROM sessions WHERE account=? AND hash=?').run(account,id); return {ok:true}; }
  /** A named access token for an app, a device or a script. `days` null never expires. */
  createToken(account: number, scopes: readonly string[] = TOKEN_SCOPES, options: { name?: string; days?: number | null } = {}) {
    const token = 'btd_' + crypto.randomUUID().replaceAll('-', '') + crypto.randomUUID().replaceAll('-', '');
    const days = options.days === undefined ? 90 : options.days;
    const expires = days === null ? NEVER : new Date(this.now().valueOf() + days * 86400000).toISOString();
    this.mint(account, token, expires, scopes, { name: options.name ?? 'Access token', kind: 'token' });
    return { token, id: hash(token), name: options.name ?? 'Access token', scopes: [...scopes], expiresAt: days === null ? null : expires };
  }
  tasks(account: number): BtdTask[] {
    return (this.db.query('SELECT snapshot FROM tasks WHERE account=? ORDER BY id').all(account) as { snapshot: string }[]).map((r) => readTask(r.snapshot));
  }
  task(account: number, portable: string): BtdTask {
    const row = this.db.query('SELECT snapshot FROM tasks WHERE account=? AND portable=?').get(account, portable) as { snapshot: string } | null;
    if (!row) throw new HttpError(404, 'Task not found');
    return readTask(row.snapshot);
  }
  cursor(account: number) { return (this.db.query('SELECT coalesce(max(seq),0) AS cursor FROM changes WHERE account=?').get(account) as { cursor: number }).cursor; }
  bootstrap(account: number, after = 0, limit = 500) {
    return this.db.transaction(() => {
      const all = this.tasks(account).filter((t) => t.id > after);
      const tasks = all.slice(0, limit);
      return { protocol: 1, epoch: this.epoch, capabilities: ['clientTimestamps', 'taskMetadata', 'history', 'files', 'priorityScores'], cursor: this.cursor(account), tasks, nextAfterId: tasks.at(-1)?.id ?? after, hasMore: all.length > tasks.length };
    })();
  }
  changes(account: number, after = 0, limit = 500) {
    const rows = this.db.query('SELECT * FROM changes WHERE account=? AND seq>? ORDER BY seq LIMIT ?').all(account, after, limit + 1) as { seq: number; snapshot: string | null; taskId: number }[];
    const page = rows.slice(0, limit);
    // Preserve journal order, but only the last state of each task per page.
    const latest = new Map<number, (typeof rows)[number]>();
    for (const row of page) latest.set(row.taskId, row);
    return { protocol: 1, epoch: this.epoch, cursor: page.at(-1)?.seq ?? this.cursor(account), hasMore: rows.length > limit,
      tasks: [...latest.values()].filter((r) => r.snapshot !== null).map((r) => readTask(r.snapshot!)),
      removedIds: [...latest.values()].filter((r) => r.snapshot === null).map((r) => r.taskId) };
  }
  private publish(account: number) { for (const listener of this.listeners.get(account) ?? []) listener(); }
  subscribe(account: number, fn: () => void) {
    const set = this.listeners.get(account) ?? new Set(); set.add(fn); this.listeners.set(account, set);
    return () => { set.delete(fn); if (!set.size) this.listeners.delete(account); };
  }
  private save(account: number, task: BtdTask): BtdTask {
    const seq = Number(this.db.query('INSERT INTO changes(account,taskId,portable,snapshot) VALUES (?,?,?,NULL)').run(account, task.id, task.portableId).lastInsertRowid);
    task = btdTaskSchema.parse({ ...task, revision: seq });
    this.db.query('UPDATE tasks SET snapshot=? WHERE account=? AND portable=?').run(JSON.stringify(task), account, task.portableId);
    this.db.query('UPDATE changes SET snapshot=? WHERE seq=?').run(JSON.stringify(task), seq);
    this.timer.observeTask(account, task);
    return task;
  }
  private log(account: number, task: BtdTask, before?: BtdTask, events = true) {
    const at = task.updatedAt;
    if (events && (!before || before.stage !== task.stage)) this.addAudit(account, { id: crypto.randomUUID(), taskId: task.portableId, from: before?.stage ?? null, to: task.stage, at: task.finishedAt ?? at }, 'event');
    if (before) this.addAudit(account, { id: crypto.randomUUID(), taskId: task.portableId, at, reason: 'Previous server version', snapshot: before, losses: [] }, 'history');
  }
  private addAudit(account: number, item: { id: string; taskId: string; [key: string]: unknown }, kind: string) {
    this.db.query('INSERT OR IGNORE INTO audit(account,id,task,kind,payload) VALUES (?,?,?,?,?)').run(account, item.id, item.taskId, kind, JSON.stringify(item));
  }
  private mutate(account: number, id: string, kind: string, input: unknown, work: () => Write): Write {
    let changed = false;
    const fingerprint = hash(JSON.stringify({ kind, input }));
    const result = this.db.transaction(() => {
      const old = this.db.query('SELECT * FROM operations WHERE account=? AND id=?').get(account, id) as { fingerprint: string; result: string } | null;
      if (old) {
        if (old.fingerprint !== fingerprint) throw new HttpError(409, 'Operation id reused for another request');
        return { ...JSON.parse(old.result), replayed: true } as Write;
      }
      const result = work();
      if (result.ok) {
        changed = true;
        this.db.query('INSERT INTO operations VALUES (?,?,?,?)').run(account, id, fingerprint, JSON.stringify(result));
      }
      return result;
    })();
    if (changed) this.publish(account);
    return result;
  }
  private checkFiles(account: number, task: BtdTask) {
    for (const attachment of task.attachments) {
      const row = this.db.query('SELECT name,type,length(bytes) AS size FROM files WHERE account=? AND id=?').get(account, attachment.id) as { name: string; type: string; size: number } | null;
      if (!row || row.name !== attachment.name || row.size !== attachment.size || attachment.path !== `/api/v1/btd/files/${attachment.id}`) throw new HttpError(400, 'Upload this attachment before linking it');
    }
  }
  create(account: number, value: unknown): Write {
    const input = createInput.parse(value);
    return this.mutate(account, input.operationId, 'create', input, () => {
      const now = this.now().toISOString(), portable = input.portableId ?? crypto.randomUUID();
      if (this.db.query('SELECT 1 FROM tombstones WHERE account=? AND portable=?').get(account, portable)) throw new HttpError(410, 'This task was purged');
      if (this.db.query('SELECT 1 FROM tasks WHERE account=? AND portable=?').get(account, portable)) throw new HttpError(409, 'Task id already exists');
      const { lastInsertRowid } = this.db.query('INSERT INTO tasks(account,portable,snapshot) VALUES (?,?,?)').run(account, portable, '{}');
      const task: BtdTask = btdTaskSchema.parse({ id: Number(lastInsertRowid), portableId: portable, revision: 1,
        title: input.title, notes: input.notes ?? '', stage: input.stage ?? 'backlog', importance: input.importance ?? 0,
        priorityScore: input.priorityScore ?? 0, priorityCalculatedAt: input.priorityCalculatedAt ?? null, lastOpenedAt: input.lastOpenedAt ?? null,
        due: input.due ?? null, repeat: input.repeat ?? null, tags: [...new Set(input.tags ?? [])], attachments: input.attachments ?? [], parentIds: [],
        recordedAt: input.recordedAt ?? now, finishedAt: input.stage === 'done' ? input.finishedAt ?? input.editedAt ?? now : null,
        updatedAt: input.editedAt ?? now, archivedAt: null, deletedAt: null, calendarEventId: input.calendarEventId ?? null });
      this.checkFiles(account, task);
      let saved = this.save(account, task); this.log(account, saved, undefined, !input.historyManaged);
      for (const parent of input.parentIds ?? []) saved = this.setLink(account, saved.portableId, parent, false);
      for (const child of input.childIds ?? []) this.setLink(account, child, saved.portableId, false);
      return { protocol: 1, ok: true, task: saved, replayed: false };
    });
  }
  update(account: number, value: unknown): Write {
    const input = updateInput.parse(value);
    return this.mutate(account, input.operationId, 'update', input, () => {
      const before = this.task(account, input.portableId);
      if (before.revision !== input.expectedRevision) return { protocol: 1, ok: false, conflict: before };
      const now = this.now();
      let task = { ...before, ...input.patch };
      task = { ...task, ...withStage(before, task.stage, now), ...input.patch, updatedAt: input.editedAt ?? now.toISOString() };
      if (task.stage !== before.stage) {
        task.finishedAt = task.stage === 'done' ? input.finishedAt ?? input.editedAt ?? now.toISOString() : null;
        task.archivedAt = null;
      }
      const priorityOnly = Object.keys(input.patch).every((key) => ['priorityScore', 'priorityCalculatedAt', 'lastOpenedAt'].includes(key));
      const previousOpen = before.lastOpenedAt ?? null;
      const incomingOpen = input.patch.lastOpenedAt;
      task.lastOpenedAt = [previousOpen, incomingOpen].filter((v): v is string => !!v).sort((a,b) => Date.parse(b)-Date.parse(a))[0] ?? null;
      const staleOpen = !!previousOpen && !!incomingOpen && Date.parse(incomingOpen) < Date.parse(previousOpen);
      const staleScore = !!before.priorityCalculatedAt && (!input.patch.priorityCalculatedAt || Date.parse(input.patch.priorityCalculatedAt) < Date.parse(before.priorityCalculatedAt));
      if (staleOpen || staleScore) {
        task.priorityScore = before.priorityScore; task.priorityCalculatedAt = before.priorityCalculatedAt;
      }
      if (priorityOnly) task.updatedAt = before.updatedAt;
      task.tags = [...new Set(task.tags)]; this.checkFiles(account, task);
      let successor: BtdTask | undefined;
      if (before.stage !== 'done' && task.stage === 'done' && before.repeat && !input.repeatHandled) {
        const rule = parseRepeat(before.repeat, now);
        const step = rule && advanceRepeat(rule, before.due ?? now.toISOString().slice(0, 10));
        task.repeat = null;
        if (step) {
          const result = this.create(account, { operationId: crypto.randomUUID(), title: task.title, notes: task.notes, importance: task.importance,
            stage: 'todo', tags: task.tags, due: step.due, repeat: formatRepeat(step.rule), parentIds: task.parentIds });
          if (result.ok) successor = result.task;
        }
      }
      const saved = this.save(account, task); if (!priorityOnly) this.log(account, saved, before, !input.historyManaged);
      return { protocol: 1, ok: true, task: saved, replayed: false, ...(successor ? { successor } : {}) };
    });
  }
  remove(account: number, value: unknown, restore = false): Write {
    const input = taskInput.parse(value);
    return this.mutate(account, input.operationId, restore ? 'restore' : 'delete', input, () => {
      const before = this.task(account, input.portableId);
      if (before.revision !== input.expectedRevision) return { protocol: 1, ok: false, conflict: before };
      const task = { ...(restore ? withRestored(before) : withDeleted(before, this.now())), updatedAt: input.editedAt ?? this.now().toISOString() };
      const saved = this.save(account, task); this.log(account, saved, before);
      return { protocol: 1, ok: true, task: saved, replayed: false };
    });
  }
  link(account: number, value: unknown, remove = false): Write {
    const input = linkInput.parse(value);
    return this.mutate(account, input.operationId, remove ? 'unlink' : 'link', input, () => ({ protocol: 1, ok: true, task: this.setLink(account, input.childId, input.parentId, remove), replayed: false }));
  }
  private setLink(account: number, childId: string, parentId: string, remove: boolean) {
    const child = this.task(account, childId), parent = this.task(account, parentId);
    if (!remove && (child.deletedAt || parent.deletedAt)) throw new HttpError(400, 'Cannot link deleted tasks');
    if (!remove && linkWouldCycle(childId, parentId, this.tasks(account).flatMap((t) => t.parentIds.map((parentId) => ({ childId: t.portableId, parentId }))))) throw new HttpError(400, 'A subtask link cannot create a cycle');
    const parentIds = child.parentIds.filter((id) => id !== parentId);
    if (!remove) parentIds.push(parentId);
    if (JSON.stringify(parentIds) === JSON.stringify(child.parentIds)) return child;
    const now = this.now().toISOString();
    const result = this.save(account, { ...child, parentIds, updatedAt: now }); this.log(account, result, child);
    this.save(account, { ...parent, updatedAt: now });
    return result;
  }
  lifecycle() {
    const owners = this.db.query('SELECT id FROM accounts').all() as { id: number }[];
    let archived = 0, purged = 0;
    for (const { id: account } of owners) {
      let changed = false;
      this.db.transaction(() => {
        for (const task of this.tasks(account)) {
          if (shouldPurge(task, this.now())) {
            for (const child of this.tasks(account).filter((t) => t.parentIds.includes(task.portableId))) this.save(account, { ...child, parentIds: child.parentIds.filter((id) => id !== task.portableId), updatedAt: this.now().toISOString() });
            this.db.query('INSERT INTO changes(account,taskId,portable,snapshot) VALUES (?,?,?,NULL)').run(account, task.id, task.portableId);
            this.db.query('INSERT OR IGNORE INTO tombstones VALUES (?,?)').run(account, task.portableId);
            this.db.query('DELETE FROM tasks WHERE account=? AND portable=?').run(account, task.portableId);
            this.timer.sweep(account);
            this.db.query('DELETE FROM audit WHERE account=? AND task=?').run(account, task.portableId);
            purged++; changed = true;
          } else if (shouldAutoArchive(task, this.now())) {
            this.save(account, { ...task, archivedAt: this.now().toISOString(), updatedAt: this.now().toISOString() });
            archived++; changed = true;
          }
        }
      })();
      if (changed) this.publish(account);
    }
    return { archived, purged };
  }
  audit(account: number, after = 0) {
    const rows = this.db.query('SELECT * FROM audit WHERE account=? AND seq>? ORDER BY seq LIMIT 501').all(account, after) as { seq: number; kind: string; payload: string }[];
    const page = rows.slice(0, 500);
    return { protocol: 1, epoch: this.epoch, cursor: page.at(-1)?.seq ?? after, hasMore: rows.length > 500,
      events: page.filter((r) => r.kind === 'event').map((r) => JSON.parse(r.payload)), history: page.filter((r) => r.kind === 'history').map((r) => JSON.parse(r.payload)) };
  }
  pushAudit(account: number, value: unknown) {
    const input = z.object({ events: z.array(eventSchema).max(500), history: z.array(historySchema).max(500) }).parse(value);
    this.db.transaction(() => {
      for (const [kind, items] of [['event', input.events], ['history', input.history]] as const) for (const item of items) {
        // A client may only publish history for its own extant task.
        this.task(account, item.taskId); this.addAudit(account, item, kind);
      }
    })();
    return { ok: true };
  }
  upload(account: number, name: string, type: string, bytes: Uint8Array, operation?: string) {
    if (!name || bytes.byteLength > 25 * 1024 * 1024) throw new HttpError(400, 'File is empty named or exceeds 25 MB');
    if (operation) {
      z.string().uuid().parse(operation);
      const old = this.db.query('SELECT * FROM files WHERE account=? AND operation=?').get(account, operation) as { id: number; name: string; type: string; bytes: Uint8Array } | null;
      if (old) {
        if (old.name !== name || old.type !== type || !Buffer.from(old.bytes).equals(Buffer.from(bytes))) throw new HttpError(409, 'Upload operation reused for different contents');
        return { id: old.id, name: old.name, type: old.type, size: old.bytes.byteLength, path: `/api/v1/btd/files/${old.id}` };
      }
    }
    const id = Number(this.db.query('INSERT INTO files(account,name,type,bytes,operation) VALUES (?,?,?,?,?)').run(account, name.slice(0, 500), type.slice(0, 200), bytes, operation ?? null).lastInsertRowid);
    return { id, name: name.slice(0, 500), type: type.slice(0, 200), size: bytes.byteLength, path: `/api/v1/btd/files/${id}` };
  }
  file(account: number, id: number) {
    const row = this.db.query('SELECT * FROM files WHERE account=? AND id=?').get(account, id) as { name: string; type: string; bytes: Uint8Array } | null;
    if (!row) throw new HttpError(404, 'File not found');
    return row;
  }
}
