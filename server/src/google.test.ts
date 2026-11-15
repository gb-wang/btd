import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { TaskDatabase } from './store';
import { application } from './app';
import { GoogleCalendar, endSeriesBefore } from './google';

let now: Date, store: TaskDatabase, requests: string[], writes: { method: string; url: string; body: any }[], granted: string;
const config = { clientId: 'synthetic-client', clientSecret: 'synthetic-secret', redirectUri: 'http://127.0.0.1:3000/api/google/callback' };
/** A synthetic Google: two calendars (one read-only), a timed and an all-day event, and the writes btd makes. */
const fakeGoogle = (async (input: string, init?: RequestInit) => {
  const url = String(input); requests.push(url);
  const method = init?.method ?? 'GET';
  if (url.startsWith('https://www.googleapis.com/') && method !== 'GET') {
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    writes.push({ method, url, body });
    if (url.includes('/calendars/classes%40example.com/')) return Response.json({ error: { message: 'Forbidden' } }, { status: 403 });
    if (method === 'POST' && url.endsWith('/calendars')) return Response.json({ id: 'new-cal@group.calendar.google.com', summary: body.summary });
    if (url.includes('/calendarList/')) return Response.json({});
    if (url.includes('/events/gone')) return Response.json({ error: { message: 'Not Found' } }, { status: 404 });
    if (method === 'DELETE') return new Response(null, { status: 204 });
    if (url.includes('/move?')) return Response.json({ id: 'e1', summary: 'Synthetic meeting', start: { dateTime: '2026-11-04T20:00:00Z' }, end: { dateTime: '2026-11-04T21:00:00Z' } });
    const merged = { id: method === 'POST' ? 'made1' : url.split('/events/')[1], summary: 'Synthetic meeting', start: { dateTime: '2026-11-04T20:00:00Z' }, end: { dateTime: '2026-11-04T21:00:00Z' }, ...body };
    for (const key of ['start', 'end']) if (merged[key]) merged[key] = Object.fromEntries(Object.entries(merged[key]).filter(([, v]) => v !== null));
    return Response.json(merged);
  }
  if (url.startsWith('https://oauth2.googleapis.com/token')) {
    const body = new URLSearchParams(String(init?.body));
    if (body.get('refresh_token') === 'revoked') return Response.json({ error: 'invalid_grant' }, { status: 400 });
    return Response.json({ access_token: 'synthetic-access', expires_in: 3600, ...(body.get('code') ? { refresh_token: 'synthetic-refresh', scope: granted } : {}) });
  }
  if (url.includes('/calendarList')) return Response.json({ items: [
    { id: 'owner@example.com', summary: 'Personal', backgroundColor: '#4f9d8f', primary: true, accessRole: 'owner' },
    { id: 'classes@example.com', summary: 'Classes', backgroundColor: '#b8659a', accessRole: 'reader' },
  ] });
  // A synthetic weekly series, s1, from November 3, and its occurrence on November 10.
  if (url.includes('/calendars/owner%40example.com/events/s1_')) {
    const stamp = url.split('/events/s1_')[1]!;
    const start = `${stamp.slice(0, 4)}-${stamp.slice(4, 6)}-${stamp.slice(6, 8)}T15:00:00Z`;
    return Response.json({ id: `s1_${stamp}`, recurringEventId: 's1', summary: 'Synthetic standup', start: { dateTime: start }, end: { dateTime: start.replace('T15', 'T16') }, originalStartTime: { dateTime: start } });
  }
  if (url.endsWith('/calendars/owner%40example.com/events/s1')) return Response.json({ id: 's1', summary: 'Synthetic standup',
    start: { dateTime: '2026-11-03T15:00:00Z' }, end: { dateTime: '2026-11-03T16:00:00Z' }, recurrence: ['RRULE:FREQ=WEEKLY;COUNT=10;BYDAY=TU', 'EXDATE:20261124T150000Z'] });
  if (url.includes('/calendars/owner%40example.com/events')) return Response.json({ items: [
    { id: 'e1', summary: 'Synthetic meeting', start: { dateTime: '2026-11-04T15:00:00-05:00' }, end: { dateTime: '2026-11-04T16:00:00-05:00' }, location: 'Room 1',
      description: '<p>Agenda:<br>one &amp; two</p>', hangoutLink: 'https://meet.google.com/synthetic' },
    { id: 'e2', status: 'cancelled', start: { date: '2026-11-05' }, end: { date: '2026-11-06' } },
  ] });
  if (url.includes('/calendars/classes%40example.com/events')) return Response.json({ items: [
    { id: 'e3', summary: 'Synthetic holiday', start: { date: '2026-11-11' }, end: { date: '2026-11-12' } },
  ] });
  if (url.includes('/revoke')) return new Response('');
  return new Response('', { status: 404 });
}) as unknown as typeof fetch;

