import { describe, expect, test } from 'bun:test';
import type { State, WorkItem, WorkItemFeed } from '@btd/shared/work-items';
import { DEFAULT_FILTERS, NO_FACETS, dropPatch, dueFacet, dueLabel, groupItems, sortOrderBetween, visibleItems } from './model';

const state = (id: string, project: string, group: State['group'], sequence: number): State => ({ id, project_id: project, name: id, color: '#888888', group, sequence, default: false });
const item = (id: string, fields: Partial<WorkItem> = {}): WorkItem => ({
  id, project_id: 'p', sequence_id: 1, key: 'SYN-' + id, name: 'Synthetic ' + id, description: '', state_id: 'todo', priority: 'none', label_ids: [], parent_id: null,
  sub_issues_count: 0, start_date: null, target_date: null, sort_order: 65535, completed_at: null, archived_at: null, created_at: '', updated_at: '', ...fields,
});
const feed: WorkItemFeed = {
  projects: [{ id: 'p', identifier: 'SYN', name: 'Synthetic', color: '#4F6BED', archived_on: null }, { id: 'q', identifier: 'OTH', name: 'Other', color: '#2E9E6B', archived_on: null }],
  states: [state('done', 'p', 'completed', 4), state('todo', 'p', 'unstarted', 2), state('back', 'p', 'backlog', 1), state('q-todo', 'q', 'unstarted', 1)],
  labels: [],
  items: [item('a', { sort_order: 2 }), item('b', { sort_order: 1 }), item('c', { state_id: 'done' }), item('d', { project_id: 'q', state_id: 'q-todo', priority: 'high' }),
    item('e', { parent_id: 'a', state_id: 'back' })],
};

describe('work item views', () => {
  test('one project groups by its own states, in Plane\'s order, sorted by sort order', () => {
    const groups = groupItems(feed, { ...DEFAULT_FILTERS, projectId: 'p', showSubItems: true }, 'state');
    expect(groups.map((g) => [g.id, g.items.map((i) => i.id)])).toEqual([['back', ['e']], ['todo', ['b', 'a']], ['done', ['c']]]);
  });

  test('across projects the groups are state groups; filters hide closed items and sub-items', () => {
    const groups = groupItems(feed, { ...DEFAULT_FILTERS, showClosed: false, showSubItems: false }, 'state');
    expect(groups.map((g) => [g.id, g.items.map((i) => i.id)])).toEqual([['backlog', []], ['unstarted', ['b', 'a', 'd']], ['started', []]]);
    expect(groupItems(feed, { ...DEFAULT_FILTERS, search: 'syn-d' }, 'none')[0]!.items.map((i) => i.id)).toEqual(['d']);
    expect(groupItems(feed, DEFAULT_FILTERS, 'priority').find((g) => g.id === 'high')!.items.map((i) => i.id)).toEqual(['d']);
  });

  test('a drop sets the state of the column, or the item\'s own project\'s state in that group', () => {
    const [, todo] = groupItems(feed, { ...DEFAULT_FILTERS, projectId: 'p' }, 'state');
    expect(dropPatch(todo!, feed.items[2]!, feed)).toEqual({ state_id: 'todo' });
    expect(dropPatch(todo!, feed.items[3]!, feed)).toBeNull();
    const unstarted = groupItems(feed, DEFAULT_FILTERS, 'state').find((g) => g.id === 'unstarted')!;
    expect(dropPatch(unstarted, feed.items[3]!, feed)).toEqual({ state_id: 'q-todo' });
    expect(dropPatch(groupItems(feed, DEFAULT_FILTERS, 'priority')[0]!, feed.items[0]!, feed)).toEqual({ priority: 'urgent' });
  });

  test('sort orders fall between neighbours, as in Plane', () => {
    expect(sortOrderBetween(item('x', { sort_order: 10 }), item('y', { sort_order: 20 }))).toBe(15);
    expect(sortOrderBetween(item('x', { sort_order: 10 }), undefined)).toBe(10010);
    expect(sortOrderBetween(undefined, item('y', { sort_order: 20 }))).toBe(-9980);
    expect(sortOrderBetween(undefined, undefined)).toBe(65535);
  });

  test('due dates read as words near today and flag overdue', () => {
    expect(dueLabel('2026-11-10', '2026-11-10')).toEqual({ text: 'Today', overdue: false });
    expect(dueLabel('2026-11-11', '2026-11-10').text).toBe('Tomorrow');
    expect(dueLabel('2026-11-08', '2026-11-10')).toMatchObject({ overdue: true });
  });
});

describe('filter bar facets', () => {
  const faceted: WorkItemFeed = {
    ...feed,
    labels: [{ id: 'l-p', project_id: 'p', name: 'Design', color: '', sort_order: 1, parent: null }, { id: 'l-q', project_id: 'q', name: 'design', color: '', sort_order: 1, parent: null }],
    items: [item('a', { label_ids: ['l-p'], target_date: '2026-11-10' }), item('b', { target_date: '2026-11-11', priority: 'urgent' }),
      item('c', { state_id: 'done', target_date: '2026-11-15' }), item('d', { project_id: 'q', state_id: 'q-todo', label_ids: ['l-q'] }), item('e', { target_date: '2026-12-30' })],
  };
  const ids = (facets: Partial<import('./model').Facets>) => visibleItems(faceted, DEFAULT_FILTERS, { ...NO_FACETS, ...facets }, '2026-11-11').map((i) => i.id);
  test('due buckets', () => {
    expect(dueFacet(null, '2026-11-11')).toBe('none');
    expect(dueFacet('2026-11-10', '2026-11-11')).toBe('overdue');
    expect(dueFacet('2026-11-18', '2026-11-11')).toBe('week');
    expect(dueFacet('2026-11-19', '2026-11-11')).toBe('later');
    expect(ids({ due: ['overdue', 'today'] })).toEqual(['a', 'b']);
    expect(ids({ due: ['none'] })).toEqual(['d']);
  });
  test('labels match by name across projects; facets combine', () => {
    expect(ids({ labels: ['DESIGN'] })).toEqual(['a', 'd']);
    expect(ids({ labels: ['design'], groups: ['unstarted'], due: ['none'] })).toEqual(['d']);
    expect(ids({ priorities: ['urgent'] })).toEqual(['b']);
    expect(ids({ groups: ['completed'] })).toEqual(['c']);
  });
});

test('a state filter keeps only its groups', () => {
  const by = groupItems(feed, DEFAULT_FILTERS, 'state', { ...NO_FACETS, groups: ['completed'] });
  expect(by.map((g) => g.id)).toEqual(['completed']);
  const own = groupItems(feed, { ...DEFAULT_FILTERS, projectId: 'p' }, 'state', { ...NO_FACETS, groups: ['unstarted', 'backlog'] });
  expect(own.map((g) => g.id)).toEqual(['back', 'todo']);
});
