import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { TaskDatabase } from '../store';
import { application } from '../app';
import { Briefs, type Curated } from './brief';
import { briefConfig, localDay, parseTrending } from './sources';

let now: Date, store: TaskDatabase;
const curated: Curated = {
  mood_line: 'A synthetic mild morning.',
  weather: { today: { headline: 'Mostly sunny', detail: 'Synthetic detail.', high: 70, low: 53, glyph: 'partly' },
    tomorrow: { label: 'Wednesday', brief: 'Fog early, then sun.', high: 74, low: 60, glyph: 'fog' },
    day_after: { label: 'Thursday', brief: 'Light rain likely.', high: 72, low: 61, glyph: 'rain' }, alerts: [] },
  news: [{ title: 'Synthetic story', source: 'Fixture wire', why_it_matters: 'It is a fixture.', url: 'https://example.com/story' }],
  github: [], hackernews: [{ title: 'Synthetic HN', url: 'https://example.com/hn', hn_url: 'https://news.ycombinator.com/item?id=1' }], indie: [], feeds: [],
};
/** Every source answers with a tiny synthetic payload; nothing leaves the machine. */
const fakeFetch = (log: string[] = []) => (async (input: string) => {
  log.push(String(input));
  if (input.includes('hn.algolia.com')) return Response.json({ hits: [{ title: 'Synthetic HN', points: 9, num_comments: 1, objectID: '1', url: 'https://example.com/hn' }] });
  if (input.includes('ntfy')) return new Response('ok');
  return new Response('', { status: 404 });
}) as unknown as typeof fetch;

beforeEach(() => { now = new Date('2026-11-03T13:30:00Z'); store = new TaskDatabase(':memory:', () => now); });
afterEach(() => store.close());

