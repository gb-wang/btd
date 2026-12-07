import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { TaskDatabase } from './store';
import { application } from './app';
import { maskUrl } from './mcp';
import { GoogleCalendar } from './google';
import { ScreenTimeDatabase } from './screenTime';
import { ProjectsDatabase } from './projects';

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
    expect(calendar.map((t: { name: string }) => t.name)).toEqual(['list_events', 'free_busy', 'get_day', 'search', 'list_calendars']);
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

describe('calendar write tools', () => {
  let google: GoogleCalendar;
  let sent: { method: string; url: string; body: any }[];
  // Synthetic Google: only token, event and calendar writes are answered; anything else fails the test.
  const fakeGoogle = (async (input: unknown, init?: RequestInit) => {
    const url = String(input), method = init?.method ?? 'GET';
    if (url.startsWith('https://oauth2.googleapis.com/token')) return Response.json({ access_token: 'synthetic-access', expires_in: 3600 });
    if (!url.startsWith('https://www.googleapis.com/calendar/')) throw new Error('unexpected fetch ' + url);
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    sent.push({ method, url, body });
    if (method === 'DELETE') return new Response(null, { status: 204 });
    if (method === 'GET') return Response.json({ id: url.split('/events/')[1], summary: 'Synthetic one off', start: { dateTime: '2026-11-20T09:00:00Z' }, end: { dateTime: '2026-11-20T10:00:00Z' } });
    const id = method === 'POST' ? 'made1' : url.split('/events/')[1]!.split('?')[0];
    const merged = { id, summary: 'Synthetic standup', start: { dateTime: '2026-11-18T09:00:00Z' }, end: { dateTime: '2026-11-18T09:30:00Z' }, ...body };
    for (const key of ['start', 'end']) merged[key] = Object.fromEntries(Object.entries(merged[key]).filter(([, v]) => v !== null));
    return Response.json(merged);
  }) as unknown as typeof fetch;
  beforeEach(() => {
    sent = [];
    store.db.query("INSERT INTO settings VALUES (1,'google',?)").run(JSON.stringify({ refreshToken: 'synthetic-refresh', email: 'owner@example.test',
      connectedAt: '2026-11-01T00:00:00.000Z', syncedAt: null, error: null, scopes: 'https://www.googleapis.com/auth/calendar' }));
    store.db.query("INSERT INTO settings VALUES (1,'google-calendars',?)").run(JSON.stringify([
      { id: 'cal-work', name: 'Synthetic work', color: '#4f9d8f', primary: true, enabled: true, writable: true },
      { id: 'cal-home', name: 'Synthetic home', color: '#4f6bed', primary: false, enabled: true, writable: true },
      { id: 'cal-holidays', name: 'Synthetic holidays', color: '#b8659a', primary: false, enabled: true, writable: false },
      { id: 'cal-off', name: 'Synthetic hidden', color: '#888888', primary: false, enabled: false, writable: true }]));
    store.db.query('INSERT INTO googleEvents VALUES (?,?,?,?,?,?)').run(A, 'cal-work', 'e1', '2026-11-18', '2026-11-18',
      JSON.stringify({ id: 'e1', calendarId: 'cal-work', title: 'Synthetic standup', start: '2026-11-18T09:00:00.000Z', end: '2026-11-18T09:30:00.000Z', allDay: false, location: null, link: null }));
    store.mint(A, 'sk-synthetic-calendar-write', undefined, ['calendar:write']);
    store.mint(A, 'sk-synthetic-tasks-write', undefined, ['tasks:read', 'tasks:write']);
    google = new GoogleCalendar(store, { clientId: 'synthetic-client', clientSecret: 'synthetic-secret', redirectUri: 'http://127.0.0.1/api/google/callback' }, fakeGoogle);
    app = application(store, { google });
  });

  test('scopes: calendar:read lists calendars only, calendar:write alone reaches the write tools, tasks tokens neither', async () => {
    const reader = (await rpc('sk-synthetic-calendar', 'tools/list')).body.result.tools.map((t: { name: string }) => t.name);
    expect(reader).toContain('list_calendars');
    for (const name of ['create_event', 'update_event', 'delete_event']) expect(reader).not.toContain(name);
    const writer = (await rpc('sk-synthetic-calendar-write', 'tools/list')).body.result.tools;
    expect(writer.map((t: { name: string }) => t.name)).toEqual(['create_event', 'update_event', 'delete_event']);
    expect(writer.find((t: { name: string }) => t.name === 'delete_event').annotations).toMatchObject({ readOnlyHint: false, destructiveHint: true });
    expect(writer.find((t: { name: string }) => t.name === 'update_event').annotations).toMatchObject({ readOnlyHint: false, idempotentHint: true });
    const tasks = (await rpc('sk-synthetic-tasks-write', 'tools/list')).body.result.tools.map((t: { name: string }) => t.name);
    expect(tasks.filter((n: string) => n.endsWith('_event') || n === 'list_calendars')).toEqual([]);
    expect((await call('create_event', { title: 'Synthetic', start: '2026-11-20T09:00:00Z', end: '2026-11-20T10:00:00Z' }, 'sk-synthetic-tasks-write')).error).toBe('This token lacks calendar:write');
    expect((await call('delete_event', { event: 'cal-work/e1' }, 'sk-synthetic-calendar')).error).toBe('This token lacks calendar:write');
    expect(sent).toEqual([]);
  });

  test('list_calendars shows enabled calendars and which are writable', async () => {
    expect(await call('list_calendars', {}, 'sk-synthetic-calendar')).toEqual({ calendars: [
      { id: 'cal-work', name: 'Synthetic work', color: '#4f9d8f', primary: true, writable: true },
      { id: 'cal-home', name: 'Synthetic home', color: '#4f6bed', primary: false, writable: true },
      { id: 'cal-holidays', name: 'Synthetic holidays', color: '#b8659a', primary: false, writable: false }] });
  });

  test('create_event goes through Google to the primary calendar by default, or one named', async () => {
    const made = await call('create_event', { title: 'Synthetic planning', start: '2026-11-20T09:00:00Z', end: '2026-11-20T10:00:00Z', location: 'Room 2', reminders: [10] });
    expect(made.event).toEqual({ id: 'made1', calendar: 'Synthetic work', calendarId: 'cal-work', title: 'Synthetic planning',
      start: '2026-11-20T09:00:00.000Z', end: '2026-11-20T10:00:00.000Z', allDay: false, location: 'Room 2', link: null });
    expect(sent[0]).toMatchObject({ method: 'POST', url: 'https://www.googleapis.com/calendar/v3/calendars/cal-work/events',
      body: { summary: 'Synthetic planning', location: 'Room 2', reminders: { useDefault: false, overrides: [{ method: 'popup', minutes: 10 }] } } });
    const home = await call('create_event', { calendar: 'synthetic home', title: 'Synthetic day off', allDay: true, start: '2026-11-21', end: '2026-11-22' }, 'sk-synthetic-calendar-write');
    expect(home.event).toMatchObject({ calendar: 'Synthetic home', allDay: true, start: '2026-11-21', end: '2026-11-22' });
    expect(sent[1]!.url).toContain('/calendars/cal-home/events');
    expect(store.db.query("SELECT count(*) AS n FROM googleEvents WHERE id='made1'").get()).toEqual({ n: 2 });
  });

  test('create_event refuses bad input, unknown and read only calendars', async () => {
    expect((await call('create_event', { title: 'Synthetic', start: '2026-11-20T10:00:00Z', end: '2026-11-20T09:00:00Z' })).error).toBe('Invalid arguments: input: The end must come after the start');
    expect((await call('create_event', { title: 'Synthetic', start: 'soon', end: 'later' })).error).toStartWith('Invalid arguments');
    expect((await call('create_event', { calendar: 'Nope', title: 'Synthetic', start: '2026-11-20T09:00:00Z', end: '2026-11-20T10:00:00Z' })).error)
      .toBe('No calendar Nope. Calendars: Synthetic work, Synthetic home, Synthetic holidays');
    expect((await call('create_event', { calendar: 'Synthetic holidays', title: 'Synthetic', start: '2026-11-20T09:00:00Z', end: '2026-11-20T10:00:00Z' })).error)
      .toBe('Synthetic holidays is read-only in Google');
    expect(sent).toEqual([]);
  });

  test('create_event without a calendar uses only an enabled, writable primary, never another', async () => {
    const set = (primary: Record<string, unknown>) => store.db.query("UPDATE settings SET value=? WHERE account=1 AND key='google-calendars'").run(JSON.stringify([
      { id: 'cal-work', name: 'Synthetic work', color: '#4f9d8f', primary: true, enabled: true, writable: true, ...primary },
      { id: 'cal-family', name: 'Synthetic family', color: '#4f6bed', primary: false, enabled: true, writable: true }]));
    const args = { title: 'Synthetic', start: '2026-11-20T09:00:00Z', end: '2026-11-20T10:00:00Z' };
    const refusal = 'No calendar named and the primary calendar is not writable in btd. Name one of: Synthetic family';
    set({ enabled: false });
    expect((await call('create_event', args)).error).toBe(refusal);
    set({ writable: false });
    expect((await call('create_event', args)).error).toBe(refusal);
    expect(sent).toEqual([]);
    set({});
    expect((await call('create_event', { ...args, calendar: 'Synthetic family' })).event.calendar).toBe('Synthetic family');
    expect(sent.map((w) => w.url)).toEqual(['https://www.googleapis.com/calendar/v3/calendars/cal-family/events']);
  });

  test('update_event changes only the fields sent, by calendar and id or by ref, and can move it', async () => {
    const renamed = await call('update_event', { event: 'cal-work/e1', title: 'Synthetic standup, moved' });
    expect(renamed.event).toMatchObject({ id: 'e1', calendar: 'Synthetic work', title: 'Synthetic standup, moved' });
    expect(sent[0]).toEqual({ method: 'PATCH', url: 'https://www.googleapis.com/calendar/v3/calendars/cal-work/events/e1', body: { summary: 'Synthetic standup, moved' } });
    await call('update_event', { calendar: 'Synthetic work', event: 'e1', allDay: false, start: '2026-11-18T10:00:00Z', end: '2026-11-18T10:30:00Z' });
    expect(sent[1]!.body).toEqual({ start: { dateTime: '2026-11-18T10:00:00.000Z', date: null }, end: { dateTime: '2026-11-18T10:30:00.000Z', date: null } });
    await call('update_event', { event: 'cal-work/e1', move_to: 'Synthetic home' });
    expect(sent[2]!.url).toContain('/calendars/cal-work/events/e1/move?destination=cal-home');
    expect((await call('update_event', { event: 'e1', title: 'x' })).error).toBe('Name the calendar, or pass the event as calendarId/eventId');
    expect((await call('update_event', { event: 'cal-work/e1', start: '2026-11-18T10:00:00Z' })).error).toStartWith('Invalid arguments');
    expect((await call('update_event', { event: 'cal-holidays/h1', title: 'x' })).error).toBe('Synthetic holidays is read-only in Google');
  });

  test('delete_event deletes through Google, one by default, without emailing guests', async () => {
    expect(await call('delete_event', { event: 'cal-work/e1' }, 'sk-synthetic-calendar-write')).toEqual({ deleted: { calendar: 'Synthetic work', id: 'e1', scope: 'one' } });
    expect(sent).toEqual([{ method: 'DELETE', url: 'https://www.googleapis.com/calendar/v3/calendars/cal-work/events/e1', body: null }]);
    expect(store.db.query("SELECT count(*) AS n FROM googleEvents WHERE id='e1'").get()).toEqual({ n: 0 });
    expect((await call('delete_event', { event: 'cal-work/e1', scope: 'some' })).error).toStartWith('Invalid arguments: scope');
    expect((await call('delete_event', { event: 'cal-holidays/h1' })).error).toBe('Synthetic holidays is read-only in Google');
  });
});

