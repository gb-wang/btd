// Card 40: the audit's auth and exposure holes 9 to 12 and 14, plus two cheap speed wins (runs/btd/reports/audit-2026-12-08.md).
// Synthetic accounts, fake Gmail, a fixed clock. Nothing here reaches a real service.
import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { gunzipSync } from 'node:zlib';
import { TaskDatabase } from './store';
import { application } from './app';
import { GoogleCalendar } from './google';
import { dayIn, wallClock } from './booking';
import { startFakeGmail, type FakeGmail } from './mail/fakeGmail';
import { fakeGmailSource, MailService } from './mail/mail';

let now: Date, store: TaskDatabase, app: ReturnType<typeof application>;
const later = (ms: number) => { now = new Date(now.valueOf() + ms); };
const call = async (path: string, init: { token?: string; body?: unknown; headers?: Record<string, string> } = {}) => {
  const headers: Record<string, string> = { 'Content-Type': 'application/json', 'X-Btd-Platform': 'web', ...init.headers };
  if (init.token) headers.Authorization = `Bearer ${init.token}`;
  return app(new Request(`http://127.0.0.1${path}`, { method: init.body === undefined ? 'GET' : 'POST', headers, ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }) }));
};
const login = (password: string) => call('/api/auth/login', { body: { username: 'synthetic-owner', password } });

beforeEach(async () => {
  now = new Date('2026-12-08T12:00:00.000Z');
  store = new TaskDatabase(':memory:', () => now);
  await store.addAccount('synthetic-owner', 'synthetic-password');
});

describe('9: signed attachment links expire', () => {
  let fake: FakeGmail;
  beforeEach(async () => {
    fake = startFakeGmail({ files: true });
    store.mint(1, 'sk-all');
    const mail = new MailService(store, fakeGmailSource(fake), { unitsPerMinute: 1e9, wake: false, uploadsDir: join(tmpdir(), `btd-c40-${crypto.randomUUID()}`) });
    app = application(store, { google: new GoogleCalendar(store, null, fetch, null), mail });
    await mail.sync(1);
  });
  afterEach(() => fake.stop());
  const thread = async () => (await (await call('/api/v1/mail/thread?id=t-a1', { token: 'sk-all' })).json() as any).messages[0];

  test('a link works for 15 minutes, then answers 403; its expiry is signed', async () => {
    const url: string = (await thread()).attachments[0].url;
    expect(url).toMatch(/\?s=[\w-]{43}&e=\d+$/);
    expect((await call(url)).status).toBe(200);
    const e = Number(new URL(url, 'http://x').searchParams.get('e'));
    expect(e * 1000 - now.valueOf()).toBe(15 * 60_000);
    expect((await call(url.replace(/e=\d+$/, `e=${e + 3600}`))).status).toBe(403);
    later(15 * 60_000 + 1000);
    expect((await call(url)).status).toBe(403);
    expect((await call(url.replace(/&e=\d+$/, ''))).status).toBe(403);
  });
  test('cid images in kept HTML get a fresh link each time the HTML is read', async () => {
    const read = async () => ((await (await call('/api/v1/mail/messages/a2/html', { token: 'sk-all' })).json()) as any).html as string;
    const src = () => read().then((h) => h.match(/src="(\/api\/v1\/mail\/messages\/a2\/attachments\/p1\?[^"]+)"/)![1]!.replaceAll('&amp;', '&'));
    await src();
    later(60 * 60_000);
    expect((await call(await src())).status).toBe(200);
  });
  test('the signature check finds the message by an index, not a scan', () => {
    const plan = store.db.query('EXPLAIN QUERY PLAN SELECT account FROM mail_messages WHERE id=?').all('a1') as { detail: string }[];
    expect(plan.map((p) => p.detail).join(' ')).not.toMatch(/^SCAN/);
  });
});

describe('10: the booking client key is the socket address nginx passes, never a client header', () => {
  beforeEach(() => { app = application(store); });
  const book = (headers: Record<string, string>) => call('/api/public/book/no-such-link', { body: {}, headers });
  test('rotating CF-Connecting-IP and X-Forwarded-For from one address still hits the limit', async () => {
    for (let i = 0; i < 10; i++) expect((await book({ 'X-Real-IP': '198.51.100.7', 'CF-Connecting-IP': `203.0.113.${i}`, 'X-Forwarded-For': `192.0.2.${i}` })).status).not.toBe(429);
    expect((await book({ 'X-Real-IP': '198.51.100.7', 'CF-Connecting-IP': '203.0.113.99', 'X-Forwarded-For': '192.0.2.99' })).status).toBe(429);
    expect((await book({ 'X-Real-IP': '198.51.100.8' })).status).not.toBe(429);
  });
  test('the repo nginx sets X-Real-IP from the socket on every proxied location', () => {
    const conf = readFileSync(resolve(import.meta.dir, '../../scripts/deploy/nginx.conf'), 'utf8');
    expect(conf.match(/proxy_pass /g)!.length).toBe(conf.match(/proxy_set_header X-Real-IP \$remote_addr;/g)!.length);
  });
});

describe('11: the app shell has a Content-Security-Policy', () => {
  test('index.html, at / and at any app path, carries script-src \'self\' and no unsafe-eval', async () => {
    const webRoot = mkdtempSync(join(tmpdir(), 'btd-c40-web-'));
    writeFileSync(join(webRoot, 'index.html'), '<!doctype html><div id="app"></div>');
    app = application(store, { webRoot });
    for (const path of ['/', '/index.html', '/workspace']) {
      const csp = (await call(path)).headers.get('content-security-policy') ?? '';
      expect(csp).toContain("script-src 'self'");
      expect(csp).toContain("object-src 'none'");
      expect(csp).toContain("frame-ancestors 'self'");
      expect(csp).not.toContain('unsafe-eval');
    }
  });
});

