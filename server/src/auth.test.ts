import { beforeEach, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { TaskDatabase } from './store';
import { application } from './app';
import { ROUTES } from './openapi';

let now: Date, store: TaskDatabase, app: ReturnType<typeof application>;
function call(path: string, options: { body?: unknown; token?: string; platform?: string | null } = {}) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  if (options.platform !== null) headers['X-Btd-Platform'] = options.platform ?? 'web';
  return app(new Request(`http://127.0.0.1${path}`, { method: options.body === undefined ? 'GET' : 'POST', headers,
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }) }));
}

beforeEach(() => {
  now = new Date('2026-11-02T12:00:00Z');
  store = new TaskDatabase(':memory:', () => now);
  app = application(store);
});

describe('registration and sign-in', () => {
  test('the first visitor on the web registers the owner, then registration closes', async () => {
    expect(await (await call('/api/auth/status')).json()).toEqual({ registrationOpen: true, passwordSignIn: 'web' });
    expect((await call('/api/auth/register', { body: { name: 'synthetic-owner', password: 'short' } })).status).toBe(400);
    const registered = await call('/api/auth/register', { body: { name: 'synthetic-owner', password: 'synthetic-password' } });
    expect(registered.status).toBe(200);
    const session = await registered.json();
    expect((await call('/api/auth/profile', { token: session.token })).status).toBe(200);
    expect(await (await call('/api/auth/status')).json()).toMatchObject({ registrationOpen: false });
    expect((await call('/api/auth/register', { body: { name: 'second-owner', password: 'synthetic-password' } })).status).toBe(409);
  });

  test('password sign-in and registration are refused outside the web', async () => {
    await store.addAccount('synthetic-owner', 'synthetic-password');
    const body = { username: 'synthetic-owner', password: 'synthetic-password' };
    for (const platform of ['macos', 'ios', null]) {
      for (const path of ['/api/auth/login', '/api/v1/user/login', '/api/auth/register']) {
        const response = await call(path, { body, platform });
        expect(response.status).toBe(403);
        expect((await response.json()).error).toContain('access token');
      }
    }
    expect((await call('/api/auth/login', { body })).status).toBe(200);
  });
});

describe('access tokens', () => {
  let web: string;
  beforeEach(async () => {
    await store.addAccount('synthetic-owner', 'synthetic-password');
    web = (await (await call('/api/auth/login', { body: { username: 'synthetic-owner', password: 'synthetic-password' } })).json()).token;
  });

  test('named tokens carry scopes and an expiry, and native apps use them on any platform', async () => {
    const created = await (await call('/api/v1/btd/tokens/create', { token: web, body: { name: 'Synthetic MacBook', scopes: ['tasks:read', 'screentime:write'], expiresInDays: 30 } })).json();
    expect(created).toMatchObject({ name: 'Synthetic MacBook', scopes: ['tasks:read', 'screentime:write'], expiresAt: '2026-12-02T12:00:00.000Z' });
    expect(created.token).toMatch(/^btd_[0-9a-f]{64}$/);
    for (const platform of ['macos', 'ios', null]) expect((await call('/api/v1/plane/items', { token: created.token, platform })).status).toBe(200);
    expect((await call('/api/v1/plane/item/create', { token: created.token, body: { projectId: crypto.randomUUID(), title: 'Synthetic' } })).status).toBe(403);
    const list = await (await call('/api/v1/btd/tokens', { token: web })).json();
    expect(list.map((t: { name: string; kind: string }) => [t.name, t.kind])).toEqual([['Web browser', 'session'], ['Synthetic MacBook', 'token']]);
    expect(list.find((t: { current: boolean }) => t.current).kind).toBe('session');
    const mac = list.find((t: { name: string }) => t.name === 'Synthetic MacBook');
    expect(mac.lastUsedAt).toBe('2026-11-02T12:00:00.000Z');
    expect(JSON.stringify(list)).not.toContain(created.token);
    await call('/api/v1/btd/tokens/revoke', { token: web, body: { id: mac.id } });
    expect((await call('/api/v1/plane/items', { token: created.token })).status).toBe(401);
  });

  test('tokens never widen their own scopes, and never-expiring tokens stay valid', async () => {
    const narrow = await (await call('/api/v1/btd/tokens/create', { token: web, body: { name: 'Synthetic narrow', scopes: ['settings:write'], expiresInDays: null } })).json();
    expect(narrow.expiresAt).toBeNull();
    expect((await call('/api/v1/btd/tokens/create', { token: narrow.token, body: { name: 'Wider', scopes: ['tasks:write'] } })).status).toBe(403);
    expect((await call('/api/v1/btd/tokens/create', { token: web, body: { name: 'Bad', scopes: [], expiresInDays: 7 } })).status).toBe(400);
    now = new Date('2099-01-01T00:00:00Z');
    expect((await call('/api/auth/profile', { token: narrow.token })).status).toBe(200);
    expect((await call('/api/auth/profile', { token: web })).status).toBe(401);
  });

  test('scopes are listed for any token', async () => {
    const scopes = await (await call('/api/v1/btd/tokens/scopes', { token: web })).json();
    expect(scopes.map((s: { name: string }) => s.name)).toContain('screentime:read');
    expect(scopes.every((s: { description: string }) => s.description.length > 10)).toBe(true);
  });
});

