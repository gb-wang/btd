/**
 * A tiny fake btd server, for working on the browser client without the real
 * one. Synthetic data only: no real task, token or screen time lives here.
 *
 * It also serves the built browser client, so the page and the API share
 * one origin and the whole thing runs from a single process.
 *
 *   bun --cwd web run mock
 */
import { serve } from 'bun';
import { join } from 'node:path';

const root = import.meta.dir;
const now = new Date();
const key = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const daysAgo = (n: number) => new Date(now.valueOf() - n * 86_400_000);

let revision = 1;
const tasks = new Map<string, any>();

function makeTask(overrides: any = {}) {
  const portableId = crypto.randomUUID();
  const task = {
    id: tasks.size + 1,
    portableId,
    revision: revision++,
    title: 'A task',
    notes: '',
    stage: 'backlog',
    importance: 0,
    due: null,
    repeat: null,
    tags: [],
    attachments: [],
    parentIds: [],
    recordedAt: now.toISOString(),
    finishedAt: null,
    archivedAt: null,
    deletedAt: null,
    calendarEventId: null,
    updatedAt: now.toISOString(),
    ...overrides,
  };
  tasks.set(portableId, task);
  return task;
}

// A little synthetic board.
makeTask({ title: 'Pay the phone bill', stage: 'todo', due: key(daysAgo(1)), importance: 2, tags: ['home'] });
makeTask({ title: 'Draft the essay outline', stage: 'doing', due: key(now), importance: 1, tags: ['school'] });
makeTask({ title: 'Book the dentist', stage: 'backlog', importance: 1, tags: ['health'] });
makeTask({ title: 'Water the plants', stage: 'todo', due: key(new Date(now.valueOf() + 3 * 86_400_000)), repeat: '3d', tags: ['home'] });
makeTask({ title: 'Read chapter four', stage: 'todo', tags: ['school'] });
makeTask({ title: 'Pay rent', stage: 'todo', due: key(new Date(now.valueOf() + 12 * 86_400_000)), importance: 3, tags: ['home'] });
makeTask({ title: 'Send the invoice', stage: 'done', finishedAt: daysAgo(2).toISOString(), tags: ['work'] });
makeTask({ title: 'Fix the bike', stage: 'backlog', tags: ['home'] });

const TOKEN = 'sk-demo-token';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const server = serve({
  port: Number(process.env.PORT ?? 3000),
  async fetch(request) {
    const url = new URL(request.url);
    const path = url.pathname;

    if (path === '/api/auth/login') {
      return json({ token: TOKEN, user: { id: '1', name: 'The owner' } });
    }
    if (path === '/api/auth/profile') {
      if (request.headers.get('Authorization') !== `Bearer ${TOKEN}`) return json({ error: 'Unauthorized' }, 401);
      return json({ user: { id: '1', name: 'The owner' } });
    }
    if (path === '/api/auth/logout') return json({ ok: true });

    if (path === '/api/v1/btd/tasks') {
      if (request.headers.get('Authorization') !== `Bearer ${TOKEN}`) return json({ error: 'Unauthorized' }, 401);
      return json({
        protocol: 1,
        cursor: 1,
        tasks: [...tasks.values()],
        nextAfterId: tasks.size,
        hasMore: false,
      });
    }

    if (path === '/api/v1/btd/task/create') {
      const body = await request.json();
      return json({ protocol: 1, ok: true, replayed: false, task: makeTask(body) });
    }

    if (path === '/api/v1/btd/task/update') {
      const body = await request.json();
      const task = tasks.get(body.portableId);
      if (!task) return json({ error: 'No such task' }, 404);
      if (task.revision !== body.expectedRevision) {
        return json({ protocol: 1, ok: false, conflict: task });
      }
      Object.assign(task, body.patch, { revision: revision++, updatedAt: new Date().toISOString() });
      return json({ protocol: 1, ok: true, replayed: false, task });
    }

    if (path === '/api/v1/btd/task/delete') {
      const body = await request.json();
      const task = tasks.get(body.portableId);
      if (!task) return json({ error: 'No such task' }, 404);
      task.deletedAt = new Date().toISOString();
      task.revision = revision++;
      return json({ protocol: 1, ok: true, replayed: false, task });
    }

    if (path === '/api/v1/btd/task/link') {
      const body = await request.json();
      const child = tasks.get(body.childId);
      const parent = tasks.get(body.parentId);
      if (!child || !parent) return json({ error: 'Both ends of a link must be your tasks' }, 404);
      if (!child.parentIds.includes(parent.portableId)) {
        child.parentIds.push(parent.portableId);
        child.revision = revision++;
      }
      return json({ protocol: 1, ok: true, replayed: false, task: child });
    }

    if (path === '/api/v1/screen-time/day') {
      return json({
        date: url.searchParams.get('date'),
        dayStart: null,
        dayEnd: null,
        timeZone: 'UTC',
        summary: { total: 14_400 },
        spans: [
          { start: 0, end: 3600, bundleId: 'com.apple.Safari', appName: 'Safari' },
          { start: 3600, end: 7200, bundleId: 'com.microsoft.VSCode', appName: 'Code' },
          { start: 7200, end: 10800, bundleId: 'com.apple.Terminal', appName: 'Terminal' },
        ],
        devices: [],
      });
    }

    if (path === '/api/v1/screen-time/devices') {
      return json([{ id: 1, name: 'MacBook Pro', connected: true, lastUploadAt: now.toISOString() }]);
    }

    if (path === '/api/v1/screen-time/settings') {
      return json({ dailyGoalMinutes: 240, focusGoalMinutes: 120, aiReports: true });
    }

    if (path.startsWith('/api/')) return json({ error: 'Not implemented by the synthetic server' }, 501);

    // Everything else is the browser client itself.
    return serveClient(path);
  },
});

console.log(`Mock btd server on http://localhost:${server.port}`);
console.log('Synthetic data only. Sign in with any name and password.');

/** Builds and serves the browser client, so the page and the API share an origin. */
async function serveClient(path: string): Promise<Response> {
  const result = await Bun.build({
    entrypoints: [join(root, 'index.html')],
    target: 'browser',
    minify: false,
    sourcemap: 'inline',
  });
  if (!result.success) {
    for (const log of result.logs) console.error(log);
    return new Response('The client build failed.', { status: 500 });
  }
  const files = new Map<string, Blob>();
  for (const artifact of result.outputs) {
    const name = artifact.path.endsWith('.html') ? 'index.html' : artifact.path.split('/').pop()!;
    files.set(name, new Blob([artifact]));
  }
  const wanted = path === '/' ? 'index.html' : path.slice(1);
  const file = files.get(wanted) ?? files.get('index.html');
  return file ? new Response(file) : new Response('Not found', { status: 404 });
}
