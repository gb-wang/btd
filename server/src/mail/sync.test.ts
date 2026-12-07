// Card 22: Gmail errors keep Google's reason, map to a plain hint, rate limits retry, the first sync resumes. Fake Gmail only.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { TaskDatabase } from '../store';
import { startFakeGmail, type FakeGmail } from './fakeGmail';
import { GmailApiError, GmailProvider } from './gmailProvider';
import { gmailHint, MailService, type MailSource } from './mail';

let fake: FakeGmail, store: TaskDatabase, mail: MailService, slept: number[];
const provider = (threadsPerSecond?: number) => new GmailProvider({ accountId: 'gmail', baseUrl: fake.url, getToken: async () => fake.tokenFor('home'),
  sleep: async (ms) => { slept.push(ms); }, threadsPerSecond });
const source: MailSource = () => ({ provider: provider(), canModify: true });
beforeEach(() => {
  fake = startFakeGmail(); slept = [];
  store = new TaskDatabase(':memory:', () => new Date('2026-12-05T10:05:00.000Z'));
  store.db.query('INSERT INTO accounts(id,name,password) VALUES (1,?,?)').run('synthetic-owner', 'x');
  mail = new MailService(store, source);
});
afterEach(() => fake.stop());

const DISABLED = { status: 403, reason: 'accessNotConfigured', message: 'Gmail API has not been used in project 123456 before or it is disabled. Enable it by visiting https://console.developers.google.com/apis/api/gmail.googleapis.com/overview?project=123456 then retry.' };

describe('card 22: why Gmail failed', () => {
  test('each reason maps to its hint', () => {
    expect(gmailHint({ status: 403, reason: 'accessNotConfigured', message: '' })).toMatchObject({ kind: 'disabled', hint: "Turn on the Gmail API in btd's Google Cloud project, wait a few minutes, then press Sync." });
    expect(gmailHint({ status: 403, reason: 'SERVICE_DISABLED', message: '' }).kind).toBe('disabled');
    expect(gmailHint({ status: 403, reason: 'forbidden', message: 'Gmail API has not been used in project 9 before' }).kind).toBe('disabled');
    for (const reason of ['insufficientPermissions', 'ACCESS_TOKEN_SCOPE_INSUFFICIENT'])
      expect(gmailHint({ status: 403, reason, message: '' })).toMatchObject({ kind: 'permission', hint: "Reconnect Gmail and leave the Gmail box ticked on Google's page." });
    for (const [status, reason] of [[429, ''], [403, 'rateLimitExceeded'], [403, 'userRateLimitExceeded']] as const)
      expect(gmailHint({ status, reason, message: '' })).toMatchObject({ kind: 'rateLimit', hint: 'Google asked btd to slow down. btd retries on its own.' });
    expect(gmailHint({ status: 500, reason: 'backendError', message: 'Backend Error' })).toMatchObject({ kind: 'other', hint: 'Gmail returned 500: Backend Error' });
  });

  test('a disabled API on profile stores the reason, the hint and no token or address', async () => {
    fake.fail('profile', [{ ...DISABLED, message: `${DISABLED.message} for me@home.example with ya29.a0SyntheticToken_123-abc and Bearer abcdefghijklmnopqrstuvwxyz0123456789` }]);
    await expect(mail.sync(1)).rejects.toBeInstanceOf(GmailApiError);
    const stored = (store.db.query('SELECT error FROM mail_sync WHERE account=1').get() as { error: string }).error;
    expect(stored).not.toContain('home.example');
    expect(stored).not.toContain('ya29');
    expect(stored).not.toContain('abcdefghijklmnop');
    const { lastError, error, syncing } = mail.status(1);
    expect(lastError).toMatchObject({ status: 403, reason: 'accessNotConfigured', kind: 'disabled', at: '2026-12-05T10:05:00.000Z' });
    expect(lastError!.message.length).toBeLessThanOrEqual(200);
    expect(error).toBe(lastError!.hint);
    expect(syncing).toBe(false);
    expect(mail.gmailStatus(1).lastError?.kind).toBe('disabled');
  });

  test('old plain text errors still read', () => {
    store.db.query("INSERT INTO mail_sync(account,error) VALUES (1,'Gmail returned 403')").run();
    expect(mail.status(1)).toMatchObject({ error: 'Gmail returned 403', lastError: { status: 0, message: 'Gmail returned 403', hint: 'Gmail returned 403', at: null } });
  });
});

