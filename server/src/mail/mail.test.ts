// Card 17: mail from pigeon (same owner) inside btd. Fake Google and fake Gmail only; a guard fails any fetch off loopback.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { providerContract } from '../../../shared/lib/mailProviderContract';
import { classify } from '../../../shared/lib/classify';
import { InboxResponseSchema, ThreadResponseSchema } from '../../../shared/lib/mail';
import { TaskDatabase } from '../store';
import { application } from '../app';
import { GMAIL_SCOPE, GoogleCalendar } from '../google';
import { loadSecretKey, open, parseSecretKey, seal } from '../secretBox';
import { EXCLUDED_TABLES } from '../exportData';
import { startFakeGmail, type FakeGmail } from './fakeGmail';
import { HELD_BACK } from './fixtures';
import { GmailProvider, mapMessage } from './gmailProvider';
import { fakeGmailSource, googleMailSource, MAIL_SYNC_MS, MAIL_WINDOW_DAYS, MailService } from './mail';

const realFetch = globalThis.fetch;
const offLoopback: string[] = [];
const guarded = ((input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (url.hostname !== '127.0.0.1') { offLoopback.push(url.href); return Promise.reject(new Error(`blocked non loopback fetch: ${url.href}`)); }
  return realFetch(input, init);
}) as typeof fetch;
let fake: FakeGmail;
beforeAll(() => { globalThis.fetch = guarded; });
afterAll(() => { globalThis.fetch = realFetch; expect(offLoopback).toEqual([]); });
// A fresh mailbox per test, so mail one test adds does not leak into the next.
beforeEach(() => { fake = startFakeGmail(); });
afterEach(() => fake.stop());

const config = { clientId: 'synthetic-client', clientSecret: 'synthetic-secret', redirectUri: 'http://127.0.0.1/api/google/callback' };
const REFRESH = 'synthetic-refresh-token';
let granted = '';
/** Fake Google: OAuth and Calendar in process; everything else (fake Gmail) goes through the loopback guard. */
const fakeGoogle = (async (input: string, init?: RequestInit) => {
  const url = String(input);
  if (url.startsWith('https://oauth2.googleapis.com/token')) {
    const body = new URLSearchParams(String(init?.body));
    if (body.get('grant_type') === 'refresh_token' && body.get('refresh_token') !== REFRESH) return Response.json({ error: 'invalid_grant' }, { status: 400 });
    return Response.json({ access_token: fake.tokenFor('home'), expires_in: 3600, ...(body.get('code') ? { refresh_token: REFRESH, scope: granted } : {}) });
  }
  if (url.startsWith('https://oauth2.googleapis.com/revoke')) return new Response(null, { status: 200 });
  if (url.includes('/calendarList')) return Response.json({ items: [{ id: 'me@home.example', summary: 'Synthetic', primary: true, accessRole: 'owner' }] });
  if (url.includes('/calendar/v3/') || url.startsWith('https://tasks.googleapis.com/')) return Response.json({ items: [] });
  return guarded(input, init);
}) as typeof fetch;

let now: Date, store: TaskDatabase, google: GoogleCalendar, mail: MailService, app: ReturnType<typeof application>, key: Buffer;
const call = async (path: string, token = 'sk-all', body?: unknown) => {
  const r = await app(new Request(`http://127.0.0.1${path}`, { method: body === undefined ? 'GET' : 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }));
  return { status: r.status, body: await r.json() as any };
};
const rpc = async (token: string, method: string, params?: unknown) => (await call('/api/mcp', token, { jsonrpc: '2.0', id: 1, method, ...(params ? { params } : {}) })).body;
const tool = async (name: string, args: Record<string, unknown>, token = 'sk-all') => (await rpc(token, 'tools/call', { name, arguments: args })).result;
const build = (k = key) => {
  google = new GoogleCalendar(store, config, fakeGoogle, null, k);
  mail = new MailService(store, googleMailSource(google, { baseUrl: fake.url }));
  app = application(store, { google, mail });
};
/** Connects Google with Gmail through the real consent and callback routes. */
const connectGmail = async () => {
  granted = ['https://www.googleapis.com/auth/calendar', 'https://www.googleapis.com/auth/tasks', GMAIL_SCOPE].join(' ');
  const { body } = await call('/api/v1/google/connect', 'sk-all', { gmail: true });
  const state = new URL(body.url).searchParams.get('state');
  await app(new Request(`http://127.0.0.1/api/google/callback?state=${state}&code=synthetic-code`));
};
const ids = (rows: { id: string }[]) => rows.map((r) => r.id).sort();

