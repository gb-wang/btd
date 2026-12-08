// Card 49: the undo send hold as a mail setting, and the blocked senders list for Settings. Fake Gmail only.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { randomBytes } from 'node:crypto';
import { TaskDatabase, TOKEN_SCOPE_INFO, TOKEN_SCOPES } from '../store';
import { application } from '../app';
import { GMAIL_READONLY_SCOPE, GMAIL_SCOPE, GoogleCalendar } from '../google';
import { ROUTES } from '../openapi';
import { startFakeGmail, type FakeGmail } from './fakeGmail';
import { googleMailSource, MailService, SEND_UNDO_MS } from './mail';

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
beforeEach(() => { fake = startFakeGmail(); });
afterEach(() => fake.stop());

const config = { clientId: 'synthetic-client', clientSecret: 'synthetic-secret', redirectUri: 'http://127.0.0.1/api/google/callback' };
let granted = '';
const fakeGoogle = (async (input: string, init?: RequestInit) => {
  const url = String(input);
  if (url.startsWith('https://oauth2.googleapis.com/token')) {
    const body = new URLSearchParams(String(init?.body));
    return Response.json({ access_token: fake.tokenFor('home'), expires_in: 3600, ...(body.get('code') ? { refresh_token: 'synthetic-refresh', scope: granted } : {}) });
  }
  if (url.includes('/calendarList')) return Response.json({ items: [{ id: 'me@home.example', summary: 'Synthetic', primary: true, accessRole: 'owner' }] });
  if (url.includes('/calendar/v3/') || url.startsWith('https://tasks.googleapis.com/')) return Response.json({ items: [] });
  return guarded(input, init);
}) as typeof fetch;

let now: Date, store: TaskDatabase, google: GoogleCalendar, mail: MailService, app: ReturnType<typeof application>;
const key = randomBytes(32);
const call = async (path: string, token = 'sk-all', body?: unknown, method = body === undefined ? 'GET' : 'POST') => {
  const r = await app(new Request(`http://127.0.0.1${path}`, { method,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }));
  return { status: r.status, body: await r.json() as any };
};
const rpc = async (token: string, method: string, params?: unknown) => (await call('/api/mcp', token, { jsonrpc: '2.0', id: 1, method, ...(params ? { params } : {}) })).body;
const tool = async (name: string, args: Record<string, unknown>, token = 'sk-all') => (await rpc(token, 'tools/call', { name, arguments: args })).result;
/** A server start: a new GoogleCalendar and MailService over the same database, as after a restart. */
const build = () => {
  google = new GoogleCalendar(store, config, fakeGoogle, null, key);
  mail = new MailService(store, googleMailSource(google, { baseUrl: fake.url }));
  app = application(store, { google, mail });
};
const connect = async (gmailScope = GMAIL_SCOPE) => {
  granted = ['https://www.googleapis.com/auth/calendar', 'https://www.googleapis.com/auth/tasks', gmailScope].join(' ');
  const { body } = await call('/api/v1/google/connect', 'sk-all', { gmail: true });
  await app(new Request(`http://127.0.0.1/api/google/callback?state=${new URL(body.url).searchParams.get('state')}&code=synthetic-code`));
  await mail.sync(1);
};
const later = (ms: number) => { now = new Date(now.valueOf() + ms); };
const inboxIds = async () => { const b = (await call('/api/v1/mail/inbox')).body; return [...b.pinned, ...b.people, ...b.newsletters, ...b.notifications].map((r: any) => r.id).sort(); };
const folder = async (name: string) => (await call(`/api/v1/mail/folder?name=${name}`)).body;
const header = (raw: string, name: string) => raw.split('\r\n\r\n')[0]!.split('\r\n').find((l) => l.toLowerCase().startsWith(name.toLowerCase() + ':'))?.slice(name.length + 1).trim();

beforeEach(() => {
  now = new Date('2026-12-05T10:05:00.000Z');
  store = new TaskDatabase(':memory:', () => now);
  store.db.query('INSERT INTO accounts(id,name,password) VALUES (1,?,?)').run('synthetic-owner', 'x');
  store.mint(1, 'sk-all');
  store.mint(1, 'sk-mail-read', undefined, ['mail:read']);
  store.mint(1, 'sk-mail-rw', undefined, ['mail:read', 'mail:write']);
  store.mint(1, 'sk-tasks', undefined, ['tasks:read']);
  build();
});

