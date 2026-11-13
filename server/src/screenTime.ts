import { z } from 'zod';
import { SUMMARY_VERSION, summarizeScreenTimeDay, mergeScreenTimeSummaries, screenTimeBlocks, dayInsights, totalsBy, type ScreenTimeSpan, type ScreenTimeDaySummary } from '@btd/shared/screen-time';
import { TaskDatabase } from './store';
import { HttpError } from './contract';

/**
 * Host and path only. A scheme, credentials, query or fragment never reach storage,
 * and `git@host:org/repo.git` becomes `host/org/repo`.
 */
export function location(value: string): string {
  let s = value.trim().replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').replace(/[?#].*$/, '');
  s = s.replace(/^[^@/]*@/, '');
  const colon = s.indexOf(':'), slash = s.indexOf('/');
  if (colon > 0 && (slash < 0 || colon < slash) && !/^\d/.test(s.slice(colon + 1))) s = s.slice(0, colon) + '/' + s.slice(colon + 1);
  return s.replace(/\.git\/?$/, '').replace(/\/+$/, '');
}
const place = z.string().max(2000).transform(location).nullish();
/**
 * A whole page address, query and fragment included, as the owner chose to record it.
 * Only http, https and file addresses are kept, and credentials in the address never are.
 */
export function address(value: string): string | null {
  let url: URL;
  try { url = new URL(value.trim()); } catch { return null; }
  if (!['http:', 'https:', 'file:'].includes(url.protocol)) return null;
  url.username = ''; url.password = '';
  return url.toString().slice(0, 4000);
}
const whole = z.string().max(8000).transform(address).nullish();
/** One line, no control characters. */
const control = z.string().max(2000).transform((s) => s.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 300) || null).nullish();
const span = z.object({ start: z.number().finite(), end: z.number().finite(), bundleId: z.string().min(1).max(500), appName: z.string().max(500), title: z.string().max(4000).nullish(), path: z.string().max(4000).nullish(), domain: z.string().max(500).nullish(),
  page: place, repo: place, url: whole, element: control });
const key = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const screenDayInput = z.object({ deviceId: z.string().min(1).max(200), deviceName: z.string().min(1).max(200), trackerVersion: z.string().max(100), date: key,
  timeZone: z.string().max(100), dayStart: z.number().int(), dayEnd: z.number().int(), spans: z.array(span).max(50000),
  /** Stretches with no input, kept apart so summaries never count them (docs/PROJECTS.md). */
  idle: z.array(span).max(50000).optional() });
const settingsSchema = z.object({ idleMinutes: z.number().int().min(1).max(60).optional(), recordTitles: z.boolean().optional(), recordWebsites: z.boolean().optional(), excludedApps: z.array(z.string().max(500)).max(100).optional(), dailyGoalMinutes: z.number().int().min(1).max(1440).nullable().optional(), focusGoalMinutes: z.number().int().min(1).max(1440).nullable().optional(), syncIntervalMinutes: z.number().int().min(1).max(60).optional(),
  aiReports: z.boolean().optional(), aiMonthlyCapCents: z.number().int().min(0).max(10000).optional(),
  // Read by the Mac recorder. `recording` stays null until set, so a recorder keeps its own earlier choice.
  recording: z.boolean().nullable().optional(), recordPagePaths: z.boolean().optional(), recordObsidianNotes: z.boolean().optional(),
  findOpenDocuments: z.boolean().optional(), matchGitRepos: z.boolean().optional(), recordFullURLs: z.boolean().optional(),
  recordFocusedElement: z.boolean().optional() }).strict();
