// Card 23: the Google sign in page and the Calendar status say what Google granted. Fake Google only.
import { beforeEach, describe, expect, test } from 'bun:test';
import { randomBytes } from 'node:crypto';
import { TaskDatabase } from '../store';
import { GMAIL_SCOPE, GOOGLE_SCOPE, GoogleCalendar, TASKS_SCOPE } from '../google';

const config = { clientId: 'synthetic-client', clientSecret: 'synthetic-secret', redirectUri: 'http://127.0.0.1/api/google/callback' };
let store: TaskDatabase, google: GoogleCalendar, granted = '', requests: string[] = [];
const fakeGoogle = (async (input: string, init?: RequestInit) => {
  const url = String(input);
  requests.push(url);
  if (url.startsWith('https://oauth2.googleapis.com/token')) {
    const body = new URLSearchParams(String(init?.body));
    return Response.json({ access_token: 'synthetic-access', expires_in: 3600, ...(body.get('code') ? { refresh_token: 'synthetic-refresh', scope: granted } : {}) });
  }
  if (url.includes('/calendarList')) return Response.json({ items: [{ id: 'me@home.example', summary: 'Synthetic', primary: true, accessRole: 'owner' }] });
  return Response.json({ items: [] });
}) as typeof fetch;
beforeEach(() => {
  store = new TaskDatabase(':memory:', () => new Date('2026-12-05T10:05:00.000Z'));
  store.db.query('INSERT INTO accounts(id,name,password) VALUES (1,?,?)').run('synthetic-owner', 'x');
  google = new GoogleCalendar(store, config, fakeGoogle, null, randomBytes(32));
  requests = [];
});
const CAL = [GOOGLE_SCOPE, TASKS_SCOPE].join(' '), BOTH = `${CAL} ${GMAIL_SCOPE}`;
/** Connect with `ask`, Google grants `scopes`; returns the landing page's text. */
const land = async (ask: { gmail?: boolean }, scopes: string) => {
  granted = scopes;
  const state = new URL(google.connect(1, ask).url).searchParams.get('state');
  const page = await (await google.callback(new URL(`http://127.0.0.1/api/google/callback?state=${state}&code=synthetic-code`))).text();
  return page.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().replace(/^btd /, '');
};

describe('card 23: the landing page says what Google granted', () => {
  test('calendar only', async () => { expect(await land({}, CAL)).toStartWith('Google Calendar connected'); });
  test('gmail only', async () => { expect(await land({ gmail: true }, GMAIL_SCOPE)).toStartWith('Gmail connected'); });
  test('both newly granted', async () => { expect(await land({ gmail: true }, BOTH)).toStartWith('Google Calendar and Gmail connected'); });
  test('gmail added to a calendar connection', async () => {
    await land({}, CAL);
    expect(await land({ gmail: true }, BOTH)).toStartWith('Gmail connected');
  });
  test('gmail asked for but refused', async () => {
    expect(await land({ gmail: true }, CAL)).toContain("Gmail was not allowed. Press Connect Gmail again and tick the Gmail box on Google's page.");
  });
  test('a refused consent says Google, not Google Calendar', async () => {
    const state = new URL(google.connect(1, {}).url).searchParams.get('state');
    const page = await (await google.callback(new URL(`http://127.0.0.1/api/google/callback?state=${state}&error=access_denied`))).text();
    expect(page).toContain('Google was not connected');
    expect(page).not.toContain('Google Calendar');
  });
  test('a Gmail connect starts the first mail sync in the background', async () => {
    const started: number[] = [];
    google.gmailConnected = (account) => { started.push(account); };
    await land({}, CAL);
    expect(started).toEqual([]);
    await land({ gmail: true }, BOTH);
    expect(started).toEqual([1]);
  });
});

describe('card 23: Calendar is connected only when granted', () => {
  test('a Gmail only account: calendar not granted, no calendar sync, the tick skips it', async () => {
    await land({ gmail: true }, GMAIL_SCOPE);
    expect(google.status(1)).toMatchObject({ connected: true, calendar: { granted: false } });
    await google.tick();
    expect(requests.filter((u) => u.includes('/calendarList'))).toEqual([]);
  });
  test('calendar granted, and an old row with no scopes counts as granted', async () => {
    await land({}, CAL);
    expect(google.status(1).calendar).toEqual({ granted: true });
    expect(requests.filter((u) => u.includes('/calendarList')).length).toBe(1);
    store.db.query("UPDATE settings SET value=json_remove(value,'$.scopes') WHERE key='google'").run();
    expect(google.status(1).calendar).toEqual({ granted: true });
  });
});
