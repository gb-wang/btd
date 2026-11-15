import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { TaskDatabase } from './store';
import { application } from './app';
import { GoogleCalendar } from './google';

let now: Date, store: TaskDatabase, requests: string[];
const config = { clientId: 'synthetic-client', clientSecret: 'synthetic-secret', redirectUri: 'http://127.0.0.1:3000/api/google/callback' };
/** A synthetic Google: two calendars, a timed and an all-day event. */
const fakeGoogle = (async (input: string, init?: RequestInit) => {
  const url = String(input); requests.push(url);
  if (url.startsWith('https://oauth2.googleapis.com/token')) {
    const body = new URLSearchParams(String(init?.body));
    if (body.get('refresh_token') === 'revoked') return Response.json({ error: 'invalid_grant' }, { status: 400 });
    return Response.json({ access_token: 'synthetic-access', expires_in: 3600, ...(body.get('code') ? { refresh_token: 'synthetic-refresh' } : {}) });
  }
  if (url.includes('/calendarList')) return Response.json({ items: [
    { id: 'owner@example.com', summary: 'Personal', backgroundColor: '#4f9d8f', primary: true },
    { id: 'classes@example.com', summary: 'Classes', backgroundColor: '#b8659a' },
  ] });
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
  now = new Date('2026-11-03T12:00:00Z'); requests = []; store = new TaskDatabase(':memory:', () => now);
  store.db.query('INSERT INTO accounts(id,name,password) VALUES (?,?,?)').run(1, 'synthetic-owner', await Bun.password.hash('synthetic-password'));
  store.mint(1, 'sk-demo-all'); store.mint(1, 'sk-demo-reader', undefined, ['calendar:read']);
});
afterEach(() => store.close());

async function connect(google: GoogleCalendar) {
  const url = new URL(google.connect(1).url);
  expect(url.searchParams.get('scope')).toBe('https://www.googleapis.com/auth/calendar.readonly');
  expect(url.searchParams.get('access_type')).toBe('offline');
  const page = await google.callback(new URL(`http://127.0.0.1/api/google/callback?code=synthetic-code&state=${url.searchParams.get('state')}`));
  expect(page.status).toBe(200);
  return url;
}

describe('Google Calendar', () => {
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
    expect(google.events(1, '2026-11-01', '2026-11-30').calendars).toContainEqual({ id: 'classes@example.com', name: 'Classes', color: '#45a557' });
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

  test('routes and scopes', async () => {
    const app = application(store, { google: new GoogleCalendar(store, config, fakeGoogle) });
    const call = (path: string, token: string, body?: unknown) => app(new Request(`http://127.0.0.1${path}`, { method: body ? 'POST' : 'GET',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) }));
    expect((await call('/api/v1/google/connect', 'sk-demo-reader', {})).status).toBe(403);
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