describe('OpenAPI', () => {
  test('documents every route the server serves, with its scope', async () => {
    const source = readFileSync(resolve(import.meta.dir, 'app.ts'), 'utf8');
    const served = new Set([...source.matchAll(/path === '(\/[^']+)'/g)].map((m) => m[1]).filter((p) => !p.endsWith('/')));
    for (const action of ['pause', 'resume', 'stop']) served.add('/api/v1/btd/timer/' + action);
    // Matched by pattern in app.ts (eventPath), so the scan above cannot see it.
    if (source.includes('const eventPath = path.match(')) served.add('/api/v1/calendar/events/{calendarId}/{eventId}');
    if (source.includes('const taskPath = path.match(')) served.add('/api/v1/calendar/tasks/{listId}/{taskId}');
    if (source.includes('const linkPath = path.match(')) served.add('/api/v1/calendar/booking-links/{linkId}');
    if (source.includes('const bookApi = path.match(')) served.add('/api/public/book/{slug}');
    if (source.includes('const bookingApi = path.match(')) served.add('/api/public/booking/{token}');
    if (source.includes('const mailHtmlPath = path.match(')) served.add('/api/v1/mail/messages/{messageId}/html');
    if (source.includes('const mailAttachmentPath = path.match(')) served.add('/api/v1/mail/messages/{messageId}/attachments/{attachmentId}');
    if (source.includes('const bookingPath = path.match(')) for (const action of ['approve', 'decline']) served.add(`/api/v1/calendar/bookings/{bookingId}/${action}`);
    const documented = new Set(ROUTES.map((r) => r.path));
    expect([...served].filter((p) => !documented.has(p))).toEqual([]);
    expect([...documented].filter((p) => !served.has(p))).toEqual([]);
    const spec = await (await call('/api/openapi.json')).json();
    expect(spec.openapi).toBe('3.1.0');
    expect(spec.paths['/api/v1/work-items/create'].post['x-btd-scope']).toBe('tasks:write');
    expect(spec.paths['/api/v1/work-items/create'].post.requestBody.content['application/json'].schema.properties.name).toBeTruthy();
    expect(spec.paths['/api/auth/status'].get.security).toEqual([]);
  });
});

describe('scopes removed with rakazo, redar, brief and pages', () => {
  test('a stored token that still lists them keeps working for its other scopes', async () => {
    store.db.query('INSERT INTO accounts(id,name,password) VALUES (?,?,?)').run(1, 'synthetic-owner', 'x');
    store.mint(1, 'sk-synthetic-old', undefined, ['tasks:read', 'agents:read', 'brief:read', 'brief:write', 'pages:write']);
    expect((await call('/api/v1/work-items', { token: 'sk-synthetic-old' })).status).toBe(200);
    expect((await call('/api/v1/btd/projects', { token: 'sk-synthetic-old' })).status).toBe(200);
    expect((await call('/api/v1/calendar/events?from=2026-11-01&to=2026-11-02', { token: 'sk-synthetic-old' })).status).toBe(403);
    for (const gone of ['/api/v1/brief', '/api/v1/agents/rakazo', '/api/brief/health']) expect((await call(gone, { token: 'sk-synthetic-old' })).status).toBe(404);
    expect((await call('/api/v1/pages', { token: 'sk-synthetic-old', body: { date: '2026-11-01', kind: 'brief', url: null } })).status).toBe(404);
    store.mint(1, 'sk-synthetic-settings', undefined, ['settings:read']);
    expect((await call('/api/v1/settings/redar', { token: 'sk-synthetic-settings' })).status).toBe(404);
    const { TOKEN_SCOPES } = await import('./store');
    for (const gone of ['agents:read', 'brief:read', 'brief:write', 'pages:write']) expect(TOKEN_SCOPES as readonly string[]).not.toContain(gone);
  });
});
