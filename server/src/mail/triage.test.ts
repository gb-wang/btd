// Card 28: triage (set aside, gatekeeper, waiting and reminders, deadlines, bulk, summary) and run 9's fixes. GOAL run 10 checks 2 and 3.
// Fake Gmail, synthetic fixtures and a fake clock only.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { TaskDatabase } from '../store';
import { application } from '../app';
import { GoogleCalendar } from '../google';
import { startFakeGmail, type FakeGmail } from './fakeGmail';
import { fakeGmailSource, MailService } from './mail';
import { attachmentsOf } from './attachments';
import { buildMime, fileParams, parseMime } from './mime';
import { BLOCK_LATER, FILES } from './fixtures';

let fake: FakeGmail, store: TaskDatabase, mail: MailService, app: ReturnType<typeof application>, now: Date;
const later = (ms: number) => { now = new Date(now.valueOf() + ms); };
const HOUR = 3_600_000, DAY = 24 * HOUR;
const call = async (path: string, body?: unknown, token = 'sk-all', method?: string) => {
  const r = await app(new Request(`http://127.0.0.1${path}`, { method: method ?? (body === undefined ? 'GET' : 'POST'),
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }));
  return { status: r.status, res: r, body: r.headers.get('content-type')?.includes('json') ? await r.json() as any : null };
};
const folder = async (name: string) => ((await call(`/api/v1/mail/folder?name=${name}`)).body as { id: string }[]).map((r) => r.id);
const inbox = async () => (await call('/api/v1/mail/inbox')).body;
const open = async () => { const b = await inbox(); return [...b.pinned, ...b.people, ...b.newsletters, ...b.notifications] as any[]; };
const row = async (id: string) => (await open()).find((r) => r.id === id) ?? (await call(`/api/v1/mail/thread?id=${id}`)).body;
const tool = async (name: string, args: Record<string, unknown>) => (await call('/api/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })).body.result;
const build = () => {
  mail = new MailService(store, fakeGmailSource(fake), { unitsPerMinute: 4800, wake: false, uploadsDir: join(tmpdir(), `btd-c28-${crypto.randomUUID()}`), timeZone: () => 'America/New_York' });
  app = application(store, { google: new GoogleCalendar(store, null, fetch, null), mail });
};
const add = (seed: (typeof BLOCK_LATER)[number]) => fake.addMessage('home', seed);

beforeEach(async () => {
  fake = startFakeGmail({ triage: true, files: true });
  now = new Date('2026-12-05T10:05:00.000Z'); // 05:05 in New York
  store = new TaskDatabase(':memory:', () => now);
  store.db.query('INSERT INTO accounts(id,name,password) VALUES (1,?,?)').run('synthetic-owner', 'x');
  store.mint(1, 'sk-all');
  store.mint(1, 'sk-read', undefined, ['mail:read']);
  build();
  await mail.sync(1);
});
afterEach(() => fake.stop());

describe('B: set aside', () => {
  test('archives in Gmail and lists under aside; unset puts it back; a new reply clears it', async () => {
    const r = (await call('/api/v1/mail/aside', { id: 't-d1', aside: true })).body;
    expect([r.aside, fake.threadLabels('home', 't-d1').includes('INBOX')]).toEqual([now.toISOString(), false]);
    expect([await folder('aside'), (await open()).some((x) => x.id === 't-d1')]).toEqual([['t-d1'], false]);
    expect((await call('/api/v1/mail/aside', { id: 't-d1', aside: false })).body.aside).toBeNull();
    expect([fake.threadLabels('home', 't-d1').includes('INBOX'), await folder('aside')]).toEqual([true, []]);
    await call('/api/v1/mail/aside', { id: 't-n1', aside: true });
    later(HOUR);
    add({ ...BLOCK_LATER[0]!, id: 'n1r', thread: 'n1', from: 'Nora Field', email: 'nora@field.example', subject: 'Re: Hello' });
    await mail.sync(1);
    expect([(await row('t-n1')).aside, await folder('aside')]).toEqual([null, []]);
  });
});

describe('C: gatekeeper', () => {
  test('a sender is new without earlier mail from them or mail to them; computed on sync and stored; allow clears it', async () => {
    expect([(await row('t-n1')).newSender, (await row('t-s8')).newSender]).toEqual([true, false]);
    expect(store.db.query("SELECT status FROM mail_senders WHERE email='nora@field.example'").get()).toEqual({ status: 'new' });
    expect(await folder('new_senders')).toContain('t-n1');
    expect(await folder('new_senders')).not.toContain('t-s8');
    expect((await call('/api/v1/mail/senders', { email: 'Nora@Field.example', status: 'allowed' })).body).toEqual({ ok: true, email: 'nora@field.example', status: 'allowed' });
    expect([(await row('t-n1')).newSender, await folder('new_senders')]).toEqual([false, expect.not.arrayContaining(['t-n1'])]);
  });

  test('block archives now and every later thread on sync, lists them under blocked; unblock moves nothing back', async () => {
    await call('/api/v1/mail/senders', { email: 'offers@spammy.example', status: 'blocked' });
    expect([fake.threadLabels('home', 't-b0').includes('INBOX'), await folder('blocked'), (await row('t-b0')).blocked]).toEqual([false, ['t-b0'], true]);
    for (const s of BLOCK_LATER) add(s);
    await mail.sync(1);
    expect(BLOCK_LATER.map((s) => fake.threadLabels('home', `t-${s.id}`).includes('INBOX'))).toEqual([false, false]);
    expect((await folder('blocked')).sort()).toEqual(['t-b0', 't-b1', 't-b2']);
    expect((await open()).filter((r) => r.groupKey === 'offers@spammy.example')).toEqual([]);
    await call('/api/v1/mail/senders', { email: 'offers@spammy.example', status: 'allowed' });
    expect([await folder('blocked'), fake.threadLabels('home', 't-b1').includes('INBOX')]).toEqual([[], false]);
    add({ ...BLOCK_LATER[0]!, id: 'b3', subject: 'Allowed again' });
    await mail.sync(1);
    expect((await open()).map((r) => r.id)).toContain('t-b3');
  });

  test('switched off: no new flags; blocks still apply', async () => {
    await call('/api/v1/mail/senders', { email: 'offers@spammy.example', status: 'blocked' });
    expect((await call('/api/v1/mail/settings', { gatekeeper: false, waitingDays: 3 }, 'sk-all', 'PUT')).body).toEqual({ gatekeeper: false, waitingDays: 3 });
    expect((await call('/api/v1/mail/settings')).body).toEqual({ gatekeeper: false, waitingDays: 3 });
    add({ ...BLOCK_LATER[0]!, id: 'z1', from: 'Zed New', email: 'zed@new.example' });
    add(BLOCK_LATER[1]!);
    await mail.sync(1);
    expect([(await row('t-z1')).newSender, (await row('t-n1')).newSender, await folder('new_senders')]).toEqual([false, false, []]);
    expect(fake.threadLabels('home', 't-b2').includes('INBOX')).toBe(false);
    expect((await call('/api/v1/mail/settings', { gatekeeper: true, waitingDays: 3 }, 'sk-read', 'PUT')).status).toBe(403);
  });
});

describe('D: waiting on reply and reminders', () => {
  test('sent threads of the window are synced inside the budget; waiting after the waiting days, not when answered or trashed', async () => {
    expect(store.db.query("SELECT COUNT(*) n FROM mail_threads WHERE id IN ('t-s4','t-s2','t-s8')").get()).toEqual({ n: 3 });
    expect(mail.budget(1)!.spent.filter((e) => e.units === 120).length).toBeGreaterThanOrEqual(3);
    expect([await folder('waiting'), (await row('t-s4')).waiting, (await row('t-s2')).waiting]).toEqual([['t-s4'], true, false]);
    await call('/api/v1/mail/settings', { gatekeeper: true, waitingDays: 1 }, 'sk-all', 'PUT');
    expect((await folder('waiting')).sort()).toEqual(['t-s2', 't-s4']);
    await call('/api/v1/mail/trash', { id: 't-s4' });
    expect(await folder('waiting')).toEqual(['t-s2']);
    expect((await inbox()).summary.waiting).toBe(1);
  });

  test('a reminder fires once at its time, also after a restart, only without a reply: back in the inbox, unread, noReply', async () => {
    expect((await call('/api/v1/mail/remind', { id: 't-s2', at: new Date(now.valueOf() + HOUR).toISOString() })).body.remindAt).toBe(new Date(now.valueOf() + HOUR).toISOString());
    await mail.checkReminders();
    expect(fake.threadLabels('home', 't-s2')).not.toContain('INBOX');
    later(2 * HOUR);
    build(); // a restart: the reminder is stored
    await mail.checkReminders();
    expect(fake.threadLabels('home', 't-s2')).toEqual(expect.arrayContaining(['INBOX', 'UNREAD']));
    const r = await row('t-s2');
    expect([r.noReply, r.remindAt, r.unread, (await inbox()).summary.noReply]).toEqual([true, null, true, 1]);
    const modifies = fake.hits('threads/t-s2/modify');
    await mail.checkReminders();
    expect(fake.hits('threads/t-s2/modify')).toBe(modifies);
    // A reply came: the reminder just clears.
    await call('/api/v1/mail/remind', { id: 't-s4', at: new Date(now.valueOf() + HOUR).toISOString() });
    add({ ...BLOCK_LATER[0]!, id: 's4r', thread: 's4', from: 'Omar Reyes', email: 'omar@reyes.example', subject: 'Re: Quote for the roof' });
    later(2 * HOUR);
    await mail.checkReminders();
    const s4 = await row('t-s4');
    expect([s4.noReply, s4.remindAt, fake.messageLabels('home', 's4')]).toEqual([false, null, ['SENT']]);
    expect((await call('/api/v1/mail/remind', { id: 't-s4', at: null })).status).toBe(200);
  });

  test('remindAt at send time sets the reminder on the sent thread', async () => {
    const at = new Date(now.valueOf() + 3 * DAY).toISOString();
    await call('/api/v1/mail/send', { to: ['pia@lund.example'], subject: 'Following up', body: 'Hi', replyTo: 's2', remindAt: at });
    later(11_000);
    await mail.sendDue();
    expect((await row('t-s2')).remindAt).toBe(at);
    const draft = (await call('/api/v1/mail/drafts', { to: ['pia@lund.example'], subject: 'Later', body: 'x', remindAt: at })).body;
    expect(draft.remindAt).toBe(at);
  });
});

describe('E: deadlines and steps', () => {
  test('due date and time in the owner\'s time zone, listed under due by date; steps at most 20 of 200 characters', async () => {
    expect((await call('/api/v1/mail/due', { id: 't-d1', date: '2026-12-05', time: '09:00' })).body.due).toEqual({ date: '2026-12-05', time: '09:00', overdue: false });
    expect((await call('/api/v1/mail/due', { id: 't-g1', date: '2026-12-04' })).body.due).toEqual({ date: '2026-12-04', time: null, overdue: true });
    await call('/api/v1/mail/due', { id: 't-g2', date: '2026-12-20' });
    expect(await folder('due')).toEqual(['t-g1', 't-d1', 't-g2']);
    expect((await inbox()).summary).toMatchObject({ dueToday: 1, overdue: 1 });
    later(17 * HOUR); // 03:05 UTC on the 6th is still the 5th in New York
    expect((await row('t-d1')).due).toEqual({ date: '2026-12-05', time: '09:00', overdue: true });
    expect((await inbox()).summary).toMatchObject({ dueToday: 0, overdue: 2 });
    await call('/api/v1/mail/due', { id: 't-g1', date: null });
    expect(await folder('due')).toEqual(['t-d1', 't-g2']);
    expect((await call('/api/v1/mail/due', { id: 't-g1', date: '2026-13-01' })).status).toBe(400);

    const steps = (await call('/api/v1/mail/steps', { id: 't-d1', steps: [{ text: 'Fill it in', done: true }, { text: 'Send it', done: false }] })).body;
    expect(steps.steps).toEqual({ done: 1, total: 2 });
    const t = (await call('/api/v1/mail/thread?id=t-d1')).body;
    expect(t.stepList.map((s: any) => [typeof s.id, s.text, s.done])).toEqual([['string', 'Fill it in', true], ['string', 'Send it', false]]);
    expect((await call('/api/v1/mail/steps', { id: 't-d1', steps: Array.from({ length: 21 }, () => ({ text: 'x', done: false })) })).status).toBe(400);
    expect((await call('/api/v1/mail/steps', { id: 't-d1', steps: [{ text: 'x'.repeat(201), done: false }] })).status).toBe(400);
    expect((await call('/api/v1/mail/steps', { id: 't-d1', steps: [] })).body.steps).toBeNull();
  });
});

describe('F: bulk with undo', () => {
  const busy = ['t-g1', 't-g2', 't-g3', 't-g4'];
  test('done on 4 threads is one batchModify, charged; per thread results; undo restores', async () => {
    const units = () => mail.budget(1)!.spent.filter((e) => e.units === 50).length;
    const r = (await call('/api/v1/mail/bulk', { ids: [...busy, 't-nope'], action: 'done' })).body;
    expect(r.results).toEqual([...busy.map((id) => ({ id, ok: true })), { id: 't-nope', ok: false, error: 'No such mail thread' }]);
    expect([fake.hits('messages/batchModify'), fake.hits('threads/t-g1/modify'), units()]).toEqual([1, 0, 1]);
    expect(busy.map((id) => fake.threadLabels('home', id).includes('INBOX'))).toEqual([false, false, false, false]);
    expect((await open()).filter((x) => busy.includes(x.id))).toEqual([]);
    expect((await call('/api/v1/mail/bulk/undo', { token: r.undo })).body.results.every((x: any) => x.ok)).toBe(true);
    expect(busy.map((id) => fake.threadLabels('home', id).includes('INBOX'))).toEqual([true, true, true, true]);
    expect((await open()).filter((x) => busy.includes(x.id)).length).toBe(4);
  });

  test('read, star, label, snooze, aside and trash; undo of each; the token expires after 10 minutes', async () => {
    const bulk = async (action: string, params?: unknown, ids = busy) => (await call('/api/v1/mail/bulk', { ids, action, ...(params ? { params } : {}) })).body;
    await bulk('unread');
    expect(busy.every((id) => fake.threadLabels('home', id).includes('UNREAD'))).toBe(true);
    const read = await bulk('read');
    expect(busy.some((id) => fake.threadLabels('home', id).includes('UNREAD'))).toBe(false);
    await call('/api/v1/mail/bulk/undo', { token: read.undo });
    expect(busy.every((id) => fake.threadLabels('home', id).includes('UNREAD'))).toBe(true);
    await bulk('star');
    expect(busy.every((id) => fake.threadLabels('home', id).includes('STARRED'))).toBe(true);
    await bulk('label', { add: ['Projects'], remove: [] });
    expect(busy.every((id) => fake.threadLabels('home', id).includes('Label_1'))).toBe(true);
    const until = new Date(now.valueOf() + DAY).toISOString();
    await bulk('snooze', { until });
    expect([(await row('t-g1')).snoozedUntil, (await folder('snoozed')).length]).toEqual([until, 4]);
    const aside = await bulk('aside', undefined, ['t-d1']);
    expect(await folder('aside')).toEqual(['t-d1']);
    await call('/api/v1/mail/bulk/undo', { token: aside.undo });
    expect([await folder('aside'), fake.threadLabels('home', 't-d1').includes('INBOX')]).toEqual([[], true]);
    const trash = await bulk('trash', undefined, ['t-d1', 't-n1']);
    expect([fake.hits('threads/t-d1/trash'), (await folder('trash')).sort()]).toEqual([1, ['t-d1', 't-n1']]);
    later(9 * 60_000);
    await call('/api/v1/mail/bulk/undo', { token: trash.undo });
    expect(await folder('trash')).toEqual([]);
    const again = await bulk('trash', undefined, ['t-d1']);
    later(11 * 60_000);
    expect((await call('/api/v1/mail/bulk/undo', { token: again.undo })).status).toBe(404);
  });

  test('at most 500 ids, a known action, mail:write', async () => {
    expect((await call('/api/v1/mail/bulk', { ids: Array.from({ length: 501 }, (_, i) => `t-${i}`), action: 'done' })).status).toBe(400);
    expect((await call('/api/v1/mail/bulk', { ids: ['t-g1'], action: 'explode' })).status).toBe(400);
    expect((await call('/api/v1/mail/bulk', { ids: ['t-g1'], action: 'done' }, 'sk-read')).status).toBe(403);
  });
});

describe('G: inbox rows and summary', () => {
  test('rows carry the triage fields and groupKey; the summary counts', async () => {
    const r = await row('t-g2');
    expect(r).toMatchObject({ newSender: true, blocked: false, waiting: false, noReply: false, aside: null, due: null, steps: null, remindAt: null, groupKey: 'rowan@busy.example' });
    const { summary } = await inbox();
    expect(Object.keys(summary).sort()).toEqual(['dueToday', 'newSenders', 'noReply', 'overdue', 'people', 'waiting']);
    expect(summary.newSenders).toBe((await open()).filter((x) => x.newSender).length);
    expect(summary.people).toBe((await open()).filter((x) => x.kind === 'people').length);
  });
});

describe('H: MCP', () => {
  test('the four tools need mail:write; list_mail_threads takes the new sections; no send tool', async () => {
    const tools = (await call('/api/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/list' })).body.result.tools.map((t: any) => t.name);
    expect(tools).toEqual(expect.arrayContaining(['set_mail_deadline', 'set_mail_aside', 'set_mail_reminder', 'allow_or_block_sender']));
    expect(tools.filter((n: string) => /(^|_)send(_|$)/.test(n))).toEqual([]);
    const readTools = (await call('/api/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/list' }, 'sk-read')).body.result.tools.map((t: any) => t.name);
    expect(readTools).not.toContain('set_mail_deadline');
    await tool('set_mail_deadline', { id: 't-d1', date: '2026-12-09', steps: ['Fill it in'] });
    await tool('set_mail_aside', { id: 't-g1', aside: true });
    await tool('set_mail_reminder', { id: 't-s2', at: '2026-12-09T09:00:00-05:00' });
    await tool('allow_or_block_sender', { email: 'nora@field.example', status: 'allowed' });
    const list = async (section: string) => (await tool('list_mail_threads', { section })).structuredContent.threads.map((t: any) => t.id);
    expect([await list('due'), await list('aside'), await list('waiting'), (await list('new_senders')).includes('t-n1'), await list('blocked')]).toEqual([['t-d1'], ['t-g1'], ['t-s4'], false, []]);
    expect((await row('t-s2')).remindAt).toBe('2026-12-09T14:00:00.000Z');
  });
});

