import { describe, expect, test } from 'bun:test';
import type { WorkItem, WorkItemFeed } from '@btd/shared/work-items';
import type { InboxRow } from '../../ui/mail/model';
import { dayOf, groupByDay, groupTasks, hourTotals, mailKind, matchesMail, moveId, duration, urgencyOf } from './model';

// Synthetic rows only. Today is Tuesday 2026-12-08 in local time.
const TODAY = '2026-12-08';
const at = (day: string, hh = '09') => new Date(`${day}T${hh}:00:00`).toISOString();
const row = (id: string, p: Partial<InboxRow> = {}): InboxRow => ({ id, accountId: 'a', from: { name: 'Sam Rivera', email: 'sam@example.com' }, subject: `Subject ${id}`,
  snippet: '', time: at(TODAY), count: 1, labels: [], unread: false, pinned: false, kind: 'people', ...p });

describe('mail rows', () => {
  test('day groups: today, yesterday, this week, earlier', () => {
    expect(dayOf(at('2026-12-08'), TODAY)).toBe('Today');
    expect(dayOf(at('2026-12-07'), TODAY)).toBe('Yesterday');
    expect(dayOf(at('2026-12-02'), TODAY)).toBe('This week');
    expect(dayOf(at('2026-11-20'), TODAY)).toBe('Earlier');
  });
  test('groupByDay keeps newest first and drops empty groups', () => {
    const g = groupByDay([row('old', { time: at('2026-11-01') }), row('new', { time: at(TODAY, '11') }), row('mid', { time: at(TODAY, '08') })], TODAY);
    expect(g.map((x) => [x.title, x.rows.map((r) => r.id)])).toEqual([['Today', ['new', 'mid']], ['Earlier', ['old']]]);
  });
  test('kinds: receipts beat notifications; newsletters and people stay', () => {
    expect(mailKind(row('r', { kind: 'notification', subject: 'Your receipt from Example Store' }))).toBe('receipts');
    expect(mailKind(row('i', { kind: 'people', subject: 'Invoice #2041 for December' }))).toBe('receipts');
    expect(mailKind(row('n', { kind: 'notification', subject: 'New sign in' }))).toBe('notifications');
    expect(mailKind(row('l', { kind: 'newsletter' }))).toBe('newsletters');
    expect(mailKind(row('p'))).toBe('people');
  });
  test('filters and search', () => {
    const important = new Set(['p']);
    expect(matchesMail(row('p'), 'important', '', important)).toBe(true);
    expect(matchesMail(row('q'), 'important', '', important)).toBe(false);
    expect(matchesMail(row('n', { kind: 'notification' }), 'notifications', '', important)).toBe(true);
    expect(matchesMail(row('n', { kind: 'notification' }), 'all', 'rivera', important)).toBe(true);
    expect(matchesMail(row('n', { kind: 'notification' }), 'all', 'nobody', important)).toBe(false);
  });
  test('card 48: from: and subject: narrow the search', () => {
    const none = new Set<string>();
    const r = row('s', { subject: 'Invoice for Sam', snippet: 'from the team' });
    expect(matchesMail(r, 'all', 'from:rivera', none)).toBe(true);
    expect(matchesMail(r, 'all', 'from:team', none)).toBe(false);
    expect(matchesMail(r, 'all', 'subject:invoice', none)).toBe(true);
    expect(matchesMail(r, 'all', 'subject:team', none)).toBe(false);
    expect(matchesMail(r, 'all', 'FROM:SAM@example.com team', none)).toBe(true);
  });
  test('urgency is the due date only', () => {
    expect(urgencyOf(row('a', { due: { date: '2026-12-07', time: null, overdue: true } }), TODAY)).toBe('late');
    expect(urgencyOf(row('a', { due: { date: TODAY, time: null, overdue: false } }), TODAY)).toBe('today');
    expect(urgencyOf(row('a', { due: { date: '2026-12-11', time: null, overdue: false } }), TODAY)).toBe('soon');
    expect(urgencyOf(row('a', { due: { date: '2026-12-20', time: null, overdue: false } }), TODAY)).toBe('later');
    expect(urgencyOf(row('a'), TODAY)).toBe('none');
  });
});

const item = (id: string, p: Partial<WorkItem> = {}): WorkItem => ({ id, project_id: 'p1', sequence_id: 1, key: `SYN-${id}`, name: `Task ${id}`, description: '', state_id: 's1',
  priority: 'none', label_ids: [], parent_id: null, sub_issues_count: 0, start_date: null, target_date: null, sort_order: 0, completed_at: null, archived_at: null,
  created_at: at(TODAY), updated_at: at(TODAY), ...p });
const feed: WorkItemFeed = {
  projects: [{ id: 'p1', identifier: 'SYN', name: 'Synthetic', color: '#0072f5', archived_on: null }, { id: 'p2', identifier: 'HOME', name: 'Household', color: '#45a557', archived_on: null }],
  states: [{ id: 's1', project_id: 'p1', name: 'Todo', color: '', group: 'unstarted', sequence: 1, default: true },
    { id: 's2', project_id: 'p1', name: 'Done', color: '', group: 'completed', sequence: 2, default: false },
    { id: 's3', project_id: 'p2', name: 'Todo', color: '', group: 'unstarted', sequence: 1, default: true }],
  labels: [],
  items: [item('a', { priority: 'urgent', target_date: '2026-12-09' }), item('b'), item('c', { state_id: 's2' }), item('d', { project_id: 'p2', state_id: 's3', target_date: '2026-12-30' }),
    item('e', { archived_at: at(TODAY) })],
};

describe('tasks', () => {
  test('every open task grouped by project, with progress', () => {
    const g = groupTasks(feed, 'all', TODAY);
    expect(g.map((x) => [x.project.identifier, x.open.map((i) => i.id), x.done, x.total])).toEqual([['SYN', ['a', 'b'], 1, 3], ['HOME', ['d'], 0, 1]]);
  });
  test('filters: important, this week, no date', () => {
    expect(groupTasks(feed, 'important', TODAY).flatMap((x) => x.open.map((i) => i.id))).toEqual(['a']);
    expect(groupTasks(feed, 'week', TODAY).flatMap((x) => x.open.map((i) => i.id))).toEqual(['a']);
    expect(groupTasks(feed, 'nodate', TODAY).flatMap((x) => x.open.map((i) => i.id))).toEqual(['b']);
  });
});

describe('goals and screen time', () => {
  test('moveId moves one place and stops at the ends', () => {
    expect(moveId(['a', 'b', 'c'], 'b', -1)).toEqual(['b', 'a', 'c']);
    expect(moveId(['a', 'b', 'c'], 'c', 1)).toEqual(['a', 'b', 'c']);
  });
  test('hour totals add the categories; durations read short', () => {
    expect(hourTotals([{ work: 600, social: 60 }, {}, { work: 30 }])).toEqual([660, 0, 30]);
    expect(duration(0)).toBe('0m');
    expect(duration(59 * 60)).toBe('59m');
    expect(duration(3 * 3600 + 5 * 60)).toBe('3h 5m');
  });
});
