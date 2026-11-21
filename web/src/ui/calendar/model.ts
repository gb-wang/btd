/**
 * The calendar without React: which days a view shows, what falls on each day, and where
 * timed events sit in an hour grid. Pure, so model.test.ts checks it directly.
 * Days are local `YYYY-MM-DD` strings throughout.
 */
import { isClosedGroup, type State, type WorkItem, type WorkItemFeed } from '@btd/shared/work-items';

/** One day, the five working days, seven days, or a month. */
export type CalendarMode = 'month' | 'week' | 'fiveDay' | 'day';
export const MODES: { mode: CalendarMode; label: string; short: string }[] = [
  { mode: 'day', label: 'Day', short: '1' }, { mode: 'fiveDay', label: '5 Days', short: '5' }, { mode: 'week', label: 'Week', short: '7' }, { mode: 'month', label: 'Month', short: 'M' }];
export type EventKind = 'focusTime' | 'outOfOffice' | 'workingLocation';
export type Attendee = { email: string; name: string | null; response: 'accepted' | 'declined' | 'tentative' | 'needsAction'; organizer?: boolean; self?: boolean; resource?: boolean; optional?: boolean };
export type CalendarEvent = { id: string; calendarId: string; title: string; start: string; end: string; allDay: boolean; location: string | null; link: string | null;
  description?: string | null; meeting?: string | null; meetingProvider?: 'meet' | 'zoom' | 'teams' | 'webex' | 'other'; recurring?: boolean;
  kind?: EventKind; autoDecline?: { mode: 'all' | 'new' | 'none'; message: string | null }; workingLocation?: { type: 'home' | 'office' | 'custom'; label: string | null };
  attendees?: Attendee[]; organizer?: string | null; timeZone?: string | null;
  /** Minutes before it that Google reminds; `defaultReminders` when they are its calendar's. */
  reminders?: number[]; defaultReminders?: boolean;
  /** The work item it is a block of time for. */
  item?: string;
  /** Made or changed while offline; waits in the outbox (outbox.ts). */
  pending?: boolean };
/** A Google Task, as `GET /api/v1/calendar/tasks` sends it. */
export type GoogleTask = { id: string; listId: string; title: string; notes: string | null; due: string | null; done: boolean; completedAt: string | null; link: string | null; parent: string | null; position: string; pending?: boolean };
export type DayWeather = { glyph: string; high: number; low: number; headline: string; forecast: boolean; alerts: number };
/** One day from `GET /api/v1/calendar/days`; each part is present only when the token may read it. */
export type CalendarDay = { date: string; events?: CalendarEvent[]; weather?: DayWeather | null; mood?: string | null;
  screenTime?: { total: number; categories: Record<string, number> } | null; score?: number | null;
  /** Pages redar published for the day: the Daily Brief and the screen time report. */
  briefPage?: string | null; reportPage?: string | null };

const DAY = 86_400_000;
export const addDays = (day: string, n: number) => new Date(Date.parse(day + 'T12:00:00Z') + n * DAY).toISOString().slice(0, 10);
/** 0 is Sunday. */
export const weekday = (day: string) => new Date(day + 'T12:00:00Z').getUTCDay();
export const startOfWeek = (day: string, firstDay: number) => addDays(day, -((weekday(day) - firstDay + 7) % 7));
export const monthOf = (day: string) => day.slice(0, 7);
export const dayRange = (from: string, count: number) => Array.from({ length: count }, (_, i) => addDays(from, i));

/** The days a view shows: six weeks for a month, seven for a week, Monday to Friday for five days, one for a day. */
export function visibleDays(mode: CalendarMode, anchor: string, firstDay: number): string[] {
  if (mode === 'day') return [anchor];
  if (mode === 'fiveDay') return dayRange(startOfWeek(anchor, 1), 5);
  if (mode === 'week') return dayRange(startOfWeek(anchor, firstDay), 7);
  return dayRange(startOfWeek(monthOf(anchor) + '-01', firstDay), 42);
}
/** Where the previous or next button goes. */
export function step(mode: CalendarMode, anchor: string, direction: 1 | -1): string {
  if (mode === 'day') return addDays(anchor, direction);
  if (mode === 'week' || mode === 'fiveDay') return addDays(anchor, 7 * direction);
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

/** Lower case without accents, so "Café" is found by "cafe". */
const fold = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const words = (text: string) => text.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
/** Edits between two short strings, counting a swap of neighbours as one. */
function distance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => Array.from({ length: b.length + 1 }, (_, j) => i || j ? (i ? (j ? 0 : i) : j) : 0));
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
    const cost = a[i - 1] === b[j - 1] ? 0 : 1;
    d[i]![j] = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + cost);
    if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i]![j] = Math.min(d[i]![j]!, d[i - 2]![j - 2]! + 1);
  }
  return d[a.length]![b.length]!;
}
const isSubsequence = (needle: string, hay: string) => { let i = 0; for (const c of hay) if (c === needle[i]) i++; return i === needle.length; };
/**
 * How loosely `text` matches `query`, 0 to 1, or null. Each query word must find a word
 * in the text that starts with it, holds it, is a typo or two away, or holds its letters
 * in order; failing that, the query's letters in order from the start of a word.
 */