describe('I: run 9 findings', () => {
  const upload = async (name: string, type: string, data: Uint8Array | string = 'data') => {
    const form = new FormData();
    form.set('file', new File([data as BlobPart], name, { type }));
    return (await app(new Request('http://127.0.0.1/api/v1/mail/uploads', { method: 'POST', headers: { Authorization: 'Bearer sk-all' }, body: form }))).json() as any;
  };
  test('1 and 2: empty names get a default; bidi and invisible format characters leave every name', async () => {
    expect([(await upload('', 'application/pdf', FILES.pdf)).name, (await upload('   ', 'image/png', FILES.png)).name, (await upload('', 'application/x-weird')).name]).toEqual(['attachment.pdf', 'attachment.png', 'attachment']);
    expect((await upload('invoice‮fdp.exe', 'application/octet-stream')).name).toBe('invoicefdp.exe');
    const bidi = 'a‎b‏c‪d‫e‬f‭g‮h⁦i⁧j⁨k⁩l؜m.pdf';
    expect(attachmentsOf({ partId: '1', mimeType: 'application/pdf', filename: bidi, headers: [], body: { size: 1, attachmentId: 'x' } })[0]!.name).toBe('abcdefghijklm.pdf');
    expect(fileParams(bidi)).not.toMatch(/[‎‏‪-‮⁦-⁩؜]|%E2%80%8[EF]|%E2%80%A[A-E]|%E2%81%A[6-9]|%D8%9C/i);
  });
  test('3 and 5: headers fold at 78, never past 998, and parse back; an ASCII fallback sits beside filename*', async () => {
    expect(fileParams('Facture été.pdf')).toBe(`filename="Facture ete.pdf"; filename*=UTF-8''Facture%20%C3%A9t%C3%A9.pdf`);
    const name = `${'é'.repeat(400)}.pdf`, subject = `Subject ${'ü'.repeat(300)}`;
    const raw = Buffer.from(buildMime({ from: 'me@home.example', to: [{ email: 'a@synthetic.example' }], cc: [], bcc: [], subject, text: 'x', files: [{ name, type: 'application/pdf', data: FILES.pdf }] }), 'base64url').toString('latin1');
    const head = raw.split(/\r\n/).filter((l) => !/^[A-Za-z0-9+/=]+$/.test(l));
    expect(Math.max(...head.map((l) => l.length))).toBeLessThanOrEqual(78);
    const parsed = parseMime(raw), file = parsed.parts[1]!;
    expect([file.filename, file.body.equals(FILES.pdf)]).toEqual([name, true]);
    expect(Buffer.from(parsed.headers.subject!.replace(/=\?UTF-8\?B\?([^?]*)\?=\s*/g, (_, b) => Buffer.from(b, 'base64').toString('latin1')), 'latin1').toString('utf8')).toBe(subject);
  });
  test('4: an MCP draft update keeps the draft\'s html and files unless the call sets them', async () => {
    const up = await upload('plan.txt', 'text/plain');
    const d = (await call('/api/v1/mail/drafts', { to: ['a@synthetic.example'], subject: 'Plan', html: '<p>Rich <b>plan</b></p>', attachments: [up.id] })).body;
    await tool('create_mail_draft', { id: d.id, to: ['a@synthetic.example'], subject: 'Plan v2' });
    const [kept] = (await call('/api/v1/mail/drafts')).body;
    expect([kept.subject, kept.html, kept.attachments.map((a: any) => a.name)]).toEqual(['Plan v2', '<p>Rich <b>plan</b></p>', ['plan.txt']]);
    await tool('create_mail_draft', { id: d.id, to: ['a@synthetic.example'], subject: 'Plan v3', body: 'Plain now', dropFiles: true });
    const [plain] = (await call('/api/v1/mail/drafts')).body;
    expect([plain.html, plain.body, plain.attachments]).toEqual([null, 'Plain now', []]);
  });
  test('6: a sniffed PDF opened inline has no sandbox (nosniff kept); every other type keeps the sandbox', async () => {
    const pdf = (await call('/api/v1/mail/messages/a1/attachments/p1?inline=1')).res;
    expect([pdf.headers.get('content-type'), pdf.headers.get('x-content-type-options'), pdf.headers.get('content-disposition')?.split(';')[0]]).toEqual(['application/pdf', 'nosniff', 'inline']);
    expect(pdf.headers.get('content-security-policy')).not.toContain('sandbox');
    for (const path of ['a1/attachments/p1', 'a1/attachments/p2?inline=1', 'a3/attachments/p1?inline=1', 'a3/attachments/p2?inline=1'])
      expect((await call(`/api/v1/mail/messages/${path}`)).res.headers.get('content-security-policy')).toContain('sandbox');
  });
});
