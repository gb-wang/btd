// Card 33: long term goals in btd (GOAL-ui.md check 5). Synthetic data and a fake clock only.
import { beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TaskDatabase } from './store';
import { application } from './app';
import { GoogleCalendar } from './google';

let now: Date, store: TaskDatabase, app: ReturnType<typeof application>;
const open = (path = ':memory:') => {
  store = new TaskDatabase(path, () => now);
  store.db.query('INSERT OR IGNORE INTO accounts(id,name,password) VALUES (1,?,?)').run('synthetic-owner', 'x');
  store.mint(1, 'sk-all');
  store.mint(1, 'sk-goals-read', undefined, ['goals:read']);
  store.mint(1, 'sk-tasks', undefined, ['tasks:read', 'tasks:write']);
  app = application(store, { google: new GoogleCalendar(store, null, fetch, null) });
};
const call = async (path: string, body?: unknown, token = 'sk-all') => {
  const r = await app(new Request(`http://127.0.0.1${path}`, { method: body === undefined ? 'GET' : 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }));
  return { status: r.status, body: await r.json() as any };
};
const rpc = async (token: string, method: string, params?: unknown) => (await call('/api/mcp', { jsonrpc: '2.0', id: 1, method, ...(params ? { params } : {}) }, token)).body;
const titles = (goals: { title: string }[]) => goals.map((g) => g.title);

beforeEach(() => { now = new Date('2026-12-08T15:00:00.000Z'); open(); });

describe('goals routes', () => {
  test('create, list, edit and archive; no hard delete', async () => {
    const made = (await call('/api/v1/goals/create', { title: 'Synthetic marathon', why: 'Health', targetDate: '2027-05-01', progress: 10 })).body.goal;
    expect(made).toEqual({ id: expect.any(String), title: 'Synthetic marathon', why: 'Health', targetDate: '2027-05-01', progress: 10, pinned: false,
      pinOrder: null, archivedAt: null, createdAt: now.toISOString(), updatedAt: now.toISOString() });
    const bare = (await call('/api/v1/goals/create', { title: 'Synthetic paper' })).body.goal;
    expect([bare.why, bare.targetDate, bare.progress]).toEqual([null, null, 0]);
    expect((await call('/api/v1/goals/create', { title: 'x', progress: 101 })).status).toBe(400);
    expect((await call('/api/v1/goals/create', { title: '' })).status).toBe(400);
    expect((await call('/api/v1/goals/create', { title: 'x', targetDate: '2027-13-40' })).status).toBe(400);

    now = new Date('2026-12-09T15:00:00.000Z');
    const edited = (await call('/api/v1/goals/update', { id: made.id, progress: 40, why: null })).body.goal;
    expect(edited).toMatchObject({ title: 'Synthetic marathon', why: null, progress: 40, updatedAt: now.toISOString() });
    expect((await call('/api/v1/goals/update', { id: 'nope', title: 'x' })).status).toBe(404);

    expect(titles((await call('/api/v1/goals')).body.goals)).toEqual(['Synthetic marathon', 'Synthetic paper']);
    expect((await call('/api/v1/goals/archive', { id: bare.id })).body.goal.archivedAt).toBe(now.toISOString());
    expect(titles((await call('/api/v1/goals')).body.goals)).toEqual(['Synthetic marathon']);
    expect(titles((await call('/api/v1/goals?archived=1')).body.goals)).toEqual(['Synthetic marathon', 'Synthetic paper']);
    expect((await call('/api/v1/goals/archive', { id: bare.id, archived: false })).body.goal.archivedAt).toBeNull();
    expect((await call('/api/v1/goals/delete', { id: bare.id })).status).toBe(404);
  });

  test('pin, unpin and reorder: pinned lead in their order, and the order survives a restart', async () => {
    const path = join(mkdtempSync(join(tmpdir(), 'btd-goals-')), 'btd.sqlite');
    open(path);
    const ids: Record<string, string> = {};
    for (const title of ['A', 'B', 'C', 'D']) ids[title] = (await call('/api/v1/goals/create', { title })).body.goal.id;
    for (const t of ['A', 'B', 'C']) await call('/api/v1/goals/pin', { id: ids[t], pinned: true });
    expect((await call('/api/v1/goals')).body.goals.map((g: any) => [g.title, g.pinned, g.pinOrder])).toEqual([['A', true, 0], ['B', true, 1], ['C', true, 2], ['D', false, null]]);
    const reordered = (await call('/api/v1/goals/reorder', { ids: [ids.C, ids.A, ids.B] })).body.goals;
    expect(titles(reordered)).toEqual(['C', 'A', 'B', 'D']);
    // The order must name every pinned goal once, and only pinned ones.
    expect((await call('/api/v1/goals/reorder', { ids: [ids.C, ids.A] })).status).toBe(400);
    expect((await call('/api/v1/goals/reorder', { ids: [ids.C, ids.A, ids.B, ids.D] })).status).toBe(400);
    const unpinned = (await call('/api/v1/goals/pin', { id: ids.A, pinned: false })).body.goal;
    expect([unpinned.pinned, unpinned.pinOrder]).toEqual([false, null]);
    // Pinning again puts it last among the pinned.
    await call('/api/v1/goals/pin', { id: ids.D, pinned: true });
    store.close();
    open(path);
    expect(titles((await call('/api/v1/goals')).body.goals)).toEqual(['C', 'B', 'D', 'A']);
    store.close();
  });

  test('scopes: goals:read reads, writes need goals:write, other tokens get 403', async () => {
    await call('/api/v1/goals/create', { title: 'Synthetic' });
    expect((await call('/api/v1/goals', undefined, 'sk-goals-read')).status).toBe(200);
    expect((await call('/api/v1/goals/create', { title: 'x' }, 'sk-goals-read')).status).toBe(403);
    expect((await call('/api/v1/goals', undefined, 'sk-tasks')).status).toBe(403);
  });
});

describe('MCP list_goals', () => {
  test('lists goals with goals:read and refuses a token without it; existing tools unchanged', async () => {
    await call('/api/v1/goals/create', { title: 'Synthetic pinned' }).then(({ body }) => call('/api/v1/goals/pin', { id: body.goal.id, pinned: true }));
    await call('/api/v1/goals/create', { title: 'Synthetic loose' });
    const listed = (await rpc('sk-goals-read', 'tools/list')).result.tools.map((t: any) => t.name);
    expect(listed).toEqual(['list_goals']);
    const result = (await rpc('sk-goals-read', 'tools/call', { name: 'list_goals', arguments: {} })).result;
    expect(titles(result.structuredContent.goals)).toEqual(['Synthetic pinned', 'Synthetic loose']);
    const refused = (await rpc('sk-tasks', 'tools/call', { name: 'list_goals', arguments: {} })).result;
    expect(refused).toMatchObject({ isError: true, content: [{ text: 'This token lacks goals:read' }] });
    expect((await rpc('sk-tasks', 'tools/list')).result.tools.map((t: any) => t.name)).not.toContain('list_goals');
    expect((await call('/api/v1/mcp/tools')).body.tools.find((t: any) => t.name === 'list_goals')).toMatchObject({ scope: 'goals:read', readOnly: true });
  });
});