const put = (body: unknown, token = 'sk-all') => call('/api/v1/mail/settings', token, body, 'PUT');
const blocked = async (token = 'sk-all') => (await call('/api/v1/mail/senders?status=blocked', token));

describe('Card 49: undoSendSeconds', () => {
  beforeEach(() => connect());

  test('defaults to 10 and old bodies without it still work and keep it', async () => {
    expect((await call('/api/v1/mail/settings')).body).toEqual({ gatekeeper: true, waitingDays: 3, undoSendSeconds: 10 });
    expect((await put({ gatekeeper: true, waitingDays: 3, undoSendSeconds: 20 })).body).toEqual({ gatekeeper: true, waitingDays: 3, undoSendSeconds: 20 });
    expect((await put({ gatekeeper: false, waitingDays: 5 })).body).toEqual({ gatekeeper: false, waitingDays: 5, undoSendSeconds: 20 });
    expect((await call('/api/v1/mail/settings')).body).toEqual({ gatekeeper: false, waitingDays: 5, undoSendSeconds: 20 });
  });

  test('only 5, 10, 20 or 30 are accepted', async () => {
    for (const v of [5, 10, 20, 30]) expect((await put({ gatekeeper: true, waitingDays: 3, undoSendSeconds: v })).status).toBe(200);
    for (const v of [0, 7, 15, 60, '10', null]) expect((await put({ gatekeeper: true, waitingDays: 3, undoSendSeconds: v })).status).toBe(400);
    expect((await call('/api/v1/mail/settings')).body.undoSendSeconds).toBe(30);
  });

  test('the send hold uses it; the default hold is SEND_UNDO_MS', async () => {
    const send = async () => (await call('/api/v1/mail/send', 'sk-all', { to: ['cy@synthetic.example'], subject: 'Hold', body: 'b' })).body;
    expect(Date.parse((await send()).sendAt) - now.valueOf()).toBe(SEND_UNDO_MS);
    await put({ gatekeeper: true, waitingDays: 3, undoSendSeconds: 20 });
    const r = await send();
    expect(Date.parse(r.sendAt) - now.valueOf()).toBe(20_000);
    later(10_000); await mail.sendDue();
    expect(fake.sent('home').map((m) => header(m.raw, 'Subject'))).toEqual(['Hold']);
    expect((await call('/api/v1/mail/outbox')).body.map((x: any) => x.id)).toEqual([r.outboxId]);
    later(10_000); await mail.sendDue();
    expect(fake.sent('home')).toHaveLength(2);
  });

  test('a mail:read key cannot change it', async () => {
    expect((await put({ gatekeeper: true, waitingDays: 3, undoSendSeconds: 5 }, 'sk-mail-read')).status).toBe(403);
  });
});

describe('Card 49: blocked senders list', () => {
  beforeEach(() => connect());

  test('lists blocked senders with name and blockedAt, also with no mail left, and drops them on unblock', async () => {
    expect((await blocked()).body).toEqual({ senders: [] });
    await call('/api/v1/mail/senders', 'sk-all', { email: 'theo@lindqvist.example', status: 'blocked' });
    later(60_000);
    await call('/api/v1/mail/senders', 'sk-all', { email: 'Ghost@Nomail.example', status: 'blocked' });
    expect((await blocked()).body).toEqual({ senders: [
      { email: 'ghost@nomail.example', name: null, blockedAt: '2026-12-05T10:06:00.000Z' },
      { email: 'theo@lindqvist.example', name: 'Theo Lindqvist', blockedAt: '2026-12-05T10:05:00.000Z' },
    ] });
    await call('/api/v1/mail/senders', 'sk-all', { email: 'ghost@nomail.example', status: 'allowed' });
    expect((await blocked()).body.senders.map((s: any) => s.email)).toEqual(['theo@lindqvist.example']);
  });

  test('needs mail:read and a known status', async () => {
    expect((await blocked('sk-mail-read')).status).toBe(200);
    expect((await blocked('sk-tasks')).status).toBe(403);
    expect((await call('/api/v1/mail/senders?status=bogus')).status).toBe(400);
  });

  test('is documented', () => {
    expect(ROUTES.some((r) => r.method === 'GET' && r.path === '/api/v1/mail/senders')).toBe(true);
  });
});
