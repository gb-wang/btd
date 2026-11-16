import { describe, expect, test } from 'bun:test';
import { resolve } from 'node:path';
import { TaskDatabase } from './store';
import { ScreenTimeDatabase } from './screenTime';
import { ScreenReports } from './screenReport';
import { Pages } from './pages';
import { application } from './app';

// The shared synthetic day (2026-10-25, America/New_York) both report engines test against.
const fixture = await Bun.file(resolve(import.meta.dir, '../../app/BtdKit/Tests/BtdKitTests/Fixtures/screen-report.json')).json();
const input = fixture.input;
const upload = { deviceId: 'synthetic-mac', deviceName: 'Synthetic Mac', trackerVersion: 'test', date: input.date, timeZone: input.timeZone,
  dayStart: input.dayStart, dayEnd: input.dayEnd, spans: input.spans };
const afterDay = new Date((input.dayEnd + 5 * 3600) * 1000);

/** Prose as btd's own writer stored it before reports were handed to rakazo. */
const prose = (periods: number) => ({
  format: 'btd-ai', version: 1, model: 'claude-haiku-5-5', generatedAt: '2026-10-26T09:00:00.000Z',
  title: 'Code by day, Reddit by night', emoji: '🦉', summary: 'A synthetic summary of the day.',
  periods: Array.from({ length: periods }, (_, i) => ({ title: `Synthetic period ${i + 1}`, summary: 'Synthetic period summary.' })),
  highlights: ['One', 'Two', 'Three'], suggestions: ['Four', 'Five', 'Six'],
  badges: [{ id: 'finisher', line: 'Three synthetic tasks closed' }, { id: 'not-earned', line: 'Ignored' }],
});
const PAGE = 'https://pages.example/artifact/redar/2026/10/25/screen-report/';

function setup(at = afterDay) {
  let now = at;
  const store = new TaskDatabase(':memory:', () => now);
  for (const id of [1, 2]) store.db.query('INSERT INTO accounts(id,name,password) VALUES (?,?,?)').run(id, `synthetic-${id}`, 'unused');
  const screen = new ScreenTimeDatabase(store);
  screen.upload(1, upload);
  const reports = new ScreenReports(screen);
  // Three Plane work items finished that morning, as the application wires it from the mirror.
  reports.tasksDone = (account, from, to) => account === 1 ? [9, 10, 11].filter((hour) => input.dayStart + hour * 3600 >= from && input.dayStart + hour * 3600 < to).length : 0;
  return { store, screen, reports, setNow: (value: Date) => { now = value; } };
}
const keep = (store: TaskDatabase, value: Record<string, unknown>) =>
  store.db.query('INSERT INTO screenReports(account,date,payload) VALUES (1,?,?)').run(input.date, JSON.stringify({ date: input.date, ...value }));

