import { describe, expect, test } from 'bun:test';
import { BtdApiError, BtdClient, isAccessToken } from './api';
import { TaskDatabase } from '../../server/src/store';
import { application } from '../../server/src/app';

const json = (value: unknown, status = 200) => Response.json(value, { status });
function client(handler: (path: string, init?: RequestInit) => Response | Promise<Response>) {
  return new BtdClient('http://localhost:3000', 'sk-demo-token', (async (url, init) => handler(new URL(String(url)).pathname, init)) as typeof fetch);
}

describe('HTTP adapter', () => {
  test('export sends the session token and returns the zip with its filename', async () => {
    let auth = '' as string | null;
    const api = client((path, init) => {
      auth = new Headers(init?.headers).get('Authorization');
      return path === '/api/v1/export' ? new Response(new Uint8Array([0x50, 0x4b, 5, 6]), { headers: { 'Content-Type': 'application/zip', 'Content-Disposition': 'attachment; filename="btd-export-2026-12-05.zip"' } }) : json({ error: 'Not found' }, 404);
    });
    const out = await api.exportData();
    expect(auth).toBe('Bearer sk-demo-token');
    expect(out.filename).toBe('btd-export-2026-12-05.zip');
    expect([...new Uint8Array(await out.blob.arrayBuffer())]).toEqual([0x50, 0x4b, 5, 6]);
    await expect(client(() => json({ error: 'Export needs a full access session' }, 403)).exportData()).rejects.toThrow('Export needs a full access session');
  });

  test('uses a raw device array and summary.total', async () => {
    const api = client((path) => path.endsWith('/devices')
      ? json([{ id: 1, name: 'Synthetic Mac', connected: true, lastUploadAt: null }])
      : json({ summary: { total: 14400 }, spans: [] }));
    expect((await api.screenTimeDevices())[0].name).toBe('Synthetic Mac');
    expect((await api.screenTimeDay('2026-10-27'))?.totalSeconds).toBe(14400);
  });

  test('distinguishes an absent day from a zero duration day', async () => {
    expect(await client(() => json({ summary: null, spans: [] })).screenTimeDay('2026-10-27')).toBeNull();
    expect((await client(() => json({ summary: { total: 0 }, spans: [] })).screenTimeDay('2026-10-27'))?.totalSeconds).toBe(0);
  });

  test('rejects malformed responses instead of reporting a quiet Mac', async () => {
    await expect(client(() => json({ devices: [] })).screenTimeDevices()).rejects.toBeInstanceOf(BtdApiError);
    await expect(client(() => json({ summary: {}, spans: [] })).screenTimeDay('2026-10-27')).rejects.toBeInstanceOf(BtdApiError);
  });

  test('unavailable devices are not an empty recording fleet', async () => {
    await expect(client(() => json({ error: 'Unavailable' }, 404)).screenTimeDevices()).rejects.toBeInstanceOf(BtdApiError);
  });

  test('health keeps unavailable settings unknown and never invents token lifetime', async () => {
    const api = client((path) => {
      if (path.endsWith('/plane/items')) return json({ connected: false, syncedAt: null, error: null, user: null, projects: [], items: [] });
      if (path.endsWith('/profile')) return json({ user: { name: 'Synthetic owner' } });
      if (path.endsWith('/devices')) return json([]);
      if (path.endsWith('/day')) return json({ summary: null, spans: [] });
      return json({ error: 'Not found' }, 404);
    });
    const report = await api.health(new Date('2026-10-27T12:00:00Z'));
    expect(report.parts.find((p) => p.id === 'settings')?.status).toBe('unknown');
    expect(report.parts.find((p) => p.id === 'auth')?.value).toBeNull();
    expect(report.parts.find((p) => p.id === 'screentime')?.status).toBe('unknown');
  });

  test('disconnected or malformed uploads cannot report recent recording', async () => {
    const api = client((path) => {
      if (path.endsWith('/plane/items')) return json({ connected: false, syncedAt: null, error: null, user: null, projects: [], items: [] });
      if (path.endsWith('/profile')) return json({ user: {} });
      if (path.endsWith('/devices')) return json([{ id: 1, name: 'Synthetic Mac', connected: false, lastUploadAt: '2026-10-27T11:00:00Z' }]);
      if (path.endsWith('/day')) return json({ summary: { total: 60 }, spans: [] });
      return json({});
    });
    expect((await api.health(new Date('2026-10-27T12:00:00Z'))).parts.find((p) => p.id === 'screentime')?.status).toBe('warn');
  });

  test('health reports overdue work items, never silently fine', async () => {
    const item = { id: 'i', projectId: 'p', identifier: 'SYN-1', title: 'Synthetic', state: null, priority: 'none', start: null, due: '2026-10-20', completedAt: null, updatedAt: null, assigneeIds: [], parentId: null, link: '' };
    const tasks = async (feed: Record<string, unknown>) => (await client((path) => path.endsWith('/plane/items')
      ? json({ connected: true, syncedAt: '2026-10-27T11:58:00Z', error: null, user: null, projects: [], items: [], ...feed }) : json({ error: 'Not found' }, 404))
      .health(new Date('2026-10-27T12:00:00Z'))).parts.find((p) => p.id === 'tasks')!;
    expect(await tasks({})).toMatchObject({ status: 'ok', detail: 'Nothing overdue', value: '0 open' });
    expect(await tasks({ items: [item] })).toMatchObject({ status: 'warn', detail: '1 overdue', action: '/tasks' });
    const down = await client(() => json({ error: 'Unavailable' }, 503)).health(new Date('2026-10-27T12:00:00Z'));
    expect(down.parts.find((p) => p.id === 'server')?.status).toBe('bad');
    expect(down.parts.some((p) => p.id === 'tasks')).toBe(false);
  });

  test('requests carry authentication, platform and JSON', async () => {
    let body: any, seen = '';
    const api = client((path, init) => {
      const headers = new Headers(init?.headers);
      expect(headers.get('Authorization')).toBe('Bearer sk-demo-token');
      expect(headers.get('X-Btd-Platform')).toBe('web');
      expect(headers.get('Content-Type')).toBe('application/json');
      body = JSON.parse(String(init?.body)); seen = path;
      return json({ error: 'This token lacks tasks:write' }, 403);
    });
    await expect(api.updatePlaneItem('synthetic', { done: true })).rejects.toMatchObject({ status: 403, message: 'This token lacks tasks:write' });
    expect(seen).toBe('/api/v1/plane/item/update');
    expect(body).toEqual({ id: 'synthetic', done: true });
  });

  test('work items read and write through the real server routes', async () => {
    const db = new TaskDatabase();
    try {
      const owner = await db.addAccount('synthetic-owner', 'synthetic-password');
      db.mint(owner, 'sk-demo-token');
      const app = application(db);
      const api = new BtdClient('http://localhost:3000', 'sk-demo-token', (async (url, init) => app(new Request(url, init))) as typeof fetch);
      expect(await api.planeItems()).toMatchObject({ connected: true, projects: [], items: [] });
      await api.projectsWrite('promote', { tag: 'SYN', name: 'Synthetic' });
      const project = (await api.planeItems()).projects[0]!;
      expect(project.states.map((s) => s.name)).toEqual(['Backlog', 'Todo', 'In Progress', 'Done', 'Cancelled']);
      const created = await api.createPlaneItem({ projectId: project.id, title: 'Synthetic errand', due: '2026-11-11' });
      expect(created).toMatchObject({ identifier: 'SYN-1', due: '2026-11-11', state: { name: 'Todo' } });
      expect((await api.planeItems()).items.map((i) => i.title)).toEqual(['Synthetic errand']);
      expect((await api.planeRange('2026-11-10', '2026-11-12')).items).toHaveLength(1);
      expect((await api.updatePlaneItem(created.id, { done: true })).state?.group).toBe('completed');
      expect((await api.planeItems()).items).toEqual([]);
      expect((await api.updatePlaneItem(created.id, { done: false })).state?.name).toBe('Backlog');
      await expect(api.createPlaneItem({ projectId: crypto.randomUUID(), title: 'Synthetic refused' })).rejects.toBeInstanceOf(BtdApiError);
    } finally { db.close(); }
  });
});

