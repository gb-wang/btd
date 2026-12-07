import { beforeEach, describe, expect, test } from 'bun:test';
import { TaskDatabase } from './store';
import { application } from './app';
import { openApiDocument } from './openapi';
import { DEVELOPMENT_BUILD } from '../../shared/lib/buildInfo';

// Card 14: token hint and last use, edit, expiry cap, browser sign-out, activity, data summary, MCP tool list. Synthetic data only.
let now: Date, store: TaskDatabase, app: ReturnType<typeof application>, web: string;
const call = (path: string, token: string, body?: unknown) => app(new Request(`http://127.0.0.1${path}`, {
  method: body === undefined ? 'GET' : 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'X-Btd-Platform': 'web' },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }) }));
const data = async (path: string, token: string, body?: unknown) => (await call(path, token, body)).json() as Promise<any>;
let rpcId = 0;
const rpc = (token: string, method: string, params?: unknown) => data('/api/mcp', token, { jsonrpc: '2.0', id: ++rpcId, method, ...(params ? { params } : {}) });
const signIn = async () => (await data('/api/auth/login', '', { username: 'synthetic-owner', password: 'synthetic-password' })).token as string;
const create = (body: Record<string, unknown>, token = web) => data('/api/v1/btd/tokens/create', token, body);
const list = () => data('/api/v1/btd/tokens', web);
const rows = (id: string) => (store.db.query('SELECT COUNT(*) n FROM token_activity WHERE token=?').get(id) as { n: number }).n;
const project = () => {
  store.db.query('INSERT INTO projects(account,key,tag,color) VALUES (1,?,?,?)').run('syn', 'SYN', '#4F6BED');
  return store.workItems.feed(1, new URLSearchParams()).projects.find((p) => p.identifier === 'SYN')!.id;
};

beforeEach(async () => {
  now = new Date('2026-11-02T12:00:00Z');
  store = new TaskDatabase(':memory:', () => now);
  app = application(store);
  await store.addAccount('synthetic-owner', 'synthetic-password');
  web = await signIn();
});

describe('A: hint and lastUsedVia', () => {
  test('new tokens carry a hint; old list fields stay as they were', async () => {
    const made = await create({ name: 'Synthetic agent', scopes: ['tasks:read'], expiresInDays: 30 });
    expect(made.hint).toBe('btd_…' + made.token.slice(-4));
    store.mint(1, 'sk-synthetic-old', undefined, ['tasks:read']);
    const tokens = await list();
    for (const t of tokens) {
      expect(Object.keys(t)).toEqual(expect.arrayContaining(['id', 'preview', 'name', 'kind', 'scopes', 'createdAt', 'lastUsedAt', 'expiresAt', 'current', 'hint', 'lastUsedVia']));
      expect(t.preview).toBe(t.id.slice(0, 8));
    }
    expect(tokens.map((t: any) => [t.name, t.kind, t.hint])).toEqual([['Web browser', 'session', null], ['Synthetic agent', 'token', made.hint], ['Access token', 'token', null]]);
    expect(tokens[1]).toMatchObject({ scopes: ['tasks:read'], expiresAt: '2026-12-02T12:00:00.000Z', current: false, lastUsedAt: null, lastUsedVia: null });
    expect(JSON.stringify(tokens)).not.toContain(made.token);
  });

  test('lastUsedVia names the client: web, api, mcp or recorder', async () => {
    const api = await create({ name: 'Synthetic api', scopes: ['tasks:read'] });
    const mcp = await create({ name: 'Synthetic mcp', scopes: ['tasks:read'] });
    const rec = await create({ name: 'Synthetic recorder', scopes: ['recorder'] });
    await call('/api/v1/work-items', api.token);
    await rpc(mcp.token, 'ping');
    expect((await call('/api/v1/screen-time/icons/known', rec.token)).status).toBe(200);
    const via = Object.fromEntries((await list()).map((t: any) => [t.name, t.lastUsedVia]));
    expect(via).toEqual({ 'Web browser': 'web', 'Synthetic api': 'api', 'Synthetic mcp': 'mcp', 'Synthetic recorder': 'recorder' });
  });
});