describe('project tools', () => {
  test('create_project makes a project with default states that takes work items; a duplicate is refused', async () => {
    const made = await call('create_project', { identifier: 'NEW', name: 'Synthetic new', color: '#2E9E6B' });
    expect(made.project).toMatchObject({ identifier: 'NEW', name: 'Synthetic new', archived: false, labels: [], open_items: 0 });
    expect(made.project.states.map((s: { name: string }) => s.name)).toEqual(['Backlog', 'Todo', 'In Progress', 'Done', 'Cancelled']);
    expect((await call('list_projects')).projects.map((p: { identifier: string }) => p.identifier)).toEqual(['ALT', 'NEW', 'SYN']);
    expect((await call('create_work_item', { project: 'NEW', name: 'Synthetic first' })).item.key).toBe('NEW-1');
    expect((await call('create_project', { identifier: 'syn' })).error).toBe('Project SYN already exists');
    expect((await call('create_project', { identifier: 'not a tag' })).error).toStartWith('Invalid arguments: identifier');
  });

  test('update_project renames, recolours, archives and changes the identifier', async () => {
    const project = store.workItems.feed(A, new URLSearchParams()).projects.find((p) => p.identifier === 'SYN')!.id;
    store.workItems.create(A, { project_id: project, name: 'Synthetic kept' });
    const named = await call('update_project', { project: 'Synthetic', name: 'Synthetic renamed', color: '#C9A227' });
    expect(named.project).toMatchObject({ identifier: 'SYN', name: 'Synthetic renamed', archived: false, open_items: 1 });
    const moved = await call('update_project', { project: 'SYN', identifier: 'SYX' });
    expect(moved.project).toMatchObject({ identifier: 'SYX', name: 'Synthetic renamed', open_items: 1 });
    expect((await call('get_work_item', { item: 'SYX-1' })).item.name).toBe('Synthetic kept');
    expect((await call('update_project', { project: 'SYX', identifier: 'ALT' })).error).toBe('Another project already has that tag');
    const archived = await call('update_project', { project: 'ALT', archived: true });
    expect(archived.project).toMatchObject({ identifier: 'ALT', archived: true });
    expect((await call('list_projects')).projects.map((p: { identifier: string }) => p.identifier)).toEqual(['SYX']);
    expect((await call('update_project', { project: 'ALT', archived: false })).project.archived).toBe(false);
    expect((await call('update_project', { project: 'NOPE', name: 'x' })).error).toBe('No project NOPE. Projects: ALT, SYX');
  });

  test('a tasks:read token cannot see or call the project tools', async () => {
    const read = (await rpc('sk-synthetic-read', 'tools/list')).body.result.tools.map((t: { name: string }) => t.name);
    expect(read).not.toContain('create_project');
    expect((await call('create_project', { identifier: 'NEW' }, 'sk-synthetic-read')).error).toBe('This token lacks tasks:write');
    expect((await call('update_project', { project: 'SYN', name: 'x' }, 'sk-synthetic-read')).error).toBe('This token lacks tasks:write');
    const all = (await rpc('sk-synthetic-all', 'tools/list')).body.result.tools;
    expect(all.find((t: { name: string }) => t.name === 'update_project').annotations).toMatchObject({ readOnlyHint: false, idempotentHint: true });
  });
});