describe('signing in with an access token', () => {
  test('a pasted token signs in; a wrong or too narrow one says why', async () => {
    const db = new TaskDatabase();
    try {
      const app = application(db);
      const web = (token?: string) => new BtdClient('http://localhost:3000', token ?? null, (async (url, init) => app(new Request(url, init))) as typeof fetch);
      const owner = await web().register('synthetic-owner', 'synthetic-password');
      const make = (scopes: string[]) => web(owner.token).createToken({ name: 'Synthetic token', scopes, expiresInDays: 30 });
      const full = await make(['tasks:read', 'tasks:write', 'settings:read']);
      expect(isAccessToken(full.token)).toBe(true);
      expect(isAccessToken('synthetic-password')).toBe(false);
      expect(await web().useToken(full.token)).toMatchObject({ token: full.token, name: 'synthetic-owner' });
      await expect(web().useToken('btd_' + '0'.repeat(64))).rejects.toThrow('not valid');
      const narrow = await make(['recorder']);
      await expect(web().useToken(narrow.token)).rejects.toThrow('cannot read work items');
    } finally { db.close(); }
  });
});

test('the change stream calls fetch unbound, as the browser requires', async () => {
  // Like window.fetch: called as a method of another object, it throws.
  const transport = function (this: unknown) {
    if (this !== undefined && this !== globalThis) throw new TypeError('Illegal invocation');
    return Promise.resolve(new Response('event: ready\ndata: {}\n\nevent: dirty\ndata: {}\n\nevent: dirty\ndata: {}\n\n', { headers: { 'Content-Type': 'text/event-stream' } }));
  } as unknown as typeof fetch;
  let dirty = 0;
  await new BtdClient('http://localhost:3000', 'sk-demo-token', transport).listen(() => { dirty++; }, new AbortController().signal);
  expect(dirty).toBe(2);
});

test('mailHtml asks the card 24 route with images=1 or 0', async () => {
  const seen: string[] = [];
  const transport = (async (url: string | URL) => { const u = new URL(String(url)); seen.push(u.pathname + u.search); return Response.json({ html: '<p>x</p>', tooBig: false, images: 2 }); }) as unknown as typeof fetch;
  const api = new BtdClient('http://localhost:3000', 'sk-demo-token', transport);
  expect(await api.mailHtml('m 1', true)).toEqual({ html: '<p>x</p>', tooBig: false, images: 2 });
  await api.mailHtml('m2', false);
  expect(seen).toEqual(['/api/v1/mail/messages/m%201/html?images=1', '/api/v1/mail/messages/m2/html?images=0']);
});
