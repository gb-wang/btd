import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { TaskDatabase } from './store';
import { application } from './app';
import { ServerConfig } from './serverConfig';
import { Briefs } from './brief/brief';
import { briefConfig } from './brief/sources';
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
    const briefs = new Briefs(store, () => briefConfig(config.environment('brief')), null);
    const app = application(store, { serverConfig: config, google, briefs });
    const call = (token: string, body?: unknown, query = '') => app(new Request(`http://127.0.0.1/api/v1/settings/server${query}`, { method: body ? 'POST' : 'GET',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) }));

    expect(google.status(1).configured).toBe(false);
    const saved = await (await call('sk-demo-all', { group: 'google', values: { clientSecret: 'synthetic-secret-abcd' } })).json();
    expect(saved.fields.find((f: { key: string }) => f.key === 'clientId')).toMatchObject({ value: 'env-client', source: 'server' });
    expect(saved.fields.find((f: { key: string }) => f.key === 'clientSecret')).toMatchObject({ value: null, preview: '…abcd', source: 'settings' });
    expect(JSON.stringify(saved)).not.toContain('synthetic-secret-abcd');
    expect(google.status(1)).toMatchObject({ configured: true, redirectUri: 'https://btd.example/api/google/callback' });

    expect(briefs.config.timeZone).toBe('America/Chicago');
    await call('sk-demo-all', { group: 'brief', values: { timeZone: 'Europe/Paris', enabled: true, buildHour: 7 } });
    expect(briefs.config).toMatchObject({ timeZone: 'Europe/Paris', enabled: true, buildHour: 7 });
    await call('sk-demo-all', { group: 'brief', values: { timeZone: null } });
    expect(briefs.config.timeZone).toBe('America/Chicago');

    expect((await call('sk-demo-all', { group: 'brief', values: { timeZone: 'Mars/Base' } })).status).toBe(400);
    expect((await call('sk-demo-all', { group: 'brief', values: { buildHour: 25 } })).status).toBe(400);
    expect((await call('sk-demo-all', { group: 'brief', values: { ntfyUrl: 'not a url' } })).status).toBe(400);
    expect((await call('sk-demo-all', { group: 'brief', values: { unknown: 'x' } })).status).toBe(400);
    expect((await call('sk-demo-reader', { group: 'google', values: { clientId: 'x' } })).status).toBe(403);
    expect((await call('sk-demo-reader', undefined, '?group=brief')).status).toBe(200);
  });
});