describe('card 22: retries and pacing', () => {
  test('a rate limited getThread succeeds after retries, honouring Retry-After', async () => {
    const id = (await provider().listThreadIds()).ids[0]!;
    fake.fail('threads/', [{ status: 429, reason: 'rateLimitExceeded', retryAfter: 3 }, { status: 403, reason: 'userRateLimitExceeded' }, { status: 503, reason: 'backendError' }]);
    expect((await provider().getThread(id)).id).toBe(id);
    expect(slept).toEqual([3000, 2000, 4000]);
    expect(fake.hits('threads/')).toBe(4);
  });
  test('gives up after 5 tries', async () => {
    fake.fail('threads/', Array(6).fill({ status: 429, reason: 'rateLimitExceeded' }));
    await expect(provider().getThread('t-x')).rejects.toMatchObject({ status: 429, reason: 'rateLimitExceeded' });
    expect(fake.hits('threads/')).toBe(5);
    expect(slept).toEqual([1000, 2000, 4000, 8000]);
  });
  test('a 404 or a plain permission 403 does not retry', async () => {
    await expect(provider().getThread('t-missing')).rejects.toMatchObject({ status: 404 });
    fake.fail('threads/', [{ status: 403, reason: 'insufficientPermissions', message: 'Request had insufficient authentication scopes.' }]);
    await expect(provider().getThread('t-any')).rejects.toMatchObject({ status: 403, reason: 'insufficientPermissions' });
    expect(fake.hits('threads/')).toBe(2);
    expect(slept).toEqual([]);
  });
  test('getThread is paced to 8 a second', async () => {
    const p = provider(8), ids = (await p.listThreadIds()).ids;
    for (const id of ids) await p.getThread(id);
    expect(ids.length).toBeGreaterThan(8);
    // A burst of 8, then each further call waits its 125 ms slot.
    expect(slept.length).toBe(ids.length - 8);
    expect(slept.every((ms) => ms > 0 && ms <= 125)).toBe(true);
  });
});

describe('card 22: the first sync resumes', () => {
  test('a full sync that fails at thread 4 reruns only the remaining threads; status keeps lastError until success', async () => {
    const total = (await provider().listThreadIds({ labelIds: ['INBOX'] })).ids.length;
    fake.fail('threads/', [{ status: 400, reason: 'failedPrecondition', message: 'Precondition check failed.' }], 3);
    await expect(mail.sync(1)).rejects.toBeInstanceOf(GmailApiError);
    expect(mail.status(1)).toMatchObject({ threads: 3, syncedAt: null, lastError: { status: 400, kind: 'other', hint: 'Gmail returned 400: Precondition check failed.' } });
    const before = fake.hits('threads/');
    const run = mail.sync(1);
    expect(mail.status(1)).toMatchObject({ syncing: true, lastError: { status: 400 } });
    await run;
    expect(fake.hits('threads/') - before).toBe(total - 3);
    expect(mail.status(1)).toMatchObject({ syncing: false, lastError: null, error: null, threads: total });
  });
  test('a thread whose historyId changed is fetched again', async () => {
    await mail.sync(1);
    store.db.query('UPDATE mail_sync SET cursor=NULL').run(); // forces the next sync to be full
    const [first] = (await provider().listThreadIds({ labelIds: ['INBOX'] })).ids;
    fake.modifyThread('home', first!, ['Label_2'], []);
    const before = fake.hits('threads/');
    await mail.sync(1);
    expect(fake.hits('threads/') - before).toBe(1);
  });
});
