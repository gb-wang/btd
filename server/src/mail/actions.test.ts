// Card 19: Gmail actions, drafts, undo send and send later over gmail.modify. Fake Google and fake Gmail only; a guard fails any fetch off loopback.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { randomBytes } from 'node:crypto';
import { TaskDatabase, TOKEN_SCOPE_INFO, TOKEN_SCOPES } from '../store';
import { application } from '../app';
import { GMAIL_READONLY_SCOPE, GMAIL_SCOPE, GoogleCalendar } from '../google';
import { ROUTES } from '../openapi';
import { startFakeGmail, type FakeGmail } from './fakeGmail';
import { googleMailSource, MailService, SEND_BACKOFF_MS, SEND_UNDO_MS } from './mail';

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
const call = async (path: string, token = 'sk-all', body?: unknown) => {
  const r = await app(new Request(`http://127.0.0.1${path}`, { method: body === undefined ? 'GET' : 'POST',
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

describe('A: gmail.modify and reconnect', () => {
  test('Connect Gmail asks for gmail.modify, never full Gmail access', async () => {
    const scopes = new URL((await call('/api/v1/google/connect', 'sk-all', { gmail: true })).body.url).searchParams.get('scope')!.split(' ');
    expect(GMAIL_SCOPE).toBe('https://www.googleapis.com/auth/gmail.modify');
    expect(scopes).toContain(GMAIL_SCOPE);
    expect(scopes).not.toContain('https://mail.google.com/');
    expect(scopes).not.toContain(GMAIL_READONLY_SCOPE);
    await connect();
    expect((await call('/api/v1/mail/status')).body).toMatchObject({ connected: true, canModify: true, needsReconnect: false });
    expect((await call('/api/v1/google/status')).body.gmail).toMatchObject({ granted: true, canModify: true, needsReconnect: false });
  });

  test('a gmail.readonly connection reads, needs a reconnect and refuses every change with 409', async () => {
    await connect(GMAIL_READONLY_SCOPE);
    expect((await call('/api/v1/mail/status')).body).toMatchObject({ connected: true, canModify: false, needsReconnect: true, threads: 12 });
    expect((await call('/api/v1/google/status')).body.gmail).toMatchObject({ granted: true, canModify: false, needsReconnect: true });
    expect((await call('/api/v1/mail/inbox')).status).toBe(200);
    // Reconnecting asks for gmail.modify on the same account.
    expect(new URL((await call('/api/v1/google/connect', 'sk-all', {})).body.url).searchParams.get('scope')).toContain(GMAIL_SCOPE);
    const changes: [string, unknown][] = [['archive', { id: 't-m2' }], ['unarchive', { id: 't-m2' }], ['done', { id: 't-m2' }], ['undone', { id: 't-m2' }],
      ['read', { id: 't-m2', read: true }], ['star', { id: 't-m2', starred: true }], ['labels', { id: 't-m2', add: ['Label_1'], remove: [] }],
      ['trash', { id: 't-m2' }], ['untrash', { id: 't-m2' }], ['snooze', { id: 't-m2', until: '2026-12-06T10:00:00.000Z' }], ['unsnooze', { id: 't-m2' }],
      ['drafts', { to: ['a@synthetic.example'], subject: 's', body: 'b' }], ['drafts/delete', { id: 'd1' }], ['send', { to: ['a@synthetic.example'], subject: 's', body: 'b' }]];
    for (const [path, body] of changes) {
      const r = await call(`/api/v1/mail/${path}`, 'sk-all', body);
      expect([path, r.status, r.body.error]).toEqual([path, 409, 'Reconnect Gmail to allow changes']);
    }
    expect(fake.threadLabels('home', 't-m2')).toContain('INBOX');
  });
});

describe('B: actions change Gmail, and the copy matches after a sync', () => {
  beforeEach(() => connect());

  test('archive and unarchive (done and undone do the same), read, star, labels, trash and untrash', async () => {
    let r = await call('/api/v1/mail/archive', 'sk-all', { id: 't-m2' });
    expect(r.body).toMatchObject({ id: 't-m2', starred: true, snoozedUntil: null });
    expect(r.body.labelIds).not.toContain('INBOX');
    expect(fake.threadLabels('home', 't-m2')).not.toContain('INBOX');
    expect(await inboxIds()).not.toContain('t-m2');
    expect((await folder('archive')).map((x: any) => x.id)).toEqual(['t-m2']);
    expect((await call('/api/v1/mail/unarchive', 'sk-all', { id: 't-m2' })).body.labelIds).toContain('INBOX');
    expect(fake.threadLabels('home', 't-m2')).toContain('INBOX');
    expect((await call('/api/v1/mail/done', 'sk-all', { id: 't-m3' })).body).toEqual({ ok: true, id: 't-m3' });
    expect(fake.threadLabels('home', 't-m3')).not.toContain('INBOX');
    expect((await call('/api/v1/mail/done')).body.map((x: any) => x.id)).toEqual(['t-m3']);
    await call('/api/v1/mail/undone', 'sk-all', { id: 't-m3' });
    expect(fake.threadLabels('home', 't-m3')).toContain('INBOX');

    expect((await call('/api/v1/mail/read', 'sk-all', { id: 't-m3', read: true })).body.unread).toBe(false);
    expect(fake.threadLabels('home', 't-m3')).not.toContain('UNREAD');
    expect((await call('/api/v1/mail/read', 'sk-all', { id: 't-m3', read: false })).body.unread).toBe(true);
    expect(fake.threadLabels('home', 't-m3')).toContain('UNREAD');

    expect((await call('/api/v1/mail/star', 'sk-all', { id: 't-m3', starred: true })).body.starred).toBe(true);
    expect(fake.messageLabels('home', 'm3-2')).toContain('STARRED');
    expect(fake.messageLabels('home', 'm3-1')).not.toContain('STARRED');
    expect((await folder('starred')).map((x: any) => x.id).sort()).toEqual(['t-m2', 't-m3']);
    expect((await call('/api/v1/mail/star', 'sk-all', { id: 't-m3', starred: false })).body.starred).toBe(false);

    const labels = (await call('/api/v1/mail/labels')).body.labels;
    expect(labels).toContainEqual({ id: 'Label_1', name: 'Projects', system: false, color: '#16a766' });
    expect(labels).toContainEqual({ id: 'INBOX', name: 'INBOX', system: true, color: null });
    r = await call('/api/v1/mail/labels', 'sk-all', { id: 't-m3', add: ['Label_1'], remove: [] });
    expect(r.body).toMatchObject({ labels: ['Projects'] });
    expect(r.body.labelIds).toContain('Label_1');
    expect(fake.threadLabels('home', 't-m3')).toContain('Label_1');
    expect((await call('/api/v1/mail/labels', 'sk-all', { id: 't-m3', add: [], remove: ['Label_1'] })).body.labels).toEqual([]);
    expect((await call('/api/v1/mail/labels', 'sk-all', { id: 't-m3', add: ['Label_none'], remove: [] })).status).toBe(400);
    expect((await call('/api/v1/mail/labels', 'sk-all', { id: 't-m3', add: ['SENT'], remove: [] })).status).toBe(400);

    await call('/api/v1/mail/trash', 'sk-all', { id: 't-n1' });
    expect(fake.threadLabels('home', 't-n1')).toContain('TRASH');
    expect(await inboxIds()).not.toContain('t-n1');
    expect((await folder('trash')).map((x: any) => x.id)).toEqual(['t-n1']);
    await call('/api/v1/mail/untrash', 'sk-all', { id: 't-n1' });
    expect(fake.threadLabels('home', 't-n1')).not.toContain('TRASH');
    expect(await inboxIds()).toContain('t-n1');
    expect((await call('/api/v1/mail/archive', 'sk-all', { id: 't-none' })).status).toBe(404);

    // The copy equals Gmail after a sync.
    await mail.sync(1);
    for (const id of ['t-m2', 't-m3', 't-n1']) expect((await call(`/api/v1/mail/thread?id=${id}`)).body.labelIds.sort()).toEqual(fake.threadLabels('home', id).sort());
  });

  test('history sync brings Gmail side changes: read, archived, labelled and deleted elsewhere', async () => {
    fake.modifyThread('home', 't-m3', [], ['UNREAD']);
    fake.modifyThread('home', 't-m5', [], ['INBOX']);
    fake.modifyThread('home', 't-n2', ['Label_2'], []);
    fake.deleteThread('home', 't-u1');
    expect((await mail.sync(1)).mode).toBe('incremental');
    const ids = await inboxIds();
    expect(ids).not.toContain('t-m5');
    expect(ids).not.toContain('t-u1');
    const people = (await call('/api/v1/mail/inbox')).body.people;
    expect(people.find((x: any) => x.id === 't-m3').unread).toBe(false);
    expect((await call('/api/v1/mail/thread?id=t-n2')).body.labels).toEqual(['Travel']);
    expect((await call('/api/v1/mail/thread?id=t-u1')).status).toBe(404);
    expect((await call('/api/v1/mail/changes?since=0')).body.removed).toEqual(['t-u1']);
    fake.modifyThread('home', 't-m5', ['INBOX'], []);
    await mail.sync(1);
    expect(await inboxIds()).toContain('t-m5');
  });

  test('snooze archives now and brings the thread back unread at its time, also after a restart', async () => {
    await call('/api/v1/mail/read', 'sk-all', { id: 't-m3', read: true });
    const until = '2026-12-05T14:00:00.000Z';
    expect((await call('/api/v1/mail/snooze', 'sk-all', { id: 't-m3', until: '2026-12-05T09:00:00.000Z' })).status).toBe(400);
    expect((await call('/api/v1/mail/snooze', 'sk-all', { id: 't-m3', until })).body).toMatchObject({ id: 't-m3', snoozedUntil: until });
    expect(fake.threadLabels('home', 't-m3')).not.toContain('INBOX');
    expect(await inboxIds()).not.toContain('t-m3');
    expect((await folder('snoozed')).map((x: any) => [x.id, x.snoozedUntil])).toEqual([['t-m3', until]]);
    later(60 * 60 * 1000);
    await mail.wakeSnoozed();
    expect(fake.threadLabels('home', 't-m3')).not.toContain('INBOX');
    build();
    later(3 * 60 * 60 * 1000);
    await mail.wakeSnoozed();
    expect(fake.threadLabels('home', 't-m3')).toEqual(expect.arrayContaining(['INBOX', 'UNREAD']));
    expect(fake.messageLabels('home', 'm3-2')).toContain('UNREAD');
    const back = (await call('/api/v1/mail/inbox')).body.people.find((x: any) => x.id === 't-m3');
    expect(back).toMatchObject({ unread: true, snoozedUntil: null });
    expect(await folder('snoozed')).toEqual([]);
    await call('/api/v1/mail/snooze', 'sk-all', { id: 't-m2', until });
    expect((await call('/api/v1/mail/unsnooze', 'sk-all', { id: 't-m2' })).body).toMatchObject({ snoozedUntil: null });
    expect(fake.threadLabels('home', 't-m2')).toContain('INBOX');
  });

  test('drafts create, update and delete in Gmail; a reply draft joins the thread', async () => {
    const made = (await call('/api/v1/mail/drafts', 'sk-all', { to: ['ana@synthetic.example'], cc: [], bcc: [], subject: 'Plan', body: 'First' })).body;
    expect(typeof made.id).toBe('string');
    expect(made).toMatchObject({ to: [{ email: 'ana@synthetic.example' }], subject: 'Plan', body: 'First' });
    expect(fake.drafts('home').map((d) => [d.id, header(d.raw, 'Subject')])).toEqual([[made.id, 'Plan']]);
    const updated = (await call('/api/v1/mail/drafts', 'sk-all', { id: made.id, to: ['ana@synthetic.example'], subject: 'Plan B', body: 'Second' })).body;
    expect(updated.id).toBe(made.id);
    expect(fake.drafts('home')).toHaveLength(1);
    expect(Buffer.from(fake.drafts('home')[0]!.raw.split('\r\n\r\n')[1]!, 'base64').toString()).toBe('Second');
    expect((await call('/api/v1/mail/drafts')).body.map((d: any) => [d.id, d.subject])).toEqual([[made.id, 'Plan B']]);
    expect((await folder('drafts')).map((x: any) => x.subject)).toEqual(['Plan B']);
    const reply = (await call('/api/v1/mail/drafts', 'sk-all', { replyTo: 'm3-2', to: ['theo@lindqvist.example'], subject: 'Saturday climbing? 10:00 at the north wall', body: 'In' })).body;
    expect(reply).toMatchObject({ threadId: 't-m3', subject: 'Re: Saturday climbing? 10:00 at the north wall', replyTo: 'm3-2' });
    expect(fake.drafts('home').find((d) => d.id === reply.id)!.threadId).toBe('t-m3');
    expect((await call('/api/v1/mail/thread?id=t-m3')).body.messages).toHaveLength(2);
    expect((await call('/api/v1/mail/drafts/delete', 'sk-all', { id: made.id })).body).toEqual({ ok: true, id: made.id });
    expect(fake.drafts('home').map((d) => d.id)).toEqual([reply.id]);
    expect((await call('/api/v1/mail/drafts/delete', 'sk-all', { id: 'no-draft' })).status).toBe(404);
  });
});

describe('D: sending', () => {
  beforeEach(() => connect());

  test('a new message is RFC 2822 plain text with encoded headers, held 10 s, then sent once', async () => {
    expect(SEND_UNDO_MS).toBe(10_000);
    const r = (await call('/api/v1/mail/send', 'sk-all', { to: [{ name: 'Zoë Ålund', email: 'zoe@synthetic.example' }], cc: ['cy@synthetic.example'], bcc: ['bo@synthetic.example'], subject: 'Grüße ☕', body: 'Hallo\nZweite Zeile' })).body;
    expect(r).toEqual({ outboxId: expect.any(String), sendAt: '2026-12-05T10:05:10.000Z' });
    expect((await call('/api/v1/mail/outbox')).body.map((x: any) => [x.id, x.status, x.subject])).toEqual([[r.outboxId, 'scheduled', 'Grüße ☕']]);
    later(5_000); await mail.sendDue();
    expect(fake.sent('home')).toEqual([]);
    later(5_000); await mail.sendDue(); await mail.sendDue();
    const [sent] = fake.sent('home');
    expect(fake.sent('home')).toHaveLength(1);
    const raw = sent!.raw;
    expect(header(raw, 'From')).toBe('me@home.example');
    expect(header(raw, 'To')).toBe(`=?UTF-8?B?${Buffer.from('Zoë Ålund').toString('base64')}?= <zoe@synthetic.example>`);
    expect(header(raw, 'Cc')).toBe('cy@synthetic.example');
    expect(header(raw, 'Bcc')).toBe('bo@synthetic.example');
    expect(header(raw, 'Subject')).toBe(`=?UTF-8?B?${Buffer.from('Grüße ☕').toString('base64')}?=`);
    expect(header(raw, 'Content-Type')).toBe('text/plain; charset=UTF-8');
    expect(header(raw, 'MIME-Version')).toBe('1.0');
    expect(header(raw, 'In-Reply-To')).toBeUndefined();
    expect(Buffer.from(raw.split('\r\n\r\n')[1]!, 'base64').toString()).toBe('Hallo\r\nZweite Zeile');
    expect((await call('/api/v1/mail/outbox')).body).toEqual([]);
    expect((await folder('sent')).map((x: any) => x.subject)).toContain('Grüße ☕');
    expect((await call('/api/v1/mail/send/cancel', 'sk-all', { outboxId: r.outboxId })).status).toBe(409);
    // Headers cannot be injected.
    expect((await call('/api/v1/mail/send', 'sk-all', { to: ['a@synthetic.example\r\nBcc: x@evil.example'], subject: 's', body: 'b' })).status).toBe(400);
    expect((await call('/api/v1/mail/send', 'sk-all', { to: [], subject: 's', body: 'b' })).status).toBe(400);
  });

  test('a reply sets threadId, In-Reply-To, References and Re: once; a draft can be sent and is removed', async () => {
    const d = (await call('/api/v1/mail/drafts', 'sk-all', { replyTo: 'm3-2', to: ['theo@lindqvist.example'], subject: 'Re: Saturday climbing? 10:00 at the north wall', body: 'In.\n\n> Booked' })).body;
    expect(d.subject).toBe('Re: Saturday climbing? 10:00 at the north wall');
    await call('/api/v1/mail/send', 'sk-all', { draftId: d.id });
    later(SEND_UNDO_MS); await mail.sendDue();
    const [sent] = fake.sent('home');
    expect(sent!.threadId).toBe('t-m3');
    expect(header(sent!.raw, 'In-Reply-To')).toBe('<m3.1@fixtures.example>');
    expect(header(sent!.raw, 'References')).toBe('<m3.1@fixtures.example>');
    expect(header(sent!.raw, 'Subject')).toBe('Re: Saturday climbing? 10:00 at the north wall');
    expect(fake.drafts('home')).toEqual([]);
    expect((await call('/api/v1/mail/drafts')).body).toEqual([]);
    expect((await call('/api/v1/mail/thread?id=t-m3')).body.messages).toHaveLength(3);
  });

  test('a hostile Message-ID or References on the message replied to adds no header', async () => {
    const m = fake.addMessage('home', { id: 'hx', kind: 'people', account: 'home', from: 'Hostile', email: 'h@hostile.example', subject: 'Reply to me', body: ['hi'], minutesAgo: 1 });
    m.payload.headers.find((h) => h.name === 'Message-ID')!.value = '<hx.0@hostile.example>\r\nBcc: evil@attacker.example';
    m.payload.headers.push({ name: 'References', value: '<r1@hostile.example>\nX-Injected: evil@attacker.example' });
    await mail.sync(1);
    await call('/api/v1/mail/drafts', 'sk-all', { replyTo: m.id, to: ['h@hostile.example'], body: 'ok' });
    await call('/api/v1/mail/send', 'sk-all', { replyTo: m.id, to: ['h@hostile.example'], body: 'ok' });
    later(SEND_UNDO_MS); await mail.sendDue();
    const raws = [...fake.sent('home'), ...fake.drafts('home')].map((x) => x.raw);
    expect(raws).toHaveLength(2);
    for (const raw of raws) {
      const names = raw.split('\r\n\r\n')[0]!.split('\r\n').map((l) => l.slice(0, l.indexOf(':')).toLowerCase());
      expect(names.filter((n) => n === 'bcc' || n === 'x-injected')).toEqual([]);
      expect(header(raw, 'In-Reply-To')).toBe('<hx.0@hostile.example>');
      expect(header(raw, 'References')).toBe('<r1@hostile.example> <hx.0@hostile.example>');
    }
  });

  test('undo within 10 s: Gmail never receives it', async () => {
    const { outboxId } = (await call('/api/v1/mail/send', 'sk-all', { to: ['a@synthetic.example'], subject: 'Oops', body: 'no' })).body;
    later(9_000);
    expect((await call('/api/v1/mail/send/cancel', 'sk-all', { outboxId })).body).toEqual({ ok: true, outboxId });
    later(60_000); await mail.sendDue();
    expect(fake.sent('home')).toEqual([]);
    expect((await call('/api/v1/mail/outbox')).body).toEqual([]);
  });

  test('send later fires once at its time and survives a restart; an interrupted send never repeats', async () => {
    const sendAt = '2026-12-05T13:00:00.000Z';
    expect((await call('/api/v1/mail/send', 'sk-all', { to: ['a@synthetic.example'], subject: 'Later', body: 'x', sendAt: '2026-12-05T09:00:00.000Z' })).status).toBe(400);
    const { outboxId } = (await call('/api/v1/mail/send', 'sk-all', { to: ['a@synthetic.example'], subject: 'Later', body: 'x', sendAt })).body;
    expect((await folder('scheduled')).map((x: any) => [x.id, x.sendAt])).toEqual([[outboxId, sendAt]]);
    later(60 * 60 * 1000); await mail.sendDue();
    expect(fake.sent('home')).toEqual([]);
    build();
    later(3 * 60 * 60 * 1000);
    await Promise.all([mail.sendDue(), mail.sendDue()]);
    await mail.sendDue();
    expect(fake.sent('home').map((s) => header(s.raw, 'Subject'))).toEqual(['Later']);
    // A send cut off mid call (status sending at start) is never sent again.
    const second = (await call('/api/v1/mail/send', 'sk-all', { to: ['a@synthetic.example'], subject: 'Cut', body: 'x' })).body.outboxId;
    store.db.query("UPDATE mail_outbox SET status='sending' WHERE id=?").run(second);
    build();
    later(60_000); await mail.sendDue();
    expect(fake.sent('home')).toHaveLength(1);
    expect((await call('/api/v1/mail/outbox')).body).toMatchObject([{ id: second, status: 'failed', error: expect.stringContaining('Sent') }]);
  });

  test('a Gmail error keeps the item with its error; at most 3 tries', async () => {
    fake.failSends(5);
    const { outboxId } = (await call('/api/v1/mail/send', 'sk-all', { to: ['a@synthetic.example'], subject: 'Flaky', body: 'x' })).body;
    // Card 39: retries back off (30 s, then 60 s).
    for (let i = 0; i < 5; i++) { later(SEND_UNDO_MS + 4 * SEND_BACKOFF_MS); await mail.sendDue(); }
    expect(fake.sendAttempts('home')).toBe(3);
    expect((await call('/api/v1/mail/outbox')).body).toMatchObject([{ id: outboxId, status: 'failed', attempts: 3, error: 'Gmail returned 500' }]);
    expect(fake.sent('home')).toEqual([]);
  });
});

describe('G: the local demo clock', () => {
  test('demo/advance moves the clock and runs the outbox and snooze timers; without the demo it is not served', async () => {
    await connect();
    expect((await call('/api/v1/mail/demo/advance', 'sk-all', { minutes: 5 })).status).toBe(404);
    app = application(store, { google, mail, demoClock: (ms) => later(ms) });
    await call('/api/v1/mail/snooze', 'sk-all', { id: 't-m2', until: '2026-12-05T11:00:00.000Z' });
    await call('/api/v1/mail/send', 'sk-all', { to: ['a@synthetic.example'], subject: 'Demo', body: 'x' });
    expect((await call('/api/v1/mail/demo/advance', 'sk-all', { minutes: 60 })).body).toEqual({ now: '2026-12-05T11:05:00.000Z' });
    expect(fake.sent('home')).toHaveLength(1);
    expect(fake.threadLabels('home', 't-m2')).toContain('INBOX');
  });
});

describe('scopes and MCP', () => {
  beforeEach(() => connect());

  test('mail:send is new, refused without it; mail:write covers changes; browser sessions hold mail:send', async () => {
    expect(TOKEN_SCOPES).toContain('mail:send');
    expect(TOKEN_SCOPE_INFO['mail:send']).toBe('Send email as you from your Gmail. Not given to agents by default.');
    expect(ROUTES.filter((r) => /^\/api\/v1\/mail\/send(\/|$)/.test(r.path)).map((r) => r.scope)).toEqual(['mail:send', 'mail:send']);
    const message = { to: ['a@synthetic.example'], subject: 's', body: 'b' };
    for (const token of ['sk-mail-rw', 'sk-mail-read', 'sk-tasks']) {
      expect((await call('/api/v1/mail/send', token, message)).status).toBe(403);
      expect((await call('/api/v1/mail/send/cancel', token, { outboxId: 'x' })).status).toBe(403);
    }
    for (const [path, body] of [['archive', { id: 't-m2' }], ['read', { id: 't-m2', read: true }], ['star', { id: 't-m2', starred: true }], ['labels', { id: 't-m2', add: [], remove: [] }],
      ['trash', { id: 't-m2' }], ['snooze', { id: 't-m2', until: '2026-12-06T00:00:00.000Z' }], ['drafts', message]] as const) {
      expect((await call(`/api/v1/mail/${path}`, 'sk-mail-read', body)).status).toBe(403);
    }
    expect((await call('/api/v1/mail/archive', 'sk-mail-rw', { id: 't-m2' })).status).toBe(200);
    expect((await call('/api/v1/mail/drafts', 'sk-mail-rw', message)).status).toBe(200);
    store.mint(1, 'sk-session', undefined, ['tasks:read'], { kind: 'session' });
    expect((await call('/api/v1/mail/send', 'sk-session', message)).status).toBe(200);
  });

  test('MCP: change and draft tools with mail:write, never a send tool', async () => {
    const names = async (token: string) => (await rpc(token, 'tools/list')).result.tools.map((t: { name: string }) => t.name);
    const added = ['archive_mail', 'mark_mail_read', 'star_mail', 'label_mail', 'snooze_mail', 'create_mail_draft'];
    const all = await names('sk-all');
    expect(all).toEqual(expect.arrayContaining(added));
    expect(all.filter((n: string) => /(^|_)send(_|$)/i.test(n))).toEqual([]);
    expect(await names('sk-mail-read')).not.toEqual(expect.arrayContaining(['archive_mail']));
    for (const name of added) expect((await tool(name, { id: 't-m2' }, 'sk-mail-read')).isError).toBe(true);
    expect(fake.threadLabels('home', 't-m2')).toContain('INBOX');

    expect((await tool('archive_mail', { id: 't-m2' }, 'sk-mail-rw')).structuredContent).toMatchObject({ id: 't-m2' });
    expect(fake.threadLabels('home', 't-m2')).not.toContain('INBOX');
    expect((await tool('list_mail_threads', { section: 'archive' }, 'sk-mail-rw')).structuredContent.threads.map((t: any) => t.id)).toEqual(['t-m2']);
    await tool('archive_mail', { id: 't-m2', archived: false }, 'sk-mail-rw');
    await tool('mark_mail_read', { id: 't-m3' }, 'sk-mail-rw');
    expect(fake.threadLabels('home', 't-m3')).not.toContain('UNREAD');
    await tool('star_mail', { id: 't-m5' }, 'sk-mail-rw');
    expect((await tool('list_mail_threads', { section: 'starred' }, 'sk-mail-rw')).structuredContent.threads.map((t: any) => t.id)).toContain('t-m5');
    await tool('label_mail', { id: 't-m5', add: ['Projects'] }, 'sk-mail-rw');
    expect(fake.threadLabels('home', 't-m5')).toContain('Label_1');
    await tool('snooze_mail', { id: 't-m5', until: '2026-12-06T09:00:00.000Z' }, 'sk-mail-rw');
    expect((await tool('list_mail_threads', { section: 'snoozed' }, 'sk-mail-rw')).structuredContent.threads.map((t: any) => t.id)).toEqual(['t-m5']);
    const draft = (await tool('create_mail_draft', { replyTo: 'm3-2', to: ['theo@lindqvist.example'], body: 'Count me in' }, 'sk-mail-rw')).structuredContent;
    expect(draft).toMatchObject({ threadId: 't-m3', subject: 'Re: Saturday climbing? 10:00 at the north wall' });
    expect(fake.drafts('home')).toHaveLength(1);
    expect((await tool('list_mail_threads', { section: 'drafts' }, 'sk-mail-rw')).structuredContent.threads.map((t: any) => t.id)).toEqual(['t-m3']);
    expect(fake.sent('home')).toEqual([]);
  });
});
