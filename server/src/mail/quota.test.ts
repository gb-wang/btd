// Card 23: the first sync stays inside Gmail's per user quota and pauses on a rate limit. Fake Gmail, fake clock.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { TaskDatabase } from '../store';
import { startFakeGmail, type FakeGmail } from './fakeGmail';
import { GmailProvider } from './gmailProvider';
import { GMAIL_UNITS_PER_MINUTE, MailService, type MailSource } from './mail';

let fake: FakeGmail, store: TaskDatabase, mail: MailService, now: number, slept: number[], onSleep: (() => Promise<void>) | null;
const T0 = Date.parse('2026-12-05T10:05:00.000Z');
const provider = () => new GmailProvider({ accountId: 'gmail', baseUrl: fake.url, getToken: async () => fake.tokenFor('home'), sleep: async () => {} });
const source: MailSource = () => ({ provider: provider(), canModify: true });
const build = (unitsPerMinute = GMAIL_UNITS_PER_MINUTE) => {
  mail = new MailService(store, source, { unitsPerMinute, wake: false, sleep: async (ms) => { slept.push(ms); now += ms; await onSleep?.(); } });
};
beforeEach(() => {
  fake = startFakeGmail(); now = T0; slept = []; onSleep = null;
  store = new TaskDatabase(':memory:', () => new Date(now));
  store.db.query('INSERT INTO accounts(id,name,password) VALUES (1,?,?)').run('synthetic-owner', 'x');
  build();
});
afterEach(() => fake.stop());

/** The most units spent in any rolling 60 s window. */
const peak = (spent: { at: number; units: number }[]) => Math.max(0, ...spent.map((e) => spent.filter((x) => x.at > e.at - 60_000 && x.at <= e.at).reduce((n, x) => n + x.units, 0)));
const limited = (message = 'User-rate limit exceeded') => ({ status: 403, reason: 'userRateLimitExceeded', message });
const retryAt = () => (store.db.query('SELECT retry_at FROM mail_sync WHERE account=1').get() as { retry_at: string | null }).retry_at;

describe('card 23: quota budget', () => {
  test('a 400 thread first sync never spends more than 4,800 units in any 60 s window; progress ends at total', async () => {
    for (let i = 0; i < 391; i++) fake.addMessage('home', { id: `bulk-${i}`, kind: 'people', account: 'home', from: 'Syn Bulk', email: 'bulk@example.test', subject: `Bulk ${i}`, body: ['x'], minutesAgo: 10 + i });
    const seen: { done: number; total: number }[] = [];
    onSleep = async () => { const p = mail.status(1).progress; if (p) seen.push(p); };
    await mail.sync(1);
    const { progress, threads, syncedAt } = mail.status(1);
    expect(progress!.total).toBeGreaterThanOrEqual(400);
    expect(progress).toEqual({ done: progress!.total, total: progress!.total });
    expect(threads).toBe(progress!.total);
    expect(syncedAt).not.toBeNull();
    expect(peak(mail.budget(1)!.spent)).toBeLessThanOrEqual(4800);
    expect(now - T0).toBeGreaterThan(9 * 60_000); // 400 full threads at 120 units: about 10 minutes
    expect(seen.length).toBeGreaterThan(3);
    expect(seen.some((p) => p.done > 0 && p.done < p.total)).toBe(true);
  });

  test('actions during a sync are not delayed and are charged', async () => {
    build(1200);
    await mail.sync(1); // fills the copy
    store.db.query('UPDATE mail_sync SET cursor=NULL').run();
    store.db.query('UPDATE mail_threads SET history_id=NULL').run();
    const id = (store.db.query('SELECT id FROM mail_threads LIMIT 1').get() as { id: string }).id;
    let acted = false;
    onSleep = async () => {
      if (acted) return;
      acted = true;
      const sleeps = slept.length, spent = mail.budget(1)!.spent.length;
      await mail.archive(1, { id });
      expect(slept.length).toBe(sleeps);
      expect(mail.budget(1)!.spent.slice(spent).map((e) => e.units)).toEqual([10, 120]);
    };
    await mail.sync(1);
    expect(acted).toBe(true);
  });
});

describe('card 23: a rate limit pauses', () => {
  test('a userRateLimitExceeded 403 makes 1 call and pauses 60 s, then 120 s, up to 15 min', async () => {
    const pauses: number[] = [];
    for (let i = 0; i < 6; i++) {
      fake.fail('profile', [limited()]);
      const before = fake.hits('profile');
      await mail.sync(1);
      expect(fake.hits('profile') - before).toBe(1);
      pauses.push((Date.parse(retryAt()!) - now) / 1000);
      expect(mail.status(1)).toMatchObject({ retryAt: retryAt(), lastError: { kind: 'rateLimit' } });
      now = Date.parse(retryAt()!) + 1;
    }
    expect(pauses).toEqual([60, 120, 240, 480, 900, 900]);
  });

  test('"Retry after <time>" in the message and Retry-After win when later', async () => {
    fake.fail('profile', [limited('User-rate limit exceeded.  Retry after 2026-12-05T10:30:00.000Z')]);
    await mail.sync(1);
    expect(retryAt()).toBe('2026-12-05T10:30:00.000Z');
    now = Date.parse('2026-12-05T10:31:00.000Z');
    fake.fail('profile', [{ status: 429, reason: 'rateLimitExceeded', retryAfter: 600 }]);
    await mail.sync(1);
    expect(retryAt()).toBe(new Date(now + 600_000).toISOString());
  });

  test('no Gmail call before retry_at; the run after it uses half the budget, a clean run brings the full one back', async () => {
    build(1200);
    fake.fail('threads/', [limited()], 2);
    await mail.sync(1);
    expect(mail.status(1).progress).toMatchObject({ done: 2 });
    const calls = fake.hits('');
    await mail.sync(1); await mail.tick();
    now += 59_000;
    await mail.sync(1);
    expect(fake.hits('')).toBe(calls);
    expect(mail.status(1).syncing).toBe(false);
    now += 2_000;
    const caps: number[] = [];
    onSleep = async () => { caps.push(mail.budget(1)!.cap); };
    await mail.sync(1);
    expect(caps.length).toBeGreaterThan(0);
    expect(new Set(caps)).toEqual(new Set([600]));
    expect(mail.status(1)).toMatchObject({ retryAt: null, lastError: null, syncing: false });
    expect(mail.budget(1)!.cap).toBe(1200);
  });

  test('a 5xx still retries inside the call', async () => {
    fake.fail('profile', [{ status: 503, reason: 'backendError' }]);
    await mail.sync(1);
    expect(fake.hits('profile')).toBe(2);
    expect(mail.status(1).lastError).toBeNull();
  });
});