beforeEach(() => {
  now = new Date('2026-12-05T10:05:00.000Z');
  store = new TaskDatabase(':memory:', () => now);
  store.db.query('INSERT INTO accounts(id,name,password) VALUES (1,?,?)').run('synthetic-owner', 'x');
  store.mint(1, 'sk-all');
  store.mint(1, 'sk-tasks', undefined, ['tasks:read', 'tasks:write']);
  store.mint(1, 'sk-mail-read', undefined, ['mail:read']);
  key = randomBytes(32);
  build();
});

describe('A: Gmail in the Google connection', () => {
  test('Connect Gmail adds gmail.readonly with incremental consent; the Calendar flow keeps its scopes', async () => {
    const calendar = new URL((await call('/api/v1/google/connect', 'sk-all', {})).body.url);
    expect(calendar.searchParams.get('scope')!.split(' ')).toEqual(['https://www.googleapis.com/auth/calendar', 'https://www.googleapis.com/auth/tasks']);
    const gmail = new URL((await call('/api/v1/google/connect', 'sk-all', { gmail: true })).body.url);
    expect(gmail.searchParams.get('scope')!.split(' ')).toContain(GMAIL_SCOPE);
    expect(gmail.searchParams.get('include_granted_scopes')).toBe('true');
    expect((await call('/api/v1/google/status')).body.gmail).toEqual({ granted: false, syncedAt: null, error: null, lastError: null, syncing: false, progress: null, retryAt: null, threads: 0, canModify: false, needsReconnect: false });
    await connectGmail();
    await call('/api/v1/mail/sync', 'sk-all', {});
    const status = (await call('/api/v1/google/status')).body;
    expect(status).toMatchObject({ connected: true, gmail: { granted: true, error: null, threads: 12, syncedAt: now.toISOString() } });
    // Gmail stays in the consent once granted.
    expect(new URL((await call('/api/v1/google/connect', 'sk-all', {})).body.url).searchParams.get('scope')).toContain(GMAIL_SCOPE);
  });
});

describe('B: secrets', () => {
  test('secret box round trip; a wrong key, a tampered box or an unknown version fails', () => {
    const box = seal(key, 'refresh-synthetic');
    expect(box).toMatch(/^v1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]+$/);
    expect(box).not.toBe(seal(key, 'refresh-synthetic'));
    expect(open(key, box)).toBe('refresh-synthetic');
    expect(() => open(randomBytes(32), box)).toThrow();
    expect(() => open(key, box.replace(/^v1/, 'v9'))).toThrow(/version/);
  });

  test('the key comes from BTD_SECRET_KEY (base64 or hex), else a 0600 secret.key next to the database', () => {
    const raw = randomBytes(32);
    expect(parseSecretKey(raw.toString('base64'))).toEqual(raw);
    expect(parseSecretKey(raw.toString('hex'))).toEqual(raw);
    expect(() => parseSecretKey(randomBytes(16).toString('base64'))).toThrow(/32 bytes/);
    const dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'btd-key-')), logs: string[] = [];
    const made = loadSecretKey(join(dir, 'server.sqlite'), {}, (m) => logs.push(m));
    expect(statSync(join(dir, 'secret.key')).mode & 0o777).toBe(0o600);
    expect(loadSecretKey(join(dir, 'server.sqlite'), {}, (m) => logs.push(m))).toEqual(made);
    expect(logs).toHaveLength(1);
    expect(logs.join()).not.toContain(made.toString('base64'));
    expect(logs.join()).not.toContain(readFileSync(join(dir, 'secret.key'), 'utf8').trim());
    expect(loadSecretKey(join(dir, 'server.sqlite'), { BTD_SECRET_KEY: raw.toString('hex') })).toEqual(raw);
  });

  test('the refresh token is stored sealed; a plain one is sealed on start and still refreshes', async () => {
    await connectGmail();
    const stored = () => (store.db.query("SELECT value FROM settings WHERE key='google'").get() as { value: string }).value;
    expect(JSON.parse(stored()).refreshToken).toMatch(/^v1\./);
    expect(stored()).not.toContain(REFRESH);
    store.db.query("UPDATE settings SET value=json_set(value,'$.refreshToken',?) WHERE key='google'").run(REFRESH);
    build();
    expect(JSON.parse(stored()).refreshToken).toMatch(/^v1\./);
    expect(open(key, JSON.parse(stored()).refreshToken)).toBe(REFRESH);
    expect((await call('/api/v1/mail/sync', 'sk-all', {})).body).toMatchObject({ connected: true, threads: 12, error: null });
  });

  test('a wrong key fails closed: the connection shows an error and nothing crashes', async () => {
    await connectGmail();
    build(randomBytes(32));
    await mail.tick();
    expect((await call('/api/v1/mail/status')).body.error).toBeTruthy();
    expect((await call('/api/v1/google/status')).body.error).toContain('Connect again');
    expect((await call('/api/v1/mail/inbox')).status).toBe(200);
  });
});

