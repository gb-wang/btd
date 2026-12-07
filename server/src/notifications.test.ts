import { beforeEach, describe, expect, test } from 'bun:test';
import { application } from './app';
import { DEFAULT_NOTIFICATIONS, Notifications } from './notifications';
import { TaskDatabase } from './store';

let store: TaskDatabase;
beforeEach(() => { store = new TaskDatabase(':memory:', () => new Date('2026-11-17T12:00:00Z')); });

describe('notification settings', () => {
  test('9:00 on the due day until chosen; a stored rakazo switch from before is dropped', () => {
    const notifications = new Notifications(store);
    expect(notifications.get(1)).toEqual(DEFAULT_NOTIFICATIONS);
    expect(notifications.set(1, { due: { days: [0, 1, 1], hour: 8 } })).toEqual({ due: { days: [1, 0], hour: 8 } });
    expect(() => notifications.set(1, { rakazo: false })).toThrow();
    expect(notifications.set(1, { due: null }).due).toBeNull();
    expect(new Notifications(store).get(1)).toEqual({ due: null });
    store.db.query("UPDATE settings SET value=? WHERE account=1 AND key='notifications'").run(JSON.stringify({ due: null, rakazo: true }));
    expect(new Notifications(store).get(1)).toEqual({ due: null });
    expect(notifications.get(2)).toEqual(DEFAULT_NOTIFICATIONS);
  });
  test('refuses hours and days out of range and unknown fields', () => {
    const notifications = new Notifications(store);
    for (const bad of [{ due: { days: [0], hour: 24 } }, { due: { days: [], hour: 9 } }, { due: { days: [8], hour: 9 } }, { due: { days: [0.5], hour: 9 } }, { sound: true }])
      expect(() => notifications.set(1, bad)).toThrow();
    expect(notifications.get(1)).toEqual(DEFAULT_NOTIFICATIONS);
  });
  test('the routes need the settings scopes', async () => {
    const app = application(store);
    const id = await store.addAccount('synthetic-owner', 'synthetic-password');
    const write = store.createToken(id, ['settings:read', 'settings:write']).token;
    const tasks = store.createToken(id, ['tasks:read']).token;
    const call = (token: string, body?: unknown) => app(new Request('http://127.0.0.1/api/v1/settings/notifications', {
      method: body === undefined ? 'GET' : 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }) }));
    expect((await call(tasks)).status).toBe(403);
    expect(await (await call(write, { due: { days: [1], hour: 18 } })).json()).toEqual({ due: { days: [1], hour: 18 } });
    expect(await (await call(write)).json()).toEqual({ due: { days: [1], hour: 18 } });
    expect((await call(write, { due: { days: [1], hour: -1 } })).status).toBe(400);
  });
});
