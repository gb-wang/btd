// Card 26: attachments both ways, rich MIME, signature and contact suggestions (GOAL run 9 check 2). Fake Gmail and synthetic fixtures only.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { TaskDatabase } from '../store';
import { application } from '../app';
import { GoogleCalendar } from '../google';
import { startFakeGmail, type FakeGmail } from './fakeGmail';
import { fakeGmailSource, MailService } from './mail';
import { ATTACH_MAX, ATTACHMENT_CSP, sniff } from './attachments';
import { buildMime, parseMime, type MimeNode } from './mime';
import { suggest } from './contacts';
import { FILES } from './fixtures';

let fake: FakeGmail, store: TaskDatabase, mail: MailService, app: ReturnType<typeof application>, now: Date, dir: string;
const later = (ms: number) => { now = new Date(now.valueOf() + ms); };
const call = async (path: string, token = 'sk-all', body?: unknown, method?: string) => {
  const r = await app(new Request(`http://127.0.0.1${path}`, { method: method ?? (body === undefined ? 'GET' : 'POST'),
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }));
  return { status: r.status, res: r, body: r.headers.get('content-type')?.includes('json') ? await r.json() as any : null };
};
const upload = async (name: string, data: Uint8Array | string, type = 'application/octet-stream', token = 'sk-all') => {
  const form = new FormData();
  form.set('file', new File([data as BlobPart], name, { type }));
  const r = await app(new Request('http://127.0.0.1/api/v1/mail/uploads', { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form }));
  return { status: r.status, body: await r.json() as any };
};
const bytes = async (r: Response) => Buffer.from(await r.arrayBuffer());
/** Leaves of a parsed MIME tree, in order. */
const leaves = (n: MimeNode): MimeNode[] => n.parts.length ? n.parts.flatMap(leaves) : [n];
const sendNow = async () => { later(11_000); await mail.sendDue(); };

beforeEach(async () => {
  fake = startFakeGmail({ files: true });
  now = new Date('2026-12-05T10:05:00.000Z');
  dir = join(tmpdir(), `btd-c26-${crypto.randomUUID()}`);
  store = new TaskDatabase(':memory:', () => now);
  store.db.query('INSERT INTO accounts(id,name,password) VALUES (1,?,?),(2,?,?)').run('synthetic-owner', 'x', 'synthetic-other', 'y');
  store.mint(1, 'sk-all');
  store.mint(1, 'sk-mail-read', undefined, ['mail:read']);
  store.mint(2, 'sk-other');
  mail = new MailService(store, fakeGmailSource(fake), { unitsPerMinute: 4800, wake: false, uploadsDir: dir });
  app = application(store, { google: new GoogleCalendar(store, null, fetch, null), mail });
  await mail.sync(1);
});
afterEach(() => fake.stop());

