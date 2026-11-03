import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { TaskDatabase } from './store';
import { application } from './app';
import { HttpError } from './contract';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const encoded = await Bun.password.hash('synthetic-password');
let now: Date, store: TaskDatabase, app: ReturnType<typeof application>;
const op = () => crypto.randomUUID();
function create(title = 'Synthetic task', fields: Record<string, unknown> = {}) {
  const result = store.create(1, { operationId: op(), title, ...fields });
  if (!result.ok) throw new Error('Unexpected create conflict');
  return result.task;
}
async function request(path: string, body?: unknown, token = 'sk-demo-test') {
  return app(new Request(`http://127.0.0.1${path}`, { method: body === undefined ? 'GET' : 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'X-Btd-Platform': 'web' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }));
}
beforeEach(() => {
  now = new Date('2026-10-27T12:00:00Z'); store = new TaskDatabase(':memory:', () => now);
  store.db.query('INSERT INTO accounts(id,name,password) VALUES (?,?,?)').run(1, 'synthetic-owner', encoded);
  store.db.query('INSERT INTO accounts(id,name,password) VALUES (?,?,?)').run(2, 'other-owner', encoded);
  store.mint(1, 'sk-demo-test'); store.mint(2, 'sk-demo-other'); app = application(store);
});
afterEach(() => store.close());

