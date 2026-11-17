import { Database } from 'bun:sqlite';
import { createHash, pbkdf2, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { HttpError } from './contract';
import { TaskTimerDatabase } from './timer';
import { WorkItems } from './workItems';

export const TOKEN_SCOPES = ['tasks:read','tasks:write','settings:read','settings:write','screentime:read','screentime:write','calendar:read','calendar:write','brief:read','brief:write','pages:write','agents:read','recorder'] as const;
/** What each scope allows, shown when a token is created and in the API docs. */
export const TOKEN_SCOPE_INFO: Record<(typeof TOKEN_SCOPES)[number], string> = {
  'tasks:read': 'Read work items, their states and labels, projects and the project timer.',
  'tasks:write': 'Create, edit, complete, archive and delete work items; change states, labels, projects and rules; drive the project timer.',
  'settings:read': 'Read settings and access tokens. Secrets stay hidden.',
  'settings:write': 'Change settings, and create and revoke access tokens.',
  'screentime:read': 'Read Mac screen time, day reports and the facts a report writer needs, devices and app icons.',
  'screentime:write': 'Upload screen time days and app icons.',
  'calendar:read': 'Read Google Calendar events and the per-day calendar; each day includes only what the token\'s other scopes allow.',
  'calendar:write': 'Create Google calendars, and create, edit, move and delete their events.',
  'brief:read': 'Read morning briefs and their weather by day.',
  'brief:write': 'Save a day\'s morning brief: its weather, one-line summary and the address of its page.',
  'pages:write': 'Link a day to a page published for it: the Daily Brief or the screen time report.',
  'agents:read': 'Read where the Agents tab\'s rakazo instance is, whether it answers and which build it runs. Rakazo itself signs in on its own.',
  'recorder': 'For the Mac recorder only: upload screen time days and app icons, list known icons and read recorder settings.',
};
/** Tokens that never expire are stored with this date. */
const NEVER = '9999-12-31T00:00:00.000Z';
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
      CREATE TABLE IF NOT EXISTS settings(account INTEGER NOT NULL,key TEXT NOT NULL,value TEXT NOT NULL,PRIMARY KEY(account,key));`);
    const sessionColumns = this.db.query('PRAGMA table_info(sessions)').all() as { name: string }[];
    if (!sessionColumns.some((c) => c.name === 'scopes')) this.db.exec("ALTER TABLE sessions ADD COLUMN scopes TEXT NOT NULL DEFAULT 'all'");
    // Named access tokens: sessions from a web sign-in are kind 'session'.
    for (const [column, type] of [['name', 'TEXT'], ['kind', "TEXT NOT NULL DEFAULT 'session'"], ['created', 'TEXT'], ['lastUsed', 'TEXT']] as const) {
      if (!sessionColumns.some((c) => c.name === column)) this.db.exec(`ALTER TABLE sessions ADD COLUMN ${column} ${type}`);
    }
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
    // A browser session is the owner signed in with a password: it holds every scope, including
    // ones added after it was made. Named tokens keep exactly the scopes they were given.
    return { ...account, scopes: row.kind === 'session' || row.scopes === 'all' ? [...TOKEN_SCOPES] : JSON.parse(row.scopes) as string[] };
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
  private publish(account: number) { for (const listener of this.listeners.get(account) ?? []) listener(); }
  /** Tells connected clients that something they show changed (for example a work item). */
  publishChange(account: number) { this.publish(account); }
  subscribe(account: number, fn: () => void) {
    const set = this.listeners.get(account) ?? new Set(); set.add(fn); this.listeners.set(account, set);
    return () => { set.delete(fn); if (!set.size) this.listeners.delete(account); };
  }
}