describe('B and C: edit and the expiry cap', () => {
  test('renames, rescopes and re-dates a token; new scopes apply on its next request', async () => {
    const made = await create({ name: 'Synthetic agent', scopes: ['tasks:read'], expiresInDays: 30 });
    expect((await call('/api/v1/work-items', made.token)).status).toBe(200);
    now = new Date('2026-11-10T12:00:00Z');
    const edited = await data('/api/v1/btd/tokens/update', web, { id: made.id, name: 'Synthetic renamed', scopes: ['calendar:read'], expiresInDays: 90 });
    expect(edited).toMatchObject({ id: made.id, name: 'Synthetic renamed', kind: 'token', scopes: ['calendar:read'], expiresAt: '2027-02-08T12:00:00.000Z', hint: made.hint, current: false });
    expect((await list()).find((t: any) => t.id === made.id)).toEqual(edited);
    expect((await call('/api/v1/work-items', made.token)).status).toBe(403);
    expect((await data('/api/v1/btd/tokens/update', web, { id: made.id, expiresInDays: null })).expiresAt).toBeNull();
  });

  test('refuses unknown ids, browser sessions, bad input and scopes the caller lacks', async () => {
    const session = (await list())[0];
    const refused = async (body: unknown, token = web) => { const r = await call('/api/v1/btd/tokens/update', token, body); return [r.status, (await r.json()).error]; };
    expect(await refused({ id: 'f'.repeat(64), name: 'Synthetic' })).toEqual([404, expect.any(String)]);
    expect(await refused({ id: session.id, name: 'Synthetic' })).toEqual([400, 'Browser sessions cannot be edited']);
    const narrow = await create({ name: 'Synthetic narrow', scopes: ['settings:write', 'settings:read'], expiresInDays: null });
    expect(await refused({ id: narrow.id, name: '' })).toEqual([400, 'Invalid request']);
    expect(await refused({ id: narrow.id, scopes: [] })).toEqual([400, 'Invalid request']);
    expect(await refused({ id: narrow.id, expiresInDays: 7 })).toEqual([400, 'Invalid request']);
    expect(await refused({ id: narrow.id, scopes: ['tasks:write'] }, narrow.token)).toEqual([403, 'Cannot grant a scope this token does not hold']);
    const reader = await create({ name: 'Synthetic reader', scopes: ['tasks:read'] });
    expect(await refused({ id: reader.id, name: 'Synthetic' }, reader.token)).toEqual([403, 'This token lacks settings:write']);
  });

  test('a token cannot make or extend a token past its own expiry; browser sessions can', async () => {
    const short = await create({ name: 'Synthetic short', scopes: ['settings:write', 'tasks:read'], expiresInDays: 30 });
    const cap = 'A token cannot outlive the token that makes it';
    for (const expiresInDays of [365, null]) {
      const r = await call('/api/v1/btd/tokens/create', short.token, { name: 'Synthetic long', scopes: ['tasks:read'], expiresInDays });
      expect([r.status, (await r.json()).error]).toEqual([403, cap]);
    }
    expect((await call('/api/v1/btd/tokens/create', short.token, { name: 'Synthetic ok', scopes: ['tasks:read'], expiresInDays: 30 })).status).toBe(200);
    const other = await create({ name: 'Synthetic other', scopes: ['tasks:read'], expiresInDays: 30 });
    const extend = await call('/api/v1/btd/tokens/update', short.token, { id: other.id, expiresInDays: 365 });
    expect([extend.status, (await extend.json()).error]).toEqual([403, cap]);
    expect((await create({ name: 'Synthetic year', scopes: ['tasks:read'], expiresInDays: 365 })).expiresAt).toBe('2027-11-02T12:00:00.000Z');
    const forever = await create({ name: 'Synthetic forever', scopes: ['settings:write', 'tasks:read'], expiresInDays: null });
    expect((await call('/api/v1/btd/tokens/create', forever.token, { name: 'Synthetic any', scopes: ['tasks:read'], expiresInDays: null })).status).toBe(200);
  });
});

describe('D: sign out other browsers', () => {
  test('deletes every other browser session, keeps the caller and tokens, and refuses named tokens', async () => {
    const other1 = await signIn(), other2 = await signIn();
    const named = await create({ name: 'Synthetic agent', scopes: ['settings:write', 'settings:read'], expiresInDays: null });
    const refused = await call('/api/v1/btd/tokens/revoke-sessions', named.token, {});
    expect(refused.status).toBe(403);
    expect(await data('/api/v1/btd/tokens/revoke-sessions', web, {})).toEqual({ revoked: 2 });
    for (const gone of [other1, other2]) expect((await call('/api/auth/profile', gone)).status).toBe(401);
    expect((await list()).map((t: any) => [t.kind, t.current])).toEqual([['session', true], ['token', false]]);
    expect((await call('/api/auth/profile', named.token)).status).toBe(200);
  });
});

