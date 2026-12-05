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
    store.mint(A, 'sk-synthetic-brief', undefined, ['brief:read']);
    expect((await rpc('sk-synthetic-brief', 'tools/list')).status).toBe(403);
    const all = (await rpc('sk-synthetic-all', 'tools/list')).body.result.tools.map((t: { name: string }) => t.name);
    expect(all).toContain('create_work_item');
    const read = (await rpc('sk-synthetic-read', 'tools/list')).body.result.tools;
    expect(read.map((t: { name: string }) => t.name)).toEqual(['list_projects', 'list_work_items', 'get_work_item', 'search']);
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

describe('calendar tools', () => {
  const realFetch = globalThis.fetch;
  let fetched: string[];
  const event = (id: string, calendar: string, title: string, start: string, end: string, extra: Record<string, unknown> = {}) => {
    const allDay = start.length === 10;
    store.db.query('INSERT INTO googleEvents VALUES (?,?,?,?,?,?)').run(A, calendar, id, start.slice(0, 10), (allDay ? end : end).slice(0, 10),
      JSON.stringify({ id, calendarId: calendar, title, start, end, allDay, location: null, link: null, ...extra }));
  };
  beforeEach(() => {
    fetched = [];
    globalThis.fetch = (async (input: unknown) => { fetched.push(String(input)); throw new Error('no network in tests'); }) as unknown as typeof fetch;
    store.db.query("INSERT INTO settings VALUES (1,'google-calendars',?)").run(JSON.stringify([
      { id: 'cal-work', name: 'Synthetic work', color: '#4f9d8f', primary: true, enabled: true },
      { id: 'cal-home', name: 'Synthetic home', color: '#4f6bed', enabled: true }]));
    // Times in UTC; the tools are asked for UTC days.
    event('e1', 'cal-work', 'Synthetic standup', '2026-11-18T09:00:00.000Z', '2026-11-18T09:30:00.000Z', { location: 'Room 1' });
    event('e2', 'cal-work', 'Synthetic review', '2026-11-18T09:15:00.000Z', '2026-11-18T10:00:00.000Z');
    event('e3', 'cal-home', 'Synthetic lunch', '2026-11-18T12:00:00.000Z', '2026-11-18T13:00:00.000Z');
    event('e4', 'cal-home', 'Synthetic holiday', '2026-11-18', '2026-11-19');
    event('e5', 'cal-work', 'Synthetic declined', '2026-11-18T15:00:00.000Z', '2026-11-18T16:00:00.000Z',
      { attendees: [{ email: 'owner@example.test', name: null, response: 'declined', self: true }] });
    event('e6', 'cal-work', 'Synthetic office', '2026-11-18T08:00:00.000Z', '2026-11-18T17:00:00.000Z', { kind: 'workingLocation', workingLocation: { type: 'office', label: null } });
    event('e7', 'cal-work', 'Synthetic later', '2026-11-25T09:00:00.000Z', '2026-11-25T10:00:00.000Z');
    store.mint(A, 'sk-synthetic-tasks-calendar', undefined, ['tasks:read', 'calendar:read']);
  });
  afterEach(() => { globalThis.fetch = realFetch; expect(fetched).toEqual([]); });

  test('a calendar:read token sees only calendar tools; a tasks:read token none of them', async () => {
    const calendar = (await rpc('sk-synthetic-calendar', 'tools/list')).body.result.tools;
    expect(calendar.map((t: { name: string }) => t.name)).toEqual(['list_events', 'free_busy', 'get_day', 'search']);
    expect(calendar.every((t: { annotations: { readOnlyHint: boolean } }) => t.annotations.readOnlyHint)).toBe(true);
    const read = (await rpc('sk-synthetic-read', 'tools/list')).body.result.tools.map((t: { name: string }) => t.name);
    expect(read).toEqual(['list_projects', 'list_work_items', 'get_work_item', 'search']);
    expect((await call('list_events', { from: '2026-11-18', to: '2026-11-18' }, 'sk-synthetic-read')).error).toBe('This token lacks calendar:read');
    expect((await call('list_projects', {}, 'sk-synthetic-calendar')).error).toBe('This token lacks tasks:read');
  });

  test('list_events reads the cached events, compactly, with filters', async () => {
    const all = await call('list_events', { from: '2026-11-18', to: '2026-11-18' }, 'sk-synthetic-calendar');
    expect(all.events.map((e: { id: string }) => e.id).sort()).toEqual(['e1', 'e2', 'e3', 'e4', 'e5', 'e6']);
    expect(all.events.find((e: { id: string }) => e.id === 'e1')).toEqual({ id: 'e1', calendar: 'Synthetic work', title: 'Synthetic standup',
      start: '2026-11-18T09:00:00.000Z', end: '2026-11-18T09:30:00.000Z', allDay: false, location: 'Room 1', link: null });
    expect((await call('list_events', { from: '2026-11-18', to: '2026-11-18', calendar: 'synthetic home' })).events.map((e: { id: string }) => e.id).sort()).toEqual(['e3', 'e4']);
    expect((await call('list_events', { from: '2026-11-18', to: '2026-11-18', calendar: 'cal-home', text: 'LUNCH' })).events.map((e: { id: string }) => e.id)).toEqual(['e3']);
    expect((await call('list_events', { from: '2026-11-24', to: '2026-11-26' })).events.map((e: { id: string }) => e.id)).toEqual(['e7']);
    expect((await call('list_events', { from: '2026-01-01', to: '2026-12-31' })).error).toContain('62 days');
    expect((await call('list_events', { from: '2026-11-19', to: '2026-11-18' })).error).toContain('from must not be after to');
  });

  test('free_busy merges busy blocks and skips all day, transparent and declined events', async () => {
    const result = await call('free_busy', { from: '2026-11-18', to: '2026-11-18', timeZone: 'UTC' }, 'sk-synthetic-calendar');
    expect(result).toEqual({ from: '2026-11-18', to: '2026-11-18', timeZone: 'UTC', busy: [
      { start: '2026-11-18T09:00:00.000Z', end: '2026-11-18T10:00:00.000Z' },
      { start: '2026-11-18T12:00:00.000Z', end: '2026-11-18T13:00:00.000Z' }] });
    // A zone west of UTC moves the window: 2026-11-18 in New York starts at 05:00 UTC.
    const ny = await call('free_busy', { from: '2026-11-25', to: '2026-11-25', timeZone: 'America/New_York' });
    expect(ny.busy).toEqual([{ start: '2026-11-25T09:00:00.000Z', end: '2026-11-25T10:00:00.000Z' }]);
    expect((await call('free_busy', { from: '2026-11-18', to: '2026-11-18', timeZone: 'Mars/Base' })).error).toBe('Unknown timeZone');
  });

  test('search finds events and work items, filtered by scope', async () => {
    const project = store.workItems.feed(A, new URLSearchParams()).projects.find((p) => p.identifier === 'SYN')!.id;
    store.workItems.create(A, { project_id: project, name: 'Synthetic standup notes' });
    const both = await call('search', { q: 'standup' }, 'sk-synthetic-tasks-calendar');
    expect(both.results.map((r: { kind: string; ref: string }) => `${r.kind}:${r.ref}`).sort()).toEqual(['event:cal-work/e1', 'work_item:SYN-1']);
    expect((await call('search', { q: 'standup' }, 'sk-synthetic-calendar')).results.map((r: { kind: string }) => r.kind)).toEqual(['event']);
    expect((await call('search', { q: 'standup' }, 'sk-synthetic-read')).results.map((r: { kind: string }) => r.kind)).toEqual(['work_item']);
    expect((await call('search', { q: ' ' })).error).toStartWith('Invalid arguments');
  });

  test('get_day returns the sections the token holds, and the running timer with tasks:read', async () => {
    const project = store.workItems.feed(A, new URLSearchParams()).projects.find((p) => p.identifier === 'SYN')!.id;
    store.workItems.create(A, { project_id: project, name: 'Synthetic due', target_date: '2026-11-18' });
    const both = await call('get_day', { date: '2026-11-18', timeZone: 'UTC' }, 'sk-synthetic-tasks-calendar');
    expect(both.date).toBe('2026-11-18');
    expect(both.included).toEqual(['tasks', 'events']);
    expect(both.tasks.due.map((t: { title: string }) => t.title)).toEqual(['Synthetic due']);
    expect(both.events.map((e: { id: string }) => e.id).sort()).toEqual(['e1', 'e2', 'e3', 'e4', 'e5', 'e6']);
    expect(both.timer).toEqual({ active: null });
    const calendarOnly = await call('get_day', { date: '2026-11-18', timeZone: 'UTC' }, 'sk-synthetic-calendar');
    expect(Object.keys(calendarOnly).sort()).toEqual(['date', 'events', 'included', 'timeZone']);
    const tasksOnly = await call('get_day', { date: '2026-11-18', timeZone: 'UTC' }, 'sk-synthetic-read');
    expect(tasksOnly.error).toBe('This token lacks calendar:read');
  });
});