describe('C and D: store and sync', () => {
  test('first sync pulls the inbox and classifies it; history adds new mail; an expired history id falls back to a full sync', async () => {
    await connectGmail();
    expect(await mail.sync(1)).toMatchObject({ mode: 'full' });
    const box = InboxResponseSchema.parse((await call('/api/v1/mail/inbox')).body);
    expect(ids(box.people)).toEqual(['t-m2', 't-m3', 't-m5']);
    expect(ids(box.newsletters)).toEqual(['t-h1', 't-h2', 't-h3', 't-n1', 't-n2', 't-n3']);
    expect(ids(box.notifications)).toEqual(['t-u1', 't-u2', 't-u4']);
    expect(box.pinned).toEqual([]);
    expect(box.people.find((r) => r.id === 't-m3')).toMatchObject({ accountId: 'me@home.example', from: { email: 'theo@lindqvist.example' }, count: 2, unread: true, pinned: false, kind: 'people', labels: [] });
    fake.addMessage('home', HELD_BACK);
    expect(await mail.sync(1)).toEqual({ mode: 'incremental', threads: ['t-m3'] });
    expect((await call('/api/v1/mail/thread?id=t-m3')).body.messages).toHaveLength(3);
    store.db.query('UPDATE mail_sync SET cursor=? WHERE account=1').run('5');
    expect(await mail.sync(1)).toMatchObject({ mode: 'full' });
    expect((await call('/api/v1/mail/status')).body).toMatchObject({ connected: true, email: 'me@home.example', threads: 12, error: null });
  });

  test(`the first sync keeps only the last ${MAIL_WINDOW_DAYS} days; the timer runs every 5 minutes`, async () => {
    expect(MAIL_SYNC_MS).toBe(5 * 60 * 1000);
    await connectGmail();
    now = new Date('2027-02-01T00:00:00.000Z');
    await mail.tick();
    expect(mail.status(1)).toMatchObject({ threads: 0, error: null });
  });

  test('bodies are plain text: HTML becomes text, scripts and remote images are dropped', async () => {
    const b64 = (s: string) => Buffer.from(s).toString('base64url');
    const html = '<p>Hello <b>there</b></p><script>alert(1)</script><img src="https://tracker.example/p.gif">&amp; bye';
    const m = mapMessage({ id: 'x', threadId: 'tx', labelIds: ['INBOX'], snippet: 's', historyId: '1', internalDate: '1764928800000', sizeEstimate: 1,
      payload: { partId: '', mimeType: 'text/html', filename: '', headers: [{ name: 'From', value: 'A <a@synthetic.example>' }], body: { size: 1, data: b64(html) } } });
    expect(m.bodyText).toBe('Hello there\n& bye');
    expect(JSON.stringify(m)).not.toMatch(/tracker|script|<p>/);
    await connectGmail();
    await mail.sync(1);
    const thread = ThreadResponseSchema.parse((await call('/api/v1/mail/thread?id=t-n3')).body);
    expect(thread.messages[0]!.bodyText).toBe('A 70 percent rye that forgives a cold kitchen.');
    expect(JSON.stringify(thread)).not.toContain('<p>');
    expect(JSON.stringify(store.db.query('SELECT * FROM mail_messages').all())).not.toContain('<p>');
  });
});

