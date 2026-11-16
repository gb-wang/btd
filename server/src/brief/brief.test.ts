import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { TaskDatabase } from '../store';
import { application } from '../app';
import { Briefs, briefConfig, localDay, type Curated } from './brief';
import { Pages } from '../pages';

let now: Date, store: TaskDatabase;
const curated: Curated = {
  mood_line: 'A synthetic mild morning.',
  weather: { today: { headline: 'Mostly sunny', detail: 'Synthetic detail.', high: 70, low: 53, glyph: 'partly' },
    tomorrow: { label: 'Wednesday', brief: 'Fog early, then sun.', high: 74, low: 60, glyph: 'fog' },
    day_after: { label: 'Thursday', brief: 'Light rain likely.', high: 72, low: 61, glyph: 'rain' }, alerts: [] },
  news: [{ title: 'Synthetic story', source: 'Fixture wire', why_it_matters: 'It is a fixture.', url: 'https://example.com/story' }],
  github: [], hackernews: [{ title: 'Synthetic HN', url: 'https://example.com/hn', hn_url: 'https://news.ycombinator.com/item?id=1' }], indie: [], feeds: [],
};
/** What redar posts after it publishes the Daily Brief: the summary line, the weather and the page. */
const posted = { date: '2026-11-03', mood_line: 'Sunny and cool; ten US stories, five global.',
  weather: { today: { headline: 'Sunny', high: 59, low: 38, wind: 'NW 5 to 8 mph', glyph: 'sun' }, tomorrow: { label: 'Wednesday', brief: 'Sunny.', high: 62, low: 41 } },
  page: 'https://pages.example/artifact/redar/2026/11/03/' };

beforeEach(() => { now = new Date('2026-11-03T13:30:00Z'); store = new TaskDatabase(':memory:', () => now); });
afterEach(() => store.close());