describe('morning brief', () => {
  test('local day and build hour follow the brief time zone', () => {
    expect(localDay(new Date('2026-11-03T03:00:00Z'), 'America/New_York')).toMatchObject({ date: '2026-11-02', hour: 22 });
    expect(localDay(now, 'America/New_York')).toMatchObject({ date: '2026-11-03', weekday: 'Tuesday', hour: 8 });
  });

  test('builds, stores and lists a day with two forecast days after it', async () => {
    let prompt = '';
    const briefs = new Briefs(store, briefConfig({ BRIEF_READER: 'A synthetic reader.' }), async (text) => { prompt = text; return curated; }, fakeFetch());
    await briefs.tick();
    expect(briefs.state()).toMatchObject({ date: '2026-11-03', status: 'ok' });
    expect(prompt).toContain('2026-11-03 (Tuesday)');
    expect(prompt).toContain('A synthetic reader.');
    expect(briefs.get('2026-11-03')).toMatchObject({ mood_line: 'A synthetic mild morning.', weekday: 'Tuesday' });
    expect(briefs.days('2026-11-01', '2026-11-30')).toEqual([
      { date: '2026-11-03', forecast: false, mood: 'A synthetic mild morning.', weather: { glyph: 'partly', high: 70, low: 53, headline: 'Mostly sunny' }, alerts: 0 },
      { date: '2026-11-04', forecast: true, mood: null, weather: { glyph: 'fog', high: 74, low: 60, headline: 'Fog early, then sun.' }, alerts: 0 },
      { date: '2026-11-05', forecast: true, mood: null, weather: { glyph: 'rain', high: 72, low: 61, headline: 'Light rain likely.' }, alerts: 0 },
    ]);
  });

  test('waits for the build hour, then retries a failure at most three times, 30 minutes apart', async () => {
    let calls = 0, log: string[] = [];
    const briefs = new Briefs(store, briefConfig({ NTFY_URL: 'https://ntfy.example/fixture' }), async () => { calls++; return { mood_line: '' }; }, fakeFetch(log));
    now = new Date('2026-11-03T12:30:00Z');
    await briefs.tick();
    expect(calls).toBe(0);
    now = new Date('2026-11-03T13:05:00Z');
    await briefs.tick();
    expect(briefs.state()).toMatchObject({ status: 'failed', stage: 'claude', attempts: 1 });
    expect(log.some((u) => u.includes('ntfy.example'))).toBe(true);
    now = new Date('2026-11-03T13:20:00Z'); await briefs.tick(); expect(calls).toBe(1);
    for (const time of ['13:40', '14:15', '14:50', '15:30']) { now = new Date(`2026-11-03T${time}:00Z`); await briefs.tick(); }
    expect(calls).toBe(3);
  });

  test('imports a page of the former archive without its palette', () => {
    const briefs = new Briefs(store, briefConfig({}), null);
    const payload = { ...curated, date: '2026-10-01', weekday: 'Thursday', pretty_date: 'October 1, 2026', theme: { accent: '#ffffff' }, base_url: 'https://old.example', hourly: [], spotify: null, city: 'Synthetic City' };
    const html = `<html><script id="brief-data" type="application/json">${JSON.stringify(payload).replace(/<\//g, '<\\/')}</script></html>`;
    expect(briefs.importHtml(html)).toBe('2026-10-01');
    const stored = briefs.get('2026-10-01') as Record<string, unknown>;
    expect(stored.mood_line).toBe('A synthetic mild morning.');
    expect(stored.theme).toBeUndefined();
    expect(briefs.importHtml('<html></html>')).toBeNull();
  });

  test('parses GitHub trending rows', () => {
    const html = `<article class="Box-row"><h2 class="h3"><a data-x="1" href="/synthetic/repo">synthetic / repo</a></h2>
      <p class="col-9 color-fg-muted">A &amp; B tool</p><span itemprop="programmingLanguage">Swift</span> 1,204 stars today</article>`;
    expect(parseTrending(html)).toEqual([{ name: 'synthetic/repo', description: 'A & B tool', language: 'Swift', stars_today: 1204, url: 'https://github.com/synthetic/repo' }]);
  });

  test('routes: briefs need brief:read, writing needs brief:write, building an enabled server', async () => {
    const encoded = await Bun.password.hash('synthetic-password');
    store.db.query('INSERT INTO accounts(id,name,password) VALUES (?,?,?)').run(1, 'synthetic-owner', encoded);
    store.mint(1, 'sk-demo-all'); store.mint(1, 'sk-demo-screen', undefined, ['screentime:read']);
    const briefs = new Briefs(store, briefConfig({}), null);
    briefs.save({ ...curated, date: '2026-11-03', weekday: 'Tuesday', pretty_date: 'November 3, 2026', generated_at: now.toISOString(), city: null, hourly: [], spotify: null }, 'build');
    const app = application(store, { briefs });
    const call = (path: string, token: string, body?: unknown) => app(new Request(`http://127.0.0.1${path}`, { method: body ? 'POST' : 'GET',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) }));
    expect(await (await call('/api/v1/brief?date=2026-11-03', 'sk-demo-all')).json()).toMatchObject({ brief: { mood_line: 'A synthetic mild morning.' }, enabled: false });
    expect((await call('/api/v1/brief?date=2026-11-03', 'sk-demo-screen')).status).toBe(403);
    expect((await (await call('/api/v1/brief/days?from=2026-11-01&to=2026-11-30', 'sk-demo-all')).json()).days).toHaveLength(3);
    expect((await call('/api/v1/brief/build', 'sk-demo-all', {})).status).toBe(409);
    store.mint(1, 'sk-demo-brief-reader', undefined, ['brief:read']);
    const written = { ...curated, date: '2026-10-20', mood_line: 'Written by a synthetic script.' };
    expect((await call('/api/v1/brief', 'sk-demo-brief-reader', written)).status).toBe(403);
    expect(await (await call('/api/v1/brief', 'sk-demo-all', written)).json()).toMatchObject({ brief: { date: '2026-10-20', weekday: 'Tuesday' } });
    expect(await (await call('/api/v1/brief?date=2026-10-20', 'sk-demo-brief-reader')).json()).toMatchObject({ brief: { mood_line: 'Written by a synthetic script.' } });
    expect((await call('/api/v1/brief', 'sk-demo-all', { ...written, date: '2026-13-40' })).status).toBe(400);
    expect((await call('/api/v1/brief', 'sk-demo-all', { ...written, theme: {} })).status).toBe(400);
    expect((await call('/api/v1/brief?date=nope', 'sk-demo-all')).status).toBe(400);
  });
});