describe('E: REST routes', () => {
  beforeEach(async () => { await connectGmail(); await mail.sync(1); });

  test('done, undone, the done list, pin and search', async () => {
    expect((await call('/api/v1/mail/done', 'sk-all', { id: 't-m2' })).status).toBe(200);
    expect(ids((await call('/api/v1/mail/inbox')).body.people)).toEqual(['t-m3', 't-m5']);
    expect((await call('/api/v1/mail/done')).body.map((r: { id: string }) => r.id)).toEqual(['t-m2']);
    await call('/api/v1/mail/undone', 'sk-all', { id: 't-m2' });
    expect(ids((await call('/api/v1/mail/inbox')).body.people)).toEqual(['t-m2', 't-m3', 't-m5']);
    expect((await call('/api/v1/mail/done', 'sk-all', { id: 't-none' })).status).toBe(404);
    // A done thread comes back when someone writes again.
    await call('/api/v1/mail/done', 'sk-all', { id: 't-m3' });
    fake.addMessage('home', { ...HELD_BACK, id: 'm8' });
    await mail.sync(1);
    expect(ids((await call('/api/v1/mail/inbox')).body.people)).toContain('t-m3');

    await call('/api/v1/mail/pin', 'sk-all', { email: 'Theo@Lindqvist.example', pinned: true });
    const box = (await call('/api/v1/mail/inbox')).body;
    expect(box.pinned.map((r: any) => [r.id, r.pinned])).toEqual([['t-m3', true]]);
    await call('/api/v1/mail/pin', 'sk-all', { email: 'theo@lindqvist.example', pinned: false });
    expect((await call('/api/v1/mail/inbox')).body.pinned).toEqual([]);

    const found = async (q: string) => { const b = (await call(`/api/v1/mail/inbox?q=${q}`)).body; return ids([...b.pinned, ...b.people, ...b.newsletters, ...b.notifications]); };
    expect(await found('rye')).toEqual(['t-n3']);
    expect(await found('ledger')).toEqual(['t-u1']);
    expect(await found('sunrise')).toEqual(['t-m2']);
  });

  test('changes since a cursor', async () => {
    const all = (await call('/api/v1/mail/changes?since=0')).body;
    expect(all.changed).toHaveLength(12);
    await call('/api/v1/mail/done', 'sk-all', { id: 't-m2' });
    const next = (await call(`/api/v1/mail/changes?since=${all.cursor}`)).body;
    expect(next).toEqual({ changed: ['t-m2'], removed: [], cursor: expect.any(String) });
    expect((await call(`/api/v1/mail/changes?since=${next.cursor}`)).body.changed).toEqual([]);
  });
});

describe('F: scopes', () => {
  test('mail:read for reads, mail:write for changes; browser sessions get both, named tokens keep theirs', async () => {
    await connectGmail(); await mail.sync(1);
    for (const path of ['/api/v1/mail/status', '/api/v1/mail/inbox', '/api/v1/mail/thread?id=t-m2', '/api/v1/mail/done', '/api/v1/mail/changes?since=0']) {
      expect((await call(path, 'sk-tasks')).status).toBe(403);
      expect((await call(path, 'sk-mail-read')).status).toBe(200);
    }
    for (const [path, body] of [['/api/v1/mail/done', { id: 't-m2' }], ['/api/v1/mail/undone', { id: 't-m2' }], ['/api/v1/mail/pin', { email: 'a@b.example', pinned: true }], ['/api/v1/mail/sync', {}]] as const) {
      expect((await call(path, 'sk-mail-read', body)).status).toBe(403);
      expect((await call(path, 'sk-tasks', body)).status).toBe(403);
    }
    const session = store.createToken(1, ['tasks:read']).token;
    expect((await call('/api/v1/mail/inbox', session)).status).toBe(403);
    store.mint(1, 'sk-session', undefined, ['tasks:read'], { kind: 'session' });
    expect((await call('/api/v1/mail/inbox', 'sk-session')).status).toBe(200);
    const scopes = (await call('/api/v1/btd/tokens/scopes')).body.map((s: { name: string }) => s.name);
    expect(scopes).toEqual(expect.arrayContaining(['mail:read', 'mail:write']));
    const exported = await app(new Request('http://127.0.0.1/api/v1/export', { headers: { Authorization: 'Bearer sk-session' } }));
    expect(exported.status).toBe(200);
  });
});

