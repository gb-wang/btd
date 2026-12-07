import { attachCurve, screenDayReport, type ReportPeriod, type ScreenDayReport } from '@btd/shared/screen-report';
import type { ScreenTimeDatabase } from './screenTime';

/**
 * Day reports. Every client reads the same computed report from here: the score, periods,
 * badges and notes come from the recorded day and nothing else. btd no longer writes prose
 * itself (ADR 0006). Days written before the handoff keep their stored words, and imported bkemo
 * reports keep their own words, score and badges.
 */

/** The prose an earlier AI report stored for a day. */
type ReportFields = { title: string; emoji: string; summary: string; periods: { title: string; summary: string }[]
  highlights: string[]; suggestions: string[]; badges: { id: string; line: string }[] };
type Stored = { date: string; status: string; score?: number; report?: Record<string, any>; model?: string; costUsd?: number; attempts?: number;
  error?: string | null; inputHash?: string; sourceTotal?: number; createdAt?: string; updatedAt?: string; previous?: unknown };
type Day = ReturnType<ScreenTimeDatabase['day']>;

export class ScreenReports {
  /** Work items completed between two Unix seconds; the application wires this to the work item store. */
  tasksDone: (account: number, from: number, to: number) => number = () => 0;
  /** Project minutes for a day, set by the app once projects exist; the report and its facts include them. */
  projectTotals: (account: number, date: string) => { project: string; minutes: number; tasks: { title: string; minutes: number }[] }[] = () => [];
  constructor(readonly screen: ScreenTimeDatabase) {}
  private get db() { return this.screen.store.db; }
  private now() { return this.screen.store.now(); }

  private stored(account: number, date: string): Stored | null {
    const row = this.db.query('SELECT payload FROM screenReports WHERE account=? AND date=?').get(account, date) as { payload: string } | null;
    return row ? JSON.parse(row.payload) : null;
  }
  private save(account: number, value: Stored) {
    this.db.query('INSERT INTO screenReports(account,date,payload) VALUES (?,?,?) ON CONFLICT(account,date) DO UPDATE SET payload=excluded.payload')
      .run(account, value.date, JSON.stringify(value));
  }

  /**
   * Keeps each finished day's score, which the calendar reads per day. A day from the last
   * four whose recorded day has ended gets a `computed` row; days with a stored report are
   * left alone.
   */
  tick(account: number) {
    const now = this.now().getTime() / 1000;
    const from = new Date((now - 4 * 86400) * 1000).toISOString().slice(0, 10), to = new Date(now * 1000).toISOString().slice(0, 10);
    const days = this.db.query("SELECT date, MAX(json_extract(payload, '$.dayEnd')) dayEnd FROM screenDays WHERE account=? AND date>=? AND date<=? GROUP BY date ORDER BY date")
      .all(account, from, to) as { date: string; dayEnd: number }[];
    const kept: string[] = [];
    for (const { date, dayEnd } of days) {
      const stored = this.stored(account, date);
      if (now < dayEnd || (stored && stored.status !== 'computed')) continue;
      const report = this.computed(account, date);
      // A late upload from another Mac changes the day; the kept score follows it.
      if (stored && stored.sourceTotal === report.total && stored.score === report.score) continue;
      const at = this.now().toISOString();
      this.save(account, { date, status: 'computed', score: report.score, sourceTotal: report.total, createdAt: stored?.createdAt ?? at, updatedAt: at });
      kept.push(date);
    }
    return kept;
  }

  /** The computed report for a day, before any stored prose. */
  computed(account: number, date: string, day: Day = this.screen.day(account, date)): ScreenDayReport {
    const start = day.dayStart ?? Date.parse(date + 'T00:00:00Z') / 1000;
    const from = new Date((start - 14 * 86400) * 1000).toISOString().slice(0, 10);
    const yesterday = new Date((start - 43200) * 1000).toISOString().slice(0, 10);
    const history = from <= yesterday ? this.screen.overview(account, from, yesterday).days.filter((d) => d.date < date).map((d) => d.summary.total) : [];
    const end = day.dayEnd ?? start + 86400;
    const tasksDone = this.tasksDone(account, start, end);
    return screenDayReport({ date, timeZone: day.timeZone, dayStart: day.dayStart, dayEnd: day.dayEnd, spans: day.spans, history, tasksDone });
  }

