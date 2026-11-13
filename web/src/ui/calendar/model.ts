/**
 * The calendar without React: which days a view shows, what falls on each day, and where
 * timed events sit in an hour grid. Pure, so model.test.ts checks it directly.
 * Days are local `YYYY-MM-DD` strings throughout.
 */
import { isClosedGroup, type State, type WorkItem, type WorkItemFeed } from '@btd/shared/work-items';

export type CalendarMode = 'month' | 'week' | 'day';
export type CalendarEvent = { id: string; calendarId: string; title: string; start: string; end: string; allDay: boolean; location: string | null; link: string | null;
  description?: string | null; meeting?: string | null };
export type DayWeather = { glyph: string; high: number; low: number; headline: string; forecast: boolean; alerts: number };
/** One day from `GET /api/v1/calendar/days`; each part is present only when the token may read it. */
export type CalendarDay = { date: string; events?: CalendarEvent[]; weather?: DayWeather | null; mood?: string | null;
  screenTime?: { total: number; categories: Record<string, number> } | null; score?: number | null };

const DAY = 86_400_000;
export const addDays = (day: string, n: number) => new Date(Date.parse(day + 'T12:00:00Z') + n * DAY).toISOString().slice(0, 10);
/** 0 is Sunday. */
export const weekday = (day: string) => new Date(day + 'T12:00:00Z').getUTCDay();
export const startOfWeek = (day: string, firstDay: number) => addDays(day, -((weekday(day) - firstDay + 7) % 7));
export const monthOf = (day: string) => day.slice(0, 7);
export const dayRange = (from: string, count: number) => Array.from({ length: count }, (_, i) => addDays(from, i));

/** The days a view shows: six weeks for a month, seven for a week, one for a day. */
export function visibleDays(mode: CalendarMode, anchor: string, firstDay: number): string[] {
  if (mode === 'day') return [anchor];
  if (mode === 'week') return dayRange(startOfWeek(anchor, firstDay), 7);
  return dayRange(startOfWeek(monthOf(anchor) + '-01', firstDay), 42);
}
/** Where the previous or next button goes. */
export function step(mode: CalendarMode, anchor: string, direction: 1 | -1): string {
  if (mode === 'day') return addDays(anchor, direction);
  if (mode === 'week') return addDays(anchor, 7 * direction);
  const [y, m] = anchor.split('-').map(Number) as [number, number];
  const month = new Date(Date.UTC(y, m - 1 + direction, 1));
  return month.toISOString().slice(0, 10);
}

/** The local day of an instant in a time zone. */
export const localDayOf = (instant: string, timeZone: string) =>
  new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(instant));

export type DayItems = { due: WorkItem[]; done: WorkItem[] };
/**
 * Open items by their due day and items completed by their local completion day. Overdue
 * open items also wait under today, as on the Mac.
 */
export function itemsByDay(feed: WorkItemFeed, days: string[], today: string, timeZone: string, search = ''): { byDay: Map<string, DayItems>; overdue: WorkItem[] } {
  const states = new Map<string, State>(feed.states.map((s) => [s.id, s]));
  const wanted = new Set(days);
  const query = search.trim().toLowerCase();
  const byDay = new Map<string, DayItems>(days.map((d) => [d, { due: [], done: [] }]));
  const overdue: WorkItem[] = [];
  for (const item of feed.items) {
    if (query && !`${item.key} ${item.name}`.toLowerCase().includes(query)) continue;
    const group = states.get(item.state_id)?.group ?? 'backlog';
    if (isClosedGroup(group)) {
      if (group === 'completed' && item.completed_at) {
        const day = localDayOf(item.completed_at, timeZone);
        if (wanted.has(day)) byDay.get(day)!.done.push(item);
      }
      continue;
    }
    if (!item.target_date) continue;
    if (wanted.has(item.target_date)) byDay.get(item.target_date)!.due.push(item);
    if (item.target_date < today) overdue.push(item);
  }
  const rank = { urgent: 4, high: 3, medium: 2, low: 1, none: 0 } as const;
  const order = (a: WorkItem, b: WorkItem) => rank[b.priority] - rank[a.priority] || a.key.localeCompare(b.key, undefined, { numeric: true });
  for (const value of byDay.values()) { value.due.sort(order); value.done.sort(order); }
  overdue.sort((a, b) => (a.target_date ?? '').localeCompare(b.target_date ?? '') || order(a, b));
  return { byDay, overdue };
}

export type TimedBlock = { event: CalendarEvent; top: number; height: number; column: number; columns: number };
/**
 * Timed events of one day as blocks in minutes from midnight. Overlapping events share the
 * width: each cluster of overlaps is split into as many columns as it needs.
 */
export function layoutTimed(events: CalendarEvent[], day: string, timeZone: string): TimedBlock[] {
  const minutes = (instant: string) => {
    const date = new Date(instant);
    if (localDayOf(instant, timeZone) < day) return 0;
    if (localDayOf(instant, timeZone) > day) return 24 * 60;
    const parts = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', hour: '2-digit', minute: '2-digit' }).formatToParts(date);
    const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
    return get('hour') * 60 + get('minute');
  };
  const spans = events.filter((e) => !e.allDay).map((event) => {
    const top = minutes(event.start);
    return { event, top, end: Math.max(top + 15, minutes(event.end)) };
  }).sort((a, b) => a.top - b.top || b.end - a.end);
  const blocks: TimedBlock[] = [];
  let cluster: (typeof spans[number] & { column: number })[] = [], clusterEnd = -1;
  const flush = () => {
    const columns = Math.max(1, ...cluster.map((c) => c.column + 1));
    for (const c of cluster) blocks.push({ event: c.event, top: c.top, height: c.end - c.top, column: c.column, columns });
    cluster = [];
  };
  for (const span of spans) {
    if (span.top >= clusterEnd) { flush(); clusterEnd = -1; }
    const used = new Set(cluster.filter((c) => c.end > span.top).map((c) => c.column));
    let column = 0;
    while (used.has(column)) column++;
    cluster.push({ ...span, column });
    clusterEnd = Math.max(clusterEnd, span.end);
  }
  flush();
  return blocks;
}

export const WEATHER_GLYPHS: Record<string, string> = { sun: '☀︎', partly: '⛅︎', cloud: '☁︎', rain: '☂︎', snow: '❄︎', storm: 'ϟ', fog: '≋' };
/** Day report score colours: green from 70, yellow from 45, orange below. */
export const scoreTone = (score: number) => score >= 70 ? 'text-success-primary' : score >= 45 ? 'text-icon-warning-primary' : 'text-icon-warning-secondary';
export const hours = (seconds: number) => {
  const minutes = Math.round(seconds / 60);
  return minutes < 60 ? `${minutes}m` : `${Math.floor(minutes / 60)}h${minutes % 60 ? ` ${minutes % 60}m` : ''}`;
};
