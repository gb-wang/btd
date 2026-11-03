import { z } from 'zod';
import type { BtdTask } from '@btd/shared/task';
import { HttpError } from './contract';
import type { TaskDatabase } from './store';
import type { ScreenTimeDatabase } from './screenTime';
import type { Briefs } from './brief/brief';
import type { CalendarEvent, GoogleCalendar } from './google';

/**
 * Everything the calendar shows for a range of local days, in one call for
 * scripts and Shortcuts. Each section appears only when the token holds its
 * scope: tasks (tasks:read), events (calendar:read), weather and mood
 * (brief:read), screen time and score (screentime:read).
 */
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const MAX_DAYS = 62;
const DAY = 86400000;

/** UTC milliseconds of local midnight starting `date` in `timeZone`. */
export function localMidnight(date: string, timeZone: string) {
  const [y, m, d] = date.split('-').map(Number);
  const guess = Date.UTC(y, m - 1, d);
  const offset = (at: number) => {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
      .formatToParts(at).map((p) => [p.type, p.value]));
    return Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second) - at;
  };
  // Twice, so a day that starts just after a DST change lands on the right side of it.
  let at = guess - offset(guess);
  at = guess - offset(at);
  return at;
}
const localDate = (instant: string, timeZone: string) =>
  new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(instant));
const addDays = (date: string, n: number) => new Date(Date.parse(date + 'T12:00:00Z') + n * DAY).toISOString().slice(0, 10);

export function calendarDays(parts: { store: TaskDatabase; google: GoogleCalendar; briefs: Briefs; screen: ScreenTimeDatabase },
  account: number, scopes: string[], query: URLSearchParams) {
  const from = day.parse(query.get('from') ?? ''), to = day.parse(query.get('to') ?? '');
  const timeZone = query.get('timeZone') || parts.briefs.config.timeZone;
  try { new Intl.DateTimeFormat('en-US', { timeZone }); } catch { throw new HttpError(400, 'Unknown timeZone'); }
  const dates: string[] = [];
  for (let date = from; date <= to; date = addDays(date, 1)) {
    dates.push(date);
    if (dates.length > MAX_DAYS) throw new HttpError(400, `At most ${MAX_DAYS} days per request`);
  }
  if (!dates.length) throw new HttpError(400, 'from must not be after to');
  const can = (scope: string) => scopes.includes(scope);

  let tasks: BtdTask[] = [];
  if (can('tasks:read')) {
    tasks = (parts.store.db.query('SELECT snapshot FROM tasks WHERE account=?').all(account) as { snapshot: string }[])
      .map((r) => JSON.parse(r.snapshot) as BtdTask).filter((t) => !t.deletedAt);
  }
  const events = can('calendar:read') ? parts.google.events(account, from, to).events : [];
  const weather = new Map(can('brief:read') ? (parts.briefs.days(from, to) as { date: string }[]).map((d) => [d.date, d]) : []);
  const screen = new Map(can('screentime:read') ? parts.screen.overview(account, from, to).days.map((d) => [d.date, d.summary]) : []);
  const scores = new Map(can('screentime:read')
    ? (parts.screen.reports(account, from, to) as { date: string; score?: number }[]).filter((r) => typeof r.score === 'number').map((r) => [r.date, r.score!]) : []);
  const task = (t: BtdTask) => ({ portableId: t.portableId, title: t.title, stage: t.stage, importance: t.importance, tags: t.tags, due: t.due, finishedAt: t.finishedAt });

  const occurs = (event: CalendarEvent, date: string) => {
    if (event.allDay) return event.start <= date && date < event.end;
    const start = localMidnight(date, timeZone), end = localMidnight(addDays(date, 1), timeZone);
    const a = Date.parse(event.start), b = Date.parse(event.end);
    return a < end && (b > start || (a === b && a >= start));
  };
  return {
    from, to, timeZone,
    included: [can('tasks:read') && 'tasks', can('calendar:read') && 'events', can('brief:read') && 'weather', can('screentime:read') && 'screenTime'].filter(Boolean),
    days: dates.map((date) => {
      const value: Record<string, unknown> = { date };
      if (can('tasks:read')) value.tasks = {
        due: tasks.filter((t) => t.due === date && t.stage !== 'done' && !t.archivedAt).map(task),
        done: tasks.filter((t) => t.stage === 'done' && t.finishedAt && localDate(t.finishedAt, timeZone) === date).map(task),
      };
      if (can('calendar:read')) value.events = events.filter((e) => occurs(e, date));
      if (can('brief:read')) {
        const brief = weather.get(date) as { forecast: boolean; mood: string | null; weather: unknown; alerts: number } | undefined;
        value.weather = brief ? { ...(brief.weather as object), forecast: brief.forecast, alerts: brief.alerts } : null;
        value.mood = brief?.mood ?? null;
      }
      if (can('screentime:read')) {
        const summary = screen.get(date);
        value.screenTime = summary ? { total: summary.total, categories: summary.categories } : null;
        value.score = scores.get(date) ?? null;
      }
      return value;
    }),
  };
}