describe('morning brief', () => {
  test('the local day follows the brief time zone', () => {
    expect(localDay(new Date('2026-11-03T03:00:00Z'), 'America/New_York')).toMatchObject({ date: '2026-11-02', hour: 22 });
    expect(localDay(now, 'America/New_York')).toMatchObject({ date: '2026-11-03', weekday: 'Tuesday', hour: 8 });
    expect(briefConfig({ BRIEF_TZ: 'Europe/Paris' }).timeZone).toBe('Europe/Paris');
  });

  test('a posted brief needs only the summary and today\'s weather, and lists its forecast days', () => {
    const briefs = new Briefs(store);
    const { page: _page, ...brief } = posted;
    expect(briefs.put(brief)).toMatchObject({ date: '2026-11-03', weekday: 'Tuesday', pretty_date: 'November 3, 2026', news: [], hackernews: [], feeds: [] });
    expect(briefs.days('2026-11-01', '2026-11-30')).toEqual([
      { date: '2026-11-03', forecast: false, mood: 'Sunny and cool; ten US stories, five global.', weather: { glyph: 'sun', high: 59, low: 38, headline: 'Sunny' }, alerts: 0 },
      { date: '2026-11-04', forecast: true, mood: null, weather: { glyph: 'sun', high: 62, low: 41, headline: 'Sunny.' }, alerts: 0 },
    ]);
    expect(briefs.latest()).toEqual({ date: '2026-11-03', receivedAt: now.toISOString() });
    // A brief with every section, as btd wrote them before the handoff, still saves and adds the second forecast day.
    briefs.put({ ...curated, date: '2026-11-03' });
    expect(briefs.days('2026-11-01', '2026-11-30')).toHaveLength(3);
  });

  test('health says whether today\'s brief has arrived: pending before 11:00, down after', async () => {
    const at = async (time: string, saved = false) => {
      now = new Date(time);
      const briefs = new Briefs(store);
      if (saved) briefs.put({ ...curated, date: '2026-11-03' });
      return await briefs.health() as { status: string; components: { today: { status: string } } };
    };
    expect((await at('2026-11-03T13:30:00Z')).components.today.status).toBe('pending');
    expect(await at('2026-11-03T17:30:00Z')).toMatchObject({ status: 'down', components: { today: { status: 'down' } } });
    expect(await at('2026-11-03T17:30:00Z', true)).toMatchObject({ status: 'ok', components: { today: { status: 'ok' } } });
  });

  test('imports a page of the former archive without its palette', () => {
    const briefs = new Briefs(store);
    const payload = { ...curated, date: '2026-10-01', weekday: 'Thursday', pretty_date: 'October 1, 2026', theme: { accent: '#ffffff' }, base_url: 'https://old.example', hourly: [], spotify: null, city: 'Synthetic City' };
    const html = `<html><script id="brief-data" type="application/json">${JSON.stringify(payload).replace(/<\//g, '<\\/')}</script></html>`;
    expect(briefs.importHtml(html)).toBe('2026-10-01');
    const stored = briefs.get('2026-10-01') as Record<string, unknown>;
    expect(stored.mood_line).toBe('A synthetic mild morning.');
    expect(stored.theme).toBeUndefined();
    expect(briefs.importHtml('<html></html>')).toBeNull();
  });

  test('routes: reading needs brief:read, posting brief:write, and a posted page is linked to its day', async () => {
    const encoded = await Bun.password.hash('synthetic-password');
    store.db.query('INSERT INTO accounts(id,name,password) VALUES (?,?,?)').run(1, 'synthetic-owner', encoded);
    store.mint(1, 'sk-demo-all'); store.mint(1, 'sk-demo-screen', undefined, ['screentime:read']);
    store.mint(1, 'sk-demo-brief-reader', undefined, ['brief:read']); store.mint(1, 'sk-demo-redar', undefined, ['brief:write']);
    const briefs = new Briefs(store);
    briefs.save({ ...curated, date: '2026-11-02', weekday: 'Monday', pretty_date: 'November 2, 2026', generated_at: now.toISOString(), city: null, hourly: [], spotify: null }, 'import');
    const app = application(store, { briefs, pages: new Pages(store, () => 'https://pages.example') });
    const call = (path: string, token: string, body?: unknown) => app(new Request(`http://127.0.0.1${path}`, { method: body ? 'POST' : 'GET',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) }));
    expect(await (await call('/api/v1/brief?date=2026-11-02', 'sk-demo-all')).json()).toMatchObject({ brief: { mood_line: 'A synthetic mild morning.' }, page: null, latest: { date: '2026-11-02' } });
    expect((await call('/api/v1/brief?date=2026-11-02', 'sk-demo-screen')).status).toBe(403);
    expect((await call('/api/v1/brief', 'sk-demo-brief-reader', posted)).status).toBe(403);
    expect(await (await call('/api/v1/brief', 'sk-demo-redar', posted)).json()).toMatchObject({ brief: { date: '2026-11-03', weekday: 'Tuesday' }, page: posted.page });
    expect(await (await call('/api/v1/brief?date=2026-11-03', 'sk-demo-brief-reader')).json())
      .toMatchObject({ brief: { mood_line: posted.mood_line }, page: posted.page, latest: { date: '2026-11-03' }, timeZone: 'America/New_York' });
    expect((await (await call('/api/v1/brief/days?from=2026-11-01&to=2026-11-30', 'sk-demo-all')).json()).days).toHaveLength(3);
    // The calendar carries the page beside the day's weather.
    const days = (await (await call('/api/v1/calendar/days?from=2026-11-02&to=2026-11-03', 'sk-demo-all')).json()).days;
    expect(days.map((d: { briefPage: string | null }) => d.briefPage)).toEqual([null, posted.page]);
    // A page off the owner's site refuses the whole post; nothing of it is saved.
    expect((await call('/api/v1/brief', 'sk-demo-redar', { ...posted, date: '2026-11-04', page: 'https://elsewhere.example/x' })).status).toBe(400);
    expect((await (await call('/api/v1/brief?date=2026-11-04', 'sk-demo-all')).json()).brief).toBeNull();
    expect((await call('/api/v1/brief', 'sk-demo-redar', { ...posted, date: '2026-13-40' })).status).toBe(400);
    expect((await call('/api/v1/brief', 'sk-demo-redar', { ...posted, theme: {} })).status).toBe(400);
    expect((await call('/api/v1/brief', 'sk-demo-redar', { ...posted, weather: {} })).status).toBe(400);
    expect((await call('/api/v1/brief?date=nope', 'sk-demo-all')).status).toBe(400);
    // btd no longer builds briefs itself.
    expect((await call('/api/v1/brief/build', 'sk-demo-all', {})).status).toBe(404);
  });
});