/** Unix seconds of a local day's first and next day's first second in an IANA zone. */
export function dayBounds(date: string, timeZone: string): { dayStart: number; dayEnd: number } {
  key.parse(date);
  let formatter: Intl.DateTimeFormat;
  try { formatter = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }); }
  catch { throw new HttpError(400, 'Invalid time zone'); }
  const localKey = (seconds: number) => {
    const parts = formatter.formatToParts(new Date(seconds * 1000));
    return `${parts.find((p) => p.type === 'year')?.value}-${parts.find((p) => p.type === 'month')?.value}-${parts.find((p) => p.type === 'day')?.value}`;
  };
  const boundary = (day: string) => {
    const utc = Date.parse(day + 'T00:00:00Z') / 1000;
    if (!Number.isFinite(utc)) throw new HttpError(400, 'Invalid day boundaries');
    let low = utc - 36 * 3600, high = utc + 36 * 3600;
    while (high - low > 1) {
      const middle = Math.floor((low + high) / 2);
      if (localKey(middle) < day) low = middle; else high = middle;
    }
    return high;
  };
  const next = new Date(Date.parse(date + 'T00:00:00Z') + 86400000).toISOString().slice(0, 10);
  return { dayStart: boundary(date), dayEnd: boundary(next) };
}
/**
 * Earlier builds saved a fixed `aiReports: false` and `reportsAvailable` with
 * every settings change. Only a row that also carries the cap holds the
 * owner's own AI choice.
 */