beforeEach(async () => {
  now = new Date('2026-11-03T12:00:00Z'); requests = []; writes = []; granted = 'https://www.googleapis.com/auth/calendar'; store = new TaskDatabase(':memory:', () => now);
  store.db.query('INSERT INTO accounts(id,name,password) VALUES (?,?,?)').run(1, 'synthetic-owner', await Bun.password.hash('synthetic-password'));
  store.mint(1, 'sk-demo-all'); store.mint(1, 'sk-demo-reader', undefined, ['calendar:read']);
});
afterEach(() => store.close());

async function connect(google: GoogleCalendar) {
  const url = new URL(google.connect(1).url);
  expect(url.searchParams.get('scope')).toBe('https://www.googleapis.com/auth/calendar');
  expect(url.searchParams.get('access_type')).toBe('offline');
  const page = await google.callback(new URL(`http://127.0.0.1/api/google/callback?code=synthetic-code&state=${url.searchParams.get('state')}`));
  expect(page.status).toBe(200);
  return url;
}

describe('Google Calendar', () => {
  test('reminders default to 15 minutes before and can be changed or turned off', async () => {
    const google = new GoogleCalendar(store, config, fakeGoogle);
    expect(google.status(1).reminderMinutes).toBe(15);
    expect(google.setReminder(1, { minutes: 30 }).reminderMinutes).toBe(30);
    expect(google.events(1, '2026-11-01', '2026-11-02').reminderMinutes).toBe(30);
    expect(google.setReminder(1, { minutes: null }).reminderMinutes).toBeNull();
    expect(() => google.setReminder(1, { minutes: -5 })).toThrow();
    expect(() => google.setReminder(1, { minutes: 2.5 })).toThrow();
  });

  test('connects, syncs enabled calendars and never returns the refresh token', async () => {
    const google = new GoogleCalendar(store, config, fakeGoogle);
    await connect(google);
    const status = google.status(1);
    expect(status).toMatchObject({ configured: true, connected: true, email: 'owner@example.com', error: null });
    expect(status.calendars.map((c) => [c.name, c.enabled])).toEqual([['Personal', true], ['Classes', true]]);
    expect(JSON.stringify(status)).not.toContain('synthetic-refresh');
    const feed = google.events(1, '2026-11-01', '2026-11-30');
    expect(feed.events).toEqual([
      { id: 'e1', calendarId: 'owner@example.com', title: 'Synthetic meeting', start: '2026-11-04T20:00:00.000Z', end: '2026-11-04T21:00:00.000Z', allDay: false, location: 'Room 1', link: null,
        description: 'Agenda:\none & two', meeting: 'https://meet.google.com/synthetic' },
      { id: 'e3', calendarId: 'classes@example.com', title: 'Synthetic holiday', start: '2026-11-11', end: '2026-11-12', allDay: true, location: null, link: null, description: null, meeting: null },
    ]);
    expect(google.events(1, '2026-11-20', '2026-11-30').events).toEqual([]);
  });

  test('a state is single use, and a hidden calendar drops out of the feed', async () => {
    const google = new GoogleCalendar(store, config, fakeGoogle);
    const url = await connect(google);
    expect((await google.callback(new URL(`http://127.0.0.1/api/google/callback?code=x&state=${url.searchParams.get('state')}`))).status).toBe(400);
    google.setCalendar(1, { id: 'classes@example.com', enabled: false });
    expect(google.events(1, '2026-11-01', '2026-11-30').events.map((e) => e.id)).toEqual(['e1']);
    expect(() => google.setCalendar(1, { id: 'unknown', enabled: true })).toThrow();
  });

  test("the owner's colour for a calendar outlives a sync, and null goes back to Google's", async () => {
    const google = new GoogleCalendar(store, config, fakeGoogle);
    await connect(google);
    const classes = () => google.status(1).calendars.find((c) => c.id === 'classes@example.com')!;
    const syncs = () => requests.filter((u) => u.includes('/calendarList')).length;
    const before = syncs();
    google.setCalendar(1, { id: 'classes@example.com', color: '#45A557' });
    expect(classes()).toMatchObject({ color: '#45a557', googleColor: '#b8659a', custom: true, enabled: true });
    expect(syncs()).toBe(before);
    await google.sync(1, true);
    expect(classes()).toMatchObject({ color: '#45a557', custom: true });
    expect(google.events(1, '2026-11-01', '2026-11-30').calendars).toContainEqual({ id: 'classes@example.com', name: 'Classes', color: '#45a557', writable: false });
    google.setCalendar(1, { id: 'classes@example.com', color: null });
    expect(classes()).toMatchObject({ color: '#b8659a', custom: false });
    expect(() => google.setCalendar(1, { id: 'classes@example.com', color: 'green' })).toThrow();
    expect(() => google.setCalendar(1, { id: 'classes@example.com' })).toThrow();
  });

  test('refreshes after 15 minutes and reports a revoked grant', async () => {
    const google = new GoogleCalendar(store, config, fakeGoogle);
    await connect(google);
    const count = () => requests.filter((u) => u.includes('/calendarList')).length;
    await google.tick(); expect(count()).toBe(1);
    now = new Date('2026-11-03T12:16:00Z');
    await google.tick(); expect(count()).toBe(2);
    store.db.query("UPDATE settings SET value=json_set(value,'$.refreshToken','revoked') WHERE key='google'").run();
    (google as unknown as { access: Map<number, unknown> }).access.clear();
    await google.sync(1, true).catch(() => {});
    expect(google.status(1).error).toBe('Google access was revoked. Connect again.');
    expect((await google.disconnect(1)).connected).toBe(false);
    expect(google.events(1, '2026-11-01', '2026-11-30').events).toEqual([]);
  });

  test('creates, edits, moves and deletes events, writing to Google and the local copy at once', async () => {
    const google = new GoogleCalendar(store, config, fakeGoogle);
    await connect(google);
    expect(google.status(1)).toMatchObject({ canWrite: true });
    const made = await google.createEvent(1, { calendarId: 'owner@example.com', title: 'Synthetic review', allDay: false,
      start: '2026-11-06T14:00:00.000Z', end: '2026-11-06T15:00:00.000Z', location: 'Room 2', description: 'Bring notes' });
    expect(writes.at(-1)).toMatchObject({ method: 'POST', url: 'https://www.googleapis.com/calendar/v3/calendars/owner%40example.com/events',
      body: { summary: 'Synthetic review', location: 'Room 2', description: 'Bring notes', start: { dateTime: '2026-11-06T14:00:00.000Z', date: null } } });
    expect(made).toMatchObject({ id: 'made1', title: 'Synthetic review', start: '2026-11-06T14:00:00.000Z', allDay: false });
    expect(google.events(1, '2026-11-06', '2026-11-06').events.map((e) => e.id)).toContain('made1');

    // Only what changed goes to Google: a new title keeps the description's own formatting.
    const renamed = await google.updateEvent(1, 'owner@example.com', 'e1', { title: 'Renamed meeting' });
    expect(writes.at(-1)).toMatchObject({ method: 'PATCH', body: { summary: 'Renamed meeting' } });
    expect(Object.keys(writes.at(-1)!.body)).toEqual(['summary']);
    expect(renamed.title).toBe('Renamed meeting');
    const allDay = await google.updateEvent(1, 'owner@example.com', 'e1', { allDay: true, start: '2026-11-04', end: '2026-11-05' });
    expect(writes.at(-1)!.body).toEqual({ start: { date: '2026-11-04', dateTime: null }, end: { date: '2026-11-05', dateTime: null } });
    expect(allDay).toMatchObject({ allDay: true, start: '2026-11-04', end: '2026-11-05' });
    await expect(google.updateEvent(1, 'owner@example.com', 'e1', { start: '2026-11-04' })).rejects.toThrow();
    await expect(google.updateEvent(1, 'owner@example.com', 'e1', { allDay: false, start: '2026-11-04T15:00:00Z', end: '2026-11-04T14:00:00Z' })).rejects.toThrow();

    // A read-only calendar is refused before Google is asked.
    const asked = writes.length;
    await expect(google.updateEvent(1, 'classes@example.com', 'e3', { title: 'x' })).rejects.toMatchObject({ status: 403 });
    await expect(google.createEvent(1, { calendarId: 'classes@example.com', title: 'x', allDay: true, start: '2026-11-07', end: '2026-11-08' })).rejects.toMatchObject({ status: 403 });
    expect(writes.length).toBe(asked);

    await google.deleteEvent(1, 'owner@example.com', 'made1');
    expect(writes.at(-1)).toMatchObject({ method: 'DELETE', url: 'https://www.googleapis.com/calendar/v3/calendars/owner%40example.com/events/made1' });
    expect(google.events(1, '2026-11-06', '2026-11-06').events.map((e) => e.id)).not.toContain('made1');
    expect(await google.deleteEvent(1, 'owner@example.com', 'gone')).toEqual({ deleted: true });
  });

  test('deletes one occurrence, the ones from it on, or a whole repeating series', async () => {
    const google = new GoogleCalendar(store, config, fakeGoogle);
    await connect(google);
    const seed = () => {
      for (const day of ['03', '10', '17']) (google as unknown as { keep: (a: number, e: object) => void }).keep(1, { id: `s1_202611${day}T150000Z`, calendarId: 'owner@example.com',
        title: 'Synthetic standup', start: `2026-11-${day}T15:00:00.000Z`, end: `2026-11-${day}T16:00:00.000Z`, allDay: false, location: null, link: null, recurring: true });
    };
    const left = () => google.events(1, '2026-11-01', '2026-11-30').events.filter((e) => e.id.startsWith('s1_')).map((e) => e.start.slice(8, 10));

    seed();
    await google.deleteEvent(1, 'owner@example.com', 's1_20261110T150000Z', 'one');
    expect(writes.at(-1)).toMatchObject({ method: 'DELETE', url: 'https://www.googleapis.com/calendar/v3/calendars/owner%40example.com/events/s1_20261110T150000Z' });
    expect(left()).toEqual(['03', '17']);

    // This and following: the rule ends the second before, COUNT gives way to UNTIL, other lines stay.
    seed();
    await google.deleteEvent(1, 'owner@example.com', 's1_20261110T150000Z', 'following');
    expect(writes.at(-1)).toEqual({ method: 'PATCH', url: 'https://www.googleapis.com/calendar/v3/calendars/owner%40example.com/events/s1',
      body: { recurrence: ['RRULE:FREQ=WEEKLY;BYDAY=TU;UNTIL=20261110T145959Z', 'EXDATE:20261124T150000Z'] } });
    expect(left()).toEqual(['03']);

    // From the first occurrence on is the whole series.
    seed();
    await google.deleteEvent(1, 'owner@example.com', 's1_20261103T150000Z', 'following');
    expect(writes.at(-1)).toMatchObject({ method: 'DELETE', url: 'https://www.googleapis.com/calendar/v3/calendars/owner%40example.com/events/s1' });
    expect(left()).toEqual([]);

    seed();
    await google.deleteEvent(1, 'owner@example.com', 's1_20261117T150000Z', 'all');
    expect(writes.at(-1)).toMatchObject({ method: 'DELETE', url: 'https://www.googleapis.com/calendar/v3/calendars/owner%40example.com/events/s1' });
    expect(left()).toEqual([]);
    expect(endSeriesBefore(['RRULE:FREQ=DAILY;UNTIL=20261201'], { date: '2026-11-10' })).toEqual(['RRULE:FREQ=DAILY;UNTIL=20261109']);
  });

  test('creates a calendar, shown at once and coloured in Google too', async () => {
    const google = new GoogleCalendar(store, config, fakeGoogle);
    await connect(google);
    const { id } = await google.createCalendar(1, { name: 'Synthetic study', timeZone: 'America/New_York', color: '#45A557' });
    expect(id).toBe('new-cal@group.calendar.google.com');
    expect(writes[0]).toMatchObject({ method: 'POST', url: 'https://www.googleapis.com/calendar/v3/calendars', body: { summary: 'Synthetic study', timeZone: 'America/New_York' } });
    expect(writes[1]).toMatchObject({ method: 'PATCH', body: { backgroundColor: '#45a557' } });
    expect(google.calendars(1).find((c) => c.id === id)).toMatchObject({ name: 'Synthetic study', color: '#45a557', enabled: true, writable: true });
    await expect(google.createCalendar(1, { name: '' })).rejects.toThrow();
  });

  test('an account connected read-only reads on, and is asked to connect again before it writes', async () => {
    granted = 'https://www.googleapis.com/auth/calendar.readonly';
    const google = new GoogleCalendar(store, config, fakeGoogle);
    await connect(google);
    store.db.query("UPDATE settings SET value=json_remove(value,'$.scopes') WHERE key='google'").run();
    expect(google.status(1).canWrite).toBe(false);
    expect(google.events(1, '2026-11-01', '2026-11-30').events.length).toBe(2);
    await expect(google.createEvent(1, { calendarId: 'owner@example.com', title: 'x', allDay: true, start: '2026-11-07', end: '2026-11-08' }))
      .rejects.toMatchObject({ status: 409, message: 'Connect Google Calendar again in Settings › Calendar to allow editing' });
    expect(writes).toEqual([]);
  });

  test('routes and scopes', async () => {
    const app = application(store, { google: new GoogleCalendar(store, config, fakeGoogle) });
    const call = (path: string, token: string, body?: unknown) => app(new Request(`http://127.0.0.1${path}`, { method: body ? 'POST' : 'GET',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) }));
    expect((await call('/api/v1/google/connect', 'sk-demo-reader', {})).status).toBe(403);
    expect((await call('/api/v1/calendar/events', 'sk-demo-reader', { calendarId: 'x', title: 'x', allDay: true, start: '2026-11-07', end: '2026-11-08' })).status).toBe(403);
    expect((await call('/api/v1/calendar/events', 'sk-demo-all', { calendarId: 'x', title: 'x', allDay: true, start: '2026-11-07', end: '2026-11-08' })).status).toBe(409);
    expect((await app(new Request('http://127.0.0.1/api/v1/calendar/events/a%40b/e1', { method: 'DELETE', headers: { Authorization: 'Bearer sk-demo-reader' } }))).status).toBe(403);
    expect((await (await call('/api/v1/google/connect', 'sk-demo-all', {})).json()).url).toStartWith('https://accounts.google.com/');
    expect(await (await call('/api/v1/calendar/events?from=2026-11-01&to=2026-11-30', 'sk-demo-reader')).json()).toMatchObject({ connected: false, events: [] });
    expect((await app(new Request('http://127.0.0.1/api/google/callback?state=forged&code=x'))).status).toBe(400);
    const unconfigured = application(store);
    expect((await unconfigured(new Request('http://127.0.0.1/api/v1/google/connect', { method: 'POST', headers: { Authorization: 'Bearer sk-demo-all' }, body: '{}' }))).status).toBe(409);
  });
});

test('the privacy page is public', async () => {
  const response = await application(store)(new Request('http://127.0.0.1/privacy'));
  expect(response.status).toBe(200);
  expect(response.headers.get('Content-Type')).toContain('text/html');
  expect(await response.text()).toContain('Limited Use');
});
