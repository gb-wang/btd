import { beforeEach, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { TaskDatabase } from './store';
import { AiKeys } from './aiKey';
import { application } from './app';
import { ROUTES } from './openapi';
import type { ReportWriter } from './screenReport';

let now: Date, store: TaskDatabase, app: ReturnType<typeof application>, made: string[];
const fakeWriter = (key: { provider: string; apiKey: string }): ReportWriter => ({ model: `synthetic-${key.provider}`, price: { input: 0, output: 0 }, maxTokens: 1,
  count: async () => 0, write: async () => { made.push(key.apiKey); return { fields: null, stop: 'end_turn', inputTokens: 0, outputTokens: 0 }; } });

function call(path: string, options: { body?: unknown; token?: string; platform?: string | null } = {}) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  if (options.platform !== null) headers['X-Btd-Platform'] = options.platform ?? 'web';
  return app(new Request(`http://127.0.0.1${path}`, { method: options.body === undefined ? 'GET' : 'POST', headers,
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }) }));
}

beforeEach(() => {
  now = new Date('2026-11-02T12:00:00Z'); made = [];
  store = new TaskDatabase(':memory:', () => now);
  app = application(store, { aiKeys: new AiKeys(store, null, fakeWriter) });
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

  test('the AI key is stored from settings and never returned', async () => {
    const key = 'sk-ant-synthetic-' + 'x'.repeat(30) + 'ab12';
    expect(await (await call('/api/v1/settings/ai-key', { token: web })).json()).toEqual({ configured: false, provider: null, source: null, preview: null });
    expect((await call('/api/v1/settings/ai-key', { token: web, body: { apiKey: 'not a key' } })).status).toBe(400);
    // The chosen provider must match the key.
    const mismatch = await call('/api/v1/settings/ai-key', { token: web, body: { provider: 'openrouter', apiKey: key } });
    expect(mismatch.status).toBe(400);
    expect((await mismatch.json()).error).toContain('OpenRouter');
    const set = await (await call('/api/v1/settings/ai-key', { token: web, body: { provider: 'anthropic', apiKey: key } })).json();
    expect(set).toEqual({ configured: true, provider: 'anthropic', source: 'settings', preview: '…ab12' });
    const settings = await (await call('/api/v1/screen-time/settings', { token: web })).json();
    expect(settings).toMatchObject({ reportsAvailable: true, aiModel: 'synthetic-anthropic' });
    // An OpenRouter key switches the writer; the provider is read from the prefix when left out.
    const router = 'sk-or-v1-' + 'y'.repeat(40) + 'cd34';
    expect(await (await call('/api/v1/settings/ai-key', { token: web, body: { apiKey: router } })).json()).toMatchObject({ provider: 'openrouter', preview: '…cd34' });
    expect(await (await call('/api/v1/screen-time/settings', { token: web })).json()).toMatchObject({ aiModel: 'synthetic-openrouter' });
    expect(await (await call('/api/v1/settings/ai-key', { token: web })).text()).not.toContain(router);
    for (const path of ['/api/v1/settings/ai-key', '/api/v1/screen-time/settings', '/api/v1/btd/tokens']) {
      expect(await (await call(path, { token: web })).text()).not.toContain(key);
    }
    const reader = await (await call('/api/v1/btd/tokens/create', { token: web, body: { name: 'Reader', scopes: ['tasks:read'] } })).json();
    expect((await call('/api/v1/settings/ai-key', { token: reader.token })).status).toBe(403);
    expect(await (await call('/api/v1/settings/ai-key/clear', { token: web, body: {} })).json()).toMatchObject({ configured: false });
  });
});

describe('OpenAPI', () => {
  test('documents every route the server serves, with its scope', async () => {
    const source = readFileSync(resolve(import.meta.dir, 'app.ts'), 'utf8');
    const served = new Set([...source.matchAll(/path === '(\/[^']+)'/g)].map((m) => m[1]).filter((p) => !p.endsWith('/')));
    for (const action of ['pause', 'resume', 'stop']) served.add('/api/v1/btd/timer/' + action);
    // Matched by pattern in app.ts (eventPath), so the scan above cannot see it.
    if (source.includes('const eventPath = path.match(')) served.add('/api/v1/calendar/events/{calendarId}/{eventId}');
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
