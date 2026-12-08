// Card 39: the audit's mail holes 1 to 6, 8, 15 and 17 (runs/btd/reports/audit-2026-12-08.md section 3). Fake Gmail, synthetic fixtures, fixed clock.
import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { TaskDatabase } from '../store';
import { startFakeGmail, type FakeGmail } from './fakeGmail';
import { fakeGmailSource, MailService } from './mail';

let fake: FakeGmail, store: TaskDatabase, mail: MailService, now: Date;
const HOUR = 3_600_000;
const later = (ms: number) => { now = new Date(now.valueOf() + ms); };
const build = () => { mail = new MailService(store, fakeGmailSource(fake), { unitsPerMinute: 1e9, wake: false, uploadsDir: join(tmpdir(), `btd-c39-${crypto.randomUUID()}`), timeZone: () => 'America/New_York' }); };
const labels = (id: string) => fake.threadLabels('home', id);
const snoozed = (id: string) => !!store.db.query('SELECT 1 FROM mail_snooze WHERE account=1 AND thread_id=?').get(id);
const inFolder = (name: string) => (mail.folder(1, name) as { id: string }[]).map((r) => r.id);
const silence = () => spyOn(console, 'error').mockImplementation(() => {});

beforeEach(async () => {
  fake = startFakeGmail();
  now = new Date('2026-12-08T15:00:00.000Z');
  store = new TaskDatabase(':memory:', () => now);
  store.db.query('INSERT INTO accounts(id,name,password) VALUES (1,?,?)').run('synthetic-owner', 'x');
  build();
  await mail.sync(1);
});
afterEach(() => fake.stop());

describe('hole 1: done ends a snooze', () => {
  test('snooze, then archive: the wake leaves it archived and read', async () => {
    await mail.snooze(1, { id: 't-m3', until: new Date(now.valueOf() + HOUR).toISOString() });
    await mail.archive(1, { id: 't-m3' });
    expect(snoozed('t-m3')).toBe(false);
    later(2 * HOUR);
    await mail.wakeSnoozed();
    expect(labels('t-m3')).not.toContain('INBOX');
  });
  test('snooze, then bulk done: the same', async () => {
    await mail.snooze(1, { id: 't-m2', until: new Date(now.valueOf() + HOUR).toISOString() });
    await mail.bulk(1, { ids: ['t-m2'], action: 'done' });
    later(2 * HOUR);
    await mail.wakeSnoozed();
    expect([snoozed('t-m2'), labels('t-m2').includes('INBOX')]).toEqual([false, false]);
  });
});

describe('hole 2: trash ends a snooze, and a wake never touches a trashed thread', () => {
  test('snooze, then trash', async () => {
    await mail.snooze(1, { id: 't-m3', until: new Date(now.valueOf() + HOUR).toISOString() });
    await mail.trash(1, { id: 't-m3' }, true);
    expect(snoozed('t-m3')).toBe(false);
    later(2 * HOUR);
    await mail.wakeSnoozed();
    expect(labels('t-m3')).not.toContain('INBOX');
  });
  test('a snooze row left on a trashed thread (older data) is dropped, not woken', async () => {
    await mail.trash(1, { id: 't-m2' }, true);
    store.db.query('INSERT INTO mail_snooze VALUES (1,?,?)').run('t-m2', now.toISOString());
    const before = fake.hits('threads/t-m2/modify');
    await mail.wakeSnoozed();
    expect([fake.hits('threads/t-m2/modify') - before, snoozed('t-m2')]).toEqual([0, false]);
  });
});

describe('hole 3: a full resync keeps threads btd holds state for', () => {
  test('a set aside thread with a due date and steps survives a cursor reset; remove() leaves no orphans', async () => {
    await mail.aside(1, { id: 't-m5', aside: true });
    mail.setDue(1, { id: 't-m5', date: '2026-12-20' });
    mail.setSteps(1, { id: 't-m5', steps: [{ text: 'Synthetic step', done: false }] });
    store.db.query('UPDATE mail_sync SET cursor=NULL WHERE account=1').run();
    await mail.sync(1);
    expect(inFolder('due')).toContain('t-m5');
    expect(inFolder('aside')).toContain('t-m5');
    // A thread Gmail no longer has goes with its btd state.
    await mail.snooze(1, { id: 't-m3', until: new Date(now.valueOf() + HOUR).toISOString() });
    mail.setDue(1, { id: 't-m3', date: '2026-12-21' });
    fake.deleteThread('home', 't-m3');
    store.db.query('UPDATE mail_sync SET cursor=NULL WHERE account=1').run();
    await mail.sync(1);
    const left = ['mail_meta', 'mail_snooze', 'mail_threads'].map((t) => store.db.query(`SELECT COUNT(*) n FROM ${t} WHERE account=1 AND ${t === 'mail_threads' ? 'id' : 'thread_id'}='t-m3'`).get() as { n: number });
    expect(left.map((r) => r.n)).toEqual([0, 0, 0]);
  });
});

