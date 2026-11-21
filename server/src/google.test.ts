import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { TaskDatabase } from './store';
import { application } from './app';
import { GoogleCalendar, endSeriesBefore, meetingOf } from './google';

/** Whether the synthetic primary calendar also holds focus time, a working location and a Zoom call. */
let rich = false;
let now: Date, store: TaskDatabase, requests: string[], writes: { method: string; url: string; body: any }[], granted: string;
const config = { clientId: 'synthetic-client', clientSecret: 'synthetic-secret', redirectUri: 'http://127.0.0.1:3000/api/google/callback' };
/** A synthetic Google: two calendars (one read-only), a timed and an all-day event, and the writes btd makes. */
const fakeGoogle = (async (input: string, init?: RequestInit) => {
  const url = String(input); requests.push(url);
  const method = init?.method ?? 'GET';
  // Free/busy is a read, though Google takes it as a POST.
  if (url.endsWith('/calendar/v3/freeBusy')) {
    const body = JSON.parse(String(init?.body));
    return Response.json({ calendars: Object.fromEntries((body.items as { id: string }[]).map(({ id }) => [id, id === 'outside@example.org'
      ? { errors: [{ reason: 'notFound' }], busy: [] } : { busy: [{ start: '2026-11-06T14:00:00Z', end: '2026-11-06T15:30:00Z' }] }])) });
  }
  if (url.startsWith('https://tasks.googleapis.com/')) {
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    if (method !== 'GET') writes.push({ method, url, body });
    if (url.includes('/users/@me/lists')) return Response.json({ items: [{ id: 'list1', title: 'Synthetic list' }] });
    if (method === 'GET') return Response.json({ items: [
      { id: 't1', title: 'Synthetic errand', status: 'needsAction', due: '2026-11-05T00:00:00.000Z', position: '1' },
      { id: 't2', title: 'Synthetic done', status: 'completed', completed: '2026-11-02T10:00:00.000Z', position: '2' },
      { id: 't3', deleted: true },
    ] });
    if (method === 'DELETE') return new Response(null, { status: 204 });
    return Response.json({ id: url.match(/\/lists\/[^/]+\/tasks\/([^/?]+)/)?.[1] ?? 'made-task', title: 'Synthetic errand', status: 'needsAction', position: '0', ...body });
  }
  if (url.startsWith('https://admin.googleapis.com/')) return Response.json({ items: [
    { resourceEmail: 'Room-B@resource.calendar.google.com', resourceName: 'B', generatedResourceName: 'HQ-1-Room B (6)', capacity: 6, buildingId: 'HQ', floorName: '1' },
    { resourceEmail: 'room-a@resource.calendar.google.com', resourceName: 'A', capacity: 4 },
  ] });
  if (url.includes('/events?') && new URL(url).searchParams.has('q')) return Response.json({ items: [
    { id: 'old1', summary: 'Synthetic offsite with Ada', start: { dateTime: '2025-02-01T15:00:00Z' }, end: { dateTime: '2025-02-01T16:00:00Z' },
      attendees: [{ email: 'Ada@example.com', displayName: 'Ada', responseStatus: 'accepted' }] },
  ] });
  if (url.startsWith('https://www.googleapis.com/') && method !== 'GET') {
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    writes.push({ method, url, body });
    if (url.includes('/calendars/classes%40example.com/')) return Response.json({ error: { message: 'Forbidden' } }, { status: 403 });
    if (method === 'POST' && url.endsWith('/calendars')) return Response.json({ id: 'new-cal@group.calendar.google.com', summary: body.summary });
    if (url.includes('/calendarList/')) return Response.json({});
    if (url.includes('/events/gone')) return Response.json({ error: { message: 'Not Found' } }, { status: 404 });
    if (method === 'DELETE') return new Response(null, { status: 204 });
    if (url.includes('/move?')) return Response.json({ id: 'e1', summary: 'Synthetic meeting', start: { dateTime: '2026-11-04T20:00:00Z' }, end: { dateTime: '2026-11-04T21:00:00Z' } });
    const merged = { id: method === 'POST' ? 'made1' : url.split('/events/')[1]!.split('?')[0], summary: 'Synthetic meeting', start: { dateTime: '2026-11-04T20:00:00Z' }, end: { dateTime: '2026-11-04T21:00:00Z' }, ...body };
    for (const key of ['start', 'end']) if (merged[key]) merged[key] = Object.fromEntries(Object.entries(merged[key]).filter(([, v]) => v !== null));
    return Response.json(merged);
  }
  if (url.startsWith('https://oauth2.googleapis.com/token')) {
    const body = new URLSearchParams(String(init?.body));
    if (body.get('refresh_token') === 'revoked') return Response.json({ error: 'invalid_grant' }, { status: 400 });
    return Response.json({ access_token: 'synthetic-access', expires_in: 3600, ...(body.get('code') ? { refresh_token: 'synthetic-refresh', scope: granted } : {}) });
  }
  if (url.includes('/calendarList')) return Response.json({ items: [
    { id: 'owner@example.com', summary: 'Personal', backgroundColor: '#4f9d8f', primary: true, accessRole: 'owner', defaultReminders: [{ method: 'popup', minutes: 10 }] },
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
    ...(!rich ? [] : [{ id: 'f1', eventType: 'focusTime', start: { dateTime: '2026-11-04T13:00:00Z' }, end: { dateTime: '2026-11-04T15:00:00Z' },
      focusTimeProperties: { autoDeclineMode: 'declineOnlyNewConflictingInvitations', chatStatus: 'doNotDisturb' } },
    { id: 'w1', eventType: 'workingLocation', start: { date: '2026-11-04' }, end: { date: '2026-11-05' }, workingLocationProperties: { type: 'homeOffice', homeOffice: {} } },
    { id: 'z1', summary: 'Synthetic call', start: { dateTime: '2026-11-04T18:00:00Z', timeZone: 'Europe/Berlin' }, end: { dateTime: '2026-11-04T18:30:00Z' },
      location: 'https://example.zoom.us/j/123456?pwd=abc', organizer: { email: 'Lin@example.com' },
      reminders: { useDefault: false, overrides: [{ method: 'popup', minutes: 5 }, { method: 'email', minutes: 60 }] }, extendedProperties: { private: { btdItem: 'synthetic-item' } },
      attendees: [{ email: 'owner@example.com', self: true, responseStatus: 'accepted' }, { email: 'lin@example.com', organizer: true, responseStatus: 'accepted' }] }]),
  ] });
  if (url.includes('/calendars/classes%40example.com/events')) return Response.json({ items: [
    { id: 'e3', summary: 'Synthetic holiday', start: { date: '2026-11-11' }, end: { date: '2026-11-12' } },
  ] });
  if (url.includes('/revoke')) return new Response('');
  return new Response('', { status: 404 });
}) as unknown as typeof fetch;