export function fuzzyScore(query: string, text: string): number | null {
  const q = words(fold(query)), t = words(fold(text));
  if (!q.length || !t.length) return null;
  let total = 0, all = true;
  for (const token of q) {
    let best = 0;
    for (const word of t) {
      if (word.startsWith(token)) best = Math.max(best, 1);
      else if (word.includes(token)) best = Math.max(best, 0.8);
      else if (token.length >= 3) {
        const allowed = token.length >= 7 ? 2 : 1;
        const edits = Math.min(distance(token, word), distance(token, word.slice(0, token.length)));
        if (edits <= allowed) best = Math.max(best, 0.7 - 0.15 * edits);
        else if (token.length >= 2 && word[0] === token[0] && isSubsequence(token, word)) best = Math.max(best, 0.4);
      }
    }
    if (!best) { all = false; break; }
    total += best;
  }
  if (all) return total / q.length;
  const joined = q.join(''), hay = t.join(' ');
  for (let i = 0; i < hay.length; i++) if ((i === 0 || hay[i - 1] === ' ') && hay[i] === joined[0] && isSubsequence(joined, hay.slice(i).replace(/ /g, ''))) return 0.2;
  return null;
}

export type SearchTier = 'exact' | 'inView' | 'elsewhere';
export type SearchHit = { tier: SearchTier; score: number; day: string | null } & ({ kind: 'event'; event: CalendarEvent } | { kind: 'item'; item: WorkItem });
/**
 * Calendar search, in three groups: exact matches from any date (those in view first), then
 * loose matches in the days on screen, then loose matches on every other date. Within a
 * group, the better match and then the date nearest the view comes first.
 */
export function searchCalendar(input: { query: string; items: WorkItem[]; states: State[]; events: CalendarEvent[]; from: string; to: string; anchor: string; timeZone: string }): SearchHit[] {
  const query = fold(input.query.trim().replace(/\s+/g, ' '));
  if (!query) return [];
  const groups = new Map(input.states.map((s) => [s.id, s.group]));
  const span = (start: string | null, end: string | null) => start ? { start, end: end ?? start } : null;
  const inView = (s: { start: string; end: string } | null) => !!s && s.start <= input.to && s.end >= input.from;
  const away = (s: { start: string; end: string } | null) => !s ? Infinity : inView(s) ? 0
    : Math.abs(Date.parse((s.end < input.from ? s.end : s.start) + 'T12:00:00Z') - Date.parse(input.anchor + 'T12:00:00Z'));
  const hits: (SearchHit & { away: number })[] = [];
  const rate = (text: string, s: { start: string; end: string } | null) => {
    if (fold(text).includes(query)) return { tier: 'exact' as const, score: 1 };
    const score = fuzzyScore(query, text);
    return score == null ? null : { tier: inView(s) ? 'inView' as const : 'elsewhere' as const, score };
  };
  const seen = new Set<string>();
  for (const event of input.events) {
    const id = event.calendarId + '\u0000' + event.id;
    if (seen.has(id)) continue;
    seen.add(id);
    const start = event.allDay ? event.start : localDayOf(event.start, input.timeZone);
    const end = event.allDay ? addDays(event.end, -1) : localDayOf(event.end, input.timeZone);
    // People too: guests' names and addresses, and the organiser.
    const people = (event.attendees ?? []).filter((a) => !a.self).map((a) => `${a.name ?? ''} ${a.email}`).join(' ');
    const s = span(start, end < start ? start : end), rated = rate([event.title, event.location ?? '', people, event.organizer ?? '', event.description ?? ''].join(' '), s);
    if (rated) hits.push({ ...rated, kind: 'event', event, day: start, away: away(s) });
  }
  for (const item of input.items) {
    if (item.archived_at) continue;
    const group = groups.get(item.state_id);
    const done = group === 'completed' && item.completed_at ? localDayOf(item.completed_at, input.timeZone) : null;
    const day = item.target_date ?? done ?? item.start_date;
    const s = span(item.start_date && item.target_date && item.start_date < item.target_date ? item.start_date : day, day);
    const rated = rate(`${item.key} ${item.name}`, s);
    if (rated) hits.push({ ...rated, kind: 'item', item, day, away: away(s) });
  }
  const order: Record<SearchTier, number> = { exact: 0, inView: 1, elsewhere: 2 };
  return hits.sort((a, b) => order[a.tier] - order[b.tier] || b.score - a.score || a.away - b.away || (a.day ?? '').localeCompare(b.day ?? ''))
    .map(({ away: _, ...hit }) => hit);
}