describe('hole 4: a send goes out at most once', () => {
  test('Gmail delivers and then answers 500: the retry finds it in Sent and does not send again', async () => {
    silence();
    const { outboxId } = await mail.send(1, { to: ['someone@example.test'], subject: 'Synthetic once', body: 'x' });
    fake.failSendsAfterDelivery(1);
    later(11_000);
    await mail.sendDue();
    expect(fake.sent('home')).toHaveLength(1);
    const row = () => store.db.query('SELECT status,send_at,message_id FROM mail_outbox WHERE id=?').get(outboxId) as { status: string; send_at: string; message_id: string };
    // Backoff: not tried again on the next 5 s tick.
    expect(row().status).toBe('scheduled');
    expect(Date.parse(row().send_at)).toBeGreaterThan(now.valueOf() + 5_000);
    expect(row().message_id).toMatch(/^<[^<>\s]+@[^<>\s]+>$/);
    expect(fake.sent('home')[0]!.raw).toContain(`Message-ID: ${row().message_id}`);
    later(10 * 60_000);
    await mail.sendDue();
    expect([fake.sent('home').length, fake.sendAttempts('home'), row().status]).toEqual([1, 1, 'sent']);
  });
});

describe('hole 5: bulk undo restores only what the action changed, and survives a restart', () => {
  test('a star added after bulk done is kept; undo works from a new MailService', async () => {
    const { undo } = await mail.bulk(1, { ids: ['t-m2', 't-m3'], action: 'done' });
    build();
    await mail.star(1, { id: 't-m3', starred: true });
    const out = await mail.bulkUndo(1, { token: undo });
    expect(out.results.every((r: { ok: boolean }) => r.ok)).toBe(true);
    expect(labels('t-m3')).toEqual(expect.arrayContaining(['INBOX', 'STARRED']));
    expect(labels('t-m2')).toContain('INBOX');
    await expect(mail.bulkUndo(1, { token: undo })).rejects.toThrow();
  });
});

describe('hole 6: a thread deleted in Gmail does not retry forever', () => {
  test('wake drops the snooze on a 404', async () => {
    silence();
    await mail.snooze(1, { id: 't-m3', until: new Date(now.valueOf() + HOUR).toISOString() });
    fake.deleteThread('home', 't-m3');
    later(2 * HOUR);
    await mail.wakeSnoozed();
    expect(snoozed('t-m3')).toBe(false);
    const hits = fake.hits('threads/t-m3');
    await mail.wakeSnoozed();
    expect(fake.hits('threads/t-m3')).toBe(hits);
  });
  test('a reminder on a deleted thread clears after one try', async () => {
    silence();
    mail.remind(1, { id: 't-m5', at: new Date(now.valueOf() + HOUR).toISOString() });
    fake.deleteThread('home', 't-m5');
    later(2 * HOUR);
    await mail.checkReminders();
    const hits = fake.hits('threads/t-m5');
    await mail.checkReminders();
    expect(fake.hits('threads/t-m5')).toBe(hits);
  });
});

describe('hole 8: only real Gmail is metered', () => {
  test('a source that does not say metered gets no budget', () => {
    const plain = new MailService(store, fakeGmailSource(fake), { uploadsDir: join(tmpdir(), `btd-c39-${crypto.randomUUID()}`) });
    expect(plain.budget(1, undefined)).toBeNull();
    expect(plain.budget(1, true)).not.toBeNull();
  });
});

describe('hole 15: no stray upload folders', () => {
  test('a MailService on an in-memory database creates no uploads folder until a file arrives', () => {
    const plain = new MailService(store, fakeGmailSource(fake));
    expect(existsSync(plain.uploads.dir)).toBe(false);
  });
});

describe('hole 17: status counts unread without building the inbox', () => {
  test('same count as the inbox, with done and trashed threads, and no row rebuild', async () => {
    await mail.archive(1, { id: 't-m2' });
    await mail.trash(1, { id: 't-m5' }, true);
    const inbox = mail.inbox(1), expected = [...inbox.pinned, ...inbox.people, ...inbox.newsletters, ...inbox.notifications].filter((r) => r.unread).length;
    const spy = spyOn(MailService.prototype as unknown as { row: () => unknown }, 'row');
    expect(mail.status(1).unread).toBe(expected);
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
    expect(expected).toBeGreaterThan(0);
  });
});
