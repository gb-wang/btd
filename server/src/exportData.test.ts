import { afterEach, beforeEach, expect, test } from 'bun:test';
import { TaskDatabase } from './store';
import { application } from './app';
import { EXCLUDED_TABLES, EXPORTED_TABLES } from './exportData';

const SECRETS = ['synthetic-password-hash', 'sk-export-secret-token', 'synthetic-refresh-token', 'synthetic-access-token', 'GOCSPX-synthetic-client-secret', 'synthetic-operation-result'];
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 250]);
let store: TaskDatabase, app: ReturnType<typeof application>;

/** One row per table for both accounts, with values that name the table, so each can be found again. */
function seed(table: string, account: number) {
  const columns = store.db.query(`PRAGMA table_info(${table})`).all() as { name: string; type: string }[];
  const values = columns.map((c) => c.name === 'account' ? account : c.type === 'BLOB' ? PNG
    : /INT|REAL/.test(c.type) ? account : ['payload', 'snapshot', 'value'].includes(c.name) ? JSON.stringify({ seed: `${table}-${account}` }) : `${table}-${c.name}-${account}`);
  store.db.query(`INSERT INTO ${table}(${columns.map((c) => c.name).join(',')}) VALUES (${columns.map(() => '?').join(',')})`).run(...values);
}

/** Reads a stored (uncompressed) zip from its central directory. */
function unzip(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const end = bytes.length - 22;
  expect(view.getUint32(end, true)).toBe(0x06054b50);
  const files = new Map<string, Uint8Array>();
  let at = view.getUint32(end + 16, true);
  for (let i = 0; i < view.getUint16(end + 10, true); i++) {
    expect(view.getUint32(at, true)).toBe(0x02014b50);
    expect(view.getUint16(at + 10, true)).toBe(0);
    const size = view.getUint32(at + 24, true), nameLength = view.getUint16(at + 28, true), local = view.getUint32(at + 42, true);
    const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    const data = bytes.slice(start, start + size);
    expect(Bun.hash.crc32(data)).toBe(view.getUint32(at + 16, true));
    files.set(name, data);
    at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  return files;
}
const call = (token: string) => app(new Request('http://127.0.0.1/api/v1/export', { headers: { Authorization: `Bearer ${token}`, 'X-Btd-Platform': 'web' } }));

beforeEach(() => {
  store = new TaskDatabase(':memory:', () => new Date('2026-12-05T12:00:00Z'));
  app = application(store);
  // Tables only an older database still has; exported when present.
  store.db.exec('CREATE TABLE tasks(account INTEGER NOT NULL,portable TEXT NOT NULL,snapshot TEXT NOT NULL); CREATE TABLE projectTaskChoices(account INTEGER NOT NULL,task TEXT NOT NULL,project TEXT NOT NULL)');
  store.db.query('INSERT INTO accounts(id,name,password) VALUES (?,?,?),(?,?,?)').run(1, 'synthetic-owner', SECRETS[0]!, 2, 'other-owner', 'other-hash');
  store.mint(1, 'sk-demo-test'); store.mint(1, SECRETS[1]!);
  store.db.exec('PRAGMA foreign_keys=OFF');
  for (const table of EXPORTED_TABLES) for (const account of [1, 2]) seed(table, account);
  store.db.query('INSERT INTO operations VALUES (1,?,?,?)').run('op-1', 'fingerprint', SECRETS[5]!);
  store.db.query('INSERT INTO settings VALUES (1,?,?)').run('google', JSON.stringify({ refresh_token: SECRETS[2], access_token: SECRETS[3] }));
  store.db.query('INSERT INTO settings VALUES (1,?,?)').run('leaky', JSON.stringify({ client_secret: SECRETS[4] }));
  store.db.query('INSERT INTO meta VALUES (?,?)').run('config:google', JSON.stringify({ clientSecret: SECRETS[4] }));
});
afterEach(() => store.close());

test('export is a stored zip of every table for this account, with the icons and a manifest, and no secrets', async () => {
  const response = await call('sk-demo-test');
  expect(response.status).toBe(200);
  expect(response.headers.get('Content-Type')).toBe('application/zip');
  expect(response.headers.get('Content-Disposition')).toBe('attachment; filename="btd-export-2026-12-05.zip"');
  const files = unzip(new Uint8Array(await response.arrayBuffer()));
  const manifest = JSON.parse(new TextDecoder().decode(files.get('manifest.json')!));
  expect(manifest).toMatchObject({ format: 1, exported_at: '2026-12-05T12:00:00.000Z', account: 'synthetic-owner' });
  for (const table of EXPORTED_TABLES.filter((t) => t !== 'screenIcons')) {
    const rows = JSON.parse(new TextDecoder().decode(files.get(`tables/${table}.json`)!)) as Record<string, unknown>[];
    const own = ['briefs', 'pages'].includes(table) ? 2 : 1;
    expect(rows.length, table).toBe(own);
    expect(JSON.stringify(rows), table).toContain(`${table}-`);
    if (own === 1) expect(JSON.stringify(rows), table).not.toContain(`${table}-account-2`);
    expect(manifest.files.find((f: { name: string }) => f.name === `tables/${table}.json`)).toEqual({ name: `tables/${table}.json`, table, rows: own });
  }
  // JSON payload columns come back as objects.
  expect(JSON.parse(new TextDecoder().decode(files.get('tables/screenDays.json')!))[0].payload).toEqual({ seed: 'screenDays-1' });
  expect([...files.get('screen-icons/screenIcons-bundle-1.png')!]).toEqual([...PNG]);
  expect(files.has('screen-icons/screenIcons-bundle-2.png')).toBe(false);
  const settings = JSON.parse(new TextDecoder().decode(files.get('tables/settings.json')!)) as { key: string }[];
  expect(settings.map((s) => s.key)).toEqual(['settings-key-1']);
  for (const [name, data] of files) for (const secret of SECRETS) expect(new TextDecoder().decode(data).includes(secret), `${secret} in ${name}`).toBe(false);
  for (const name of files.keys()) expect(name).toMatch(/^(manifest\.json|tables\/\w+\.json|screen-icons\/[^/]+\.png)$/);
});

test('a token without full access gets 403', async () => {
  const scoped = store.createToken(1, ['tasks:read', 'settings:read']);
  expect((await call(scoped.token)).status).toBe(403);
});

test('every table in the database is exported or excluded on purpose', () => {
  const fresh = new TaskDatabase(); application(fresh);
  const names = (fresh.db.query("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]).map((r) => r.name);
  const known = new Set<string>([...EXPORTED_TABLES, ...Object.keys(EXCLUDED_TABLES)]);
  expect(names.filter((n) => !known.has(n))).toEqual([]);
  fresh.close();
});
