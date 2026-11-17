import { expect, test } from 'bun:test';
import type { WorkItem, WorkItemFeed } from '@btd/shared/work-items';
import type { BtdClient } from '../../api';
import { ItemsStore, merge } from './store';

const P = '00000000-0000-4000-8000-000000000001', Q = '00000000-0000-4000-8000-000000000002';
const item = (id: string, project: string, sort: number, name = `Synthetic ${id}`) =>
  ({ id, project_id: project, sequence_id: Number(id.slice(-1)), sort_order: sort, name }) as unknown as WorkItem;
const feed = (items: WorkItem[]): WorkItemFeed => ({ projects: [], states: [], labels: [], items });

test('a delta replaces, adds and removes items, in the server\'s order', () => {
  const held = feed([item('a1', P, 1), item('a2', P, 2), item('b3', Q, 1)]);
  const next = merge(held, feed([item('a2', P, 0.5, 'Synthetic renamed'), item('a4', P, 3)]), ['b3']);
  expect(next.items.map((i) => [i.id, i.name])).toEqual([['a2', 'Synthetic renamed'], ['a1', 'Synthetic a1'], ['a4', 'Synthetic a4']]);
  // Nothing changed: the same items array, so nothing that depends on it redraws.
  expect(merge(held, feed([]), []).items).toBe(held.items);
});

test('the store loads the whole feed once, then asks only for changes since its cursor', async () => {
  const asked: (string | null)[] = [];
  const answers = [
    { ...feed([item('a1', P, 1), item('a2', P, 2)]), cursor: 'e.1.2', full: true, removed: [] },
    { ...feed([item('a3', P, 3)]), cursor: 'e.1.3', full: false, removed: ['a1'] },
    // The server no longer knows the cursor (another database): the whole feed again.
    { ...feed([item('a9', P, 1)]), cursor: 'f.1.1', full: true, removed: [] },
  ];
  const api = { workItemChanges: async (since: string | null) => { asked.push(since); return answers.shift()!; } } as unknown as BtdClient;
  const store = new ItemsStore(() => api);
  await store.refresh();
  await store.refresh();
  expect(store.current.feed!.items.map((i) => i.id)).toEqual(['a2', 'a3']);
  await store.refresh();
  expect(store.current.feed!.items.map((i) => i.id)).toEqual(['a9']);
  expect(asked).toEqual([null, 'e.1.2', 'e.1.3']);
});