beforeEach(async () => {
  now = new Date('2026-11-03T12:00:00Z'); rich = false; requests = []; writes = []; granted = 'https://www.googleapis.com/auth/calendar'; store = new TaskDatabase(':memory:', () => now);
  store.db.query('INSERT INTO accounts(id,name,password) VALUES (?,?,?)').run(1, 'synthetic-owner', await Bun.password.hash('synthetic-password'));
  store.mint(1, 'sk-demo-all'); store.mint(1, 'sk-demo-reader', undefined, ['calendar:read']);
});
afterEach(() => store.close());

async function connect(google: GoogleCalendar) {
  const url = new URL(google.connect(1).url);
  expect(url.searchParams.get('scope')).toBe('https://www.googleapis.com/auth/calendar https://www.googleapis.com/auth/tasks');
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
        description: 'Agenda:\none & two', meeting: 'https://meet.google.com/synthetic', meetingProvider: 'meet', reminders: [10], defaultReminders: true },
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

  test('reads focus time, working location, guests, zones and Zoom, Teams and Meet links', async () => {
    rich = true;
    const google = new GoogleCalendar(store, config, fakeGoogle);
    await connect(google);
    const events = google.events(1, '2026-11-04', '2026-11-04').events;
    expect(events.find((e) => e.id === 'f1')).toMatchObject({ kind: 'focusTime', title: 'Focus time', autoDecline: { mode: 'new', message: null } });
    expect(events.find((e) => e.id === 'w1')).toMatchObject({ kind: 'workingLocation', title: 'Home', allDay: true, workingLocation: { type: 'home', label: null } });
    expect(events.find((e) => e.id === 'z1')).toMatchObject({ meeting: 'https://example.zoom.us/j/123456?pwd=abc', meetingProvider: 'zoom', timeZone: 'Europe/Berlin', organizer: 'lin@example.com',
      attendees: [{ email: 'owner@example.com', self: true, response: 'accepted' }, { email: 'lin@example.com', organizer: true, response: 'accepted' }] });
    expect(events.find((e) => e.id === 'e1')).toMatchObject({ meeting: 'https://meet.google.com/synthetic', meetingProvider: 'meet' });
    expect(meetingOf({ description: 'Join <a href="https://teams.microsoft.com/l/meetup-join/19%3ameeting_x/0?context=y">here</a>' }))
      .toEqual({ url: 'https://teams.microsoft.com/l/meetup-join/19%3ameeting_x/0?context=y', provider: 'teams' });
    expect(meetingOf({ conferenceData: { entryPoints: [{ entryPointType: 'phone', uri: 'tel:+1' }, { entryPointType: 'video', uri: 'https://meet.google.com/abc-defg-hij' }] } }))
      .toMatchObject({ provider: 'meet' });
    expect(meetingOf({ location: 'Room 4' })).toBeNull();
  });

  test('creates focus time, out of office and working location, with guests, rooms, Meet and a zone', async () => {
    rich = true;
    const google = new GoogleCalendar(store, config, fakeGoogle);
    await connect(google);
    const timed = { calendarId: 'owner@example.com', allDay: false, start: '2026-11-06T14:00:00.000Z', end: '2026-11-06T16:00:00.000Z' };
    await google.createEvent(1, { ...timed, kind: 'focusTime', title: 'Deep work', autoDecline: { mode: 'all', message: 'Heads down' } });
    expect(writes.at(-1)!.body).toMatchObject({ eventType: 'focusTime', transparency: 'opaque',
      focusTimeProperties: { autoDeclineMode: 'declineAllConflictingInvitations', declineMessage: 'Heads down', chatStatus: 'doNotDisturb' } });
    await google.createEvent(1, { ...timed, kind: 'outOfOffice', title: 'Away' });
    expect(writes.at(-1)!.body).toMatchObject({ eventType: 'outOfOffice', outOfOfficeProperties: { autoDeclineMode: 'declineAllConflictingInvitations' } });
    await google.createEvent(1, { calendarId: 'owner@example.com', kind: 'workingLocation', title: '', allDay: true, start: '2026-11-06', end: '2026-11-07', workingLocation: { type: 'office', label: 'HQ' } });
    expect(writes.at(-1)!.body).toMatchObject({ eventType: 'workingLocation', visibility: 'public', transparency: 'transparent', workingLocationProperties: { type: 'officeLocation', officeLocation: { label: 'HQ' } } });
    expect(writes.at(-1)!.body.summary).toBeUndefined();
    await expect(google.createEvent(1, { calendarId: 'owner@example.com', kind: 'focusTime', title: 'x', allDay: true, start: '2026-11-06', end: '2026-11-07' })).rejects.toThrow();
    await expect(google.createEvent(1, { ...timed, title: '' })).rejects.toThrow();

    await google.createEvent(1, { ...timed, title: 'Planning', timeZone: 'Asia/Tokyo', addMeet: true,
      attendees: [{ email: 'Ada@Example.com' }, { email: 'room-a@resource.calendar.google.com', resource: true }] });
    const made = writes.at(-1)!;
    expect(made.url).toContain('conferenceDataVersion=1');
    expect(made.url).toContain('sendUpdates=all');
    expect(made.body).toMatchObject({ start: { dateTime: '2026-11-06T14:00:00.000Z', timeZone: 'Asia/Tokyo' }, end: { timeZone: 'Asia/Tokyo' },
      attendees: [{ email: 'ada@example.com' }, { email: 'room-a@resource.calendar.google.com', resource: true }],
      conferenceData: { createRequest: { conferenceSolutionKey: { type: 'hangoutsMeet' } } } });

    // A changed guest list keeps the answers Google already has.
    await google.updateEvent(1, 'owner@example.com', 'z1', { attendees: [{ email: 'lin@example.com' }, { email: 'new@example.com' }] });
    expect(writes.at(-1)!.body.attendees).toEqual([{ email: 'lin@example.com', responseStatus: 'accepted' }, { email: 'new@example.com' }]);
    expect(writes.at(-1)!.url).toContain('sendUpdates=all');
  });

  test('searches Google beyond the kept window, and asks free/busy and the room directory', async () => {
    const google = new GoogleCalendar(store, config, fakeGoogle);
    expect(await google.search(1, 'ada')).toMatchObject({ connected: false, events: [] });
    await connect(google);
    const found = await google.search(1, 'ada');
    expect(found.events.map((e) => e.id)).toContain('old1');
    expect(found.events[0]!.attendees![0]).toMatchObject({ email: 'ada@example.com', name: 'Ada' });
    expect(requests.find((r) => r.includes('q=ada'))).toContain('singleEvents=true');
    await expect(google.search(1, '  ')).rejects.toThrow();

    const busy = await google.freeBusy(1, new URLSearchParams({ from: '2026-11-06T00:00:00Z', to: '2026-11-07T00:00:00Z', emails: 'Ada@example.com,outside@example.org' }));
    expect(busy.people).toEqual([{ email: 'ada@example.com', busy: [{ start: '2026-11-06T14:00:00.000Z', end: '2026-11-06T15:30:00.000Z' }] },
      { email: 'outside@example.org', busy: [], unknown: 'Google does not know this address' }]);
    await expect(google.freeBusy(1, new URLSearchParams({ from: '2026-11-06T00:00:00Z', to: '2026-11-05T00:00:00Z', emails: 'a@b.co' }))).rejects.toMatchObject({ status: 400 });
    await expect(google.freeBusy(1, new URLSearchParams({ from: '2026-11-06T00:00:00Z', to: '2026-11-07T00:00:00Z', emails: 'not-an-address' }))).rejects.toMatchObject({ status: 400 });

    // Rooms wait for their own permission, which a later connect keeps asking for.
    expect(await google.rooms(1)).toMatchObject({ available: false, rooms: [] });
    expect(requests.some((r) => r.startsWith('https://admin.googleapis.com/'))).toBe(false);
    const asked = new URL(google.connect(1, { rooms: true }).url).searchParams.get('scope')!;
    expect(asked).toContain('admin.directory.resource.calendar.readonly');
    granted = asked;
    const state = new URL(google.connect(1, { rooms: true }).url).searchParams.get('state');
    await google.callback(new URL(`http://127.0.0.1/api/google/callback?code=synthetic-code&state=${state}`));
    expect(google.status(1)).toMatchObject({ canRooms: true, canTasks: true });
    expect(new URL(google.connect(1).url).searchParams.get('scope')).toContain('admin.directory');
    expect((await google.rooms(1)).rooms).toEqual([
      { email: 'room-b@resource.calendar.google.com', name: 'HQ-1-Room B (6)', building: 'HQ', floor: '1', capacity: 6, features: [] },
      { email: 'room-a@resource.calendar.google.com', name: 'A', building: null, floor: null, capacity: 4, features: [] }].sort((a, b) => a.name.localeCompare(b.name)));
  });

  test('keeps Google Tasks with the events, and adds, completes, moves and deletes them', async () => {
    granted = 'https://www.googleapis.com/auth/calendar https://www.googleapis.com/auth/tasks';
    const google = new GoogleCalendar(store, config, fakeGoogle);
    expect(google.tasks(1)).toEqual({ available: false, lists: [], tasks: [] });
    await connect(google);
    const kept = google.tasks(1);
    expect(kept.lists).toEqual([{ id: 'list1', title: 'Synthetic list' }]);
    expect(kept.tasks.map((t) => [t.id, t.due, t.done])).toEqual([['t1', '2026-11-05', false], ['t2', null, true]]);

    const made = await google.createTask(1, { title: 'Synthetic call back', due: '2026-11-07' });
    expect(writes.at(-1)).toMatchObject({ method: 'POST', url: 'https://tasks.googleapis.com/tasks/v1/lists/list1/tasks', body: { title: 'Synthetic call back', due: '2026-11-07T00:00:00.000Z' } });
    expect(made).toMatchObject({ id: 'made-task', listId: 'list1', due: '2026-11-07' });
    const done = await google.updateTask(1, 'list1', 't1', { done: true });
    expect(writes.at(-1)).toMatchObject({ method: 'PATCH', body: { status: 'completed' } });
    expect(done.done).toBe(true);
    await google.updateTask(1, 'list1', 't1', { done: false, due: null });
    expect(writes.at(-1)!.body).toEqual({ due: null, status: 'needsAction', completed: null });
    await google.updateTask(1, 'list1', 't1', { listId: 'list2' });
    expect(writes.at(-1)!.url).toBe('https://tasks.googleapis.com/tasks/v1/lists/list1/tasks/t1/move?destinationTasklist=list2');
    expect(google.tasks(1).tasks.find((t) => t.id === 't1')!.listId).toBe('list2');
    await google.deleteTask(1, 'list2', 't1');
    expect(google.tasks(1).tasks.map((t) => t.id)).not.toContain('t1');
    await expect(google.createTask(1, { title: '' })).rejects.toThrow();

    // A grant from before Tasks reads events on and is asked to connect again for tasks.
    store.db.query("UPDATE settings SET value=json_set(value,'$.scopes','https://www.googleapis.com/auth/calendar') WHERE key='google'").run();
    expect(google.tasks(1).available).toBe(false);
    await expect(google.createTask(1, { title: 'x' })).rejects.toMatchObject({ status: 409 });
  });

  test('routes and scopes', async () => {
    const app = application(store, { google: new GoogleCalendar(store, config, fakeGoogle) });
    const call = (path: string, token: string, body?: unknown) => app(new Request(`http://127.0.0.1${path}`, { method: body ? 'POST' : 'GET',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) }));
    expect((await call('/api/v1/google/connect', 'sk-demo-reader', {})).status).toBe(403);
    expect((await call('/api/v1/calendar/tasks', 'sk-demo-reader', { title: 'x' })).status).toBe(403);
    expect(await (await call('/api/v1/calendar/tasks', 'sk-demo-reader')).json()).toEqual({ available: false, lists: [], tasks: [] });
    expect(await (await call('/api/v1/calendar/rooms', 'sk-demo-reader')).json()).toMatchObject({ available: false });
    expect(await (await call('/api/v1/calendar/search?q=x', 'sk-demo-reader')).json()).toMatchObject({ connected: false });
    expect((await app(new Request('http://127.0.0.1/api/v1/calendar/tasks/l/t', { method: 'DELETE', headers: { Authorization: 'Bearer sk-demo-reader' } }))).status).toBe(403);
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

describe('Booking links', () => {
  test('show open times only, book one onto the calendar with the visitor as guest, and never take it twice', async () => {
    const google = new GoogleCalendar(store, config, fakeGoogle);
    await connect(google);
    await google.sync(1, true);
    const app = application(store, { google });
    const call = (path: string, init: { token?: string; method?: string; body?: unknown } = {}) => app(new Request(`http://127.0.0.1${path}`, {
      method: init.method ?? (init.body ? 'POST' : 'GET'), headers: { ...(init.token ? { Authorization: `Bearer ${init.token}` } : {}), 'Content-Type': 'application/json' },
      ...(init.body ? { body: JSON.stringify(init.body) } : {}) }));
    const rules = { title: 'Synthetic intro', timeZone: 'America/New_York', calendarId: 'owner@example.com', slug: 'synthetic-intro', notice: 0, durations: [30, 60] };
    expect((await call('/api/v1/calendar/booking-links', { token: 'sk-demo-reader', body: rules })).status).toBe(403);
    expect((await call('/api/v1/calendar/booking-links', { token: 'sk-demo-all', body: { ...rules, calendarId: 'classes@example.com' } })).status).toBe(400);
    const made = await call('/api/v1/calendar/booking-links', { token: 'sk-demo-all', body: rules });
    expect(made.status).toBe(201);
    const link = await made.json();
    expect(link).toMatchObject({ slug: 'synthetic-intro', durations: [30, 60], enabled: true, addMeet: true });
    expect((await call('/api/v1/calendar/booking-links', { token: 'sk-demo-all', body: rules })).status).toBe(409);

    // The synthetic meeting is 15:00 to 16:00 in New York on November 4: those starts are gone, and nothing says why.
    const response = await call('/api/public/book/synthetic-intro?from=2026-11-04&to=2026-11-04');
    expect(response.status).toBe(200);
    const text = await response.text();
    expect(text).not.toContain('Synthetic meeting');
    const open = JSON.parse(text);
    expect(open).toMatchObject({ title: 'Synthetic intro', host: 'synthetic-owner', minutes: 30, timeZone: 'America/New_York' });
    expect(open.slots).toContain('2026-11-04T14:00:00.000Z');
    expect(open.slots).toContain('2026-11-04T19:30:00.000Z');
    expect(open.slots).not.toContain('2026-11-04T20:00:00.000Z');
    expect(open.slots).not.toContain('2026-11-04T20:30:00.000Z');
    expect(open.slots).toContain('2026-11-04T21:00:00.000Z');
    expect(open.slots.at(-1)).toBe('2026-11-04T21:30:00.000Z');
    expect((await call('/api/public/book/synthetic-intro?minutes=45')).status).toBe(400);
    expect((await call('/api/public/book/nobody-here')).status).toBe(404);

    const visitor = { start: '2026-11-04T14:00:00.000Z', minutes: 30, name: 'Synthetic Visitor', email: 'Visitor@example.com', note: 'Hello' };
    const booked = await call('/api/public/book/synthetic-intro', { body: visitor });
    expect(booked.status).toBe(201);
    expect(await booked.json()).toMatchObject({ start: '2026-11-04T14:00:00.000Z', end: '2026-11-04T14:30:00.000Z', title: 'Synthetic intro' });
    const write = writes.filter((w) => w.method === 'POST' && w.url.includes('/events')).at(-1)!;
    expect(write.url).toContain('sendUpdates=all');
    expect(write.url).toContain('conferenceDataVersion=1');
    expect(write.body).toMatchObject({ summary: 'Synthetic intro: Synthetic Visitor', attendees: [{ email: 'visitor@example.com' }] });
    expect(write.body.description).toContain('Hello');
    expect((await call('/api/public/book/synthetic-intro', { body: visitor })).status).toBe(409);
    expect((await call('/api/public/book/synthetic-intro', { body: { ...visitor, start: '2026-11-04T20:00:00.000Z' } })).status).toBe(409);
    const after = await (await call('/api/public/book/synthetic-intro?from=2026-11-04&to=2026-11-04')).json();
    expect(after.slots).not.toContain('2026-11-04T14:00:00.000Z');

    const owner = await (await call('/api/v1/calendar/booking-links', { token: 'sk-demo-reader' })).json();
    expect(owner.bookings).toMatchObject([{ name: 'Synthetic Visitor', email: 'visitor@example.com', linkTitle: 'Synthetic intro' }]);
    const openings = await (await call(`/api/v1/calendar/openings?link=${link.id}&from=2026-11-04&to=2026-11-04`, { token: 'sk-demo-reader' })).json();
    expect(openings.slots).toEqual(after.slots);

    // Off, the address stops answering; the page itself is still served, and says so.
    expect((await call(`/api/v1/calendar/booking-links/${link.id}`, { token: 'sk-demo-all', method: 'PATCH', body: { enabled: false } })).status).toBe(200);
    expect((await call('/api/public/book/synthetic-intro')).status).toBe(404);
    const page = await call('/book/synthetic-intro');
    expect(page.status).toBe(200);
    expect(page.headers.get('Content-Security-Policy')).toMatch(/script-src 'nonce-[0-9a-f]{32}'/);
    expect(await page.text()).not.toContain('{{nonce}}');
    expect((await call(`/api/v1/calendar/booking-links/${link.id}`, { token: 'sk-demo-all', method: 'DELETE' })).status).toBe(200);
    expect((await call('/api/v1/calendar/booking-links', { token: 'sk-demo-reader' }).then((r) => r.json())).links).toEqual([]);
  });
});

describe('Booking requests and changes', () => {
  const setup = async () => {
    const google = new GoogleCalendar(store, config, fakeGoogle);
    await connect(google);
    await google.sync(1, true);
    const app = application(store, { google });
    const call = (path: string, init: { token?: string; method?: string; body?: unknown } = {}) => app(new Request(`http://127.0.0.1${path}`, {
      method: init.method ?? (init.body ? 'POST' : 'GET'), headers: { ...(init.token ? { Authorization: `Bearer ${init.token}` } : {}), 'Content-Type': 'application/json' },
      ...(init.body ? { body: JSON.stringify(init.body) } : {}) }));
    return { google, call };
  };
  const visitor = { start: '2026-11-04T14:00:00.000Z', minutes: 30, name: 'Synthetic Visitor', email: 'visitor@example.com' };

  test('a link that asks for approval holds the time, and adds the event only once approved', async () => {
    const { call } = await setup();
    const link = await (await call('/api/v1/calendar/booking-links', { token: 'sk-demo-all', body: { title: 'Synthetic call', timeZone: 'America/New_York', calendarId: 'owner@example.com', slug: 'synthetic-call', notice: 0, approve: true } })).json();
    expect(link.approve).toBe(true);
    expect((await (await call('/api/public/book/synthetic-call?from=2026-11-04&to=2026-11-04')).json()).approve).toBe(true);
    const before = writes.length;
    const asked = await call('/api/public/book/synthetic-call', { body: visitor });
    expect(asked.status).toBe(201);
    expect(await asked.json()).toMatchObject({ status: 'pending' });
    expect(writes.length).toBe(before);
    // Held: nobody else can take it while it waits.
    expect((await call('/api/public/book/synthetic-call', { body: { ...visitor, email: 'other@example.com' } })).status).toBe(409);
    const [request] = (await (await call('/api/v1/calendar/booking-links', { token: 'sk-demo-reader' })).json()).bookings;
    expect(request).toMatchObject({ status: 'pending', eventId: '', name: 'Synthetic Visitor' });
    expect(request.token).toBeUndefined();
    expect((await call(`/api/v1/calendar/bookings/${request.id}/approve`, { token: 'sk-demo-reader', method: 'POST' })).status).toBe(403);
    const approved = await call(`/api/v1/calendar/bookings/${request.id}/approve`, { token: 'sk-demo-all', method: 'POST' });
    expect(approved.status).toBe(200);
    expect(await approved.json()).toMatchObject({ status: 'confirmed', eventId: 'made1' });
    const write = writes.at(-1)!;
    expect(write.url).toContain('sendUpdates=all');
    expect(write.body.attendees).toEqual([{ email: 'visitor@example.com' }]);
    expect((await call(`/api/v1/calendar/bookings/${request.id}/approve`, { token: 'sk-demo-all', method: 'POST' })).status).toBe(409);

    // A declined request frees its time.
    const second = await (await call('/api/public/book/synthetic-call', { body: { ...visitor, start: '2026-11-04T15:00:00.000Z' } })).json();
    expect(second.status).toBe('pending');
    const waiting = (await (await call('/api/v1/calendar/booking-links', { token: 'sk-demo-reader' })).json()).bookings.find((b: { status: string }) => b.status === 'pending');
    expect(await (await call(`/api/v1/calendar/bookings/${waiting.id}/decline`, { token: 'sk-demo-all', method: 'POST' })).json()).toMatchObject({ status: 'declined' });
    expect((await (await call('/api/public/book/synthetic-call?from=2026-11-04&to=2026-11-04')).json()).slots).toContain('2026-11-04T15:00:00.000Z');
  });

  test('the guest moves or cancels a booking at its own address, and Google emails the change', async () => {
    const { call } = await setup();
    await call('/api/v1/calendar/booking-links', { token: 'sk-demo-all', body: { title: 'Synthetic intro', timeZone: 'America/New_York', calendarId: 'owner@example.com', slug: 'synthetic-intro', notice: 0, durations: [30, 60] } });
    const booked = await (await call('/api/public/book/synthetic-intro', { body: visitor })).json();
    expect(booked.token).toMatch(/^[A-Za-z0-9_-]{32}$/);
    // The invitation says where to change it.
    expect(writes.at(-1)!.body.description).toContain(`/book/synthetic-intro?booking=${booked.token}`);
    expect((await call('/api/public/booking/not-a-real-token-at-all-000000')).status).toBe(404);
    const shown = await (await call(`/api/public/booking/${booked.token}`)).json();
    expect(shown).toMatchObject({ status: 'confirmed', minutes: 30, slug: 'synthetic-intro', changeable: true, title: 'Synthetic intro' });
    expect(JSON.stringify(shown)).not.toContain('visitor@example.com');

    // Moving: only its own length, and its own time counts as open.
    const moving = await (await call(`/api/public/book/synthetic-intro?from=2026-11-04&to=2026-11-04&minutes=30&booking=${booked.token}`)).json();
    expect(moving.durations).toEqual([30]);
    expect(moving.slots).toContain('2026-11-04T14:00:00.000Z');
    expect((await call(`/api/public/book/synthetic-intro?minutes=60&booking=${booked.token}`)).status).toBe(400);
    expect((await call(`/api/public/booking/${booked.token}`, { body: { action: 'reschedule', start: '2026-11-04T20:00:00.000Z' } })).status).toBe(409);
    const moved = await call(`/api/public/booking/${booked.token}`, { body: { action: 'reschedule', start: '2026-11-04T17:00:00.000Z' } });
    expect(moved.status).toBe(200);
    expect(await moved.json()).toMatchObject({ start: '2026-11-04T17:00:00.000Z', end: '2026-11-04T17:30:00.000Z' });
    const patch = writes.at(-1)!;
    expect(patch.method).toBe('PATCH');
    expect(patch.url).toContain('/events/made1');
    expect(patch.url).toContain('sendUpdates=all');
    expect(patch.body.start.dateTime).toBe('2026-11-04T17:00:00.000Z');
    const open = (await (await call('/api/public/book/synthetic-intro?from=2026-11-04&to=2026-11-04')).json()).slots;
    expect(open).toContain('2026-11-04T14:00:00.000Z');
    expect(open).not.toContain('2026-11-04T17:00:00.000Z');

    const cancelled = await call(`/api/public/booking/${booked.token}`, { body: { action: 'cancel' } });
    expect(await cancelled.json()).toMatchObject({ status: 'cancelled' });
    expect(writes.at(-1)).toMatchObject({ method: 'DELETE' });
    expect(writes.at(-1)!.url).toContain('/events/made1?sendUpdates=all');
    expect((await (await call(`/api/public/booking/${booked.token}`)).json()).changeable).toBe(false);
    expect((await call(`/api/public/booking/${booked.token}`, { body: { action: 'cancel' } })).status).toBe(409);
    expect((await (await call('/api/public/book/synthetic-intro?from=2026-11-04&to=2026-11-04')).json()).slots).toContain('2026-11-04T17:00:00.000Z');
  });
});

describe('Reminders and time blocks', () => {
  test("events carry Google's reminders, their own or their calendar's, and the work item they block time for", async () => {
    rich = true;
    const google = new GoogleCalendar(store, config, fakeGoogle);
    await connect(google);
    await google.sync(1, true);
    const read = google.events(1, '2026-11-04', '2026-11-04');
    const call = read.events.find((e) => e.id === 'z1')!;
    expect(call).toMatchObject({ reminders: [60, 5], item: 'synthetic-item' });
    expect(call.defaultReminders).toBeUndefined();
    expect(read.events.find((e) => e.id === 'e1')).toMatchObject({ reminders: [10], defaultReminders: true });
    expect(read.reminderSource).toBe('btd');
    expect(google.setReminder(1, { google: true })).toMatchObject({ reminderSource: 'google', reminderMinutes: 15 });
    expect(google.setReminder(1, { minutes: 5 })).toMatchObject({ reminderSource: 'btd', reminderMinutes: 5 });

    await google.createEvent(1, { calendarId: 'owner@example.com', title: 'Synthetic block', allDay: false, start: '2026-11-05T14:00:00Z', end: '2026-11-05T15:00:00Z', item: 'synthetic-item', reminders: [0, 10] });
    expect(writes.at(-1)!.body).toMatchObject({ extendedProperties: { private: { btdItem: 'synthetic-item' } }, reminders: { useDefault: false, overrides: [{ method: 'popup', minutes: 0 }, { method: 'popup', minutes: 10 }] } });
    await google.updateEvent(1, 'owner@example.com', 'e1', { reminders: null });
    expect(writes.at(-1)!.body.reminders).toEqual({ useDefault: true });
    expect(() => google.createEvent(1, { calendarId: 'owner@example.com', title: 'x', allDay: false, start: '2026-11-05T14:00:00Z', end: '2026-11-05T15:00:00Z', reminders: [1, 2, 3, 4, 5, 6] })).toThrow();
  });
});