describe('server day reports', () => {
  test('every client gets the computed report, with no page until one is linked', () => {
    const { store, reports } = setup();
    try {
      const { report, status, error, page } = reports.report(1, input.date);
      expect([status, error, page]).toEqual(['off', null, null]);
      expect(report.writtenBy).toBeNull();
      expect(report.tasksDone).toBe(3);
      expect(report.periods.map((p) => p.title)).toEqual(fixture.expected.periods.map((p: { title: string }) => p.title));
      expect(report.badges.map((b) => b.id)).toContain('finisher');
    } finally { store.close(); }
  });

  test('prose stored before the handoff still replaces only the prose', () => {
    const { store, reports } = setup();
    try {
      const computed = reports.report(1, input.date).report;
      keep(store, { status: 'ready', score: computed.score, report: prose(3) });
      const { report, status } = reports.report(1, input.date);
      expect(status).toBe('ready');
      expect(report.headline).toBe('Code by day, Reddit by night');
      expect(report.periods.map((p) => p.title)).toEqual(['Synthetic period 1', 'Synthetic period 2', 'Synthetic period 3']);
      expect(report.wentWell).toEqual(['One', 'Two', 'Three']);
      expect(report.badges.find((b) => b.id === 'finisher')?.detail).toBe('Three synthetic tasks closed');
      // Numbers, curve and badges stay computed.
      expect([report.score, report.total, report.badges.map((b) => b.id), report.curve]).toEqual([computed.score, computed.total, computed.badges.map((b) => b.id), computed.curve]);
      expect(report.writtenBy).toBe('claude-haiku-5-5');
    } finally { store.close(); }
  });

  test('a failed or capped day from before the handoff reads as computed, without an error', () => {
    for (const status of ['failed', 'capped']) {
      const { store, reports } = setup();
      try {
        keep(store, { status, score: 50, error: 'Monthly AI cap of $0.00 reached' });
        const shown = reports.report(1, input.date);
        expect([shown.status, shown.error, shown.report.writtenBy]).toEqual(['off', null, null]);
        expect(shown.report.headline).toBe(fixture.expected.headline);
      } finally { store.close(); }
    }
  });

  test('a writer reads per-period facts, never raw spans, and only a finished day is final', () => {
    const { store, reports, setNow } = setup(new Date((input.dayEnd - 3600) * 1000));
    try {
      const early = reports.facts(1, input.date);
      expect(early.finished).toBe(false);
      setNow(afterDay);
      const { facts, finished, report, page, timeZone } = reports.facts(1, input.date);
      expect([finished, page, timeZone]).toEqual([true, null, input.timeZone]);
      expect(facts.score).toBe(report.score);
      expect(facts.periods[0].windowTitles[0].label).toBe('Xcode: Synthetic.swift');
      expect(facts.periods[0].sites[0].label).toBe('github.com');
      expect(facts.earnedBadges.map((b) => b.id)).toContain('finisher');
      expect(JSON.stringify(facts)).not.toContain('bundleId');
      expect(() => reports.facts(2, input.date)).toThrow('No recorded activity');
    } finally { store.close(); }
  });

  test('the hourly run keeps a finished day\'s score once, follows a late upload and leaves stored reports alone', () => {
    const { store, screen, reports, setNow } = setup(new Date((input.dayEnd - 3600) * 1000));
    try {
      expect(reports.tick(1)).toEqual([]);
      setNow(afterDay);
      expect(reports.tick(1)).toEqual([input.date]);
      const score = reports.report(1, input.date).report.score;
      expect(screen.reports(1, input.date, input.date)).toMatchObject([{ date: input.date, status: 'computed', score }]);
      expect(reports.report(1, input.date).status).toBe('off');
      expect(reports.tick(1)).toEqual([]);
      // A second Mac uploads the same day late: the kept total follows.
      screen.upload(1, { ...upload, deviceId: 'synthetic-mac-2', deviceName: 'Synthetic Mac 2',
        spans: input.spans.slice(0, 1).map((s: { start: number; end: number }) => ({ ...s, start: input.dayStart + 60, end: input.dayStart + 1860 })) });
      expect(reports.tick(1)).toEqual([input.date]);
      store.db.query('DELETE FROM screenReports').run();
      keep(store, { status: 'ready', score: 44, report: prose(3) });
      expect(reports.tick(1)).toEqual([]);
      expect(screen.reports(1, input.date, input.date)[0].score).toBe(44);
    } finally { store.close(); }
  });

  test('imported reports keep their own words, score and badges', () => {
    const { store, reports } = setup();
    try {
      keep(store, { status: 'ready', score: 44, model: 'claude-haiku-5-5', costUsd: 0.001, attempts: 1, error: null, createdAt: '2026-10-26T06:17:00.000Z',
        report: { version: 1, date: input.date, title: 'Synthetic legacy title', mood: 'Night owl', emoji: '🃏', score: 44, model: 'claude-haiku-5-5',
          summary: 'Synthetic legacy summary.', highlights: ['a', 'b', 'c'], suggestions: ['d', 'e', 'f'], generatedAt: '2026-10-26T06:17:00.000Z',
          badges: [{ name: 'Synthetic Finisher', emoji: '🃏', reason: 'Synthetic reason' }],
          periods: [{ index: 0, start: input.dayStart + 7 * 3600, end: input.dayStart + 19 * 3600, label: 'Synthetic day', emoji: '📚', score: 52, verdict: 'Synthetic verdict.',
            activeSeconds: 25000, categories: { code: 20000, leisure: 5000 } }] } });
      const { report, status } = reports.report(1, input.date);
      expect(status).toBe('ready');
      expect([report.headline, report.persona.title, report.score, report.summary]).toEqual(['Synthetic legacy title', 'Night owl', 44, 'Synthetic legacy summary.']);
      expect(report.periods.map((p) => [p.title, p.summary, p.score, p.category])).toEqual([['Synthetic day', 'Synthetic verdict.', 52, 'code']]);
      expect(report.badges.map((b) => [b.title, b.detail])).toEqual([['Synthetic Finisher', 'Synthetic reason']]);
      expect(report.locked).toEqual([]);
      expect(report.curve.some((p) => p.period === 0)).toBe(true);
      expect(report.writtenAt).toBe('2026-10-26T06:17:00.000Z');
    } finally { store.close(); }
  });

  test('HTTP routes are account scoped, validate dates and link a page with pages:write only', async () => {
    const { store, screen } = setup();
    try {
      store.mint(1, 'sk-demo-test'); store.mint(2, 'sk-demo-other');
      // What redar holds: it reads the facts and links its pages, and can change nothing else.
      store.mint(1, 'sk-demo-writer', undefined, ['screentime:read', 'pages:write']);
      store.mint(1, 'sk-demo-reader', undefined, ['screentime:read', 'screentime:write']);
      const app = application(store, { reports: new ScreenReports(screen), pages: new Pages(store, () => 'https://pages.example') });
      const call = (token: string, path: string, body?: unknown) => app(new Request('http://localhost' + path, { method: body === undefined ? 'GET' : 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }));
      const first = await (await call('sk-demo-test', `/api/v1/screen-time/report?date=${input.date}`)).json();
      expect([first.status, first.page]).toEqual(['off', null]);
      const facts = await (await call('sk-demo-writer', `/api/v1/screen-time/report/facts?date=${input.date}`)).json();
      expect(facts).toMatchObject({ date: input.date, finished: true, page: null });
      expect(facts.facts.periods.length).toBe(first.report.periods.length);
      expect((await call('sk-demo-other', `/api/v1/screen-time/report/facts?date=${input.date}`)).status).toBe(404);
      expect((await call('sk-demo-test', '/api/v1/screen-time/report/facts?date=bad')).status).toBe(400);

      const link = { date: input.date, kind: 'screen-report', url: PAGE };
      expect((await call('sk-demo-reader', '/api/v1/pages', link)).status).toBe(403);
      expect(await (await call('sk-demo-writer', '/api/v1/pages', link)).json()).toEqual(link);
      expect((await (await call('sk-demo-test', `/api/v1/screen-time/report?date=${input.date}`)).json()).page).toBe(PAGE);
      expect((await (await call('sk-demo-writer', `/api/v1/screen-time/report/facts?date=${input.date}`)).json()).page).toBe(PAGE);
      // Only the owner's pages site, over https, and only the known kinds.
      for (const bad of [{ ...link, url: 'https://elsewhere.example/x' }, { ...link, url: 'http://pages.example/x' }, { ...link, url: 'https://user:pw@pages.example/x' },
        { ...link, url: 'javascript:alert(1)' }, { ...link, kind: 'other' }, { ...link, date: '2026-13-40' }, { ...link, extra: 1 }]) {
        expect((await call('sk-demo-writer', '/api/v1/pages', bad)).status).toBe(400);
      }
      expect((await call('sk-demo-writer', '/api/v1/screen-time/days', upload)).status).toBe(403);
      expect(await (await call('sk-demo-writer', '/api/v1/pages', { ...link, url: null })).json()).toEqual({ ...link, url: null });
      expect((await (await call('sk-demo-test', `/api/v1/screen-time/report?date=${input.date}`)).json()).page).toBeNull();

      expect((await (await call('sk-demo-other', `/api/v1/screen-time/report?date=${input.date}`)).json()).report.total).toBe(0);
      expect((await call('sk-demo-test', '/api/v1/screen-time/report?date=bad')).status).toBe(400);
      // btd writes no prose any more: the writer routes are gone.
      for (const path of ['/api/v1/screen-time/report/rewrite', '/api/v1/screen-time/report/backfill', '/api/v1/settings/ai-key']) {
        expect((await call('sk-demo-test', path, { date: input.date })).status).toBe(404);
      }
      const settings = await (await call('sk-demo-test', '/api/v1/screen-time/settings')).json();
      for (const key of ['reportsAvailable', 'aiModel', 'aiSpentCents']) expect(settings).not.toHaveProperty(key);
    } finally { store.close(); }
  });
});