describe('A to C: received attachments', () => {
  test('metadata per message: id, name, type, size, inline and cid; no bytes stored', async () => {
    const [m] = (await call('/api/v1/mail/thread?id=t-a1')).body.messages;
    const strip = (list: any[]) => list.map(({ url, ...a }) => { expect(url).toMatch(new RegExp(`^/api/v1/mail/messages/${m.id}/attachments/${a.id}\\?s=[\\w-]{43}&e=\\d+$`)); return a; }); // card 40: e, the signed expiry
    expect(strip(m.attachments)).toEqual([
      { id: 'p1', name: 'Facture été.pdf', type: 'application/pdf', size: FILES.pdf.length, inline: false, cid: null },
      { id: 'p2', name: 'lake.png', type: 'image/png', size: FILES.png.length, inline: false, cid: null },
      { id: 'p3', name: 'notes.zip', type: 'application/zip', size: FILES.zip.length, inline: false, cid: null }]);
    expect((await call('/api/v1/mail/thread?id=t-a2')).body.messages[0].attachments.map(({ url, ...a }: any) => a)).toEqual([{ id: 'p1', name: 'logo.png', type: 'image/png', size: FILES.png.length, inline: true, cid: 'logo@sato.example' }]);
    expect((await call('/api/v1/mail/thread?id=t-m2')).body.messages[0].attachments).toEqual([]);
    const json = (store.db.query("SELECT json FROM mail_messages WHERE id='a1'").get() as { json: string }).json;
    expect(json).not.toContain(FILES.pdf.toString('base64').slice(0, 20));
    expect(json.length).toBeLessThan(2000);
  });

  test('download streams the bytes Gmail holds: attachment, nosniff, sandbox CSP, private cache; charged 80 units', async () => {
    const spent = () => mail.budget(1)!.spent.reduce((n, e) => n + e.units, 0);
    const before = spent();
    const { res, status } = await call('/api/v1/mail/messages/a1/attachments/p1');
    expect(status).toBe(200);
    expect(await bytes(res)).toEqual(FILES.pdf);
    expect(res.headers.get('content-disposition')).toBe(`attachment; filename="Facture ete.pdf"; filename*=UTF-8''Facture%20%C3%A9t%C3%A9.pdf`);
    expect(res.headers.get('content-type')).toBe('application/octet-stream');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('content-security-policy')).toBe("default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox");
    expect(ATTACHMENT_CSP).toBe(res.headers.get('content-security-policy')!);
    expect(res.headers.get('cache-control')).toBe('private, max-age=3600');
    // messages.get full (60) to find the part, then attachments.get (20), as Google's quota page lists them.
    expect(spent() - before).toBe(80);
    expect(fake.hits('messages/a1/attachments/')).toBe(1);
    // A small part Gmail inlines in body.data needs no attachments.get.
    expect(await bytes((await call('/api/v1/mail/messages/a1/attachments/p3')).res)).toEqual(FILES.zip);
    expect(fake.hits('messages/a1/attachments/')).toBe(1);
  });

  test('inline=1 shows only sniffed png, gif, jpeg, webp and pdf; html, svg and a mislabeled png always download', async () => {
    const pdf = (await call('/api/v1/mail/messages/a1/attachments/p1?inline=1')).res;
    expect([pdf.headers.get('content-type'), pdf.headers.get('content-disposition')?.split(';')[0]]).toEqual(['application/pdf', 'inline']);
    const png = (await call('/api/v1/mail/messages/a1/attachments/p2?inline=1')).res;
    expect([png.headers.get('content-type'), png.headers.get('content-disposition')?.split(';')[0]]).toEqual(['image/png', 'inline']);
    for (const id of ['p1', 'p2', 'p3']) {
      const r = (await call(`/api/v1/mail/messages/a3/attachments/${id}?inline=1`)).res;
      expect([r.status, r.headers.get('content-type'), r.headers.get('content-disposition')?.split(';')[0], r.headers.get('x-content-type-options')]).toEqual([200, 'application/octet-stream', 'attachment', 'nosniff']);
      expect(r.headers.get('content-security-policy')).toContain('sandbox');
    }
    const zip = (await call('/api/v1/mail/messages/a1/attachments/p3?inline=1')).res;
    expect(zip.headers.get('content-disposition')?.split(';')[0]).toBe('attachment');
    expect([sniff(FILES.png), sniff(FILES.pdf), sniff(FILES.fakePng), sniff(Buffer.from('GIF89a')), sniff(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))]).toEqual(['image/png', 'application/pdf', null, 'image/gif', 'image/jpeg']);
  });

  test("another account's message or an unknown part answers 404, with the same safe headers", async () => {
    const other = await call('/api/v1/mail/messages/a1/attachments/p1', 'sk-other');
    expect(other.status).toBe(404);
    expect(other.res.headers.get('x-content-type-options')).toBe('nosniff');
    expect((await call('/api/v1/mail/messages/a1/attachments/p9')).status).toBe(404);
    expect((await call('/api/v1/mail/messages/a1/attachments/p1', 'sk-mail-read')).status).toBe(200);
  });

  test('the signed url loads with no token (img tags, the PDF frame, links); a wrong or moved signature answers 403', async () => {
    const [m] = (await call('/api/v1/mail/thread?id=t-a1')).body.messages;
    const get = (path: string) => app(new Request(`http://127.0.0.1${path}`));
    const pdf = await get(m.attachments[0].url + '&inline=1');
    expect([pdf.status, pdf.headers.get('content-type'), pdf.headers.get('content-security-policy')]).toEqual([200, 'application/pdf', ATTACHMENT_CSP.replace('; sandbox', '')]);
    expect((await bytes(pdf)).equals(FILES.pdf)).toBe(true);
    expect((await get(m.attachments[2].url)).headers.get('content-disposition')).toStartWith('attachment;');
    const sig = m.attachments[0].url.split('?s=')[1].split('&')[0], e = m.attachments[0].url.split('&e=')[1];
    for (const bad of [`/api/v1/mail/messages/a1/attachments/p2?s=${sig}&e=${e}`, `/api/v1/mail/messages/a1/attachments/p1?s=${sig.slice(1)}x&e=${e}`, '/api/v1/mail/messages/a1/attachments/p1?s=']) {
      const r = await get(bad);
      expect([r.status, r.headers.get('x-content-type-options')]).toEqual([403, 'nosniff']);
    }
    expect((await get('/api/v1/mail/messages/a1/attachments/p1')).status).toBe(401);
  });

  test('cid images point at btd\'s attachment route; an unknown cid stays dropped', async () => {
    const html = (await call('/api/v1/mail/messages/a2/html')).body.html as string;
    const src = html.match(/<img src="(\/api\/v1\/mail\/messages\/a2\/attachments\/p1\?s=[\w-]{43}&e=\d+&inline=1)" width="64" height="64" alt="Sato logo">/)?.[1];
    expect(src).toBeTruthy();
    const img = await app(new Request(`http://127.0.0.1${src}`));
    expect([img.headers.get('content-type'), (await bytes(img)).equals(FILES.png)]).toEqual(['image/png', true]);
    const hostile = (await call('/api/v1/mail/messages/h2/html')).body.html as string;
    expect(hostile).not.toContain('cid:');
    expect(hostile).toContain('<img alt="inline" width="40" height="20">');
  });

  test('a message synced before attachments were kept refreshes its thread once on open, then not again', async () => {
    store.db.query("UPDATE mail_messages SET json=json_remove(json,'$.attachments') WHERE thread_id='t-a1'").run();
    const before = fake.hits('threads/t-a1');
    expect((await call('/api/v1/mail/thread?id=t-a1')).body.messages[0].attachments).toHaveLength(3);
    expect((await call('/api/v1/mail/thread?id=t-a1')).body.messages[0].attachments).toHaveLength(3);
    expect(fake.hits('threads/t-a1') - before).toBe(1);
  });
});

