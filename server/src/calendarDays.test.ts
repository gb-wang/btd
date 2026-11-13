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
    store.db.query("INSERT INTO projects(account,key,tag,color) VALUES (1,'syn','SYN','#4F6BED')").run();
    const project = store.workItems.feed(1, new URLSearchParams()).projects[0]!.id;
    const states = store.workItems.feed(1, new URLSearchParams()).states;
    const group = (name: string) => states.find((s) => s.group === name)!.id;
    const work = (name: string, fields: { target_date?: string; start_date?: string }) => store.workItems.create(1, { project_id: project, name, ...fields }).item;
    work('Synthetic due item', { target_date: '2026-11-04' });
    const finished = work('Synthetic finished item', { target_date: '2026-11-04' });
    work('Synthetic starting item', { start_date: '2026-11-03', target_date: '2026-11-20' });
    const cancelled = work('Synthetic cancelled item', { target_date: '2026-11-04' });
    // Finished at 22:30 on the 3rd in New York, which is the 4th in UTC.
    now = new Date('2026-11-04T03:30:00.000Z');
    store.workItems.update(1, { id: finished.id, state_id: group('completed') });
    store.workItems.update(1, { id: cancelled.id, state_id: group('cancelled') });
    now = new Date('2026-11-03T15:00:00Z');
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
    expect(all.days[0].tasks.done.map((t: { title: string }) => t.title)).toEqual(['Synthetic finished item']);
    expect(all.days[0].tasks.starting.map((t: { title: string }) => t.title)).toEqual(['Synthetic starting item']);
    expect(all.days[0].tasks.due).toEqual([]);
    expect(all.days[1].tasks.due.map((t: { identifier: string }) => t.identifier)).toEqual(['SYN-1']);
    expect(all.days[1].tasks.done).toEqual([]);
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