describe('E: token activity', () => {
  test('records writes and MCP tool calls with status, never GETs, bodies or query strings', async () => {
    const syn = project();
    const agent = await create({ name: 'Synthetic agent', scopes: ['tasks:read', 'tasks:write'], expiresInDays: 30 });
    await call('/api/v1/work-items', agent.token);
    await call('/api/v1/events?x=1', agent.token).then((r) => r.body?.cancel());
    expect(rows(agent.id)).toBe(0);
    expect((await call('/api/v1/work-items/create?secret=synthetic-query', agent.token, { project_id: syn, name: 'Synthetic body text' })).status).toBe(200);
    expect((await call('/api/v1/calendar/events', agent.token, { title: 'x' })).status).toBe(403);
    for (const method of ['initialize', 'tools/list', 'ping']) await rpc(agent.token, method, method === 'initialize' ? { protocolVersion: '2025-06-18' } : undefined);
    expect((await rpc(agent.token, 'tools/call', { name: 'create_work_item', arguments: { project: 'SYN', name: 'Synthetic mcp item' } })).result.isError).toBeUndefined();
    expect((await rpc(agent.token, 'tools/call', { name: 'get_work_item', arguments: { item: 'SYN-99' } })).result.isError).toBe(true);
    expect((await rpc(agent.token, 'tools/call', { name: 'list_events', arguments: { from: '2026-11-01', to: '2026-11-02' } })).result.isError).toBe(true);
    const log = await data(`/api/v1/btd/tokens/activity?id=${agent.id}`, web);
    expect(log.items.map((i: any) => [i.via, i.action, i.status])).toEqual([
      ['mcp', 'mcp list_events', 403], ['mcp', 'mcp get_work_item', 404], ['mcp', 'mcp create_work_item', 200],
      ['api', 'POST /api/v1/calendar/events', 403], ['api', 'POST /api/v1/work-items/create', 200]]);
    expect(log.items[0].at).toBe('2026-11-02T12:00:00.000Z');
    expect(JSON.stringify(log)).not.toMatch(/Synthetic body text|synthetic-query|Synthetic mcp item/);
    expect((await data(`/api/v1/btd/tokens/activity?id=${agent.id}&limit=2`, web)).items).toHaveLength(2);
  });

  test('keeps 200 rows per token, needs a known id, and goes with the token', async () => {
    const agent = await create({ name: 'Synthetic agent', scopes: ['tasks:read'] });
    for (let i = 0; i < 201; i++) store.recordActivity(agent.token, 'api', `POST /synthetic/${i}`, 200);
    expect(rows(agent.id)).toBe(200);
    const log = await data(`/api/v1/btd/tokens/activity?id=${agent.id}&limit=200`, web);
    expect([log.items[0].action, log.items.at(-1).action]).toEqual(['POST /synthetic/200', 'POST /synthetic/1']);
    expect((await call(`/api/v1/btd/tokens/activity?id=${'e'.repeat(64)}`, web)).status).toBe(404);
    expect((await call(`/api/v1/btd/tokens/activity?id=${agent.id}&limit=201`, web)).status).toBe(400);
    await call('/api/v1/btd/tokens/revoke', web, { id: agent.id });
    expect(rows(agent.id)).toBe(0);
    const other = await signIn();
    const otherId = (await list()).find((t: any) => t.kind === 'session' && !t.current).id;
    await call('/api/v1/btd/tokens/revoke', other, { id: 'f'.repeat(64) });
    expect(rows(otherId)).toBe(1);
    await call('/api/v1/btd/tokens/revoke-sessions', web, {});
    expect(rows(otherId)).toBe(0);
  });
});

describe('F: data summary', () => {
  test('counts per kind from seeded synthetic rows, never content', async () => {
    const syn = project();
    now = new Date('2026-11-03T08:00:00Z');
    store.workItems.create(1, { project_id: syn, name: 'Synthetic one' });
    now = new Date('2026-11-04T08:00:00Z');
    store.workItems.create(1, { project_id: syn, name: 'Synthetic two' });
    store.db.query('INSERT INTO settings(account,key,value) VALUES (1,?,?)').run('google-calendars', JSON.stringify([
      { id: 'a', name: 'Synthetic A', color: '#000000', primary: true, enabled: true }, { id: 'b', name: 'Synthetic B', color: '#000000', primary: false, enabled: false }]));
    store.db.query('INSERT INTO briefs VALUES (?,?,?,?)').run('2026-10-01', '{}', '2026-10-01T06:00:00Z', 'synthetic');
    await create({ name: 'Synthetic agent', scopes: ['tasks:read'] });
    const summary = await data('/api/v1/data/summary', web);
    expect(summary.generatedAt).toBe('2026-11-04T08:00:00.000Z');
    expect(summary.databaseBytes).toBeGreaterThan(0);
    const kinds = Object.fromEntries(summary.kinds.map((k: any) => [k.kind, k]));
    expect(summary.kinds.map((k: any) => k.kind)).toEqual(['work_items', 'projects', 'labels', 'states', 'timer_sessions', 'screen_time_days',
      'booking_links', 'bookings', 'google_calendars', 'tokens', 'legacy_briefs', 'legacy_pages']);
    expect(kinds.work_items).toEqual({ kind: 'work_items', label: 'Work items', count: 2, newest: '2026-11-04T08:00:00.000Z', api: true, mcp: true });
    expect(kinds.projects).toMatchObject({ count: 1, api: true, mcp: true });
    expect(kinds.states.count).toBe(5);
    expect(kinds.labels.count).toBe(0);
    expect(kinds.google_calendars).toMatchObject({ count: 1, api: true, mcp: true });
    expect(kinds.tokens).toMatchObject({ label: 'Active tokens and sessions', count: 2, api: true, mcp: false });
    expect(kinds.booking_links).toMatchObject({ count: 0, newest: null, mcp: false });
    expect(kinds.legacy_briefs).toEqual({ kind: 'legacy_briefs', label: 'Old daily briefs (kept, unused)', count: 1, newest: '2026-10-01T06:00:00Z', api: false, mcp: false });
    expect(JSON.stringify(summary)).not.toContain('Synthetic');
    const reader = await create({ name: 'Synthetic reader', scopes: ['tasks:read'] });
    expect((await call('/api/v1/data/summary', reader.token)).status).toBe(403);
  });
});

