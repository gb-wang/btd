import { beforeEach, describe, expect, test } from 'bun:test';
import { application, RECORDER_ROUTES } from './app';
import { ROUTES } from './openapi';
import { TaskDatabase } from './store';

let store: TaskDatabase, app: ReturnType<typeof application>;

function call(path: string, options: { body?: unknown; token?: string; platform?: string } = {}) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json', 'X-Btd-Platform': options.platform ?? 'web' };
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  return app(new Request(`http://127.0.0.1${path}`, { method: options.body === undefined ? 'GET' : 'POST', headers,
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }) }));
}

async function recorderToken() {
  const owner = await (await call('/api/auth/register', { body: { name: 'synthetic-owner', password: 'synthetic-password' } })).json();
  const created = await (await call('/api/v1/btd/tokens/create', { token: owner.token, body: { name: 'Synthetic Mac recorder', scopes: ['recorder'], expiresInDays: null } })).json();
  return { owner: owner.token as string, recorder: created.token as string };
}

beforeEach(() => {
  store = new TaskDatabase(':memory:', () => new Date('2026-11-12T12:00:00Z'));
  app = application(store);
});

describe('the recorder scope', () => {
  test('reaches exactly the recorder routes', async () => {
    const { recorder } = await recorderToken();
    const mac = { token: recorder, platform: 'macos' };
    expect((await call('/api/v1/screen-time/settings', mac)).status).toBe(200);
    expect((await call('/api/v1/screen-time/icons/known', mac)).status).toBe(200);
    // An empty upload is refused for its body, not for the token.
    expect((await call('/api/v1/screen-time/days', { ...mac, body: {} })).status).toBe(400);
    expect((await call('/api/v1/screen-time/icons', { ...mac, body: {} })).status).toBe(200);

    for (const [path, body] of [['/api/v1/btd/tokens', undefined], ['/api/v1/work-items', undefined], ['/api/v1/screen-time/day?date=2026-11-12', undefined],
      ['/api/v1/screen-time/settings', { recordTitles: true }], ['/api/v1/btd/timer/state', undefined], ['/api/v1/settings/ai-key', undefined]] as const) {
      expect((await call(path, { ...mac, body })).status, path).toBe(403);
    }
  });

  test('a browser session made before the recorder scope existed can still create a recorder token', async () => {
    const owner = await (await call('/api/auth/register', { body: { name: 'synthetic-owner', password: 'synthetic-password' } })).json();
    store.db.query("UPDATE sessions SET scopes=? WHERE kind='session'").run(JSON.stringify(['tasks:read', 'tasks:write', 'settings:read', 'settings:write']));
    const created = await call('/api/v1/btd/tokens/create', { token: owner.token, body: { name: 'Synthetic Mac recorder', scopes: ['recorder'], expiresInDays: null } });
    expect(created.status).toBe(200);
    const narrow = await (await call('/api/v1/btd/tokens/create', { token: owner.token, body: { name: 'Synthetic narrow', scopes: ['tasks:read'], expiresInDays: 30 } })).json();
    expect((await call('/api/v1/btd/tokens/create', { token: narrow.token, body: { name: 'Wider', scopes: ['recorder'] } })).status).toBe(403);
  });

  test('every recorder route is a documented route', () => {
    const documented = new Set(ROUTES.map((r) => `${r.method} ${r.path}`));
    for (const route of RECORDER_ROUTES) expect(documented.has(route), route).toBe(true);
  });

  test('recorder settings default to the recorder\'s own choice and round-trip from the web', async () => {
    const { owner, recorder } = await recorderToken();
    const before = await (await call('/api/v1/screen-time/settings', { token: recorder, platform: 'macos' })).json();
    expect(before).toMatchObject({ recording: null, recordTitles: false, recordWebsites: false, recordFullURLs: true, recordFocusedElement: true, matchGitRepos: false });
    await call('/api/v1/screen-time/settings', { token: owner, body: { recording: true, recordTitles: true, matchGitRepos: true, excludedApps: ['com.synthetic.secret'] } });
    const after = await (await call('/api/v1/screen-time/settings', { token: recorder, platform: 'macos' })).json();
    expect(after).toMatchObject({ recording: true, recordTitles: true, matchGitRepos: true, excludedApps: ['com.synthetic.secret'] });
    expect((await call('/api/v1/screen-time/settings', { token: owner, body: { recordNothing: true } })).status).toBe(400);
  });
});