describe('screen time tools', () => {
  const at = (day: string, time: string) => Date.parse(`${day}T${time}:00Z`) / 1000;
  const upload = (date: string, spans: Record<string, unknown>[], idle: Record<string, unknown>[] = []) => new ScreenTimeDatabase(store).upload(A, {
    deviceId: 'synthetic-mac', deviceName: 'Synthetic Mac', trackerVersion: 'test', date, timeZone: 'UTC', dayStart: at(date, '00:00'), dayEnd: at(date, '00:00') + 86400, spans, idle });
  const span = (date: string, from: string, to: string, bundleId: string, appName: string, extra: Record<string, unknown> = {}) =>
    ({ start: at(date, from), end: at(date, to), bundleId, appName, ...extra });
  beforeEach(() => {
    upload('2026-11-17', [
      span('2026-11-17', '09:00', '10:00', 'com.apple.dt.Xcode', 'Xcode', { title: 'Synthetic.swift — Xcode', path: '/synthetic/App.swift', repo: 'github.com/synthetic/app' }),
      span('2026-11-17', '10:00', '10:30', 'com.apple.Safari', 'Safari', { domain: 'github.com', page: 'github.com/synthetic/app', url: 'https://github.com/synthetic/app?tab=issues', title: 'Synthetic issues - Safari' }),
      span('2026-11-17', '10:30', '10:45', 'com.apple.Safari', 'Safari', { domain: 'youtube.com', page: 'youtube.com/watch', url: 'https://youtube.com/watch?v=synthetic', title: 'Synthetic video' }),
      span('2026-11-17', '11:45', '12:00', 'com.google.Chrome', 'Chrome', { domain: 'github.com' }),
    ], [span('2026-11-17', '10:45', '11:45', 'com.apple.Safari', 'Safari', { domain: 'github.com', url: 'https://github.com/idle' })]);
    upload('2026-11-18', [span('2026-11-18', '09:00', '09:20', 'com.apple.dt.Xcode', 'Xcode', { title: 'Synthetic.swift — Xcode' })]);
    store.mint(A, 'sk-synthetic-screen', undefined, ['screentime:read']);
    store.mint(A, 'sk-synthetic-screen-tasks', undefined, ['screentime:read', 'tasks:read']);
  });
  const rest = async (path: string) => (await app(new Request('http://127.0.0.1' + path, { headers: { Authorization: 'Bearer sk-synthetic-all' } }))).json() as Promise<any>;

  test('scopes: screentime:read alone connects and sees only the three tools; tasks tokens do not', async () => {
    expect((await rpc('sk-synthetic-screen', 'tools/list')).body.result.tools.map((t: { name: string }) => t.name)).toEqual(['screen_time_day', 'screen_time_range', 'screen_time_breakdown']);
    const tools = (await rpc('sk-synthetic-screen', 'tools/list')).body.result.tools;
    expect(tools.every((t: { annotations: { readOnlyHint: boolean } }) => t.annotations.readOnlyHint)).toBe(true);
    expect((await rpc('sk-synthetic-read', 'tools/list')).body.result.tools.map((t: { name: string }) => t.name)).not.toContain('screen_time_day');
    expect((await call('screen_time_day', { date: '2026-11-17' }, 'sk-synthetic-read')).error).toBe('This token lacks screentime:read');
    expect((await call('screen_time_breakdown', { from: '2026-11-17', to: '2026-11-17', by: 'project' }, 'sk-synthetic-screen')).error).toBe('The project breakdown also needs tasks:read');
  });

  test('screen_time_day matches the REST day, leaves idle out, and adds projects only with tasks:read', async () => {
    const day = await call('screen_time_day', { date: '2026-11-17' }, 'sk-synthetic-screen');
    expect(day.total).toBe((await rest('/api/v1/screen-time/day?date=2026-11-17')).summary.total);
    expect(day).toMatchObject({ date: '2026-11-17', timeZone: 'UTC', total: 7200, duration: '2h', first: '09:00', last: '12:00' });
    expect(day.apps).toEqual([
      { name: 'Xcode', bundleId: 'com.apple.dt.Xcode', category: expect.any(String), seconds: 3600, duration: '1h' },
      { name: 'Safari', bundleId: 'com.apple.Safari', category: expect.any(String), seconds: 2700, duration: '45m' },
      { name: 'Chrome', bundleId: 'com.google.Chrome', category: expect.any(String), seconds: 900, duration: '15m' }]);
    expect(day.websites).toEqual([{ domain: 'github.com', seconds: 2700, duration: '45m' }, { domain: 'youtube.com', seconds: 900, duration: '15m' }]);
    expect(day.focus).toMatchObject({ seconds: expect.any(Number), sessions: expect.any(Number), deepSessions: expect.any(Number) });
    expect(day.projects).toBeUndefined();
    expect((await call('screen_time_day', { date: '2026-11-17' }, 'sk-synthetic-screen-tasks')).projects).toEqual([]);
    const empty = await call('screen_time_day', { date: '2026-11-25' }, 'sk-synthetic-screen');
    expect(empty).toMatchObject({ date: '2026-11-25', total: 0, first: null, last: null, apps: [], websites: [] });
    expect((await call('screen_time_day', { date: '17 Nov' })).error).toStartWith('Invalid arguments');
  });

  test('screen_time_range gives per day totals and a merged summary matching the REST overview', async () => {
    const range = await call('screen_time_range', { from: '2026-11-16', to: '2026-11-19' }, 'sk-synthetic-screen');
    const overview = await rest('/api/v1/screen-time/overview?from=2026-11-16&to=2026-11-19');
    expect(range.days).toEqual(overview.days.map((d: any) => ({ date: d.date, total: d.summary.total, duration: expect.any(String), focus: d.summary.focus.seconds })));
    expect(range.days.map((d: { total: number }) => d.total)).toEqual([7200, 1200]);
    expect(range.total).toBe(8400);
    expect(range.apps[0]).toMatchObject({ name: 'Xcode', seconds: 4800 });
    expect((await call('screen_time_range', { from: '2026-01-01', to: '2026-12-31' })).error).toBe('A range is at most 92 days');
    expect((await call('screen_time_range', { from: '2026-12-01', to: '2026-12-02' })).days).toEqual([]);
  });

  test('screen_time_breakdown covers every dimension, the app filter, limits and missing signals', async () => {
    const by = async (dimension: string, extra: Record<string, unknown> = {}) => call('screen_time_breakdown', { from: '2026-11-17', to: '2026-11-18', by: dimension, ...extra }, 'sk-synthetic-screen');
    const rows = (r: { rows: { key: string; seconds: number }[] }) => r.rows.map((x) => [x.key, x.seconds]);
    expect(rows(await by('app'))).toEqual([['com.apple.dt.Xcode', 4800], ['com.apple.Safari', 2700], ['com.google.Chrome', 900]]);
    expect(rows(await by('website'))).toEqual([['github.com', 2700], ['youtube.com', 900]]);
    expect(rows(await by('page'))).toEqual([['github.com/synthetic/app', 1800], ['youtube.com/watch', 900]]);
    expect(rows(await by('url', { app: 'Safari' }))).toEqual([['https://github.com/synthetic/app?tab=…', 1800], ['https://youtube.com/watch?v=…', 900]]);
    expect(rows(await by('website', { app: 'com.google.Chrome' }))).toEqual([['github.com', 900]]);
    expect(rows(await by('window'))).toEqual([['Synthetic.swift', 4800], ['Synthetic issues', 1800], ['Synthetic video', 900]]);
    expect(rows(await by('document'))).toEqual([['/synthetic/App.swift', 3600]]);
    expect(rows(await by('repo'))).toEqual([['github.com/synthetic/app', 3600]]);
    const category = await by('category');
    expect(category.rows.reduce((s: number, r: { seconds: number }) => s + r.seconds, 0)).toBe(8400);
    const limited = await by('website', { limit: 1 });
    expect(limited).toMatchObject({ total: 3600, rows: [{ key: 'github.com', seconds: 2700, duration: '45m' }], omitted: { rows: 1, seconds: 900 } });
    const missing = await call('screen_time_breakdown', { from: '2026-11-18', to: '2026-11-18', by: 'url' }, 'sk-synthetic-screen');
    expect(missing.rows).toEqual([]);
    expect(missing.note).toContain('did not capture url');
    expect((await call('screen_time_breakdown', { from: '2026-12-01', to: '2026-12-02', by: 'app' })).rows).toEqual([]);
    expect((await by('app', { limit: 201 })).error).toStartWith('Invalid arguments: limit');
    expect((await call('screen_time_breakdown', { from: '2026-10-01', to: '2026-11-18', by: 'app' })).error).toBe('A breakdown by app is at most 31 days');
    expect((await by('mood')).error).toStartWith('Invalid arguments: by');
  });

  test('screen_time_breakdown by project uses the project attribution', async () => {
    new ProjectsDatabase(store, new ScreenTimeDatabase(store)).createRule(A, { kind: 'app', pattern: 'com.apple.dt.Xcode', project: 'SYN', from: '2026-11-01' });
    const result = await call('screen_time_breakdown', { from: '2026-11-17', to: '2026-11-18', by: 'project' }, 'sk-synthetic-screen-tasks');
    expect(result.rows).toEqual([{ key: 'SYN', label: 'SYN', seconds: 4800, duration: '1h 20m' }]);
  });
});