function stored(value: string | undefined): Record<string, unknown> {
  if (!value) return {};
  const { reportsAvailable: _available, ...row } = JSON.parse(value) as Record<string, unknown>;
  if (!('aiMonthlyCapCents' in row)) delete row.aiReports;
  return row;
}
export class ScreenTimeDatabase {
  constructor(readonly store: TaskDatabase) {
    store.db.exec(`CREATE TABLE IF NOT EXISTS screenDevices(id INTEGER PRIMARY KEY AUTOINCREMENT,account INTEGER NOT NULL,device TEXT NOT NULL,name TEXT NOT NULL,version TEXT NOT NULL,lastUpload TEXT,connected INTEGER NOT NULL DEFAULT 1,UNIQUE(account,device));
      CREATE TABLE IF NOT EXISTS screenDays(account INTEGER NOT NULL,device TEXT NOT NULL,date TEXT NOT NULL,payload TEXT NOT NULL,PRIMARY KEY(account,device,date));
      CREATE TABLE IF NOT EXISTS screenIcons(account INTEGER NOT NULL,bundle TEXT NOT NULL,png BLOB NOT NULL,PRIMARY KEY(account,bundle));
      CREATE TABLE IF NOT EXISTS screenReports(account INTEGER NOT NULL,date TEXT NOT NULL,payload TEXT NOT NULL,PRIMARY KEY(account,date));`);
  }
  devices(account: number) {
    return (this.store.db.query('SELECT * FROM screenDevices WHERE account=?').all(account) as any[]).map((d) => ({ id: d.id, deviceId: d.device, name: d.name, trackerVersion: d.version, lastUploadAt: d.lastUpload, connected: !!d.connected }));
  }
  upload(account: number, value: unknown) {
    const data = screenDayInput.parse(value);
    if (data.dayEnd - data.dayStart < 20 * 3600 || data.dayEnd - data.dayStart > 28 * 3600) throw new HttpError(400, 'Invalid day boundaries');
    const bounds = dayBounds(data.date, data.timeZone);
    if (data.dayStart >= bounds.dayEnd || data.dayEnd <= bounds.dayStart) throw new HttpError(400, 'Day boundary does not match date');
    if (data.dayStart !== bounds.dayStart || data.dayEnd !== bounds.dayEnd) throw new HttpError(400, 'Invalid day boundaries');
    const spans = data.spans.filter((s) => s.end > s.start).sort((a, b) => a.start - b.start);
    const idle = (data.idle ?? []).filter((s) => s.end > s.start).sort((a, b) => a.start - b.start);
    // Active and idle stretches together must not overlap: each second is one or the other.
    const all = [...spans, ...idle].sort((a, b) => a.start - b.start);
    for (let i = 0; i < all.length; i++) {
      const s = all[i]!;
      if (s.start < data.dayStart || s.end > data.dayEnd || i > 0 && all[i - 1]!.end > s.start) throw new HttpError(400, 'Spans overlap or fall outside this day');
    }
    const summary = { ...summarizeScreenTimeDay(spans, data.dayStart), windows: totalsBy(spans,(s) => s.title ?? s.appName,(s) => s.title ?? s.appName) };
    this.store.db.transaction(() => {
      this.store.db.query('INSERT INTO screenDevices(account,device,name,version,lastUpload,connected) VALUES (?,?,?,?,?,1) ON CONFLICT(account,device) DO UPDATE SET name=excluded.name,version=excluded.version,lastUpload=excluded.lastUpload,connected=1').run(account, data.deviceId, data.deviceName, data.trackerVersion, this.store.now().toISOString());
      this.store.db.query('INSERT INTO screenDays VALUES (?,?,?,?) ON CONFLICT(account,device,date) DO UPDATE SET payload=excluded.payload').run(account, data.deviceId, data.date, JSON.stringify({ ...data, spans, idle, summary }));
    })();
    return { date: data.date, totalSeconds: summary.total, spanCount: spans.length, syncIntervalMinutes: this.settings(account).syncIntervalMinutes };
  }
  private rows(account: number, from: string, to: string) {
    key.parse(from); key.parse(to);
    return (this.store.db.query('SELECT payload FROM screenDays WHERE account=? AND date>=? AND date<=? ORDER BY date').all(account, from, to) as { payload: string }[]).map((r) => {
      const row = JSON.parse(r.payload) as { date: string; dayStart: number; dayEnd: number; timeZone: string; summary: ScreenTimeDaySummary; spans: ScreenTimeSpan[]; idle?: ScreenTimeSpan[] };
      if ((row.summary?.version ?? 0) < SUMMARY_VERSION) {
        row.summary = summarizeScreenTimeDay(row.spans, row.dayStart);
        // Replace only the derived summary of the exact row we read. A newer
        // concurrent upload must never be overwritten by a cache refresh.
        this.store.db.query('UPDATE screenDays SET payload=? WHERE account=? AND date=? AND payload=?')
          .run(JSON.stringify(row), account, row.date, r.payload);
      }
      return row;
    });
  }
  /**
   * Every device's activity by start, then its idle stretches by start and marked `idle`;
   * null when nothing was uploaded. The order matches `ScreenDay.attributableSpans` in
   * BtdKit, so a piece's span index means the same span on the server and the Mac.
   */
  spans(account: number, date: string): { dayStart: number; dayEnd: number; timeZone: string; spans: ScreenTimeSpan[] } | null {
    const rows = this.rows(account, date, date);
    if (!rows.length) return null;
    const active = rows.flatMap((r) => r.spans).sort((a, b) => a.start - b.start);
    const idle = rows.flatMap((r) => r.idle ?? []).sort((a, b) => a.start - b.start).map((s) => ({ ...s, idle: true }));
    return { dayStart: rows[0]!.dayStart, dayEnd: rows[0]!.dayEnd, timeZone: rows[0]!.timeZone, spans: [...active, ...idle] };
  }
  day(account: number, date: string) {
    const rows = this.rows(account, date, date);
    if (!rows.length) return { date, dayStart: null, dayEnd: null, timeZone: null, summary: null, spans: [], idle: [], blocks: [], insights: [], devices: this.devices(account) };
    const summary = { ...mergeScreenTimeSummaries(rows.map((r) => r.summary)), windows: totalsBy(rows.flatMap((r) => r.spans),(s) => s.title ?? s.appName,(s) => s.title ?? s.appName) };
    const spans = rows.flatMap((r) => r.spans).sort((a, b) => a.start - b.start);
    const idle = rows.flatMap((r) => r.idle ?? []).sort((a, b) => a.start - b.start);
    return { date, dayStart: rows[0].dayStart, dayEnd: rows[0].dayEnd, timeZone: rows[0].timeZone, summary, spans, idle, blocks: screenTimeBlocks(spans), insights: dayInsights({ date, summary }, [], { dayStart: () => rows[0].dayStart }), devices: this.devices(account) };
  }
  overview(account: number, from: string, to: string) {
    const rows = this.rows(account, from, to), grouped = new Map<string, typeof rows>();
    for (const row of rows) grouped.set(row.date, [...(grouped.get(row.date) ?? []), row]);
    return { days: [...grouped].map(([date, values]) => ({ date, dayStart: values[0].dayStart, timeZone: values[0].timeZone, summary: { ...mergeScreenTimeSummaries(values.map((r) => r.summary)), windows: totalsBy(values.flatMap((r) => r.spans),(s) => s.title ?? s.appName,(s) => s.title ?? s.appName) } })), devices: this.devices(account) };
  }
  reports(account: number, from: string, to: string) {
    key.parse(from); key.parse(to);
    return (this.store.db.query('SELECT payload FROM screenReports WHERE account=? AND date>=? AND date<=? ORDER BY date').all(account, from, to) as { payload: string }[]).map((row) => JSON.parse(row.payload));
  }
  settings(account: number) {
    const row = this.store.db.query('SELECT value FROM settings WHERE account=? AND key=?').get(account, 'screen-time') as { value: string } | null;
    return { syncIntervalMinutes: 5, idleMinutes: 15, recordTitles: false, recordWebsites: false, excludedApps: [] as string[], dailyGoalMinutes: null, focusGoalMinutes: null,
      // Daily AI reports default on at a $2 monthly cap; they run only where the server has an API key.
      aiReports: true, aiMonthlyCapCents: 200,
      recording: null, recordPagePaths: false, recordObsidianNotes: false, findOpenDocuments: false, matchGitRepos: false, recordFullURLs: true, recordFocusedElement: true,
      ...stored(row?.value) } as { syncIntervalMinutes: number; idleMinutes: number; recordTitles: boolean; recordWebsites: boolean; excludedApps: string[]; dailyGoalMinutes: number | null; focusGoalMinutes: number | null; aiReports: boolean; aiMonthlyCapCents: number;
        recording: boolean | null; recordPagePaths: boolean; recordObsidianNotes: boolean; findOpenDocuments: boolean; matchGitRepos: boolean; recordFullURLs: boolean; recordFocusedElement: boolean };
  }
  updateSettings(account: number, value: unknown) {
    const { reportsAvailable: _r, aiModel: _m, aiSpentCents: _s, ...current } = this.settings(account) as Record<string, unknown>;
    const next = { ...current, ...settingsSchema.parse(value) };
    this.store.db.query('INSERT INTO settings VALUES (?,?,?) ON CONFLICT(account,key) DO UPDATE SET value=excluded.value').run(account, 'screen-time', JSON.stringify(next)); return next;
  }
  knownIcons(account: number) { return (this.store.db.query('SELECT bundle FROM screenIcons WHERE account=?').all(account) as { bundle: string }[]).map((r) => r.bundle); }
  icon(account: number, bundle: string) { return (this.store.db.query('SELECT png FROM screenIcons WHERE account=? AND bundle=?').get(account, bundle) as { png: Uint8Array } | null)?.png; }
  putIcons(account: number, value: unknown) {
    const entries = z.record(z.string().max(500), z.string().max(400000)).parse(value);
    if (Object.keys(entries).length > 100) throw new HttpError(400, 'Too many icons');
    this.store.db.transaction(() => {
      for (const [bundle, base64] of Object.entries(entries)) {
        const bytes = Buffer.from(base64, 'base64');
        if (bytes.length > 256 * 1024 || bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') throw new HttpError(400, 'Expected a PNG icon');
        this.store.db.query('INSERT INTO screenIcons VALUES (?,?,?) ON CONFLICT(account,bundle) DO UPDATE SET png=excluded.png').run(account, bundle, bytes);
      }
    })();
    return { ok: true };
  }
}