describe('G: MCP mail tools and search', () => {
  beforeEach(async () => { await connectGmail(); await mail.sync(1); });

  test('list, get and search mail with mail:read; absent without it', async () => {
    const names = (r: any) => r.result.tools.map((t: { name: string }) => t.name);
    expect(names(await rpc('sk-tasks', 'tools/list'))).not.toContain('list_mail_threads');
    expect(names(await rpc('sk-mail-read', 'tools/list'))).toEqual(expect.arrayContaining(['list_mail_threads', 'get_mail_thread', 'search_mail']));
    const listed = (await rpc('sk-mail-read', 'tools/list')).result.tools.find((t: any) => t.name === 'get_mail_thread');
    expect(listed.annotations.readOnlyHint).toBe(true);
    expect((await tool('list_mail_threads', { section: 'newsletters' }, 'sk-mail-read')).structuredContent.threads.map((t: any) => t.id).sort()).toEqual(['t-h1', 't-h2', 't-h3', 't-n1', 't-n2', 't-n3']);
    expect((await tool('list_mail_threads', { limit: 2 }, 'sk-mail-read')).structuredContent.threads).toHaveLength(2);
    expect((await tool('get_mail_thread', { id: 't-m3' }, 'sk-mail-read')).structuredContent.messages).toHaveLength(2);
    expect((await tool('search_mail', { q: 'rye' }, 'sk-mail-read')).structuredContent.threads.map((t: any) => t.id)).toEqual(['t-n3']);
    expect((await tool('get_mail_thread', { id: 't-m3' }, 'sk-tasks')).isError).toBe(true);
  });

  test('the search route and tool gain kind mail behind mail:read', async () => {
    const results = (token: string) => call('/api/v1/search?q=rye', token).then((r) => r.body.results.map((x: any) => [x.kind, x.ref]));
    expect(await results('sk-all')).toEqual([['mail', 't-n3']]);
    expect(await results('sk-tasks')).toEqual([]);
    expect((await tool('search', { q: 'rye' }, 'sk-mail-read')).structuredContent.results.map((x: any) => x.kind)).toEqual(['mail']);
  });
});

describe('I and J: data summary, Export, no token anywhere, local demo', () => {
  test('summary counts mail once Gmail is connected; Export leaves mail and tokens out', async () => {
    expect((await call('/api/v1/data/summary')).body.kinds.map((k: any) => k.kind)).not.toContain('mail_threads');
    await connectGmail(); await mail.sync(1);
    const kinds = (await call('/api/v1/data/summary')).body.kinds;
    expect(kinds.find((k: any) => k.kind === 'mail_threads')).toEqual({ kind: 'mail_threads', label: 'Mail threads (copy of Gmail)', count: 12, newest: expect.any(String), api: true, mcp: true });
    expect(kinds.find((k: any) => k.kind === 'mail_messages')).toMatchObject({ label: 'Mail messages (copy of Gmail)', count: 13, api: true, mcp: true });
    for (const table of ['mail_accounts', 'mail_threads', 'mail_messages', 'mail_sync', 'mail_state', 'mail_pinned', 'mail_changes']) expect(EXCLUDED_TABLES[table]).toContain('Gmail');
    const zip = await (await app(new Request('http://127.0.0.1/api/v1/export', { headers: { Authorization: 'Bearer sk-all' } }))).text();
    const sealed = JSON.parse((store.db.query("SELECT value FROM settings WHERE key='google'").get() as { value: string }).value).refreshToken;
    const responses = JSON.stringify([await call('/api/v1/google/status'), await call('/api/v1/mail/status'), await call('/api/v1/mail/inbox'), await call('/api/v1/data/summary')]);
    for (const secret of [REFRESH, sealed, fake.tokenFor('home')]) { expect(zip).not.toContain(secret); expect(responses).not.toContain(secret); }
    expect(zip).not.toContain('mail_threads');
  });

  test('BTD_LOCAL_DEMO: fake Gmail with the fixtures, reported as connected', async () => {
    mail = new MailService(store, fakeGmailSource(fake));
    app = application(store, { google: new GoogleCalendar(store, null, fakeGoogle, null, key), mail });
    expect((await call('/api/v1/google/status')).body.gmail.granted).toBe(true);
    expect((await call('/api/v1/mail/sync', 'sk-all', {})).body).toMatchObject({ connected: true, email: 'me@home.example', threads: 12 });
  });
});

describe('ported from pigeon', () => {
  test('classify: list header, no-reply sender and category labels', () => {
    const thread = (email: string, labelIds: string[]) => ({ id: 't', accountId: 'a', subject: 's', kind: 'people' as const, labelIds,
      messages: [{ id: 'm', threadId: 't', from: { email }, to: [], cc: [], subject: 's', snippet: '', bodyText: '', hasHtml: false, attachments: [], date: '2026-12-01T09:00:00.000Z', labelIds, unread: false }] });
    expect(classify(thread('no-reply@bank.example', []))).toBe('notification');
    expect(classify(thread('hello@fieldnotes.example', []), { listUnsubscribe: true })).toBe('newsletter');
    expect(classify(thread('sam@ortiz.example', ['C']), { categoryLabels: { C: 'notification' } })).toBe('people');
  });
});

providerContract('Gmail over fake Gmail', () => new GmailProvider({ accountId: 'home', baseUrl: fake.url, getToken: async () => fake.tokenFor('home') }));
