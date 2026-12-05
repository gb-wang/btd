import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { TaskDatabase } from './store';
import { application } from './app';

let store: TaskDatabase, app: ReturnType<typeof application>, fetched: string[];
const A = 1, realFetch = globalThis.fetch;
const get = async (token: string, query: string) => {
  const response = await app(new Request(`http://127.0.0.1/api/v1/search?${query}`, { headers: { Authorization: `Bearer ${token}` } }));
  return { status: response.status, body: await response.json() as any };
};
const event = (id: string, calendar: string, title: string, start: string, extra: Record<string, unknown> = {}) =>
  store.db.query('INSERT INTO googleEvents VALUES (?,?,?,?,?,?)').run(A, calendar, id, start.slice(0, 10), start.slice(0, 10),
    JSON.stringify({ id, calendarId: calendar, title, start, end: start, allDay: false, location: null, link: null, ...extra }));

beforeEach(() => {
  fetched = [];
  globalThis.fetch = (async (input: unknown) => { fetched.push(String(input)); throw new Error('no network in tests'); }) as unknown as typeof fetch;
  store = new TaskDatabase(':memory:', () => new Date('2026-11-17T09:00:00.000Z'));
  store.db.query('INSERT INTO accounts(id,name,password) VALUES (?,?,?)').run(A, 'synthetic-owner', 'x');
  store.db.query('INSERT INTO projects(account,key,tag,color,name) VALUES (?,?,?,?,?)').run(A, 'syn', 'SYN', '#4F6BED', 'Synthetic');
  app = application(store);
  store.db.query("INSERT INTO settings VALUES (1,'google-calendars',?)").run(JSON.stringify([
    { id: 'cal-on', name: 'Synthetic on', color: '#4f9d8f', primary: true, enabled: true }, { id: 'cal-off', name: 'Synthetic off', color: '#4f9d8f', enabled: false }]));
  const project = store.workItems.feed(A, new URLSearchParams()).projects[0]!.id;
  store.workItems.create(A, { project_id: project, name: 'Synthetic budget review', target_date: '2026-11-20' });
  store.workItems.create(A, { project_id: project, name: 'Synthetic slides', description: 'Numbers from the budget sheet', target_date: '2026-11-18' });
  store.workItems.create(A, { project_id: project, name: 'Synthetic far budget', target_date: '2027-03-01' });
  event('ev1', 'cal-on', 'Synthetic budget meeting', '2026-11-19T10:00:00.000Z');
  event('ev2', 'cal-on', 'Synthetic lunch', '2026-11-17T12:00:00.000Z', { location: 'Budget cafe' });
  event('ev3', 'cal-off', 'Synthetic hidden budget', '2026-11-17T12:00:00.000Z');
  store.mint(A, 'sk-synthetic-all');
  store.mint(A, 'sk-synthetic-tasks', undefined, ['tasks:read']);
  store.mint(A, 'sk-synthetic-calendar', undefined, ['calendar:read']);
  store.mint(A, 'sk-synthetic-brief', undefined, ['brief:read']);
});
afterEach(() => { store.close(); globalThis.fetch = realFetch; expect(fetched).toEqual([]); });

describe('search over work items and events', () => {
  test('a query finds work items and events, title matches first, then nearest to today', async () => {
    const { status, body } = await get('sk-synthetic-all', 'q=BUDGET');
    expect(status).toBe(200);
    expect(body.results.map((r: { ref: string }) => r.ref)).toEqual(['cal-on/ev1', 'SYN-1', 'SYN-3', 'cal-on/ev2', 'SYN-2']);
    expect(body.results[1]).toEqual({ kind: 'work_item', ref: 'SYN-1', title: 'Synthetic budget review', snippet: 'Synthetic budget review', day: '2026-11-20' });
    expect(body.results[3]).toMatchObject({ kind: 'event', title: 'Synthetic lunch', snippet: 'Budget cafe', day: '2026-11-17' });
    expect((await get('sk-synthetic-all', 'q=budget&kinds=event&limit=1')).body.results.map((r: { ref: string }) => r.ref)).toEqual(['cal-on/ev1']);
  });

  test('sections follow the token scopes', async () => {
    expect((await get('sk-synthetic-tasks', 'q=budget')).body.results.every((r: { kind: string }) => r.kind === 'work_item')).toBe(true);
    const events = (await get('sk-synthetic-calendar', 'q=budget')).body.results;
    expect(events.map((r: { kind: string }) => r.kind)).toEqual(['event', 'event']);
    expect((await get('sk-synthetic-brief', 'q=budget')).status).toBe(403);
  });

  test('an empty query or a bad limit is a 400', async () => {
    expect((await get('sk-synthetic-all', 'q=')).status).toBe(400);
    expect((await get('sk-synthetic-all', 'q=%20%20')).status).toBe(400);
    expect((await get('sk-synthetic-all', 'q=x&limit=101')).status).toBe(400);
    expect((await get('sk-synthetic-all', 'q=x&kinds=note')).status).toBe(400);
  });
});
