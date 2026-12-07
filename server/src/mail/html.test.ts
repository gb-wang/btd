// Card 24: sanitized HTML kept in mail_html, GET /api/v1/mail/messages/:id/html and the image route. Fake Gmail only.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { TaskDatabase } from '../store';
import { application } from '../app';
import { GoogleCalendar } from '../google';
import { startFakeGmail, type FakeGmail } from './fakeGmail';
import { fakeGmailSource, MailService } from './mail';
import { BLANK_GIF } from './sanitize';

let fake: FakeGmail, store: TaskDatabase, mail: MailService, app: ReturnType<typeof application>;
const call = async (path: string, token: string | null = 'sk-all') => {
  const r = await app(new Request(`http://127.0.0.1${path}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} }));
  return { status: r.status, res: r, body: r.headers.get('content-type')?.includes('json') ? await r.json() as any : null };
};
beforeEach(() => {
  fake = startFakeGmail();
  store = new TaskDatabase(':memory:', () => new Date('2026-12-05T10:05:00.000Z'));
  store.db.query('INSERT INTO accounts(id,name,password) VALUES (1,?,?),(2,?,?)').run('synthetic-owner', 'x', 'synthetic-other', 'y');
  store.mint(1, 'sk-all');
  store.mint(1, 'sk-tasks', undefined, ['tasks:read']);
  store.mint(2, 'sk-other');
  mail = new MailService(store, fakeGmailSource(fake), { unitsPerMinute: 4800, wake: false });
  app = application(store, { google: new GoogleCalendar(store, null, fetch, null), mail });
});
afterEach(() => fake.stop());

describe('card 24: HTML mail', () => {
  test('sync keeps sanitized HTML out of the message json; hasHtml on thread messages; images=0', async () => {
    await mail.sync(1);
    const stored = store.db.query("SELECT json FROM mail_messages WHERE account=1 AND id='h1'").get() as { json: string };
    expect(stored.json).not.toContain('<table');
    expect(stored.json).not.toContain('hasHtml');
    const thread = (await call('/api/v1/mail/thread?id=t-h1')).body;
    expect(thread.messages.map((m: any) => m.hasHtml)).toEqual([true]);
    const { body } = await call('/api/v1/mail/messages/h1/html');
    expect(body).toMatchObject({ tooBig: false, images: 4 });
    expect(body.html).toContain('<table class="wrap" width="600"');
    expect(body.html).toContain('/api/v1/mail/image?s=');
    expect(body.html).not.toContain(fake.url + '/images/logo.png"');
    const off = (await call('/api/v1/mail/messages/h1/html?images=0')).body;
    expect(off.images).toBe(4);
    expect(off.html).not.toContain('/api/v1/mail/image');
    expect(off.html).toContain(`src="${BLANK_GIF}"`);
    const hostile = (await call('/api/v1/mail/messages/h2/html')).body.html as string;
    for (const gone of ['<script', 'onerror', 'javascript', '<iframe', '<meta']) expect(hostile).not.toContain(gone);
  });

  test('a mail without an HTML part stores NULL; one over 1 MB answers tooBig', async () => {
    fake.addMessage('home', { id: 'big', kind: 'news', account: 'home', from: 'Big Sender', email: 'big@example.test', subject: 'Huge', body: ['plain'], minutesAgo: 5,
      html: () => `<p>${'x'.repeat(1_100_000)}</p>` });
    await mail.sync(1);
    expect((await call('/api/v1/mail/messages/big/html')).body).toEqual({ html: null, tooBig: true, images: 0 });
    expect((await call('/api/v1/mail/thread?id=t-big')).body.messages[0].hasHtml).toBe(true);
    store.db.query("UPDATE mail_html SET html=NULL,too_big=0 WHERE message_id='m2'").run();
    expect((await call('/api/v1/mail/thread?id=t-m2')).body.messages[0].hasHtml).toBe(false);
    expect((await call('/api/v1/mail/messages/m2/html')).body).toEqual({ html: null, tooBig: false, images: 0 });
  });

  test('a message synced before this card: one thread refresh on the first ask, charged and never waiting, then none', async () => {
    await mail.sync(1);
    store.db.exec('DELETE FROM mail_html');
    expect((await call('/api/v1/mail/thread?id=t-h1')).body.messages[0].hasHtml).toBe(true);
    const before = fake.hits('threads/t-h1'), spent = mail.budget(1)!.spent.length;
    const [a, b] = await Promise.all([call('/api/v1/mail/messages/h1/html'), call('/api/v1/mail/messages/h1/html')]);
    expect(a.body.html).toContain('<table');
    expect(b.body.html).toBe(a.body.html);
    expect(fake.hits('threads/t-h1') - before).toBe(1);
    expect(mail.budget(1)!.spent.slice(spent).map((e) => e.units)).toEqual([120]);
    await call('/api/v1/mail/messages/h1/html?images=0');
    expect(fake.hits('threads/t-h1') - before).toBe(1);
    // No bulk backfill: other messages still have no row.
    expect((store.db.query('SELECT COUNT(*) n FROM mail_html').get() as { n: number }).n).toBe(1);
  });

  test("another account's id, an unknown id and a token without mail:read", async () => {
    await mail.sync(1);
    expect((await call('/api/v1/mail/messages/h1/html', 'sk-other')).status).toBe(404);
    expect((await call('/api/v1/mail/messages/nope/html')).status).toBe(404);
    expect((await call('/api/v1/mail/messages/h1/html', 'sk-tasks')).status).toBe(403);
    expect((await call('/api/v1/mail/messages/h1/html', null)).status).toBe(401);
  });

  test('the image route: the signature is the gate (no token needed); loopback images only in the demo', async () => {
    await mail.sync(1);
    const html = (await call('/api/v1/mail/messages/h1/html')).body.html as string;
    const path = html.match(/\/api\/v1\/mail\/image\?s=[\w-]+&(?:amp;)?u=[\w%.~-]+/)![0].replace('&amp;', '&');
    expect((await call(path.replace(/s=[\w-]+/, 's=forged'), null)).status).toBe(403);
    const demo = process.env.BTD_LOCAL_DEMO;
    try {
      delete process.env.BTD_LOCAL_DEMO;
      expect((await call(path, null)).status).toBe(404);
      process.env.BTD_LOCAL_DEMO = '1';
      const hits = fake.hits('images/');
      const ok = await call(path, null);
      expect(ok.status).toBe(200);
      expect(ok.res.headers.get('content-type')).toBe('image/png');
      expect(fake.hits('images/') - hits).toBe(1);
    } finally { if (demo === undefined) delete process.env.BTD_LOCAL_DEMO; else process.env.BTD_LOCAL_DEMO = demo; }
  });
});
