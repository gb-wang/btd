import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { TaskDatabase } from './store';
import { application } from './app';

let store: TaskDatabase, app: ReturnType<typeof application>, now: Date;
const A = 1;
let id = 0;
const rpc = async (token: string, method: string, params?: unknown) => {
  const response = await app(new Request('http://127.0.0.1/api/mcp', {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, ...(params === undefined ? {} : { params }) }),
  }));
  return { status: response.status, body: response.status === 202 ? null : await response.json() as any };
};
/** A tool's structured result, or its error text when it fails. */
const call = async (name: string, args: Record<string, unknown> = {}, token = 'sk-synthetic-all') => {
  const { body } = await rpc(token, 'tools/call', { name, arguments: args });
  if (body.result.isError) return { error: body.result.content[0].text as string };
  expect(JSON.parse(body.result.content[0].text)).toEqual(body.result.structuredContent);
  return body.result.structuredContent;
};

beforeEach(() => {
  now = new Date('2026-11-17T09:00:00.000Z');
  store = new TaskDatabase(':memory:', () => now);
  store.db.query('INSERT INTO accounts(id,name,password) VALUES (?,?,?)').run(A, 'synthetic-owner', 'x');
  store.db.query('INSERT INTO projects(account,key,tag,color,name) VALUES (?,?,?,?,?)').run(A, 'syn', 'SYN', '#4F6BED', 'Synthetic');
  store.db.query('INSERT INTO projects(account,key,tag,color) VALUES (?,?,?,?)').run(A, 'alt', 'ALT', '#4F6BED');
  store.mint(A, 'sk-synthetic-all');
  store.mint(A, 'sk-synthetic-read', undefined, ['tasks:read']);
  store.mint(A, 'sk-synthetic-calendar', undefined, ['calendar:read']);
  app = application(store);
});
afterEach(() => store.close());

