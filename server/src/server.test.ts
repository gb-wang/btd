import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { TaskDatabase } from './store';
import { application } from './app';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const encoded = await Bun.password.hash('synthetic-password');
let now: Date, store: TaskDatabase, app: ReturnType<typeof application>;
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
  test('HTML and unhashed assets cannot be cached, content-hashed files are kept for good; dotfiles are refused', async () => {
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
      await Bun.write(join(folder, 'chunk-hew6wwk4.js'), 'console.log("hashed");');
      expect((await web(new Request('http://127.0.0.1/chunk-hew6wwk4.js'))).headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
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
    expect((await request('/api/v1/plane/items')).status).toBe(401);
  });
  test('every write requires credentials, and unknown routes and fields are refused', async () => {
    for (const path of ['/api/v1/work-items/create', '/api/v1/work-items/update', '/api/v1/plane/item/create', '/api/v1/plane/item/update', '/api/v1/btd/timer/start', '/api/v1/btd/projects/promote']) {
      expect((await request(path, {}, 'wrong')).status).toBe(401);
    }
    expect((await request('/api/v1/no-such-route')).status).toBe(404);
    // Routes of the retired task store and the Plane connection are gone, not silently accepted.
    for (const path of ['/api/v1/btd/task/create', '/api/v1/btd/history', '/api/v1/analytics/term-settings', '/api/v1/plane/connect', '/api/plane/webhook', '/api/v1/btd/projects/link']) {
      expect((await request(path, {})).status).toBe(404);
    }
    expect((await request('/api/v1/btd/tasks')).status).toBe(404);
    expect((await request('/api/v1/plane/item/create', { projectId: crypto.randomUUID(), title: 'Synthetic', surprise: true })).status).toBe(400);
    expect((await request('/api/v1/plane/item/create', { projectId: crypto.randomUUID(), title: 'Synthetic', due: '2026-2-3' })).status).toBe(400);
    // A well-formed write to a project that does not exist is not found, not a crash.
    expect((await request('/api/v1/plane/item/create', { projectId: crypto.randomUUID(), title: 'Synthetic' })).status).toBe(404);
    expect((await request('/api/v1/work-items/create', { project_id: crypto.randomUUID(), name: 'Synthetic' })).status).toBe(404);
  });
  test('the event stream tells each account only about its own changes', async () => {
    const open = async (token: string) => {
      const response = await request('/api/v1/events', undefined, token);
      expect(response.headers.get('content-type')).toBe('text/event-stream');
      const reader = response.body!.getReader(), decoder = new TextDecoder();
      expect(decoder.decode((await reader.read()).value)).toContain('event: ready');
      return { next: async () => decoder.decode((await reader.read()).value), close: () => reader.cancel() };
    };
    expect((await request('/api/v1/events', undefined, 'wrong')).status).toBe(401);
    const mine = await open('sk-demo-test'), other = await open('sk-demo-other');
    store.publishChange(2); store.publishChange(1);
    expect(await mine.next()).toContain('event: dirty');
    expect(await other.next()).toContain('event: dirty');
    await mine.close(); await other.close();
    expect(store.listeners.size).toBe(0);
  });
  test('accounts, sessions and epoch survive reopen', () => {
    const folder = mkdtempSync(join(tmpdir(), 'btd-server-test-'));
    let db = new TaskDatabase(join(folder, 'test.sqlite'), () => now);
    try {
      db.db.query('INSERT INTO accounts(id,name,password) VALUES (1,?,?)').run('owner', encoded); db.mint(1, 'sk-demo-persist');
      const epoch = db.epoch;
      db.close(); db = new TaskDatabase(join(folder, 'test.sqlite'), () => now);
      expect(db.epoch).toBe(epoch); expect(db.authenticate('sk-demo-persist').id).toBe(1);
    } finally { db.close(); rmSync(folder, { recursive: true }); }
  });
  test('a database from before Plane opens: its task tables stay, and its timer sessions keep their project and title', () => {
    const folder = mkdtempSync(join(tmpdir(), 'btd-server-test-'));
    const path = join(folder, 'old.sqlite'), task = crypto.randomUUID(), loose = crypto.randomUUID(), chosen = crypto.randomUUID();
    let db = new TaskDatabase(path, () => now);
    try {
      db.db.query('INSERT INTO accounts(id,name,password) VALUES (1,?,?)').run('owner', encoded);
      // The shape an earlier release left behind.
      db.db.exec(`DELETE FROM meta WHERE key='timer-projects';
        CREATE TABLE tasks(id INTEGER PRIMARY KEY AUTOINCREMENT,account INTEGER NOT NULL,portable TEXT NOT NULL,snapshot TEXT NOT NULL,UNIQUE(account,portable));
        CREATE TABLE projectTaskChoices(account INTEGER NOT NULL,task TEXT NOT NULL,project TEXT NOT NULL,PRIMARY KEY(account,task));`);
      db.db.query('INSERT INTO projects(account,key,tag,color) VALUES (1,?,?,?)').run('thesis', 'Thesis', '#4F6BED');
      db.db.query('INSERT INTO projects(account,key,tag,color) VALUES (1,?,?,?)').run('course', 'course', '#E0803A');
      const add = (id: string, title: string, tags: string[]) => db.db.query('INSERT INTO tasks(account,portable,snapshot) VALUES (1,?,?)').run(id, JSON.stringify({ title, tags }));
      add(task, 'Synthetic chapter, renamed', ['misc', 'thesis']); add(loose, 'Synthetic errand', ['misc']); add(chosen, 'Synthetic reading', ['thesis']);
      db.db.query('INSERT INTO projectTaskChoices VALUES (1,?,?)').run(chosen, 'course');
      const old = (taskId: string, index: number) => { const id = crypto.randomUUID(), at = `2026-10-2${index}T10:00:00.000Z`;
        db.db.query('INSERT INTO task_timer_sessions(account,id,snapshot,status,started) VALUES (1,?,?,?,?)').run(id, JSON.stringify({ id, taskId, taskTitle: 'Synthetic old title', deviceId: 'synthetic-mac',
          startedAt: at, endedAt: `2026-10-2${index}T11:00:00.000Z`, status: 'stopped', lastHeartbeatAt: at, stopReason: 'manual', segments: [{ start: at, end: `2026-10-2${index}T11:00:00.000Z` }], revision: 2 }), 'stopped', at);
        return id; };
      const ids = [old(task, 1), old(loose, 2), old(chosen, 3), old(crypto.randomUUID(), 4)];
      db.close(); db = new TaskDatabase(path, () => now);
      const read = (id: string) => db.timer.session(1, id);
      expect(read(ids[0]!)).toMatchObject({ project: 'Thesis', itemId: null, title: 'Synthetic chapter, renamed', revision: 2 });
      expect(read(ids[1]!)).toMatchObject({ project: null, title: 'Synthetic errand' });
      expect(read(ids[2]!)).toMatchObject({ project: 'course', title: 'Synthetic reading' });
      expect(read(ids[3]!)).toMatchObject({ project: null, title: 'Synthetic old title' });
      expect('taskId' in read(ids[0]!)).toBe(false);
      expect((db.db.query('SELECT COUNT(*) AS n FROM tasks').get() as { n: number }).n).toBe(3);
      // The migration runs once.
      db.db.query('UPDATE tasks SET snapshot=? WHERE portable=?').run(JSON.stringify({ title: 'Changed later', tags: [] }), task);
      db.close(); db = new TaskDatabase(path, () => now);
      expect(read(ids[0]!).title).toBe('Synthetic chapter, renamed');
    } finally { db.close(); rmSync(folder, { recursive: true }); }
  });
});
test('scoped tokens cannot write or create stronger credentials', async () => {
  store.mint(1,'sk-demo-readonly',undefined,['tasks:read']);
  expect((await request('/api/v1/plane/items',undefined,'sk-demo-readonly')).status).toBe(200);
  expect((await request('/api/v1/btd/timer/state',undefined,'sk-demo-readonly')).status).toBe(200);
  expect((await request('/api/v1/plane/item/create',{projectId:crypto.randomUUID(),title:'Denied'},'sk-demo-readonly')).status).toBe(403);
  expect((await request('/api/v1/btd/projects/promote',{tag:'denied'},'sk-demo-readonly')).status).toBe(403);
  expect((await request('/api/v1/btd/tokens/create',{},'sk-demo-readonly')).status).toBe(403);
  expect((await request('/api/v1/work-items/delete',{id:crypto.randomUUID()},'sk-demo-readonly')).status).toBe(403);
});
