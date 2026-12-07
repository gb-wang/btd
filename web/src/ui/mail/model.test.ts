import { describe, expect, test } from 'bun:test';
import { flatRows, gmailUrl, linkParts, mailAction, sections, taskDescription, without, type InboxResponse, type InboxRow } from './model';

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
  const key = (k: string, mods: Partial<KeyboardEvent> = {}) => mailAction({ key: k, metaKey: false, ctrlKey: false, altKey: false, ...mods } as KeyboardEvent);
  test('pigeon keys and btd additions', () => {
    expect(['j', 'k', 'ArrowDown', 'ArrowUp', 'Enter', 'Escape', 'e', 'p', '/', 't'].map((k) => key(k)))
      .toEqual(['next', 'previous', 'next', 'previous', 'open', 'close', 'done', 'pin', 'search', 'task']);
    expect(key('J')).toBe('next');
  });
  test('modified keys and others do nothing', () => {
    expect(key('e', { metaKey: true })).toBeNull();
    expect(key('x')).toBeNull();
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
