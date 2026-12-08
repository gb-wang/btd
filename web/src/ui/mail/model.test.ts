import { describe, expect, test } from 'bun:test';
import { GMAIL_API_CONSOLE, MAIL_KEY_HELP, flatRows, gmailNotice, gmailUrl, linkParts, mailAction, sections, taskDescription, without, type InboxResponse, type InboxRow } from './model';

const row = (id: string, kind: InboxRow['kind'], extra: Partial<InboxRow> = {}): InboxRow => ({ id, accountId: 'acc', from: { name: 'Syn Sender', email: 'syn@example.test' },
  subject: `Subject ${id}`, snippet: 'snippet', time: '2026-12-01T10:00:00Z', count: 1, labels: [], unread: false, pinned: false, kind, ...extra });
const inbox: InboxResponse = { pinned: [row('p1', 'people', { pinned: true })], people: [row('a', 'people'), row('b', 'people')], newsletters: [], notifications: [row('n1', 'notification')] };

describe('sections', () => {
  test('keeps order, hides empty ones, counts rows', () => {
    expect(sections(inbox).map((s) => [s.title, s.count])).toEqual([['Pinned', 1], ['People', 2], ['Notifications', 1]]);
  });
  test('flat order skips collapsed sections; without removes a row everywhere', () => {
    expect(flatRows(inbox).map((r) => r.id)).toEqual(['p1', 'a', 'b', 'n1']);
    expect(flatRows(inbox, new Set(['people'])).map((r) => r.id)).toEqual(['p1', 'n1']);
    expect(flatRows(without(inbox, 'a')).map((r) => r.id)).toEqual(['p1', 'b', 'n1']);
  });
});

describe('keyboard map', () => {
  const key = (k: string, mods: Partial<KeyboardEvent> = {}, editor = false) => mailAction({ key: k, metaKey: false, ctrlKey: false, altKey: false, ...mods } as KeyboardEvent, editor);
  test('pigeon keys and btd additions', () => {
    expect(['j', 'k', 'ArrowDown', 'ArrowUp', 'Enter', 'Escape', 'p', '/', 't'].map((k) => key(k)))
      .toEqual(['next', 'previous', 'next', 'previous', 'open', 'close', 'pin', 'search', 'task']);
    expect(key('J')).toBe('next');
  });
  test('Gmail actions and compose keys', () => {
    expect(['e', 'u', 's', 'l', '#', 'h', 'r', 'a', 'f', 'c'].map((k) => key(k)))
      .toEqual(['archive', 'unread', 'star', 'labels', 'trash', 'snooze', 'reply', 'replyAll', 'forward', 'compose']);
  });
  test('modified keys and others do nothing', () => {
    expect(key('e', { metaKey: true })).toBeNull();
    expect(key('q')).toBeNull();
  });
  test('card 29: Shift A sets aside, Shift E marks all done, x selects, z undoes; plain a stays Reply all', () => {
    expect([key('A', { shiftKey: true }), key('E', { shiftKey: true }), key('x'), key('z'), key('a')]).toEqual(['aside', 'allDone', 'select', 'undo', 'replyAll']);
  });
  test('with the editor focused only send and close work', () => {
    expect(['e', 'r', 'c', '#', 'j', '/', 'Enter'].map((k) => key(k, {}, true))).toEqual([null, null, null, null, null, null, null]);
    expect(key('Enter', { metaKey: true }, true)).toBe('send');
    expect(key('Enter', { ctrlKey: true }, true)).toBe('send');
    expect(key('Escape', {}, true)).toBe('close');
    expect(key('Enter', { metaKey: true })).toBeNull();
  });
  test('help lists every key', () => {
    const keys = MAIL_KEY_HELP.map(([k]) => k).join(' ');
    for (const k of ['e', 'u', 's', 'l', '#', 'h', 'r', 'a', 'f', 'c']) expect(keys.split(/[ /]+/)).toContain(k);
  });
});

