import { describe, expect, test } from 'bun:test';
import type { State, WorkItem, WorkItemFeed } from '@btd/shared/work-items';
import { makeFeed, rank, reason, sections } from './feed';

const TODAY = '2026-03-10';
const state = (id: string, group: State['group']): State => ({ id, project_id: 'p', name: id, color: '#888888', group, sequence: 1, default: false });
const item = (id: string, fields: Partial<WorkItem> = {}): WorkItem => ({
  id, project_id: 'p', sequence_id: 1, key: 'SYN-' + id, name: 'Synthetic ' + id, description: '', state_id: 'todo', priority: 'none', label_ids: [], parent_id: null,
  sub_issues_count: 0, start_date: null, target_date: null, sort_order: 65535, completed_at: null, archived_at: null,
  created_at: '2026-03-09T12:00:00', updated_at: '2026-03-09T12:00:00', ...fields,
});
const feedOf = (items: WorkItem[]): WorkItemFeed => ({
  projects: [{ id: 'p', identifier: 'SYN', name: 'Synthetic', color: '#4F6BED', archived_on: null }],
  states: [state('back', 'backlog'), state('todo', 'unstarted'), state('doing', 'started'), state('done', 'completed'), state('gone', 'cancelled')], labels: [], items,
});
const at = (day: string) => Date.parse(day + 'T12:00:00');

describe('dashboard feed', () => {
  test('groups each open item once, and leaves closed and archived items out', () => {
    const ranked = rank(feedOf([
      item('late', { target_date: '2026-03-08' }), item('doing', { state_id: 'doing', target_date: '2026-03-20' }), item('today', { target_date: TODAY }),
      item('soon', { target_date: '2026-03-13' }), item('vip', { priority: 'high' }), item('loose'), item('far', { target_date: '2026-05-01' }),
      item('done', { state_id: 'done', target_date: TODAY }), item('gone', { state_id: 'gone' }), item('arch', { archived_at: '2026-03-01T00:00:00Z' }),
    ]), TODAY, {}, at(TODAY));
    expect(ranked.map((e) => [e.item.id, e.group])).toEqual([
      ['late', 'overdue'], ['doing', 'doing'], ['today', 'today'], ['soon', 'upcoming'], ['vip', 'important'], ['loose', 'revisit'], ['far', 'later'],
    ]);
    expect(ranked.every((e) => e.score >= 0 && e.score <= 100)).toBe(true);
  });

  test('overdue work fades after three unattended days, and opening it restores it', () => {
    const stale = item('stale', { target_date: '2026-02-24', created_at: '2026-02-01T12:00:00' });
    const [faded] = rank(feedOf([stale]), TODAY, {}, at(TODAY));
    expect(faded!.group).toBe('olderOverdue');
    expect(faded!.score).toBe(Math.round(90 * 0.5 ** (11 / 7)));
    const [revived] = rank(feedOf([stale]), TODAY, { stale: '2026-03-10T09:00:00' }, at(TODAY));
    expect([revived!.group, revived!.score]).toEqual(['overdue', 90]);
    // An opening in the future does not count.
    expect(rank(feedOf([stale]), TODAY, { stale: '2026-04-01T09:00:00' }, at(TODAY))[0]!.group).toBe('olderOverdue');
  });

  test('every required item stays; recommendations keep their reservations and leave later deadlines out', () => {
    const items = [
      ...Array.from({ length: 20 }, (_, i) => item('od' + i, { target_date: '2026-03-09' })),
      ...Array.from({ length: 9 }, (_, i) => item('wk' + i, { target_date: '2026-03-12' })),
      ...Array.from({ length: 5 }, (_, i) => item('im' + i, { priority: 'medium' })),
      ...Array.from({ length: 3 }, (_, i) => item('un' + i)),
      item('far', { target_date: '2026-06-01' }),
    ];
    const feed = makeFeed(rank(feedOf(items), TODAY, {}, at(TODAY)));
    const count = (prefix: string) => feed.entries.filter((e) => e.item.id.startsWith(prefix)).length;
    expect([count('od'), count('wk'), count('im'), count('un'), count('far')]).toEqual([20, 6, 4, 2, 0]);
    expect(feed.remaining.length).toBe(5);
  });

  test('sections follow their best score; reasons say why', () => {
    const ranked = rank(feedOf([item('a', { target_date: '2026-03-12' }), item('b', { state_id: 'doing' }), item('c', { target_date: '2026-03-07' })]), TODAY, {}, at(TODAY));
    expect(sections(ranked).map((s) => s.group)).toEqual(['overdue', 'doing', 'upcoming']);
    expect(ranked.map((e) => reason(e, TODAY))).toEqual(['3 days overdue', 'In progress', 'Due in 2 days']);
  });
});
