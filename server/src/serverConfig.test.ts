import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { TaskDatabase } from './store';
import { application } from './app';
import { ServerConfig } from './serverConfig';
import { GoogleCalendar, googleConfig } from './google';

let store: TaskDatabase;
beforeEach(async () => {
  store = new TaskDatabase(':memory:');
  store.db.query('INSERT INTO accounts(id,name,password) VALUES (?,?,?)').run(1, 'synthetic-owner', await Bun.password.hash('synthetic-password'));
  store.mint(1, 'sk-demo-all'); store.mint(1, 'sk-demo-reader', undefined, ['settings:read']);
});
afterEach(() => store.close());

describe('server settings', () => {
  test('saved values win over the environment; clearing falls back; secrets are never returned', async () => {
    const config = new ServerConfig(store, { GOOGLE_CLIENT_ID: 'env-client', BRIEF_TZ: 'America/Chicago' });
    const google = new GoogleCalendar(store, () => googleConfig('https://btd.example', config.environment('google')));
    const app = application(store, { serverConfig: config, google });
    const call = (token: string, body?: unknown, query = '') => app(new Request(`http://127.0.0.1/api/v1/settings/server${query}`, { method: body ? 'POST' : 'GET',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) }));

    expect(google.status(1).configured).toBe(false);
    const saved = await (await call('sk-demo-all', { group: 'google', values: { clientSecret: 'synthetic-secret-abcd' } })).json();
    expect(saved.fields.find((f: { key: string }) => f.key === 'clientId')).toMatchObject({ value: 'env-client', source: 'server' });
    expect(saved.fields.find((f: { key: string }) => f.key === 'clientSecret')).toMatchObject({ value: null, preview: '…abcd', source: 'settings' });
    expect(JSON.stringify(saved)).not.toContain('synthetic-secret-abcd');
    expect(google.status(1)).toMatchObject({ configured: true, redirectUri: 'https://btd.example/api/google/callback' });

    expect(config.get('owner', 'timeZone')).toBe('America/Chicago');
    await call('sk-demo-all', { group: 'owner', values: { timeZone: 'Europe/Paris' } });
    expect(config.get('owner', 'timeZone')).toBe('Europe/Paris');
    await call('sk-demo-all', { group: 'owner', values: { timeZone: null } });
    expect(config.get('owner', 'timeZone')).toBe('America/Chicago');

    expect((await call('sk-demo-all', { group: 'owner', values: { timeZone: 'Mars/Base' } })).status).toBe(400);
    for (const gone of ['brief', 'redar', 'rakazo']) expect((await call('sk-demo-all', { group: gone, values: {} })).status).toBe(400);
    expect((await call('sk-demo-all', { group: 'owner', values: { unknown: 'x' } })).status).toBe(400);
    expect((await call('sk-demo-reader', { group: 'google', values: { clientId: 'x' } })).status).toBe(403);
    expect((await call('sk-demo-reader', undefined, '?group=owner')).status).toBe(200);
  });

  test('the owner time zone reads the value saved as the brief time zone, so nothing changes', async () => {
    store.db.query("INSERT INTO meta VALUES ('config:brief', ?)").run(JSON.stringify({ timeZone: 'Asia/Tokyo' }));
    const config = new ServerConfig(store, { BRIEF_TZ: 'America/Chicago' });
    expect(config.get('owner', 'timeZone')).toBe('Asia/Tokyo');
    const app = application(store, { serverConfig: config });
    const days = await (await app(new Request('http://127.0.0.1/api/v1/calendar/days?from=2026-11-03&to=2026-11-03', { headers: { Authorization: 'Bearer sk-demo-all' } }))).json();
    expect(days.timeZone).toBe('Asia/Tokyo');
  });
});
