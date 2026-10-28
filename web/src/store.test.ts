import { describe, expect, test } from 'bun:test';
import type { BtdTask } from '@btd/shared/types';
import { BtdClient } from './api';
import { Store, parseRoute } from './store';

const session = { token: 'sk-demo-token', endpoint: 'http://localhost:3000', name: 'Synthetic owner', expiresAt: Date.now() + 86400000 };
const task: BtdTask = {
  id: 1, portableId: '7b0c3f8e-4c1d-4b6a-9f2e-1a2b3c4d5e6f', revision: 1,
  title: 'Synthetic task', notes: '', stage: 'todo', importance: 0, due: null, repeat: null,
  tags: [], attachments: [], parentIds: [], recordedAt: '2026-10-20T09:14:03.000Z',
  finishedAt: null, archivedAt: null, deletedAt: null, calendarEventId: null, updatedAt: '2026-10-20T09:14:03.000Z',
};
function setup(handler: (path: string, init?: RequestInit) => Response | Promise<Response>, signedIn = true) {
  return new Store({ session: signedIn ? session : null, client: new BtdClient(session.endpoint, session.token,
    (async (url, init) => handler(new URL(String(url)).pathname, init)) as typeof fetch) });
}
const json = (value: unknown) => Response.json(value);
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

describe('browser state through its public interface', () => {
  test('route, task mode and tag filter have one owner', () => {
    const store = setup(() => json({}), false);
    store.navigate('tasks', 'board');
    expect(store.current.route).toBe('tasks');
    expect(store.current.taskMode).toBe('board');
    store.setTagFilter('synthetic');
    expect(store.current.taskMode).toBe('list');
    store.navigate('tasks'); // Echo from the address bar must preserve the filter.
    expect(store.current.tagFilter).toBe('synthetic');
    store.navigate('settings');
    expect(store.current.tagFilter).toBeNull();
  });

  test('parses deep links and rejects unsupported modes', () => {
    expect(parseRoute('#tasks/matrix')).toEqual({ route: 'tasks', taskMode: 'matrix' });
    expect(parseRoute('#settings/board')).toEqual({ route: 'settings', taskMode: 'list' });
    expect(parseRoute('#missing')).toEqual({ route: 'dashboard', taskMode: 'list' });
  });

  test('coalesces screen reads; snapshot reads do not fetch', async () => {
    const response = deferred<Response>(); let calls = 0;
    const store = setup(() => { calls++; return response.promise; });
    const first = store.refreshScreenTime();
    const second = store.refreshScreenTime();
    expect(first).toBe(second);
    expect(store.current.screenTime?.loading).toBe(true);
    expect(calls).toBe(1);
    response.resolve(json({ summary: { total: 60 }, spans: [] }));
    await first;
    expect(store.current.screenTime?.day?.totalSeconds).toBe(60);
    expect(store.current.screenTime?.loading).toBe(false);
    expect(calls).toBe(1);
  });

  test('screen errors are explicit state, not successful empty days', async () => {
    const store = setup(() => { throw new Error('Synthetic network failure'); });
    await store.refreshScreenTime();
    expect(store.current.screenTime?.error).toBe('Synthetic network failure');
    expect(store.current.screenTime?.loading).toBe(false);
  });

  test('signout immediately clears state and discards a late bootstrap', async () => {
    const response = deferred<Response>();
    const store = setup((path) => path.endsWith('/tasks') ? response.promise : json({}));
    const refresh = store.refresh();
    await store.signOut();
    response.resolve(json({ protocol: 1, cursor: 1, tasks: [task], hasMore: false, nextAfterId: 1 }));
    await refresh;
    expect(store.current.session).toBeNull();
    expect(store.current.tasks).toEqual([]);
    expect(store.current.loading).toBe(false);
  });

  test('late screen reads cannot repopulate a signed out session', async () => {
    const response = deferred<Response>();
    const store = setup((path) => path.endsWith('/day') ? response.promise : json({}));
    const refresh = store.refreshScreenTime();
    await store.signOut();
    response.resolve(json({ summary: { total: 60 }, spans: [] }));
    await refresh;
    expect(store.current.screenTime).toBeNull();
  });

  test('creation returns the server identity even for duplicate titles', async () => {
    let id = 0;
    const store = setup(() => json({ protocol: 1, ok: true, replayed: false, task: { ...task, portableId: String(++id) } }));
    const first = await store.createTask({ title: task.title });
    const second = await store.createTask({ title: task.title });
    expect(first?.portableId).toBe('1');
    expect(second?.portableId).toBe('2');
    expect(store.current.tasks).toHaveLength(2);
  });

  test('all task writes reconcile conflicts consistently', async () => {
    for (const action of ['patch', 'delete', 'restore', 'link'] as const) {
      const remote = { ...task, revision: 2, title: 'Changed elsewhere' };
      const store = setup(() => json({ protocol: 1, ok: false, conflict: remote }));
      const result = action === 'patch' ? await store.patchTask(task, { title: 'Local' })
        : action === 'delete' ? await store.deleteTask(task)
        : action === 'restore' ? await store.restoreTask(task)
        : await store.linkTask(task.portableId, 'synthetic-parent');
      expect(result).toBeNull();
      expect(store.current.tasks[0].title).toBe(remote.title);
      expect(store.current.toast?.message).toContain('Review');
      await store.signOut();
    }
  });

  test('late writes cannot repopulate a signed out session', async () => {
    const response = deferred<Response>();
    const store = setup((path) => path.endsWith('/create') ? response.promise : json({}));
    const write = store.createTask({ title: task.title });
    await store.signOut();
    response.resolve(json({ protocol: 1, ok: true, replayed: false, task }));
    expect(await write).toBeNull();
    expect(store.current.tasks).toEqual([]);
  });
});