export type TimedBlock ={ event: CalendarEvent; top: number; height: number; column: number; columns: number };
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
  const spans = events.filter((e) => !e.allDay && e.kind !== 'workingLocation').map((event) => {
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

/** The hour and minute an instant shows in a zone, as minutes from that zone's midnight, and its day there. */
export function zonedClock(instant: string | number | Date, timeZone: string) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
    .formatToParts(new Date(instant)).map((p) => [p.type, p.value]));
  return { day: `${parts.year}-${parts.month}-${parts.day}`, minutes: Number(parts.hour) * 60 + Number(parts.minute), time: `${parts.hour}:${parts.minute}` };
}
/** The instant a wall-clock `day` and `time` (HH:MM) mean in `timeZone`, through DST changes. */
export function zonedInstant(day: string, time: string, timeZone: string): Date {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  const [h, min] = (time || '00:00').split(':').map(Number) as [number, number];
  const wall = Date.UTC(y, m - 1, d, h, min);
  const offset = (at: number) => {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
      .formatToParts(at).map((x) => [x.type, x.value]));
    return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - at;
  };
  let at = wall - offset(wall);
  at = wall - offset(at);
  return new Date(at);
}
/** A zone's short name at an instant, such as "PST" or "GMT+9", falling back to its city. */
export function zoneAbbreviation(timeZone: string, at: Date = new Date(), locale = 'en-US') {
  try {
    const name = new Intl.DateTimeFormat(locale, { timeZone, timeZoneName: 'short' }).formatToParts(at).find((p) => p.type === 'timeZoneName')?.value;
    return name ?? zoneCity(timeZone);
  } catch { return zoneCity(timeZone); }
}
export const zoneCity = (timeZone: string) => timeZone.split('/').at(-1)!.replace(/_/g, ' ');
/** Every zone the browser knows, for pickers. */
export function allZones(): string[] {
  try { return (Intl as unknown as { supportedValuesOf: (key: string) => string[] }).supportedValuesOf('timeZone'); }
  catch { return ['UTC', 'America/New_York', 'America/Chicago', 'America/Denver', 'America/Los_Angeles', 'Europe/London', 'Europe/Paris', 'Europe/Berlin', 'Asia/Shanghai', 'Asia/Tokyo', 'Asia/Kolkata', 'Australia/Sydney']; }
}

/** Whether an event can be joined now: it has a meeting link and runs, or starts within `lead` minutes. */
export const joinable = (event: CalendarEvent, now: number, lead = 10) =>
  !!event.meeting && !event.allDay && Date.parse(event.start) - lead * 60_000 <= now && now < Date.parse(event.end);
export const MEETING_NAMES: Record<NonNullable<CalendarEvent['meetingProvider']>, string> = { meet: 'Google Meet', zoom: 'Zoom', teams: 'Microsoft Teams', webex: 'Webex', other: 'meeting' };

export type Busy = { start: string; end: string };
/**
 * The first span of `minutes` from `from` (an instant) on, inside working hours (minutes from
 * midnight in `timeZone`), on a weekday, that no one in `busy` is busy for. Searches `days` days.
 * Starts fall on the quarter hour.
 */
export function findFreeSlot(busy: Busy[], from: Date, minutes: number, timeZone: string, hours = { start: 9 * 60, end: 18 * 60 }, days = 14): { start: Date; end: Date } | null {
  const blocks = busy.map((b) => [Date.parse(b.start), Date.parse(b.end)] as const).sort((a, b) => a[0] - b[0]);
  const quarter = 15 * 60_000;
  let at = Math.ceil(from.getTime() / quarter) * quarter;
  const limit = from.getTime() + days * DAY;
  while (at < limit) {
    const clock = zonedClock(at, timeZone);
    const weekdayThere = new Date(clock.day + 'T12:00:00Z').getUTCDay();
    if (weekdayThere === 0 || weekdayThere === 6 || clock.minutes + minutes > hours.end) {
      at = zonedInstant(addDays(clock.day, 1), `${String(Math.floor(hours.start / 60)).padStart(2, '0')}:${String(hours.start % 60).padStart(2, '0')}`, timeZone).getTime();
      continue;
    }
    if (clock.minutes < hours.start) { at += (hours.start - clock.minutes) * 60_000; continue; }
    const end = at + minutes * 60_000;
    const clash = blocks.find(([s, e]) => s < end && e > at);
    if (!clash) return { start: new Date(at), end: new Date(end) };
    at = Math.ceil(clash[1] / quarter) * quarter;
  }
  return null;
}