describe('D: uploads', () => {
  test('one file per call; stored 0600 in a 0700 folder under its random id; tied to its account', async () => {
    const up = await upload('../../etc/passwd plan.txt', 'hello', 'text/plain');
    expect(up.status).toBe(200);
    expect(up.body).toEqual({ id: expect.stringMatching(/^[0-9a-f]{32}$/), name: '.._.._etc_passwd plan.txt', type: 'text/plain', size: 5 });
    expect(readdirSync(dir)).toEqual([up.body.id]);
    expect(statSync(dir).mode & 0o777).toBe(0o700);
    expect(statSync(join(dir, up.body.id)).mode & 0o777).toBe(0o600);
    // Account 2 can neither use nor delete it.
    expect((await call('/api/v1/mail/uploads/delete', 'sk-other', { id: up.body.id })).status).toBe(404);
    expect((await call('/api/v1/mail/drafts', 'sk-other', { to: ['a@synthetic.example'], attachments: [up.body.id] })).status).toBe(404);
    expect((await call('/api/v1/mail/send', 'sk-mail-read', { to: ['a@synthetic.example'], attachments: [up.body.id] })).status).toBe(403);
    expect((await upload('x.txt', 'x', 'text/plain', 'sk-mail-read')).status).toBe(403);
    expect((await call('/api/v1/mail/uploads/delete', 'sk-all', { id: up.body.id })).body).toEqual({ ok: true, id: up.body.id });
    expect(readdirSync(dir)).toEqual([]);
  });

  test('25 MB per message: one bigger upload is 413; uploads plus kept files over it are 413 on send and draft', async () => {
    expect(ATTACH_MAX).toBe(25 * 1024 * 1024);
    expect((await upload('big.bin', new Uint8Array(ATTACH_MAX + 1))).status).toBe(413);
    const a = (await upload('a.bin', new Uint8Array(ATTACH_MAX - FILES.pdf.length))).body;
    const over = { to: ['a@synthetic.example'], subject: 'x', attachments: [a.id], forwardAttachments: [{ messageId: 'a1', attId: 'p1' }, { messageId: 'a1', attId: 'p3' }] };
    for (const path of ['/api/v1/mail/send', '/api/v1/mail/drafts']) expect((await call(path, 'sk-all', over)).body).toEqual({ error: "Attachments are over Gmail's 25 MB limit" });
    expect(fake.sent('home')).toEqual([]);
  });

  test('deleted after a successful send, and by the timer after 24 h', async () => {
    const sent = (await upload('report.txt', 'report', 'text/plain')).body;
    const kept = (await upload('old.txt', 'old', 'text/plain')).body;
    await call('/api/v1/mail/send', 'sk-all', { to: ['a@synthetic.example'], subject: 'Report', body: 'see file', attachments: [sent.id] });
    expect(existsSync(join(dir, sent.id))).toBe(true);
    await sendNow();
    expect(fake.sent('home')).toHaveLength(1);
    expect(existsSync(join(dir, sent.id))).toBe(false);
    mail.sweepUploads();
    expect(existsSync(join(dir, kept.id))).toBe(true);
    later(24 * 3600_000);
    mail.sweepUploads();
    expect(existsSync(join(dir, kept.id))).toBe(false);
    expect((await call('/api/v1/mail/uploads/delete', 'sk-all', { id: kept.id })).status).toBe(404);
  });
});