describe('12: who may revoke or rescope', () => {
  let web: string;
  const token = async (scopes: string[], by = web) => (await (await call('/api/v1/btd/tokens/create', { token: by, body: { name: 'Synthetic agent', scopes, expiresInDays: 30 } })).json()) as { id: string; token: string };
  beforeEach(async () => { app = application(store); web = ((await (await login('synthetic-password')).json()) as any).token; });
  test('a token cannot revoke a browser session; a session can revoke anything', async () => {
    const agent = await token(['settings:read', 'settings:write']);
    const session = (await (await call('/api/v1/btd/tokens', { token: web })).json() as any[]).find((t) => t.kind === 'session').id;
    expect((await call('/api/v1/btd/tokens/revoke', { token: agent.token, body: { id: session } })).status).toBe(403);
    expect((await call('/api/v1/auth/profile'.replace('/v1', ''), { token: web })).status).toBe(200);
    expect((await call('/api/v1/btd/tokens/revoke', { token: web, body: { id: agent.id } })).status).toBe(200);
  });
  test('a token revokes or rescopes only tokens whose scopes it holds itself', async () => {
    const agent = await token(['settings:read', 'settings:write', 'tasks:read']);
    const wider = await token(['tasks:read', 'mail:send']), narrower = await token(['tasks:read']);
    expect((await call('/api/v1/btd/tokens/revoke', { token: agent.token, body: { id: wider.id } })).status).toBe(403);
    expect((await call('/api/v1/btd/tokens/update', { token: agent.token, body: { id: wider.id, scopes: ['tasks:read'] } })).status).toBe(403);
    expect((await call('/api/v1/btd/tokens/update', { token: agent.token, body: { id: narrower.id, name: 'Renamed' } })).status).toBe(200);
    expect((await call('/api/v1/btd/tokens/revoke', { token: agent.token, body: { id: narrower.id } })).status).toBe(200);
  });
});

describe('14: sign-in backs off per account', () => {
  beforeEach(() => { app = application(store); });
  test('after 5 wrong passwords the next try waits 1 s, then 2 s; a success resets it', async () => {
    for (let i = 0; i < 5; i++) expect((await login('wrong-password')).status).toBe(401);
    const locked = await login('synthetic-password');
    expect([locked.status, ((await locked.json()) as any).error]).toEqual([429, 'Too many sign-in attempts. Try again in 1 s']);
    later(1000);
    expect((await login('wrong-password')).status).toBe(401);
    expect((await login('synthetic-password')).status).toBe(429);
    later(2000);
    expect((await login('synthetic-password')).status).toBe(200);
    expect((await login('wrong-password')).status).toBe(401);
    expect((await login('synthetic-password')).status).toBe(200);
  });
  test('an unknown name backs off the same way, so the answers do not tell names apart', async () => {
    const other = (password: string) => call('/api/auth/login', { body: { username: 'synthetic-nobody', password } });
    for (let i = 0; i < 5; i++) expect((await other('x')).status).toBe(401);
    expect((await other('x')).status).toBe(429);
    expect((await login('synthetic-password')).status).toBe(200);
  });
});

describe('speed: dayIn and gzip', () => {
  test('dayIn and wallClock build one formatter per zone, not one per call', () => {
    dayIn(0, 'Asia/Tokyo'); wallClock('2026-12-08', 60, 'Asia/Tokyo');
    const made = spyOn(Intl, 'DateTimeFormat');
    for (let i = 0; i < 50; i++) { dayIn(i * 3_600_000, 'Asia/Tokyo'); wallClock('2026-12-08', i, 'Asia/Tokyo'); }
    expect(made).toHaveBeenCalledTimes(0);
    made.mockRestore();
    expect([dayIn(Date.parse('2026-12-08T15:30:00Z'), 'Asia/Tokyo'), dayIn(Date.parse('2026-12-08T15:30:00Z'), 'America/New_York')]).toEqual(['2026-12-09', '2026-12-08']);
  });
  test('JSON over 1 KB is gzipped when the client accepts it; small answers and other clients get plain JSON', async () => {
    app = application(store);
    store.mint(1, 'sk-all');
    const big = await call('/api/v1/btd/tokens/scopes', { token: 'sk-all', headers: { 'Accept-Encoding': 'gzip, br' } });
    expect([big.headers.get('content-encoding'), big.headers.get('vary'), big.headers.get('content-type')]).toEqual(['gzip', 'Accept-Encoding', 'application/json;charset=utf-8']);
    const plain = await call('/api/v1/btd/tokens/scopes', { token: 'sk-all' });
    expect(plain.headers.get('content-encoding')).toBeNull();
    expect(JSON.parse(gunzipSync(Buffer.from(await big.arrayBuffer())).toString())).toEqual(await plain.json());
    expect((await call('/api/auth/status', { headers: { 'Accept-Encoding': 'gzip' } })).headers.get('content-encoding')).toBeNull();
  });
});

describe('docs', () => {
  test('docs/MCP.md names every MCP tool', async () => {
    app = application(store);
    store.mint(1, 'sk-all');
    const doc = readFileSync(resolve(import.meta.dir, '../../docs/MCP.md'), 'utf8');
    const tools = ((await (await call('/api/v1/mcp/tools', { token: 'sk-all' })).json()) as { tools: { name: string }[] }).tools.map((t) => t.name);
    expect(tools.filter((name) => !doc.includes('`' + name + '`'))).toEqual([]);
  });
});