describe('active local server contract', () => {
  test('priority metadata persists and syncs without changing content timestamps or history', async () => {
    const task = create('Ranked fixture', { priorityScore: 61, priorityCalculatedAt: '2026-10-20T12:00:00.000Z' });
    expect(store.bootstrap(1).capabilities).toContain('priorityScores');
    now = new Date('2026-10-28T12:00:00Z');
    const response = await request('/api/v1/btd/task/update', { operationId: op(), portableId: task.portableId, expectedRevision: task.revision,
      patch: { priorityScore: 94, priorityCalculatedAt: now.toISOString(), lastOpenedAt: now.toISOString() } });
    expect(response.status).toBe(200);
    const result = await response.json();
    expect(result.task.priorityScore).toBe(94);
    expect(result.task.lastOpenedAt).toBe(now.toISOString());
    expect(result.task.updatedAt).toBe(task.updatedAt);
    expect(store.audit(1).history).toHaveLength(0);
    const stored = store.db.query('SELECT snapshot FROM tasks WHERE id=?').get(task.id) as { snapshot: string };
    expect(JSON.parse(stored.snapshot).priorityScore).toBe(94);
    expect(store.changes(1, task.revision).tasks[0].priorityScore).toBe(94);
    expect(store.bootstrap(2).tasks).toHaveLength(0);
  });
  test('stale priority writes cannot undo a newer opening and invalid scores are rejected', async () => {
    const opened = '2026-10-27T12:00:00.000Z';
    const task = create('Fresh attention', { priorityScore: 92, priorityCalculatedAt: opened, lastOpenedAt: opened });
    const result = store.update(1, { operationId: op(), portableId: task.portableId, expectedRevision: task.revision,
      patch: { priorityScore: 12, priorityCalculatedAt: '2026-10-26T12:00:00.000Z', lastOpenedAt: '2026-10-20T12:00:00.000Z' } });
    expect(result.ok && result.task.priorityScore).toBe(92);
    expect(result.ok && result.task.lastOpenedAt).toBe(opened);
    for (const priorityScore of [-1, 101, 1.5]) {
      const response = await request('/api/v1/btd/task/create', { operationId: op(), title: 'Invalid ranking', priorityScore });
      expect(response.status).toBe(400);
    }
  });
  test('public build and database health are uncached and identify the same release', async () => {
    const response = await request('/api/version', undefined, '');
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const build = await response.json();
    expect(typeof build.buildNumber).toBe('number');
    expect(typeof build.buildId).toBe('string');
    const health = await request('/healthz', undefined, '');
    expect(health.headers.get('cache-control')).toBe('no-store');
    expect((await health.json()).build).toEqual(build);
  });
  test('HTML and browser assets cannot be cached; dotfiles are refused', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'btd-web-test-'));
    try {
      await Bun.write(join(folder, 'index.html'), '<!doctype html><title>Synthetic btd</title>');
      await Bun.write(join(folder, 'asset.js'), 'console.log("synthetic");');
      await Bun.write(join(folder, '.secret'), 'synthetic');
      const web = application(store, { webRoot: folder });
      for (const path of ['/', '/index.html', '/asset.js', '/settings']) {
        const response = await web(new Request(`http://127.0.0.1${path}`));
        expect(response.status).toBe(200);
        expect(response.headers.get('cache-control')).toBe('no-store');
      }
      expect((await web(new Request('http://127.0.0.1/.secret'))).status).toBe(404);
      expect((await web(new Request('http://127.0.0.1/missing.js'))).status).toBe(404);
    } finally { rmSync(folder, { recursive: true }); }
  });
  test('authentication, profile, expired credentials and logout', async () => {
    const response = await request('/api/auth/login', { username: 'synthetic-owner', password: 'synthetic-password' }, '');
    expect(response.status).toBe(200); const session = await response.json();
    expect(session.token).toStartWith('btd_');
    expect((await request('/api/auth/profile', undefined, session.token)).status).toBe(200);
    expect((await request('/api/v1/user/login', { name: 'synthetic-owner', password: 'wrong' })).status).toBe(401);
    await request('/api/auth/logout', {}, session.token);
    expect((await request('/api/auth/profile', undefined, session.token)).status).toBe(401);
    now = new Date('2027-01-01T12:00:00Z');
    expect((await request('/api/v1/btd/tasks')).status).toBe(401);
  });
  test('all mutations require credentials', async () => {
    for (const method of ['create', 'update', 'delete', 'restore', 'link', 'unlink']) expect((await request(`/api/v1/btd/task/${method}`, {}, 'wrong')).status).toBe(401);
  });
  test('preserves task metadata and original offline timestamps', () => {
    const file = store.upload(1, 'test.txt', 'text/plain', new TextEncoder().encode('synthetic file'));
    const task = create('Offline', { stage: 'done', recordedAt: '2026-10-20T02:14:03Z', finishedAt: '2026-10-21T03:16:05Z',
      editedAt: '2026-10-21T03:16:05Z', tags: ['study'], attachments: [file], calendarEventId: 'synthetic-event' });
    expect(task.recordedAt).toBe('2026-10-20T02:14:03Z'); expect(task.finishedAt).toBe('2026-10-21T03:16:05Z');
    expect(task.tags).toEqual(['study']); expect(task.attachments).toEqual([file]); expect(task.calendarEventId).toBe('synthetic-event');
  });
  test('idempotent operations replay without another task or dirty signal', () => {
    let signals = 0; store.subscribe(1, () => signals++);
    const input = { operationId: op(), title: 'Once' };
    const first = store.create(1, input), replay = store.create(1, input);
    expect(replay.ok && replay.replayed).toBe(true); expect(replay.ok && first.ok && replay.task.portableId === first.task.portableId).toBe(true);
    expect(store.tasks(1)).toHaveLength(1); expect(signals).toBe(1);
    expect(() => store.create(1, { ...input, title: 'Another' })).toThrow('Operation id reused');
  });
  test('revision conflict returns current snapshot and preserves both accounts', () => {
    const task = create();
    const updated = store.update(1, { operationId: op(), portableId: task.portableId, expectedRevision: task.revision, patch: { notes: 'new', tags: ['new'] } });
    expect(updated.ok).toBe(true);
    const conflict = store.remove(1, { operationId: op(), portableId: task.portableId, expectedRevision: task.revision });
    expect(conflict.ok).toBe(false); expect(!conflict.ok && conflict.conflict.notes).toBe('new');
    expect(() => store.task(2, task.portableId)).toThrow(HttpError);
    expect(store.bootstrap(2).tasks).toEqual([]);
  });
  test('atomic capture links both directions and rolls back a missing target', () => {
    const parent = create('Parent'); const child = create('Child', { parentIds: [parent.portableId] });
    expect(child.parentIds).toEqual([parent.portableId]);
    const newParent = create('Another parent', { childIds: [child.portableId] });
    expect(store.task(1, child.portableId).parentIds).toEqual([parent.portableId, newParent.portableId]);
    const count = store.tasks(1).length, cursor = store.cursor(1);
    expect(() => create('Invalid', { parentIds: [op()] })).toThrow('Task not found');
    expect(store.tasks(1)).toHaveLength(count); expect(store.cursor(1)).toBe(cursor);
  });
  test('cycles and cross account links are rejected', () => {
    const parent = create('Parent'), child = create('Child', { parentIds: [parent.portableId] });
    expect(() => store.link(1, { operationId: op(), childId: parent.portableId, parentId: child.portableId })).toThrow('cycle');
    expect(() => store.link(2, { operationId: op(), childId: child.portableId, parentId: parent.portableId })).toThrow('Task not found');
  });
  test('delete and restore preserve archive state; change pages retain tombstones', () => {
    const task = create('Done', { stage: 'done', finishedAt: '2026-10-20T12:00:00Z' });
    store.lifecycle(); const archived = store.task(1, task.portableId);
    const removed = store.remove(1, { operationId: op(), portableId: task.portableId, expectedRevision: archived.revision });
    if (!removed.ok) throw Error();
    const restored = store.remove(1, { operationId: op(), portableId: task.portableId, expectedRevision: removed.task.revision }, true);
    expect(restored.ok && restored.task.archivedAt).toBe(archived.archivedAt);
    const del = store.remove(1, { operationId: op(), portableId: task.portableId, expectedRevision: restored.ok ? restored.task.revision : 0 });
    if (!del.ok) throw Error(); const cursor = store.cursor(1);
    now = new Date(now.valueOf() + 30 * 86400000); store.lifecycle();
    expect(store.changes(1, cursor).removedIds).toEqual([task.id]);
    expect(() => create('Reuse purged', { portableId: task.portableId })).toThrow('purged');
  });
  test('lifecycle uses exact boundaries, detaches child links and publishes changes', () => {
    const task = create('Old', { stage: 'done', finishedAt: now.toISOString() }), child = create('Child', { parentIds: [task.portableId] });
    now = new Date(now.valueOf() + 3 * 86400000 - 1); expect(store.lifecycle().archived).toBe(0);
    now = new Date(now.valueOf() + 1); expect(store.lifecycle().archived).toBe(1);
    const current = store.task(1, task.portableId); store.remove(1, { operationId: op(), portableId: task.portableId, expectedRevision: current.revision });
    now = new Date(now.valueOf() + 30 * 86400000); expect(store.lifecycle().purged).toBe(1);
    expect(store.task(1, child.portableId).parentIds).toEqual([]);
  });
  test('server repeats create exactly one successor; native handled repeat does not double it', () => {
    const task = create('Repeat', { repeat: '1w-thu/3', due: '2026-10-29', tags: ['synthetic'] });
    const input = { operationId: op(), portableId: task.portableId, expectedRevision: task.revision, patch: { stage: 'done' } };
    const result = store.update(1, input); store.update(1, input);
    expect(store.tasks(1)).toHaveLength(2); expect(result.ok && result.successor?.due).toBe('2026-11-05');
    const next = create('Native repeat', { repeat: '1d' });
    store.update(1, { operationId: op(), portableId: next.portableId, expectedRevision: next.revision, repeatHandled: true, patch: { stage: 'done', repeat: null } });
    expect(store.tasks(1)).toHaveLength(3);
  });
  test('bootstrap, changes paging and stable dataset epoch', () => {
    const a = create('A'); create('B'); create('C');
    const first = store.bootstrap(1, 0, 1), second = store.bootstrap(1, first.nextAfterId, 1);
    expect(first.tasks[0].portableId).toBe(a.portableId); expect(first.hasMore).toBe(true); expect(second.tasks).toHaveLength(1);
    const changes = store.changes(1, 0, 1); expect(changes.hasMore).toBe(true); expect(changes.cursor).toBeGreaterThan(0);
    expect(first.epoch).toBe(second.epoch);
  });
  test('file contents and history are account isolated', async () => {
    const task = create(); const file = store.upload(1, 'sample.txt', 'text/plain', new TextEncoder().encode('synthetic'));
    expect(new TextDecoder().decode(store.file(1, file.id).bytes)).toBe('synthetic');
    expect(() => store.file(2, file.id)).toThrow('File not found');
    expect(() => create('Foreign file', { attachments: [{ ...file, id: 999 }] })).toThrow('Upload');
    const event = { id: op(), taskId: task.portableId, from: 'todo', to: 'done', at: now.toISOString() };
    store.pushAudit(1, { events: [event], history: [] }); store.pushAudit(1, { events: [event], history: [] });
    expect(store.audit(1).events.filter((e) => e.id === event.id)).toHaveLength(1);
    expect(store.audit(2).events).toEqual([]);
    expect(() => store.pushAudit(2, { events: [event], history: [] })).toThrow('Task not found');
    expect((await request(`/api/v1/btd/files/${file.id}`)).status).toBe(200);
  });
  test('invalid dates, unknown fields and missing routes are rejected', async () => {
    expect((await request('/api/v1/btd/task/create', { operationId: op(), title: 'Bad', due: '2026-02-31' })).status).toBe(400);
    expect((await request('/api/v1/btd/task/create', { operationId: op(), title: 'Bad', surprise: true })).status).toBe(400);
    expect((await request('/api/v1/no-such-route')).status).toBe(404);
  });
  test('database tasks, operations, sessions and epoch survive reopen', () => {
    const folder = mkdtempSync(join(tmpdir(), 'btd-server-test-'));
    let db = new TaskDatabase(join(folder, 'test.sqlite'), () => now);
    try {
      db.db.query('INSERT INTO accounts(id,name,password) VALUES (1,?,?)').run('owner', encoded); db.mint(1, 'sk-demo-persist');
      const input = { operationId: op(), title: 'Persisted' }; db.create(1, input); const epoch = db.epoch;
      db.close(); db = new TaskDatabase(join(folder, 'test.sqlite'), () => now);
      expect(db.epoch).toBe(epoch); expect(db.authenticate('sk-demo-persist').id).toBe(1);
      expect(db.tasks(1)[0].title).toBe('Persisted'); expect(db.create(1, input).ok).toBe(true); expect(db.tasks(1)).toHaveLength(1);
    } finally { db.close(); rmSync(folder, { recursive: true }); }
  });
});
test('scoped tokens cannot mutate, upload or create stronger credentials', async () => {
  store.mint(1,'sk-demo-readonly',undefined,['tasks:read']);
  expect((await request('/api/v1/btd/tasks',undefined,'sk-demo-readonly')).status).toBe(200);
  expect((await request('/api/v1/btd/task/create',{operationId:op(),title:'Denied'},'sk-demo-readonly')).status).toBe(403);
  expect((await request('/api/v1/btd/tokens/create',{},'sk-demo-readonly')).status).toBe(403);
  expect((await request('/api/v1/btd/files?name=test',{},'sk-demo-readonly')).status).toBe(403);
});