describe('E: rich MIME, forward and drafts', () => {
  test('a rich message is multipart/alternative inside multipart/mixed, base64 files with RFC 2231 names, sanitized HTML', async () => {
    const up = (await upload('Bericht März.txt', 'Zahlen', 'text/plain')).body;
    const html = '<p><b>Hi</b> <a href="https://synthetic.example/x">link</a></p><ul><li>one</li></ul><script>alert(1)</script><img src=x onerror=alert(1)>';
    await call('/api/v1/mail/send', 'sk-all', { to: ['a@synthetic.example'], subject: 'Rich', html, attachments: [up.id] });
    await sendNow();
    const root = parseMime(fake.sent('home')[0]!.raw);
    expect(root.type).toBe('multipart/mixed');
    expect(root.parts.map((p) => p.type)).toEqual(['multipart/alternative', 'text/plain']);
    const [text, rich] = root.parts[0]!.parts;
    expect([text!.type, rich!.type]).toEqual(['text/plain', 'text/html']);
    expect(text!.body.toString()).toContain('Hi link');
    expect(rich!.body.toString()).toContain('<b>Hi</b>');
    for (const gone of ['<script', 'onerror']) expect(rich!.body.toString()).not.toContain(gone);
    const file = root.parts[1]!;
    expect(file.headers['content-transfer-encoding']).toBe('base64');
    expect(file.headers['content-disposition']).toBe(`attachment; filename="Bericht Marz.txt"; filename*=UTF-8''Bericht%20M%C3%A4rz.txt`);
    expect([file.filename, file.body.toString()]).toEqual(['Bericht März.txt', 'Zahlen']);
  });

  test('without HTML and files it is the plain text message as before', async () => {
    const raw = Buffer.from(buildMime({ from: 'me@home.example', to: [{ email: 'a@synthetic.example' }], cc: [], bcc: [], subject: 'Plain', text: 'Hello\nthere' }), 'base64url').toString();
    expect(raw).toBe('From: me@home.example\r\nTo: a@synthetic.example\r\nSubject: Plain\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n'
      + Buffer.from('Hello\r\nthere').toString('base64'));
  });

  test('a forward includes the original files, byte for byte', async () => {
    await call('/api/v1/mail/send', 'sk-all', { to: ['a@synthetic.example'], subject: 'Fwd: Signed contract and photos', html: '<p>See below</p>',
      forwardAttachments: [{ messageId: 'a1', attId: 'p1' }, { messageId: 'a1', attId: 'p2' }, { messageId: 'a1', attId: 'p3' }] });
    await sendNow();
    const files = leaves(parseMime(fake.sent('home')[0]!.raw)).filter((p) => p.filename);
    expect(files.map((f) => [f.filename, f.type])).toEqual([['Facture été.pdf', 'application/pdf'], ['lake.png', 'image/png'], ['notes.zip', 'application/zip']]);
    expect(files.map((f) => f.body)).toEqual([FILES.pdf, FILES.png, FILES.zip]);
    expect((await call('/api/v1/mail/send', 'sk-other', { to: ['a@synthetic.example'], forwardAttachments: [{ messageId: 'a1', attId: 'p1' }] })).status).toBe(404);
  });

  test('a draft keeps its files in Gmail, lists them, and sends with them', async () => {
    const up = (await upload('plan.txt', 'the plan', 'text/plain')).body;
    const draft = (await call('/api/v1/mail/drafts', 'sk-all', { to: ['a@synthetic.example'], subject: 'Plan', html: '<p>Draft <i>one</i></p>', attachments: [up.id] })).body;
    expect(leaves(parseMime(fake.drafts('home')[0]!.raw)).filter((p) => p.filename).map((p) => p.filename)).toEqual(['plan.txt']);
    const [listed] = (await call('/api/v1/mail/drafts')).body;
    const mid = listed.messageId, attId = listed.attachments[0]?.id;
    expect(listed).toMatchObject({ id: draft.id, html: '<p>Draft <i>one</i></p>', body: 'Draft one', messageId: expect.any(String), attachments: [{ id: expect.any(String), name: 'plan.txt', type: 'text/plain', size: 8, inline: false, cid: null }] });
    // The file downloads from the draft's message, and a re-save keeps it by reference.
    expect((await bytes((await call(`/api/v1/mail/messages/${mid}/attachments/${attId}`)).res)).toString()).toBe('the plan');
    const again = (await call('/api/v1/mail/drafts', 'sk-all', { id: draft.id, to: ['a@synthetic.example'], subject: 'Plan 2', body: 'text',
      forwardAttachments: [{ messageId: mid, attId }] })).body;
    expect(again.attachments.map((a: any) => a.name)).toEqual(['plan.txt']);
    await call('/api/v1/mail/send', 'sk-all', { draftId: draft.id });
    await sendNow();
    expect(leaves(parseMime(fake.sent('home')[0]!.raw)).filter((p) => p.filename).map((p) => p.body.toString())).toEqual(['the plan']);
  });

  test('a message over 4 MB goes through Gmail\'s multipart upload endpoint, once', async () => {
    const big = (await upload('big.bin', new Uint8Array(5 * 1024 * 1024).fill(7))).body;
    await call('/api/v1/mail/send', 'sk-all', { to: ['a@synthetic.example'], subject: 'Big', body: 'big', attachments: [big.id] });
    await sendNow();
    expect([fake.hits('upload:messages/send'), fake.hits('messages/send')]).toEqual([1, 0]);
    expect(leaves(parseMime(fake.sent('home')[0]!.raw)).find((p) => p.filename)!.body.length).toBe(5 * 1024 * 1024);
  });
});

