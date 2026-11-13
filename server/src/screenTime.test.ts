import { test, expect } from 'bun:test';
import { TaskDatabase } from './store';
import { address, ScreenTimeDatabase, location } from './screenTime';
import { SUMMARY_VERSION, summarizeScreenTimeDay } from '../../shared/lib/screenTime';
const start = Date.parse('2026-10-27T00:00:00Z') / 1000;
const data = () => ({ deviceId: 'synthetic-mac', deviceName: 'Synthetic Mac', trackerVersion: 'test', date: '2026-10-27', timeZone: 'UTC', dayStart: start, dayEnd: start + 86400,
  spans: [{ start: start + 3600, end: start + 5400, bundleId: 'com.apple.dt.Xcode', appName: 'Xcode', title: 'Synthetic.swift' },
    { start: start + 5400, end: start + 7200, bundleId: 'com.apple.Safari', appName: 'Safari', domain: 'github.com' }] });
test('historical day and overview reads refresh old classifications without changing source spans or other accounts', () => {
  for (const route of ['day', 'overview']) {
    const db = new TaskDatabase(), screen = new ScreenTimeDatabase(db);
    try {
      const input = { ...data(), spans: [{ start: start + 3600, end: start + 7200, bundleId: 'com.apple.finder', appName: 'Synthetic Finder' }] };
      const summary = summarizeScreenTimeDay(input.spans, start);
      summary.version = SUMMARY_VERSION - 1; summary.categories = { other: 3600 };
      summary.hourly[1] = { other: 3600 }; summary.apps[0].category = 'other';
      const stale = JSON.stringify({ ...input, summary });
      for (const account of [1, 2]) db.db.query('INSERT INTO screenDays VALUES (?,?,?,?)').run(account, input.deviceId, input.date, stale);
      const refreshed = route === 'day' ? screen.day(1, input.date).summary : screen.overview(1, input.date, input.date).days[0].summary;
      expect(refreshed?.categories).toEqual({ utilities: 3600 });
      expect(refreshed?.version).toBe(SUMMARY_VERSION);
      const stored = db.db.query('SELECT payload FROM screenDays WHERE account=1').get() as { payload: string };
      expect(JSON.parse(stored.payload).spans).toEqual(input.spans);
      expect(JSON.parse(stored.payload).summary.version).toBe(SUMMARY_VERSION);
      expect((db.db.query('SELECT payload FROM screenDays WHERE account=2').get() as { payload: string }).payload).toBe(stale);
    } finally { db.close(); }
  }
});

test('screen time whole day replacement is idempotent, classified and isolated', () => {
  const db = new TaskDatabase(), screen = new ScreenTimeDatabase(db);
  try {
    screen.upload(1, data()); screen.upload(1, data());
    const day = screen.day(1,'2026-10-27');
    expect(day.summary?.total).toBe(3600); expect(day.summary?.categories.code).toBe(3600);
    expect(day.blocks).toHaveLength(1); expect(day.blocks[0].activeSeconds).toBe(3600);
    expect(screen.devices(1)).toHaveLength(1); expect(screen.devices(2)).toHaveLength(0);
    expect(screen.day(2,'2026-10-27').summary).toBeNull();
    expect(screen.overview(1,'2026-10-01','2026-10-31').days).toHaveLength(1);
  } finally { db.close(); }
});
test('screen time rejects overlap, invalid timezone and wrong day', () => {
  const db = new TaskDatabase(), screen = new ScreenTimeDatabase(db);
  try {
    const overlap = data(); overlap.spans[1].start -= 1;
    expect(() => screen.upload(1,overlap)).toThrow('overlap');
    expect(() => screen.upload(1,{ ...data(), timeZone: 'Invalid/Zone' })).toThrow('time zone');
    expect(() => screen.upload(1,{ ...data(), date: '2026-10-26' })).toThrow('match date');
    expect(screen.devices(1)).toEqual([]);
  } finally { db.close(); }
});
test('screen uploads require actual local day boundaries and preserve a valid previous day on rejection', () => {
  const db = new TaskDatabase(), screen = new ScreenTimeDatabase(db);
  try {
    screen.upload(1, data());
    const noon = { ...data(), dayStart: start + 43200, dayEnd: start + 129600,
      spans: [{ start: start + 90000, end: start + 90060, bundleId: 'synthetic.app', appName: 'Synthetic' }] };
    expect(() => screen.upload(1, noon)).toThrow('boundaries');
    expect(screen.day(1, '2026-10-27').summary?.total).toBe(3600);
    for (const [date, from, to] of [
      ['2026-03-08', '2026-03-08T08:00:00Z', '2026-03-09T07:00:00Z'],
      ['2026-11-01', '2026-11-01T07:00:00Z', '2026-11-02T08:00:00Z'],
    ]) {
      const dayStart = Date.parse(from) / 1000, dayEnd = Date.parse(to) / 1000;
      const input = { ...data(), date, timeZone: 'America/Los_Angeles', dayStart, dayEnd, spans: [] };
      expect(screen.upload(1, input).spanCount).toBe(0);
      expect(() => screen.upload(1, { ...input, dayEnd: dayStart + 86400 })).toThrow('boundaries');
    }
  } finally { db.close(); }
});
test('screen time settings and icons remain account scoped', () => {
  const db = new TaskDatabase(), screen = new ScreenTimeDatabase(db);
  try {
    screen.updateSettings(1,{ idleMinutes: 10, recordTitles: true });
    expect(screen.settings(1).idleMinutes).toBe(10); expect(screen.settings(2).recordTitles).toBe(false);
    expect(() => screen.putIcons(1,{ test: Buffer.from('not a PNG').toString('base64') })).toThrow('PNG');
    expect(screen.settings(1)).toMatchObject({ aiReports: true, aiMonthlyCapCents: 200 });
    // A row saved by an earlier build carries a fixed aiReports: false, not the owner's choice.
    db.db.query('UPDATE settings SET value=? WHERE account=1').run(JSON.stringify({ idleMinutes: 10, aiReports: false, reportsAvailable: false }));
    expect(screen.settings(1)).toMatchObject({ idleMinutes: 10, aiReports: true });
    expect(screen.updateSettings(1, { aiReports: false })).toMatchObject({ aiReports: false, aiMonthlyCapCents: 200 });
    expect(screen.settings(1)).not.toHaveProperty('reportsAvailable');
  } finally { db.close(); }
});

