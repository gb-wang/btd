import { Database } from 'bun:sqlite';
import { createHash, pbkdf2, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { HttpError } from './contract';
import { TaskTimerDatabase } from './timer';
import { WorkItems } from './workItems';

export const TOKEN_SCOPES = ['tasks:read','tasks:write','settings:read','settings:write','screentime:read','screentime:write','calendar:read','calendar:write','recorder','mail:read','mail:write','mail:send','goals:read','goals:write','notes:read','notes:write','importance:write'] as const;
/** What each scope allows, shown when a token is created and in the API docs. */
export const TOKEN_SCOPE_INFO: Record<(typeof TOKEN_SCOPES)[number], string> = {
  'tasks:read': 'Read work items, their states and labels, projects and the project timer.',
  'tasks:write': 'Create, edit, complete, archive and delete work items; change states, labels, projects and rules; drive the project timer.',
  'settings:read': 'Read settings and access tokens. Secrets stay hidden.',
  'settings:write': 'Change settings, and create and revoke access tokens.',
  'screentime:read': 'Read Mac screen time, day reports, devices and app icons.',
  'screentime:write': 'Upload screen time days and app icons.',
  'calendar:read': 'Read Google Calendar events and the per-day calendar; each day includes only what the token\'s other scopes allow.',
  'calendar:write': 'Create Google calendars, and create, edit, move and delete their events.',
  'recorder': 'For the Mac recorder only: upload screen time days and app icons, list known icons and read recorder settings.',
  'mail:read': 'Read synced mail: threads, messages, labels, drafts, the outbox and search.',
  'mail:write': 'Change mail in Gmail: archive (done), read, star, labels, trash, snooze and drafts; pin senders in btd. Never sends.',
  'mail:send': 'Send email as you from your Gmail. Not given to agents by default.',
  'goals:read': 'Read long term goals.',
  'goals:write': 'Create, edit, pin, reorder and archive long term goals.',
  'notes:read': 'Read notes by day and the end of day bundle.',
  'notes:write': 'Save, edit and archive notes. Turning a note into a task or a draft also needs tasks:write or mail:write.',
  'importance:write': 'Mark mail threads and work items important or not, with a one line reason; the mark beats btd\'s rules.',
};
export type TokenVia = 'web' | 'api' | 'mcp' | 'recorder';
/** Activity rows kept per token; older ones go on insert. */
export const ACTIVITY_KEPT = 200;
/** Tokens that never expire are stored with this date. */
export const NEVER = '9999-12-31T00:00:00.000Z';
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const derivePassword = promisify(pbkdf2);
/**
 * Accounts, sessions and access tokens, settings and the change signal. Tasks are
 * Plane-shaped work items (workItems.ts); the tables btd's first tasks used are left
 * untouched in an existing database and are no longer created or read, except once by
 * the timer's migration.
 */
export class TaskDatabase {
  readonly db: Database;
  readonly epoch: string;
  readonly timer: TaskTimerDatabase;
  readonly workItems: WorkItems;
  readonly listeners = new Map<number, Set<() => void>>();
  constructor(path = ':memory:', readonly now: () => Date = () => new Date()) {
    this.db = new Database(path, { create: true, strict: true });
    // synchronous=NORMAL: with WAL, a commit waits for the disk only at checkpoints. The database
    // never corrupts; an OS crash or power loss may drop the last commits, a crash of btd drops none.
    this.db.exec(`PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY,value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS accounts(id INTEGER PRIMARY KEY AUTOINCREMENT,name TEXT UNIQUE NOT NULL,password TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS sessions(hash TEXT PRIMARY KEY,account INTEGER NOT NULL REFERENCES accounts(id),expires TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS operations(account INTEGER NOT NULL,id TEXT NOT NULL,fingerprint TEXT NOT NULL,result TEXT NOT NULL,PRIMARY KEY(account,id));
      CREATE TABLE IF NOT EXISTS projects(account INTEGER NOT NULL,key TEXT NOT NULL,tag TEXT NOT NULL,color TEXT NOT NULL,archivedOn TEXT,PRIMARY KEY(account,key));
      CREATE TABLE IF NOT EXISTS settings(account INTEGER NOT NULL,key TEXT NOT NULL,value TEXT NOT NULL,PRIMARY KEY(account,key));
      -- briefs and pages: nothing reads or writes them since ADR 0006; kept so stored data and Export everything stay.
      CREATE TABLE IF NOT EXISTS briefs(date TEXT PRIMARY KEY,payload TEXT NOT NULL,builtAt TEXT NOT NULL,source TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS pages(date TEXT NOT NULL,kind TEXT NOT NULL,url TEXT NOT NULL,at TEXT NOT NULL,PRIMARY KEY(date,kind));`);
    const sessionColumns = this.db.query('PRAGMA table_info(sessions)').all() as { name: string }[];
    if (!sessionColumns.some((c) => c.name === 'scopes')) this.db.exec("ALTER TABLE sessions ADD COLUMN scopes TEXT NOT NULL DEFAULT 'all'");
    // Named access tokens: sessions from a web sign-in are kind 'session'.
    // hint: 'btd_…' and the secret's last four, for tokens made since run 6. lastUsedVia: web, api, mcp or recorder.
    for (const [column, type] of [['name', 'TEXT'], ['kind', "TEXT NOT NULL DEFAULT 'session'"], ['created', 'TEXT'], ['lastUsed', 'TEXT'], ['hint', 'TEXT'], ['lastUsedVia', 'TEXT']] as const) {
      if (!sessionColumns.some((c) => c.name === column)) this.db.exec(`ALTER TABLE sessions ADD COLUMN ${column} ${type}`);
    }
    // What each token did: one row per write request or MCP tool call, at most ACTIVITY_KEPT per token.
    this.db.exec(`CREATE TABLE IF NOT EXISTS token_activity(id INTEGER PRIMARY KEY,token TEXT NOT NULL,at TEXT NOT NULL,via TEXT NOT NULL,action TEXT NOT NULL,status INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS token_activity_token ON token_activity(token,id);`);
    // A project may carry a display name; planeId is left from the Plane mirror and no longer set.
    const projectColumns = this.db.query('PRAGMA table_info(projects)').all() as { name: string }[];
    for (const column of ['name', 'planeId']) if (!projectColumns.some((c) => c.name === column)) this.db.exec(`ALTER TABLE projects ADD COLUMN ${column} TEXT`);
    this.db.query('INSERT OR IGNORE INTO meta VALUES (?,?)').run('epoch', crypto.randomUUID());
    this.grantCalendarScopes();
    this.epoch = (this.db.query('SELECT value FROM meta WHERE key=?').get('epoch') as { value: string }).value;
    this.workItems = new WorkItems(this);
    this.timer = new TaskTimerDatabase(this);
  }
  /**
   * Calendar routes first shipped under tasks:read. Tokens
   * made before their own scopes existed keep exactly that access, once.
   */
  private grantCalendarScopes() {
    if (this.db.query('SELECT 1 FROM meta WHERE key=?').get('scopes-calendar')) return;
    this.db.transaction(() => {
      for (const row of this.db.query("SELECT hash,scopes FROM sessions WHERE scopes!='all'").all() as { hash: string; scopes: string }[]) {
        const scopes = new Set(JSON.parse(row.scopes) as string[]);
        if (scopes.has('tasks:read')) scopes.add('calendar:read');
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
  /** Card 40 (audit 14): failed sign-ins per account name (known or not). From the 5th in a row, the next try waits 1 s, doubling up to 15 minutes. */
  private readonly failures = new Map<string, { count: number; at: number }>();
  async login(name: string, password: string) {
    const key = name.trim().toLowerCase(), failed = this.failures.get(key), at = this.now().valueOf();
    if (failed && failed.count >= 5) {
      const wait = Math.min(2 ** (failed.count - 5) * 1000, 15 * 60_000) - (at - failed.at);
      if (wait > 0) throw new HttpError(429, `Too many sign-in attempts. Try again in ${Math.ceil(wait / 1000)} s`);
    }
    try { const session = await this.checkPassword(name, password); this.failures.delete(key); return session; }
    catch (e) {
      if (e instanceof HttpError && e.status === 401) {
        this.failures.set(key, { count: (failed?.count ?? 0) + 1, at });
        if (this.failures.size > 1000) for (const [k, v] of this.failures) if (at - v.at > 86_400_000) this.failures.delete(k);
      }
      throw e;
    }
  }
  private async checkPassword(name: string, password: string) {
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
    label: { name?: string; kind?: 'session' | 'token'; hint?: string } = {}) {
    this.db.query(`INSERT INTO sessions(hash,account,expires,scopes,name,kind,created,hint) VALUES (?,?,?,?,?,?,?,?)
      ON CONFLICT(hash) DO UPDATE SET account=excluded.account,expires=excluded.expires,scopes=excluded.scopes,name=excluded.name,kind=excluded.kind,hint=excluded.hint`)
      .run(hash(token), account, expires, JSON.stringify(scopes), label.name ?? null, label.kind ?? 'token', this.now().toISOString(), label.hint ?? null);
  }
  /** `via` names the client when last use is written: the kind and scopes of the token decide it. */
  authenticate(token: string, via?: (kind: string, scopes: string[]) => TokenVia) {
    const row = this.db.query('SELECT a.id,a.name,s.hash,s.expires,s.scopes,s.kind,s.lastUsed FROM sessions s JOIN accounts a ON a.id=s.account WHERE s.hash=?').get(hash(token)) as { id: number; name: string; hash: string; expires: string; scopes: string; kind: string; lastUsed: string | null } | null;
    if (!row || Date.parse(row.expires) <= this.now().valueOf()) throw new HttpError(401, 'Sign in again');
    // Last use is coarse (five minutes) so reads do not write on every request.
    const now = this.now();
    const { hash: _hash, lastUsed: _used, ...account } = row;
    // A browser session is the owner signed in with a password: it holds every scope, including
    // ones added after it was made. Named tokens keep exactly the scopes they were given.
    const scopes = row.kind === 'session' || row.scopes === 'all' ? [...TOKEN_SCOPES] : JSON.parse(row.scopes) as string[];
    if (!row.lastUsed || now.valueOf() - Date.parse(row.lastUsed) > 300000) {
      this.db.query('UPDATE sessions SET lastUsed=?,lastUsedVia=COALESCE(?,lastUsedVia) WHERE hash=?').run(now.toISOString(), via?.(row.kind, scopes) ?? null, row.hash);
    }
    return { ...account, scopes };
  }
  logout(token: string) { this.db.query('DELETE FROM sessions WHERE hash=?').run(hash(token)); }
  tokens(account: number, current: string) {
    return (this.db.query('SELECT hash,name,kind,scopes,expires,created,lastUsed,hint,lastUsedVia FROM sessions WHERE account=? AND expires>? ORDER BY created IS NULL, created, rowid')
      .all(account, this.now().toISOString()) as { hash: string; name: string | null; kind: string; scopes: string; expires: string; created: string | null; lastUsed: string | null; hint: string | null; lastUsedVia: TokenVia | null }[])
      .map((r) => ({ id: r.hash, preview: r.hash.slice(0, 8), name: r.name ?? (r.kind === 'session' ? 'Web browser' : 'Access token'), kind: r.kind,
        scopes: r.scopes === 'all' ? [...TOKEN_SCOPES] : JSON.parse(r.scopes) as string[], createdAt: r.created, lastUsedAt: r.lastUsed,
        expiresAt: r.expires === NEVER ? null : r.expires, current: r.hash === hash(current), hint: r.hint, lastUsedVia: r.lastUsedVia }));
  }
  revoke(account: number, id: string) {
    this.db.transaction(() => {
      if (this.db.query('DELETE FROM sessions WHERE account=? AND hash=?').run(account, id).changes) this.db.query('DELETE FROM token_activity WHERE token=?').run(id);
    })();
    return { ok: true };
  }
  /** The expiry a new or edited token would get: `days` null never expires. */
  expiryIn(days: number | null) { return days === null ? NEVER : new Date(this.now().valueOf() + days * 86400000).toISOString(); }
  /** Rename, rescope or re-date a named token. Checks of what the caller may grant are the route's. */
  updateToken(account: number, id: string, change: { name?: string; scopes?: readonly string[]; days?: number | null }, current: string) {
    const row = this.db.query('SELECT kind FROM sessions WHERE account=? AND hash=? AND expires>?').get(account, id, this.now().toISOString()) as { kind: string } | null;
    if (!row) throw new HttpError(404, 'Token not found');
    if (row.kind === 'session') throw new HttpError(400, 'Browser sessions cannot be edited');
    this.db.query('UPDATE sessions SET name=COALESCE(?,name),scopes=COALESCE(?,scopes),expires=COALESCE(?,expires) WHERE hash=?')
      .run(change.name ?? null, change.scopes ? JSON.stringify([...new Set(change.scopes)]) : null, change.days === undefined ? null : this.expiryIn(change.days), id);
    return this.tokens(account, current).find((t) => t.id === id)!;
  }
  /** Signs out every other browser: deletes the owner's sessions except the caller's. */
  revokeSessions(account: number, current: string) {
    return this.db.transaction(() => {
      const ids = (this.db.query("SELECT hash FROM sessions WHERE account=? AND kind='session' AND hash!=?").all(account, hash(current)) as { hash: string }[]).map((r) => r.hash);
      for (const id of ids) { this.db.query('DELETE FROM sessions WHERE hash=?').run(id); this.db.query('DELETE FROM token_activity WHERE token=?').run(id); }
      return { revoked: ids.length };
    })();
  }
  /** One activity row for a token that still exists; the token keeps its newest ACTIVITY_KEPT rows. Never a body or a query string. */
  recordActivity(token: string, via: TokenVia, action: string, status: number) {
    const id = hash(token);
    this.db.transaction(() => {
      if (!this.db.query('INSERT INTO token_activity(token,at,via,action,status) SELECT ?,?,?,?,? WHERE EXISTS(SELECT 1 FROM sessions WHERE hash=?)')
        .run(id, this.now().toISOString(), via, action.slice(0, 200), status, id).changes) return;
      this.db.query('DELETE FROM token_activity WHERE token=? AND id NOT IN (SELECT id FROM token_activity WHERE token=? ORDER BY id DESC LIMIT ?)').run(id, id, ACTIVITY_KEPT);
    })();
  }
  activity(account: number, id: string, limit: number) {
    if (!this.db.query('SELECT 1 FROM sessions WHERE account=? AND hash=?').get(account, id)) throw new HttpError(404, 'Token not found');
    return { items: this.db.query('SELECT at,via,action,status FROM token_activity WHERE token=? ORDER BY id DESC LIMIT ?').all(id, limit) as { at: string; via: TokenVia; action: string; status: number }[] };
  }
  /** A named access token for an app, a device or a script. `days` null never expires. */
  createToken(account: number, scopes: readonly string[] = TOKEN_SCOPES, options: { name?: string; days?: number | null } = {}) {
    const token = 'btd_' + crypto.randomUUID().replaceAll('-', '') + crypto.randomUUID().replaceAll('-', '');
    const days = options.days === undefined ? 90 : options.days;
    const expires = this.expiryIn(days), hint = 'btd_…' + token.slice(-4);
    this.mint(account, token, expires, scopes, { name: options.name ?? 'Access token', kind: 'token', hint });
    return { token, id: hash(token), name: options.name ?? 'Access token', scopes: [...scopes], expiresAt: days === null ? null : expires, hint };
  }
  private publish(account: number) { for (const listener of this.listeners.get(account) ?? []) listener(); }
  /** Tells connected clients that something they show changed (for example a work item). */
  publishChange(account: number) { this.publish(account); }
  subscribe(account: number, fn: () => void) {
    const set = this.listeners.get(account) ?? new Set(); set.add(fn); this.listeners.set(account, set);
    return () => { set.delete(fn); if (!set.size) this.listeners.delete(account); };
  }
}