test('maskUrl hides query values, drops the fragment and never returns a malformed raw string', () => {
  expect(maskUrl('https://x.com/reset?token=abc&step=2#access_token=z')).toBe('https://x.com/reset?token=…&step=…');
  expect(maskUrl('https://x.com/a/b')).toBe('https://x.com/a/b');
  expect(maskUrl('https://x.com/a?flag&q=secret')).toBe('https://x.com/a?…&q=…');
  expect(maskUrl('https://x.com/a?abc123')).toBe('https://x.com/a?…');
  expect(maskUrl('https://x.com/a?t%3Dabc123')).toBe('https://x.com/a?…');
  expect(maskUrl('https://x.com/a?q=1&abc123')).toBe('https://x.com/a?q=…&…');
  expect(maskUrl('https://x.com/a?' + 'n'.repeat(65) + '=1&ok.name_-1=2&na%20me=3')).toBe('https://x.com/a?…&ok.name_-1=…&…');
  expect(maskUrl('https://user:pw@x.com/a?q=1')).toBe('https://x.com/a?q=…');
  expect(maskUrl('https://x.com:8443/p?q=secret#frag')).toBe('https://x.com:8443/p?q=…');
  expect(maskUrl('https://[bad/p?q=secret')).toBe('https://[bad/p');
  expect(maskUrl('not a url ?q=secret')).toBeNull();
});