test('whole addresses keep their query but never credentials; a focused control is one clean line', () => {
  const db = new TaskDatabase(), screen = new ScreenTimeDatabase(db);
  try {
    expect(address('https://user:hunter2@github.com/jhu-ip/hw3/issues?q=is%3Aopen&page=2#top')).toBe('https://github.com/jhu-ip/hw3/issues?q=is%3Aopen&page=2#top');
    expect(address('file:///Users/synthetic/notes.html')).toBe('file:///Users/synthetic/notes.html');
    for (const refused of ['javascript:alert(1)', 'chrome://settings', 'data:text/html,x', 'not a url', '']) expect(address(refused)).toBeNull();
    screen.upload(1, { ...data(), spans: [
      { start: start + 3600, end: start + 5400, bundleId: 'com.apple.Safari', appName: 'Safari', domain: 'github.com', page: 'github.com/jhu-ip/hw3/issues',
        url: 'https://owner:hunter2@github.com/jhu-ip/hw3/issues?q=is%3Aopen#top', element: 'text field:\tSearch\nissues' },
      { start: start + 5400, end: start + 7200, bundleId: 'com.apple.Safari', appName: 'Safari', url: 'about:blank', element: '  \n ' },
      { start: start + 7200, end: start + 9000, bundleId: 'com.apple.Terminal', appName: 'Terminal' }] });
    const spans = screen.day(1, '2026-10-27').spans as any[];
    expect(spans.map((s) => [s.url ?? null, s.element ?? null])).toEqual([
      ['https://github.com/jhu-ip/hw3/issues?q=is%3Aopen#top', 'text field: Search issues'], [null, null], [null, null]]);
    expect(JSON.stringify(db.db.query('SELECT payload FROM screenDays').get())).not.toContain('hunter2');
    // Attribution and summaries are unchanged by the extra detail.
    expect(screen.day(1, '2026-10-27').summary?.total).toBe(5400);
    expect(() => screen.upload(1, { ...data(), spans: [{ start: start + 60, end: start + 120, bundleId: 'x', appName: 'X', url: 'h'.repeat(8001) }] })).toThrow();
  } finally { db.close(); }
});

test('recorder signals: pages and repos keep only host and path, idle stretches never enter summaries', () => {
  const db = new TaskDatabase(), screen = new ScreenTimeDatabase(db);
  try {
    expect(location('https://user:secret@github.com/JHU-IP/hw3.git?tab=1#x')).toBe('github.com/JHU-IP/hw3');
    expect(location('git@github.com:jhu-ip/hw3.git')).toBe('github.com/jhu-ip/hw3');
    expect(location('localhost:8080/app?token=1')).toBe('localhost:8080/app');
    expect(location('webwork.jhu.edu/calc3/hw/')).toBe('webwork.jhu.edu/calc3/hw');
    const input = { ...data(),
      spans: [{ start: start + 3600, end: start + 5400, bundleId: 'com.apple.Safari', appName: 'Safari', domain: 'webwork.jhu.edu', page: 'https://webwork.jhu.edu/calc3/hw?key=secret#top' },
        { start: start + 5400, end: start + 7200, bundleId: 'com.apple.Terminal', appName: 'Terminal', repo: 'git@github.com:jhu-ip/hw3.git' }],
      idle: [{ start: start + 7200, end: start + 9000, bundleId: 'com.apple.Preview', appName: 'Preview', title: 'Problem Set 7.pdf' }] };
    screen.upload(1, input);
    const day = screen.day(1, '2026-10-27');
    expect(day.summary?.total).toBe(3600);
    expect(day.spans.map((s: any) => [s.page, s.repo])).toEqual([['webwork.jhu.edu/calc3/hw', undefined], [undefined, 'github.com/jhu-ip/hw3']]);
    expect(day.idle).toHaveLength(1);
    expect(JSON.stringify(db.db.query('SELECT payload FROM screenDays').get())).not.toContain('secret');
    // Attribution reads activity first, then idle stretches marked idle.
    expect(screen.spans(1, '2026-10-27')!.spans.map((s) => [s.bundleId, s.idle ?? false])).toEqual([['com.apple.Safari', false], ['com.apple.Terminal', false], ['com.apple.Preview', true]]);
    expect(() => screen.upload(1, { ...input, idle: [{ start: start + 7000, end: start + 8000, bundleId: 'x', appName: 'X' }] })).toThrow('overlap');
    expect(() => screen.upload(1, { ...input, idle: [{ start: start - 10, end: start + 10, bundleId: 'x', appName: 'X' }] })).toThrow('outside');
    // An upload without idle stretches (every recorder today) is unchanged.
    expect(screen.upload(1, data()).totalSeconds).toBe(3600);
    expect(screen.day(1, '2026-10-27').idle).toEqual([]);
  } finally { db.close(); }
});
