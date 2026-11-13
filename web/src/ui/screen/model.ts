/**
 * Screen time without React: the days a period covers, one summary for a range, and
 * where each stretch of the day sits on a timeline. Pure; model.test.ts checks it.
 */
import { categorizeSpan, cleanWindowTitle, mergeScreenTimeSummaries, SCREEN_TIME_CATEGORIES, type ScreenTimeBlock, type ScreenTimeCategoryId, type ScreenTimeDaySummary, type ScreenTimeInsight, type ScreenTimeSpan, type ScreenTimeTotal } from '@btd/shared/screen-time';
import type { AttributedPiece } from '@btd/shared/projects';
import { addDays, startOfWeek } from '../calendar/model';

export type Period = 'day' | 'week' | 'month';
export type Summary = ScreenTimeDaySummary & { windows?: ScreenTimeTotal[] };
export type ScreenDay = { date: string; dayStart: number | null; dayEnd: number | null; timeZone: string | null; summary: Summary | null;
  blocks: ScreenTimeBlock[]; insights: ScreenTimeInsight[] };
export type ScreenOverviewDay = { date: string; dayStart: number; timeZone: string; summary: Summary };

/** The first and last day of the period holding `anchor`. */
export function periodRange(period: Period, anchor: string, firstDay: number): { from: string; to: string } {
  if (period === 'day') return { from: anchor, to: anchor };
  if (period === 'week') { const from = startOfWeek(anchor, firstDay); return { from, to: addDays(from, 6) }; }
  const from = anchor.slice(0, 7) + '-01';
  const [y, m] = from.split('-').map(Number) as [number, number];
  return { from, to: new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10) };
}
export function shift(period: Period, anchor: string, direction: 1 | -1): string {
  if (period === 'day') return addDays(anchor, direction);
  if (period === 'week') return addDays(anchor, 7 * direction);
  const [y, m] = anchor.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, m - 1 + direction, 1)).toISOString().slice(0, 10);
}
export function daysOf(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

/** One summary for every recorded day in a range, with windows merged the same way as apps. */
export function mergeDays(days: ScreenOverviewDay[]): Summary | null {
  if (!days.length) return null;
  const merged: Summary = mergeScreenTimeSummaries(days.map((d) => d.summary));
  const windows = new Map<string, ScreenTimeTotal>();
  for (const day of days) for (const w of day.summary.windows ?? []) {
    const known = windows.get(w.key);
    windows.set(w.key, known ? { ...known, seconds: known.seconds + w.seconds } : { ...w });
  }
  return { ...merged, windows: [...windows.values()].sort((a, b) => b.seconds - a.seconds || a.key.localeCompare(b.key)).slice(0, 24) };
}

/** Categories with time, in the shared display order. */
export function categoryParts(categories: Partial<Record<ScreenTimeCategoryId, number>>): { id: ScreenTimeCategoryId; label: string; seconds: number }[] {
  return SCREEN_TIME_CATEGORIES.map((c) => ({ id: c.id, label: c.label, seconds: categories[c.id] ?? 0 })).filter((c) => c.seconds > 0);
}

export type Segment = { start: number; end: number; key: string; label: string };
/**
 * The visible window of a day's timeline: from the hour before the first activity to the
 * hour after the last, at least eight hours, never outside the day.
 */
export function timelineWindow(dayStart: number, dayEnd: number, first: number | null, last: number | null): { start: number; end: number } {
  if (first === null || last === null) return { start: dayStart + 8 * 3600, end: dayStart + 18 * 3600 };
  let start = dayStart + Math.floor((first - dayStart) / 3600) * 3600;
  let end = dayStart + Math.ceil((last - dayStart) / 3600) * 3600;
  if (end - start < 8 * 3600) end = Math.min(dayEnd, start + 8 * 3600);
  if (end - start < 8 * 3600) start = Math.max(dayStart, end - 8 * 3600);
  return { start, end };
}

/** Project pieces as timeline segments: neighbouring pieces of one project closer than a minute join. */
export function projectSegments(pieces: AttributedPiece[]): Segment[] {
  const out: Segment[] = [];
  for (const piece of [...pieces].sort((a, b) => a.start - b.start)) {
    const key = piece.project ?? '';
    const last = out.at(-1);
    if (last && last.key === key && piece.start - last.end < 60) last.end = Math.max(last.end, piece.end);
    else out.push({ start: piece.start, end: piece.end, key, label: piece.project ? '#' + piece.project : 'Unassigned' });
  }
  return out;
}

/** Left and width, in percent of the window. */
export const place = (segment: { start: number; end: number }, window: { start: number; end: number }) => {
  const span = window.end - window.start;
  const left = Math.max(0, (segment.start - window.start) / span) * 100;
  const right = Math.min(1, (segment.end - window.start) / span) * 100;
  return { left, width: Math.max(0, right - left) };
};

// ───────────── the day's activities, as a tree beside the timeline ─────────────

export type ActivityView = 'unified' | 'category' | 'chronological';
export type ActivityNode = {
  id: string; label: string; kind: 'category' | 'app' | 'place' | 'title' | 'block';
  seconds: number; category: ScreenTimeCategoryId; bundleId?: string;
  /** Blocks only: when they ran. */
  start?: number; end?: number;
  children: ActivityNode[];
};
export type Range = { start: number; end: number };

/** Where in an app a span happened: the page, the site, or the document (home folder as ~). */
export function placeOf(span: ScreenTimeSpan): string | null {
  if (span.page) return span.page;
  if (span.domain) return span.domain;
  if (span.path) return span.path.replace(/^\/Users\/[^/]+/, '~');
  return null;
}

/** Spans clipped to a range; spans outside it drop. */
export function clip(spans: ScreenTimeSpan[], range: Range | null): ScreenTimeSpan[] {
  if (!range) return spans;
  return spans.flatMap((s) => {
    const start = Math.max(s.start, range.start), end = Math.min(s.end, range.end);
    return end > start ? [{ ...s, start, end }] : [];
  });
}

const sortNodes = (nodes: ActivityNode[]): ActivityNode[] => nodes.sort((a, b) => b.seconds - a.seconds || a.label.localeCompare(b.label)).map((n) => ({ ...n, children: sortNodes(n.children) }));

/** App, then where (site, page or document), then window title: each with its time. */
function byApp(spans: ScreenTimeSpan[], prefix: string): ActivityNode[] {
  const apps = new Map<string, ActivityNode>();
  for (const span of spans) {
    const seconds = Math.max(0, span.end - span.start);
    if (!seconds) continue;
    const category = categorizeSpan(span);
    const appId = `${prefix}/${span.bundleId}`;
    const app = apps.get(appId) ?? { id: appId, label: span.appName || span.bundleId, kind: 'app', seconds: 0, category, bundleId: span.bundleId, children: [] };
    app.seconds += seconds;
    apps.set(appId, app);
    const place = placeOf(span);
    const title = cleanWindowTitle(span.title, span.appName);
    let parent = app;
    if (place) {
      const id = `${appId}/p:${place}`;
      let node = parent.children.find((c) => c.id === id);
      if (!node) { node = { id, label: place, kind: 'place', seconds: 0, category, bundleId: span.bundleId, children: [] }; parent.children.push(node); }
      node.seconds += seconds;
      parent = node;
    }
    if (title && title !== place) {
      const id = `${parent.id}/t:${title}`;
      let node = parent.children.find((c) => c.id === id);
      if (!node) { node = { id, label: title, kind: 'title', seconds: 0, category, bundleId: span.bundleId, children: [] }; parent.children.push(node); }
      node.seconds += seconds;
    }
  }
  return [...apps.values()];
}

/**
 * The tree for one day: Unified is app › where › title; By category puts the six
 * categories above that; Chronological lists the day's blocks in order, each with its
 * apps beneath. A range limits it to the selected stretch of the timeline.
 */
export function activityTree(blocks: ScreenTimeBlock[], view: ActivityView, range: Range | null = null): ActivityNode[] {
  if (view === 'chronological') {
    return blocks.flatMap((b) => {
      const spans = clip(b.spans, range);
      if (!spans.length) return [];
      const children = sortNodes(byApp(spans, `b${b.start}`));
      const seconds = children.reduce((n, c) => n + c.seconds, 0);
      return [{ id: `b${b.start}`, label: b.summary, kind: 'block' as const, seconds, category: b.category, bundleId: b.bundleId, start: Math.max(b.start, range?.start ?? b.start), end: Math.min(b.end, range?.end ?? b.end), children }];
    });
  }
  const spans = clip(blocks.flatMap((b) => b.spans), range);
  if (view === 'unified') return sortNodes(byApp(spans, 'u'));
  return sortNodes(SCREEN_TIME_CATEGORIES.flatMap((c) => {
    const own = spans.filter((s) => categorizeSpan(s) === c.id);
    if (!own.length) return [];
    const children = byApp(own, `c:${c.id}`);
    return [{ id: `c:${c.id}`, label: c.label, kind: 'category' as const, seconds: children.reduce((n, a) => n + a.seconds, 0), category: c.id, children }];
  }));
}

/** Runs of one app on the timeline: neighbouring spans of the same app closer than a minute join. */
export function appRuns(blocks: ScreenTimeBlock[]): { start: number; end: number; bundleId: string; appName: string; category: ScreenTimeCategoryId }[] {
  const out: { start: number; end: number; bundleId: string; appName: string; category: ScreenTimeCategoryId }[] = [];
  for (const s of blocks.flatMap((b) => b.spans).sort((a, b) => a.start - b.start)) {
    const last = out.at(-1);
    if (last && last.bundleId === s.bundleId && s.start - last.end < 60) last.end = Math.max(last.end, s.end);
    else out.push({ start: s.start, end: s.end, bundleId: s.bundleId, appName: s.appName, category: categorizeSpan(s) });
  }
  return out;
}