describe('screen time urls never leak query values or fragments', () => {
  const at = (time: string) => Date.parse(`2026-11-19T${time}:00Z`) / 1000;
  test('secrets in queries and fragments appear in no tool output; rows differing only in values merge', async () => {
    new ScreenTimeDatabase(store).upload(A, { deviceId: 'synthetic-mac', deviceName: 'Synthetic Mac', trackerVersion: 'test', date: '2026-11-19', timeZone: 'UTC',
      dayStart: at('00:00'), dayEnd: at('00:00') + 86400, spans: [
        { start: at('09:00'), end: at('09:10'), bundleId: 'com.apple.Safari', appName: 'Safari', domain: 'x.example', page: 'x.example/reset', url: 'https://x.example/reset?token=SECRETQUERY1&step=2' },
        { start: at('09:10'), end: at('09:20'), bundleId: 'com.apple.Safari', appName: 'Safari', domain: 'x.example', page: 'x.example/reset', url: 'https://x.example/reset?token=SECRETQUERY2&step=3#access_token=SECRETFRAG' },
        ...['?NOEQSECRET1', '?t%3DNOEQSECRET2', '?q=1&NOEQSECRET3', '?' + 'L'.repeat(60) + 'LONGNAMESECRET=1', '?ODD%20NAMESECRET=1'].map((query, i) =>
          ({ start: at(`10:0${i}`), end: at(`10:0${i}`) + 30, bundleId: 'com.apple.Safari', appName: 'Safari', domain: 'x.example', url: 'https://x.example/other' + query })),
      ] });
    store.mint(A, 'sk-synthetic-screen-all', undefined, ['screentime:read', 'tasks:read']);
    const outputs = [await call('screen_time_day', { date: '2026-11-19' }, 'sk-synthetic-screen-all'),
      await call('screen_time_range', { from: '2026-11-19', to: '2026-11-19' }, 'sk-synthetic-screen-all')];
    for (const by of ['app', 'website', 'page', 'url', 'window', 'document', 'repo', 'category', 'project']) {
      outputs.push(await call('screen_time_breakdown', { from: '2026-11-19', to: '2026-11-19', by }, 'sk-synthetic-screen-all'));
    }
    const text = JSON.stringify(outputs);
    for (const secret of ['SECRETQUERY1', 'SECRETQUERY2', 'SECRETFRAG', 'access_token', 'NOEQSECRET', 'LONGNAMESECRET', 'NAMESECRET', 'LLLL']) expect(text).not.toContain(secret);
    expect(outputs[5].rows.slice(0, 1)).toEqual([{ key: 'https://x.example/reset?token=…&step=…', label: 'https://x.example/reset?token=…&step=…', seconds: 1200, duration: '20m' }]);
  });
});