describe('F to H: signature, contacts and MCP', () => {
  test('signature GET and PUT: sanitized, at most 10 KB', async () => {
    expect((await call('/api/v1/mail/signature')).body).toEqual({ html: '' });
    expect((await call('/api/v1/mail/signature', 'sk-all', { html: '<p>Gabriel<script>x()</script> <a href="https://synthetic.example">site</a></p>' }, 'PUT')).body)
      .toEqual({ html: '<p>Gabriel <a href="https://synthetic.example/" target="_blank" rel="noopener noreferrer">site</a></p>' });
    expect((await call('/api/v1/mail/signature', 'sk-mail-read')).body.html).toContain('Gabriel');
    expect((await call('/api/v1/mail/signature', 'sk-mail-read', { html: 'x' }, 'PUT')).status).toBe(403);
    expect((await call('/api/v1/mail/signature', 'sk-all', { html: 'x'.repeat(10 * 1024 + 1) }, 'PUT')).status).toBe(400);
    expect((await call('/api/v1/mail/signature', 'sk-other')).body).toEqual({ html: '' });
  });

  test('contacts: only addresses in the mail, people written to first, then recency; prefix of name or email, any case or accent; never the owner', async () => {
    expect((await call('/api/v1/mail/contacts?q=le')).body).toEqual([{ name: 'Leah Cohen', email: 'leah@cohen.example', count: 0, lastAt: expect.any(String) }]);
    expect((await call('/api/v1/mail/contacts?q=LÉ')).body.map((c: any) => c.email)).toEqual(['leah@cohen.example']);
    expect((await call('/api/v1/mail/contacts?q=cohen')).body.map((c: any) => c.email)).toEqual(['leah@cohen.example']);
    expect((await call('/api/v1/mail/contacts?q=me%40home')).body).toEqual([]);
    const all = (await call('/api/v1/mail/contacts')).body;
    expect(all).toHaveLength(8);
    expect(all[0]).toMatchObject({ email: 'theo@lindqvist.example', count: 1 });
    expect(all.slice(1).every((c: any) => c.count === 0)).toBe(true);
    expect(all.slice(1).map((c: any) => c.lastAt)).toEqual([...all.slice(1).map((c: any) => c.lastAt)].sort().reverse());
    expect((await call('/api/v1/mail/contacts?q=le', 'sk-other')).body).toEqual([]);
    const msg = (from: string, to: string[], date: string, sent = false) => ({ from: { email: from }, to: to.map((email) => ({ email })), cc: [], date, labelIds: sent ? ['SENT'] : [] });
    expect(suggest([msg('me@x.example', ['old@x.example'], '2026-01-01T00:00:00Z', true), msg('new@x.example', ['me@x.example'], '2026-12-01T00:00:00Z'),
      msg('Élise@x.example', ['me@x.example'], '2026-11-01T00:00:00Z')], ['me@x.example'], '').map((c) => c.email)).toEqual(['old@x.example', 'new@x.example', 'Élise@x.example']);
  });

  test('MCP get_mail_thread shows attachment name, type and size only; no download or send tool', async () => {
    const rpc = async (method: string, params?: unknown) => (await call('/api/mcp', 'sk-all', { jsonrpc: '2.0', id: 1, method, ...(params ? { params } : {}) })).body;
    const thread = (await rpc('tools/call', { name: 'get_mail_thread', arguments: { id: 't-a1' } })).result.structuredContent;
    expect(thread.messages[0].attachments).toEqual([{ name: 'Facture été.pdf', type: 'application/pdf', size: FILES.pdf.length },
      { name: 'lake.png', type: 'image/png', size: FILES.png.length }, { name: 'notes.zip', type: 'application/zip', size: FILES.zip.length }]);
    const names = (await rpc('tools/list')).result.tools.map((t: { name: string }) => t.name) as string[];
    expect(names.filter((n) => /attach|(^|_)send(_|$)|upload|download/.test(n))).toEqual([]);
  });
});