describe('MCP over HTTP', () => {
  test('initialize, ping and notifications', async () => {
    const init = await rpc('sk-synthetic-all', 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'synthetic', version: '1' } });
    expect(init.body.result).toMatchObject({ protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'btd' } });
    expect((await rpc('sk-synthetic-all', 'initialize', { protocolVersion: '1999-01-01' })).body.result.protocolVersion).toBe('2025-11-25');
    expect((await rpc('sk-synthetic-all', 'ping')).body.result).toEqual({});
    const note = await app(new Request('http://127.0.0.1/api/mcp', { method: 'POST', headers: { Authorization: 'Bearer sk-synthetic-all' },
      body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) }));
    expect(note.status).toBe(202);
    expect((await rpc('sk-synthetic-all', 'resources/list')).body.error.code).toBe(-32601);
    expect((await app(new Request('http://127.0.0.1/api/mcp', { headers: { Authorization: 'Bearer sk-synthetic-all' } }))).status).toBe(405);
  });

  test('needs a token with tasks scopes, and lists only the tools it may call', async () => {
    expect((await rpc('sk-wrong', 'tools/list')).status).toBe(401);
    expect((await rpc('sk-synthetic-calendar', 'tools/list')).status).toBe(403);
    const all = (await rpc('sk-synthetic-all', 'tools/list')).body.result.tools.map((t: { name: string }) => t.name);
    expect(all).toContain('create_work_item');
    const read = (await rpc('sk-synthetic-read', 'tools/list')).body.result.tools;
    expect(read.map((t: { name: string }) => t.name)).toEqual(['list_projects', 'list_work_items', 'get_work_item']);
    expect(read[1].inputSchema).toMatchObject({ type: 'object', properties: { project: { type: 'string' } } });
    expect((await call('create_work_item', { project: 'SYN', name: 'Synthetic' }, 'sk-synthetic-read')).error).toBe('This token lacks tasks:write');
  });

  test('creates, finds, changes and finishes items by key and names', async () => {
    const projects = await call('list_projects');
    expect(projects.projects.map((p: { identifier: string }) => p.identifier)).toEqual(['ALT', 'SYN']);
    expect((await call('create_label', { project: 'syn', name: 'Synthetic label' })).label.name).toBe('Synthetic label');

    const created = await call('create_work_item', { project: 'Synthetic', name: 'Synthetic first', priority: 'high', labels: ['synthetic label'], target_date: '2026-11-20' });
    expect(created.item).toMatchObject({ key: 'SYN-1', project: 'SYN', state: 'Todo', priority: 'high', labels: ['Synthetic label'], target_date: '2026-11-20' });
    const child = await call('create_work_item', { project: 'SYN', name: 'Synthetic child', parent: 'syn-1' });
    expect(child.item).toMatchObject({ key: 'SYN-2', parent: 'SYN-1', state: 'Backlog' });

    const moved = await call('update_work_item', { item: 'SYN-2', state: 'in progress', remove_labels: [], description: 'Synthetic notes' });
    expect(moved.item).toMatchObject({ state: 'In Progress', state_group: 'started', description: 'Synthetic notes' });
    expect((await call('list_work_items', { search: 'notes' })).items.map((i: { key: string }) => i.key)).toEqual(['SYN-2']);
    expect((await call('list_work_items', { due_to: '2026-11-30' })).items.map((i: { key: string }) => i.key)).toEqual(['SYN-1']);
    expect((await call('list_work_items', { parent: 'SYN-1' })).total).toBe(1);

    const done = await call('complete_work_item', { item: 'SYN-1' });
    expect(done.item).toMatchObject({ state: 'Done', state_group: 'completed', completed_at: now.toISOString() });
    expect((await call('list_work_items')).items.map((i: { key: string }) => i.key)).toEqual(['SYN-2']);
    expect((await call('list_work_items', { state_groups: ['completed'] })).total).toBe(1);

    const detail = await call('get_work_item', { item: 'SYN-1' });
    expect(detail.sub_items.map((s: { key: string }) => s.key)).toEqual(['SYN-2']);
    expect(detail.history).toContainEqual(expect.objectContaining({ field: 'state', from: 'Todo', to: 'Done' }));

    expect((await call('archive_work_item', { item: 'SYN-1' })).item.archived).toBe(true);
    expect((await call('list_work_items', { state_groups: ['completed'] })).total).toBe(0);
    expect((await call('list_work_items', { state_groups: ['completed'], include_archived: true })).total).toBe(1);
    expect((await call('restore_work_item', { item: 'SYN-1' })).item.archived).toBe(false);

    const moved2 = await call('update_work_item', { item: 'SYN-2', project: 'ALT' });
    expect(moved2.item).toMatchObject({ key: 'ALT-1', state: 'In Progress', parent: null });
    expect(await call('delete_work_item', { item: 'ALT-1' })).toEqual({ deleted: 'ALT-1' });
    expect((await call('get_work_item', { item: 'ALT-1' })).error).toBe('No work item ALT-1');
  });

  test('explains what it could not find or accept', async () => {
    expect((await call('create_work_item', { project: 'NOPE', name: 'Synthetic' })).error).toBe('No project NOPE. Projects: ALT, SYN');
    expect((await call('create_work_item', { project: 'SYN', name: 'Synthetic', labels: ['missing'] })).error).toContain('No label missing');
    expect((await call('create_work_item', { project: 'SYN', name: 'Synthetic', state: 'Someday' })).error).toContain('States: Backlog, Todo');
    expect((await call('create_work_item', { project: 'SYN' })).error).toStartWith('Invalid arguments: name');
    expect((await call('create_work_item', { project: 'SYN', name: 'Synthetic', start_date: '2026-11-21', target_date: '2026-11-20' })).error).toBe('The start date is after the target date');
    expect((await call('get_work_item', { item: 'not a key' })).error).toBe('Name a work item by its key, like BTD-12, or by its id');
    expect((await rpc('sk-synthetic-all', 'tools/call', { name: 'synthetic_tool' })).body.error.code).toBe(-32602);
  });
});