describe('G and H: MCP tool list and OpenAPI', () => {
  test('lists the full catalog in tools/list order for any token', async () => {
    store.mint(1, 'sk-synthetic-all');
    const all = (await rpc('sk-synthetic-all', 'tools/list')).result.tools.map((t: any) => t.name);
    const reader = await create({ name: 'Synthetic reader', scopes: ['tasks:read'] });
    const listed = await data('/api/v1/mcp/tools', reader.token);
    expect(listed.url).toBe('http://127.0.0.1/api/mcp');
    expect(listed.tools.map((t: any) => t.name)).toEqual(all);
    expect(listed.tools.find((t: any) => t.name === 'delete_work_item')).toEqual({ name: 'delete_work_item', title: 'Delete a work item',
      description: expect.any(String), scope: 'tasks:write', readOnly: false, destructive: true });
    expect(listed.tools.find((t: any) => t.name === 'list_projects')).toMatchObject({ scope: 'tasks:read', readOnly: true, destructive: false });
    expect((await call('/api/v1/mcp/tools', 'sk-wrong')).status).toBe(401);
  });

  test('documents the new routes with their scopes, and the token list fields', () => {
    const paths = openApiDocument(DEVELOPMENT_BUILD).paths as Record<string, Record<string, any>>;
    expect(paths['/api/v1/btd/tokens/update']!.post['x-btd-scope']).toBe('settings:write');
    expect(paths['/api/v1/btd/tokens/revoke-sessions']!.post['x-btd-scope']).toBe('settings:write');
    expect(paths['/api/v1/btd/tokens/activity']!.get['x-btd-scope']).toBe('settings:read');
    expect(paths['/api/v1/data/summary']!.get['x-btd-scope']).toBe('settings:read');
    expect(paths['/api/v1/mcp/tools']!.get['x-btd-scope']).toBe('any');
    const item = paths['/api/v1/btd/tokens']!.get.responses[200].content['application/json'].schema.items;
    expect(Object.keys(item.properties)).toEqual(expect.arrayContaining(['hint', 'lastUsedVia', 'preview']));
  });
});

describe('round 2: public origin and activity cap', () => {
  const proxied = (path: string, token: string, proto?: string) => app(new Request(`http://127.0.0.1${path}`, {
    headers: { Authorization: `Bearer ${token}`, Host: 'btd.example.test', ...(proto ? { 'X-Forwarded-Proto': proto } : {}) } }));
  test('X-Forwarded-Proto https gives https addresses for mcp/tools and openapi', async () => {
    expect((await (await proxied('/api/v1/mcp/tools', web, 'https')).json() as any).url).toBe('https://btd.example.test/api/mcp');
    expect((await (await proxied('/api/openapi.json', web, 'https')).json() as any).servers[0].url).toStartWith('https://btd.example.test');
  });
  test('without the header the address stays the request origin', async () => {
    expect((await (await proxied('/api/v1/mcp/tools', web)).json() as any).url).toBe('http://127.0.0.1/api/mcp');
    expect((await (await proxied('/api/openapi.json', web, 'http')).json() as any).servers[0].url).toStartWith('http://127.0.0.1');
  });
  test('a REST action is capped at 200 characters', async () => {
    const made = await create({ name: 'Synthetic writer', scopes: ['tasks:read', 'tasks:write'] });
    await call('/api/v1/btd/' + 'x'.repeat(3000), made.token, {});
    const items = (await data(`/api/v1/btd/tokens/activity?id=${made.id}`, web)).items;
    expect(items[0].action.length).toBe(200);
  });
});
