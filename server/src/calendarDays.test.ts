import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { TaskDatabase } from './store';
import { application } from './app';
import { Briefs } from './brief/brief';
import { briefConfig } from './brief/sources';
import { GoogleCalendar } from './google';
import { localMidnight } from './calendarDays';

let now: Date, store: TaskDatabase;
beforeEach(async () => {
  now = new Date('2026-11-03T15:00:00Z'); store = new TaskDatabase(':memory:', () => now);
  store.db.query('INSERT INTO accounts(id,name,password) VALUES (?,?,?)').run(1, 'synthetic-owner', await Bun.password.hash('synthetic-password'));
});
afterEach(() => store.close());

describe('per-day calendar', () => {
  test('local midnight follows daylight saving', () => {
    expect(new Date(localMidnight('2026-11-01', 'America/New_York')).toISOString()).toBe('2026-11-01T04:00:00.000Z');
    expect(new Date(localMidnight('2026-11-02', 'America/New_York')).toISOString()).toBe('2026-11-02T05:00:00.000Z');
  });

  test('each section follows the token scopes; events land on their local day', async () => {
    store.mint(1, 'sk-demo-all'); store.mint(1, 'sk-demo-calendar', undefined, ['calendar:read']);
    const due = store.create(1, { operationId: crypto.randomUUID(), title: 'Synthetic due task', due: '2026-11-04' });
    const done = store.create(1, { operationId: crypto.randomUUID(), title: 'Synthetic finished task', stage: 'done', finishedAt: '2026-11-04T03:30:00.000Z' });
    expect(due.ok && done.ok).toBe(true);
    const briefs = new Briefs(store, briefConfig({}), null), google = new GoogleCalendar(store, null);
    // A late event on the 3rd, local time, is the 4th in UTC.
    store.db.query('INSERT INTO googleEvents VALUES (?,?,?,?,?,?)').run(1, 'c', 'e1', '2026-11-04', '2026-11-04', JSON.stringify({ id: 'e1', calendarId: 'c', title: 'Synthetic late call',
      start: '2026-11-04T03:00:00.000Z', end: '2026-11-04T04:00:00.000Z', allDay: false, location: null, link: null }));
    store.db.query("INSERT INTO settings VALUES (1,'google-calendars',?)").run(JSON.stringify([{ id: 'c', name: 'Synthetic', color: '#4f9d8f', primary: true, enabled: true }]));
    const app = application(store, { briefs, google });
    const call = (token: string, query: string) => app(new Request(`http://127.0.0.1/api/v1/calendar/days?${query}`, { headers: { Authorization: `Bearer ${token}` } }));

    const all = await (await call('sk-demo-all', 'from=2026-11-03&to=2026-11-04&timeZone=America/New_York')).json();
    expect(all.included).toEqual(['tasks', 'events', 'weather', 'screenTime']);
    expect(all.days[0].events.map((e: { id: string }) => e.id)).toEqual(['e1']);
    expect(all.days[1].events).toEqual([]);
    expect(all.days[0].tasks.done.map((t: { title: string }) => t.title)).toEqual(['Synthetic finished task']);
    expect(all.days[1].tasks.due.map((t: { title: string }) => t.title)).toEqual(['Synthetic due task']);
    expect(all.days[0]).toMatchObject({ weather: null, mood: null, screenTime: null, score: null });

    const limited = await (await call('sk-demo-calendar', 'from=2026-11-03&to=2026-11-03&timeZone=America/New_York')).json();
    expect(limited.included).toEqual(['events']);
    expect(Object.keys(limited.days[0]).sort()).toEqual(['date', 'events']);

    expect((await call('sk-demo-all', 'from=2026-01-01&to=2026-12-31')).status).toBe(400);
    expect((await call('sk-demo-all', 'from=2026-11-03&to=2026-11-03&timeZone=Mars/Base')).status).toBe(400);
  });

  test('tokens made before the calendar scopes keep their access once', () => {
    const path = `/tmp/btd-scopes-${crypto.randomUUID()}.sqlite`;
    const first = new TaskDatabase(path);
    first.db.query('INSERT INTO accounts(id,name,password) VALUES (1,?,?)').run('synthetic-owner', 'x');
    first.mint(1, 'sk-demo-old-reader', undefined, ['tasks:read', 'settings:write']);
    first.mint(1, 'sk-demo-old-screen', undefined, ['screentime:read']);
    first.db.query("DELETE FROM meta WHERE key='scopes-calendar'").run();
    first.close();
    const second = new TaskDatabase(path);
    expect(second.authenticate('sk-demo-old-reader').scopes.sort()).toEqual(['brief:read', 'brief:write', 'calendar:read', 'settings:write', 'tasks:read']);
    expect(second.authenticate('sk-demo-old-screen').scopes).toEqual(['screentime:read']);
    second.close();
    for (const suffix of ['', '-wal', '-shm']) { try { require('node:fs').rmSync(path + suffix); } catch {} }
  });
});