describe('task from mail', () => {
  test('description holds subject, sender, date and the mail reference', () => {
    expect(taskDescription(row('t-1', 'people', { subject: 'Quarterly plan' })))
      .toBe('From mail: Quarterly plan, Syn Sender <syn@example.test>, 2026-12-01 (mail:t-1)');
    expect(taskDescription(row('t-2', 'people', { subject: '', from: { email: 'x@example.test' } }))).toBe('From mail: (no subject), x@example.test, 2026-12-01 (mail:t-2)');
  });
  test('Gmail link', () => expect(gmailUrl('18c2f')).toBe('https://mail.google.com/mail/u/0/#all/18c2f'));
});

describe('links in plain text', () => {
  test('only http links become links; trailing punctuation stays text', () => {
    expect(linkParts('See https://example.test/a?b=1. Or javascript:alert(1)')).toEqual([
      { text: 'See ' }, { text: 'https://example.test/a?b=1', href: 'https://example.test/a?b=1' }, { text: '. Or javascript:alert(1)' }]);
  });
});

describe('gmailNotice (cards 22, 23)', () => {
  const lastError = { status: 403, reason: 'accessNotConfigured', message: 'Gmail API has not been used', kind: 'disabled' as const, at: '2026-12-01T09:30:00Z',
    hint: "Turn on the Gmail API in btd's Google Cloud project, wait a few minutes, then press Sync." };
  const now = new Date('2026-12-01T12:00:00Z');
  const clock = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  test('while syncing the old error is a quiet last try line, with Google\'s words', () => {
    expect(gmailNotice({ syncing: true, lastError, error: lastError.hint, threads: 51, syncedAt: '2026-11-30T10:00:00Z' }, now)).toEqual({ progress: 'Syncing, 51 threads so far', paused: null,
      problem: { quiet: true, text: `Last try failed at ${clock(lastError.at)}: ${lastError.hint}`, link: GMAIL_API_CONSOLE, reconnect: false },
      detail: 'Google: 403 accessNotConfigured · Gmail API has not been used' });
  });
  test('first sync: N of M with the time left at 40 a minute; a pause is quiet and replaces the hint', () => {
    const limited = { ...lastError, status: 403, reason: 'userRateLimitExceeded', kind: 'rateLimit' as const, message: 'User-rate limit exceeded', hint: 'Google asked btd to slow down.' };
    expect(gmailNotice({ syncing: true, error: null, threads: 71, syncedAt: null, progress: { done: 71, total: 230 } }, now).progress).toBe('First sync: 71 of 230 threads · about 4 min left');
    const paused = gmailNotice({ syncing: false, lastError: limited, error: 'x', threads: 71, syncedAt: null, progress: { done: 71, total: 230 }, retryAt: '2026-12-01T15:42:00Z' }, now);
    expect(paused).toEqual({ progress: 'First sync: 71 of 230 threads', problem: null, detail: 'Google: 403 userRateLimitExceeded · User-rate limit exceeded',
      paused: `Paused by Google's per minute limit. btd continues at ${new Date('2026-12-01T15:42:00Z').toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}.` });
    expect(gmailNotice({ error: null, threads: 3, retryAt: '2026-12-01T11:00:00Z' }, now).paused).toBeNull();
  });
  test('not syncing: the hint, with Reconnect for a missing permission', () => {
    expect(gmailNotice({ syncing: false, lastError: { ...lastError, kind: 'permission', hint: 'Reconnect Gmail' }, error: 'x', threads: 0 }).problem).toEqual({ quiet: false, text: 'Reconnect Gmail', link: undefined, reconnect: true });
    expect(gmailNotice({ error: 'Gmail returned 403', threads: 0 })).toMatchObject({ problem: { quiet: false, text: 'Gmail returned 403' }, detail: null });
    expect(gmailNotice({ syncing: false, lastError: null, error: null, threads: 3 })).toEqual({ progress: null, paused: null, problem: null, detail: null });
  });
});