  /** The report every client shows: computed, with prose stored before the handoff on top. */
  report(account: number, date: string) {
    const day = this.screen.day(account, date);
    const report = this.computed(account, date, day);
    const stored = this.stored(account, date);
    const ready = stored?.status === 'ready' && !!stored.report;
    if (ready) {
      if (stored!.report!.format === 'btd-ai') applyAi(report, stored!.report!);
      else applyLegacy(report, stored!);
    }
    // `status` and `error` stay for clients built before the handoff: 'off' hides their Rewrite button.
    return { report, status: ready ? 'ready' : 'off', error: null, projects: this.projectTotals(account, date),
      // Published report pages ended with ADR 0006; null keeps older clients' shape.
      page: null };
  }
}

function applyAi(report: ScreenDayReport, stored: Record<string, any>) {
  const fields = stored as ReportFields & { model: string; generatedAt: string };
  report.headline = fields.title;
  if (fields.emoji) report.emoji = fields.emoji;
  report.summary = fields.summary;
  if (fields.periods.length === report.periods.length) {
    report.periods.forEach((p, i) => { p.title = fields.periods[i].title; p.summary = fields.periods[i].summary; });
  }
  report.wentWell = fields.highlights;
  report.tomorrow = fields.suggestions;
  for (const badge of report.badges) {
    const written = fields.badges.find((b) => b.id === badge.id);
    if (written) badge.detail = written.line;
  }
  report.writtenBy = fields.model;
  report.writtenAt = fields.generatedAt;
}

/** Imported bkemo reports: their own score, periods, notes and badges. */
function applyLegacy(report: ScreenDayReport, stored: Stored) {
  const r = stored.report!;
  const text = (v: unknown, fallback: string) => typeof v === 'string' && v.trim() ? v : fallback;
  const list = (v: unknown, fallback: string[]) => Array.isArray(v) && v.every((x) => typeof x === 'string') ? v.slice(0, 3) as string[] : fallback;
  report.headline = text(r.title, report.headline);
  report.emoji = text(r.emoji, report.emoji);
  report.summary = text(r.summary, report.summary);
  if (typeof r.mood === 'string' && r.mood.trim()) report.persona = { emoji: '', title: r.mood };
  if (typeof (r.score ?? stored.score) === 'number') report.score = r.score ?? stored.score;
  report.wentWell = list(r.highlights, report.wentWell);
  report.tomorrow = list(r.suggestions, report.tomorrow);
  if (Array.isArray(r.periods) && r.periods.length) {
    const periods: ReportPeriod[] = r.periods.filter((p: any) => typeof p?.start === 'number' && typeof p?.end === 'number').map((p: any) => {
      const categories = Object.entries((p.categories ?? {}) as Record<string, number>).sort((a, b) => b[1] - a[1]);
      return { start: p.start, end: p.end, activeSeconds: Number(p.activeSeconds ?? p.end - p.start), category: categories[0]?.[0] ?? 'other',
        emoji: text(p.emoji, '✨'), title: text(p.label, 'Period'), summary: text(p.verdict, ''), score: Number(p.score ?? 0), best: false };
    });
    if (periods.length > 1) {
      const weight = (p: ReportPeriod) => p.score * Math.min(1, p.activeSeconds / 3600);
      periods.reduce((best, p) => weight(p) > weight(best) ? p : best, periods[0]).best = true;
    }
    report.periods = periods;
    attachCurve(report.curve, periods);
  }
  if (Array.isArray(r.badges)) {
    report.badges = r.badges.filter((b: any) => typeof b?.name === 'string').map((b: any, i: number) => ({
      id: `imported-${i}`, emoji: text(b.emoji, '🏅'), title: b.name, rule: text(b.reason, ''), detail: text(b.reason, '') }));
    report.locked = [];
  }
  report.writtenBy = text(r.model ?? stored.model, 'an earlier AI report');
  report.writtenAt = typeof r.generatedAt === 'string' ? r.generatedAt : stored.createdAt ?? null;
}
