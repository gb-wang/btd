/**
 * The day report behind Screen time insights: a score, the day in periods,
 * notes for tomorrow and badges.
 *
 * A line for line port of BtdKit's `ScreenDayReport` (ScreenReport.swift); a
 * shared fixture keeps both producing the same report. The server computes it
 * for every client, and an AI writer may later replace only the prose
 * (`applyReportText`); scores, periods and badges always stay computed here.
 */
import { categorizeSpan, focusSessions, isIgnoredApp, screenTimeCategory, screenTimeSittings, type ScreenTimeSpan } from './screenTime';

export type ReportPeriod = {
  start: number; end: number; activeSeconds: number; category: string; emoji: string
  title: string; summary: string; score: number; best: boolean
};
export type ReportBadge = { id: string; emoji: string; title: string; rule: string; detail: string };
export type ReportPoint = { time: number; level: number; period: number | null };
export type ScreenDayReport = {
  date: string; timeZone: string | null; score: number; persona: { emoji: string; title: string }
  emoji: string; headline: string; summary: string; total: number; focusShare: number
  usualDelta: number | null; tasksDone: number; longestFocus: number
  periods: ReportPeriod[]; curve: ReportPoint[]; axisStart: number; axisEnd: number; breakMark: number | null
  wentWell: string[]; tomorrow: string[]; badges: ReportBadge[]; locked: ReportBadge[]
  /** The model that wrote the prose; null when every word is computed. */
  writtenBy: string | null; writtenAt: string | null
};

export const REPORT_AUTHOR = 'Computed from recorded activity. No AI wrote this report.';
const FOCUS = new Set(['code', 'writing', 'design', 'research']);

const badge = (id: string, emoji: string, title: string, rule: string): ReportBadge => ({ id, emoji, title, rule, detail: '' });
export const BADGE_CATALOG: ReportBadge[] = [
  badge('deep-diver', '🤿', 'Deep Diver', '90 minutes of unbroken focus'),
  badge('in-the-flow', '🌊', 'In the Flow', 'Three focus sessions of 25 minutes or more'),
  badge('focus-first', '🧠', 'Focus First', '60% focused across three hours or more'),
  badge('maker', '🛠️', 'Maker', 'Two hours of code, writing or design'),
  badge('bookworm', '📚', 'Bookworm', 'An hour of reading and research'),
  badge('single-tasker', '🎯', 'Single-tasker', 'Under 20 app switches an hour across two hours'),
  badge('early-bird', '🐦', 'Early Bird', '20 minutes of focus before 8 am'),
  badge('night-owl', '🦉', 'Night Owl', 'An hour at the Mac after 10 pm'),
  badge('break-taker', '☕', 'Break Taker', 'A 30 minute break in a day of two hours or more'),
  badge('finisher', '✅', 'Finisher', 'Three tasks done in one day'),
  badge('light-touch', '🌿', 'Light Touch', 'Under three hours at the Mac'),
];

export type ReportInput = {
  date: string; timeZone: string | null; dayStart: number | null; dayEnd: number | null; spans: ScreenTimeSpan[]
  /** Totals of earlier days; their median is "your usual". */
  history?: number[]; tasksDone?: number
};

export function screenDayReport(input: ReportInput): ScreenDayReport {
  const zone = clockZone(input.timeZone);
  const spans = input.spans.filter((s) => s.end > s.start && !isIgnoredApp(s.bundleId)).sort((a, b) => a.start - b.start);
  const tasksDone = input.tasksDone ?? 0;
  const facts = measure(spans, zone);
  const total = facts.total;
  const clock = (t: number) => zone.clock(t);

  // Periods: sittings split by breaks of half an hour, at most six.
  let groups: ScreenTimeSpan[][] = [];
  for (const span of spans) {
    const last = groups[groups.length - 1];
    if (last && span.start - Math.max(...last.map((s) => s.end)) < 1800) last.push(span);
    else groups.push([span]);
  }
  const active = (g: ScreenTimeSpan[]) => g.reduce((a, s) => a + s.end - s.start, 0);
  const gap = (i: number) => groups[i + 1][0].start - Math.max(...groups[i].map((s) => s.end));
  while (groups.length > 1) {
    const tiny = groups.findIndex((g) => active(g) < 600);
    if (groups.length <= 6 && tiny < 0) break;
    let join: number;
    if (tiny >= 0) join = tiny === 0 ? 0 : tiny === groups.length - 1 ? tiny - 1 : (gap(tiny - 1) <= gap(tiny) ? tiny - 1 : tiny);
    else { join = 0; for (let i = 1; i < groups.length - 1; i++) if (gap(i) < gap(join)) join = i; }
    groups = [...groups.slice(0, join), [...groups[join], ...groups[join + 1]], ...groups.slice(join + 2)];
  }
  const periods: ReportPeriod[] = groups.map((group) => {
    const part = measure(group, zone);
    const start = group[0].start, end = Math.max(...group.map((s) => s.end));
    const ranked = sortedCategories(part.categories);
    const top = ranked[0]?.[0] ?? 'other';
    const hour = zone.hour(start);
    let title = partOfDay(hour) + ' ' + noun(top);
    if (ranked.length > 1 && ranked[1][1] >= part.total * 0.25) title += ' and ' + noun(ranked[1][0]);
    let summary = `Mostly ${list(part.apps.slice(0, 3).map((a) => a.name))}. ${Math.round(part.focusShare * 100)}% focused, ${switches(part.switches)}.`;
    if (part.longest >= 1500) summary += ` Longest focus ${duration(part.longest)}.`;
    const night = hour >= 21 || hour < 5;
    return { start, end, activeSeconds: part.total, category: top, emoji: night && !FOCUS.has(top) ? '🌙' : emoji(top), title, summary, score: part.score, best: false };
  });
  // "Best" is weighted toward substance: a 20 minute burst should not win.
  if (periods.length > 1) {
    const weight = (p: ReportPeriod) => p.score * Math.min(1, p.activeSeconds / 3600);
    let best = 0;
    periods.forEach((p, i) => { if (weight(p) > weight(periods[best])) best = i; });
    periods[best].best = true;
  }

  // The curve: quarter hours from the first to the last active hour.
  const first = spans[0]?.start ?? input.dayStart ?? 0, last = spans.length ? Math.max(...spans.map((s) => s.end)) : first;
  const axisStart = zone.hourStart(first);
  const axisEnd = Math.max(zone.hourStart(Math.max(first, last - 1)) + 3600, axisStart + 4 * 3600);
  const curve: ReportPoint[] = [];
  let cursor = 0;
  for (let time = axisStart; time < axisEnd; time += 900) {
    while (cursor < spans.length && spans[cursor].end <= time) cursor++;
    let seconds = 0;
    for (let i = cursor; i < spans.length && spans[i].start < time + 900; i++) seconds += Math.max(0, Math.min(spans[i].end, time + 900) - Math.max(spans[i].start, time));
    curve.push({ time, level: Math.min(1, seconds / 900), period: null });
  }
  attachCurve(curve, periods);

  const totals = (input.history ?? []).filter((t) => t >= 1800).sort((a, b) => a - b);
  const usual = totals.length >= 3 ? totals[Math.floor(totals.length / 2)] : null;
  const pause = screenTimeSittings(spans).longestBreak;
  const pauseSeconds = pause ? pause.end - pause.start : 0;
  const late = facts.lastHour >= 23 || (input.dayEnd != null && last >= input.dayEnd - 1800);

  let persona: { emoji: string; title: string };
  if (facts.nightSeconds >= 3600 && facts.nightSeconds >= total * 0.25) persona = { emoji: '🦉', title: 'Night owl' };
  else if (facts.firstHour < 7 && facts.morningSeconds >= total * 0.3) persona = { emoji: '🐦', title: 'Early bird' };
  else if (facts.longest >= 5400) persona = { emoji: '🤿', title: 'Deep diver' };
  else if (facts.perHour >= 60) persona = { emoji: '🤹', title: 'Juggler' };
  else persona = { emoji: '🌤️', title: 'Steady pace' };
  const ranked = sortedCategories(facts.categories);
  const top = ranked[0]?.[0] ?? 'other';
  const dayTop = sortedCategories(facts.daytime)[0], eveningTop = sortedCategories(facts.evening)[0];
  let headline: string;
  if (total < 1800) headline = 'A quiet day at the Mac';
  else if (dayTop && eveningTop && dayTop[1] >= 3600 && eveningTop[1] >= 3600 && noun(dayTop[0]) !== noun(eveningTop[0])) {
    const word = noun(dayTop[0]);
    headline = word[0].toUpperCase() + word.slice(1) + ' by day, ' + noun(eveningTop[0]) + ' by night';
  } else if (ranked.length > 1 && ranked[1][1] >= total * 0.25) headline = 'A day of ' + noun(top) + ' and ' + noun(ranked[1][0]);
  else headline = 'A day of ' + noun(top);

  const pct = Math.round(facts.focusShare * 100);
  let summary = `You spent ${duration(total)} at the Mac, and ${pct}% of it went to focus work.`;
  const stretch = facts.longestStretch;
  if (stretch && stretch.seconds >= 900) summary += ` The longest unbroken focus ran ${duration(stretch.seconds)} from ${clock(stretch.start)}` + (stretch.app ? `, mostly in ${stretch.app}.` : '.');
  if (facts.topLeisure && facts.topLeisure.seconds >= 2700) summary += ` ${facts.topLeisure.name} took ${duration(facts.topLeisure.seconds)}.`;
  if (usual != null && Math.abs(total - usual) >= 1800) summary += ` That is ${duration(Math.abs(total - usual))} ${total > usual ? 'more' : 'less'} than your usual ${duration(usual)}.`;
  if (late) summary += ' The day ran late.';

  const well: string[] = [];
  if (stretch && stretch.seconds >= 1500) well.push(`${duration(stretch.seconds)} of unbroken focus from ${clock(stretch.start)}` + (stretch.app ? `, mostly in ${stretch.app}` : ''));
  if (tasksDone > 0) well.push(`Finished ${tasksDone} ${tasksDone === 1 ? 'task' : 'tasks'}`);
  if (facts.deepSessions >= 2) well.push(`${facts.deepSessions} deep work sessions of 25 minutes or more`);
  if (facts.focusShare >= 0.5 && total >= 3600) well.push(`${pct}% of the day went to focus work`);
  if (facts.topFocusApp && facts.topFocusApp.seconds >= 1800) well.push(`Gave ${facts.topFocusApp.name} ${duration(facts.topFocusApp.seconds)} of focused time`);
  if (pause && pauseSeconds >= 1800 && total >= 7200) well.push(`Stepped away for ${duration(pauseSeconds)} at ${clock(pause.start)}`);
  if (!well.length && total >= 60) well.push(`Recorded ${duration(total)} to learn from`);

  const next: string[] = [];
  if (facts.topLeisure && facts.topLeisure.seconds >= 2700) next.push(`${facts.topLeisure.name} took ${duration(facts.topLeisure.seconds)}; set it aside during work hours or cap it with a timer`);
  if (total >= 3600 && facts.longest < 1500) next.push('Protect one 45 minute block for focus work');
  if (facts.perHour >= 40) next.push(`Batch messages and tabs; the day had ${Math.round(facts.perHour)} app switches an hour`);
  if (late) next.push('Wind down by midnight so the next day starts fresher');
  if (usual != null && total - usual >= 7200) next.push(`Today ran ${duration(total - usual)} past your usual; plan a shorter day`);
  const bestPeriod = periods.find((p) => p.best);
  if (bestPeriod && bestPeriod.score >= 50) next.push(`Start focus work around ${clock(bestPeriod.start)}, when your best period began`);
  if (!next.length && total >= 60) next.push("Pick tomorrow's first focus task tonight");

  const earned = new Map<string, string>();
  const research = facts.categories.research ?? 0;
  const making = ['code', 'writing', 'design'].reduce((a, c) => a + (facts.categories[c] ?? 0), 0);
  if (facts.longest >= 5400) earned.set('deep-diver', `${duration(facts.longest)} without breaking focus`);
  if (facts.deepSessions >= 3) earned.set('in-the-flow', `${facts.deepSessions} focus sessions of 25 minutes or more`);
  if (total >= 3 * 3600 && facts.focusShare >= 0.6) earned.set('focus-first', `${pct}% focused across ${duration(total)}`);
  if (making >= 7200) earned.set('maker', `${duration(making)} of code, writing and design`);
  if (research >= 3600) earned.set('bookworm', `${duration(research)} of reading and research`);
  if (total >= 7200 && facts.perHour < 20) earned.set('single-tasker', `${switches(Math.round(facts.perHour))} an hour`);
  if (facts.earlyFocus >= 1200) earned.set('early-bird', `${duration(facts.earlyFocus)} of focus before 8 am`);
  if (facts.lateSeconds >= 3600) earned.set('night-owl', `${duration(facts.lateSeconds)} at the Mac after 10 pm`);
  if (pause && pauseSeconds >= 1800 && total >= 7200) earned.set('break-taker', `A ${duration(pauseSeconds)} break at ${clock(pause.start)}`);
  if (tasksDone >= 3) earned.set('finisher', `${tasksDone} tasks done`);
  if (total >= 1800 && total < 3 * 3600) earned.set('light-touch', `${duration(total)} at the Mac`);

  return {
    date: input.date, timeZone: input.timeZone, score: facts.score, persona, emoji: emoji(top), headline,
    summary: total < 60 ? 'Nothing was recorded on this day.' : summary,
    total, focusShare: facts.focusShare, usualDelta: usual == null ? null : total - usual, tasksDone, longestFocus: facts.longest,
    periods, curve, axisStart, axisEnd,
    breakMark: pause && pauseSeconds >= 1200 ? (pause.start + pause.end) / 2 : null,
    wentWell: well.slice(0, 3), tomorrow: next.slice(0, 3),
    badges: BADGE_CATALOG.filter((b) => earned.has(b.id)).map((b) => ({ ...b, detail: earned.get(b.id)! })),
    locked: BADGE_CATALOG.filter((b) => !earned.has(b.id)).map((b) => ({ ...b, detail: b.rule })),
    writtenBy: null, writtenAt: null,
  };
}

/** Points the curve's quarter hours at the period that covers them. */
export function attachCurve(curve: ReportPoint[], periods: { start: number; end: number }[]) {
  for (const point of curve) {
    const middle = point.time + 450;
    const index = periods.findIndex((p) => p.start - 450 <= middle && middle <= p.end + 450);
    point.period = index < 0 ? null : index;
  }
}

type Facts = {
  total: number; categories: Record<string, number>; daytime: Record<string, number>; evening: Record<string, number>
  apps: { name: string; seconds: number }[]; topFocusApp: { name: string; seconds: number } | null; topLeisure: { name: string; seconds: number } | null
  switches: number; focusShare: number; perHour: number; longest: number; longestStretch: { start: number; seconds: number; app: string | null } | null
  deepSessions: number; nightSeconds: number; lateSeconds: number; morningSeconds: number; earlyFocus: number
  firstHour: number; lastHour: number; score: number
};

function measure(spans: ScreenTimeSpan[], zone: Zone): Facts {
  const f = { total: 0, categories: {} as Record<string, number>, daytime: {} as Record<string, number>, evening: {} as Record<string, number>,
    switches: 0, nightSeconds: 0, lateSeconds: 0, morningSeconds: 0, earlyFocus: 0, firstHour: 24, lastHour: 0 };
  const byApp = new Map<string, { name: string; seconds: number; category: string }>();
  const add = (map: Record<string, number>, key: string, n: number) => { map[key] = (map[key] ?? 0) + n; };
  spans.forEach((span, index) => {
    const seconds = span.end - span.start;
    const category = categorizeSpan(span);
    f.total += seconds;
    add(f.categories, category, seconds);
    byApp.set(span.bundleId, { name: span.appName, seconds: (byApp.get(span.bundleId)?.seconds ?? 0) + seconds, category });
    if (index > 0 && spans[index - 1].bundleId !== span.bundleId && span.start - spans[index - 1].end < 300) f.switches++;
    // Split each span at the hours that matter for the time-of-day facts.
    for (let at = span.start; at < span.end;) {
      const hour = zone.hour(at);
      const stop = Math.min(span.end, zone.hourStart(at) + 3600);
      const part = stop - at;
      add(hour < 18 ? f.daytime : f.evening, category, part);
      if (hour >= 21 || hour < 4) f.nightSeconds += part;
      if (hour >= 22 || hour < 4) f.lateSeconds += part;
      if (hour < 12) f.morningSeconds += part;
      if (hour < 8 && hour >= 4 && FOCUS.has(category)) f.earlyFocus += part;
      f.firstHour = Math.min(f.firstHour, hour); f.lastHour = Math.max(f.lastHour, hour);
      at = stop;
    }
  });
  const values = [...byApp.values()];
  const biggest = (items: typeof values) => items.reduce<typeof values[number] | null>((best, x) => !best || x.seconds > best.seconds ? x : best, null);
  const pick = (x: typeof values[number] | null) => x && { name: x.name, seconds: x.seconds };
  const focusSeconds = [...FOCUS].reduce((a, c) => a + (f.categories[c] ?? 0), 0);
  const focusShare = f.total > 0 ? focusSeconds / f.total : 0;
  const perHour = f.switches / Math.max(0.25, f.total / 3600);
  const sessions = focusSessions(spans);
  const focus = sessions.reduce<typeof sessions[number] | null>((best, s) => !best || s.end - s.start > best.end - best.start ? s : best, null);
  let longestStretch: Facts['longestStretch'] = null;
  if (focus) {
    const inside = new Map<string, number>();
    for (const span of spans) if (span.end > focus.start && span.start < focus.end && FOCUS.has(categorizeSpan(span))) {
      inside.set(span.appName, (inside.get(span.appName) ?? 0) + Math.min(span.end, focus.end) - Math.max(span.start, focus.start));
    }
    const app = [...inside].reduce<[string, number] | null>((best, x) => !best || x[1] > best[1] ? x : best, null);
    longestStretch = { start: focus.start, seconds: focus.end - focus.start, app: app?.[0] ?? null };
  }
  const longest = focus ? focus.end - focus.start : 0;
  // Focus share carries most of the score, then depth, then calm switching.
  const score = f.total < 60 ? 0 : Math.round(Math.min(100, Math.max(0, 55 * focusShare + 25 * Math.min(1, longest / 5400) + 20 * Math.max(0, 1 - perHour / 60))));
  return { ...f, apps: values.map(pick).filter((x) => x != null).sort((a, b) => b.seconds - a.seconds),
    topFocusApp: pick(biggest(values.filter((x) => FOCUS.has(x.category)))), topLeisure: pick(biggest(values.filter((x) => x.category === 'leisure'))),
    focusShare, perHour, longest, longestStretch, deepSessions: sessions.filter((s) => s.end - s.start >= 1500).length, score };
}

const sortedCategories = (map: Record<string, number>) => Object.entries(map).sort((a, b) => b[1] - a[1]);

export function noun(category: string): string {
  return ({ code: 'code', writing: 'writing', design: 'design', research: 'reading', communication: 'messages',
    browsing: 'browsing', leisure: 'entertainment', utilities: 'utilities' } as Record<string, string>)[category] ?? 'odds and ends';
}
export function emoji(category: string): string {
  return ({ code: '💻', writing: '✍️', design: '🎨', research: '📚', communication: '💬', browsing: '🧭', leisure: '🎮', utilities: '🧰' } as Record<string, string>)[category] ?? '✨';
}
export function categoryLabel(category: string): string {
  return screenTimeCategory(category as never).label;
}
const switches = (n: number) => `${n} app ${n === 1 ? 'switch' : 'switches'}`;
function partOfDay(hour: number) {
  return hour < 5 ? 'Late night' : hour < 12 ? 'Morning' : hour < 17 ? 'Afternoon' : hour < 21 ? 'Evening' : 'Night';
}
function list(items: string[]) {
  if (!items.length) return 'nothing';
  if (items.length === 1) return items[0];
  return items.slice(0, -1).join(', ') + ' and ' + items[items.length - 1];
}
export function duration(seconds: number): string {
  const value = Math.max(0, Math.trunc(seconds));
  if (value < 3600) return `${Math.max(1, Math.trunc(value / 60))}m`;
  return value % 3600 < 60 ? `${Math.trunc(value / 3600)}h` : `${Math.trunc(value / 3600)}h ${Math.trunc((value % 3600) / 60)}m`;
}

type Zone = { hour(t: number): number; hourStart(t: number): number; clock(t: number): string };
const zones = new Map<string, Zone>();
/** Hours and clock times in the recording device's zone, as the Swift engine reads them. */
function clockZone(timeZone: string | null): Zone {
  const key = timeZone ?? '';
  const cached = zones.get(key);
  if (cached) return cached;
  const options = timeZone ? { timeZone } : {};
  const parts = new Intl.DateTimeFormat('en-US', { ...options, hourCycle: 'h23', hour: 'numeric', minute: 'numeric', second: 'numeric' });
  const clock = new Intl.DateTimeFormat('en-US', { ...options, hour: 'numeric', minute: '2-digit', hour12: true });
  const read = (t: number) => {
    const values = Object.fromEntries(parts.formatToParts(new Date(t * 1000)).map((p) => [p.type, p.value]));
    return { hour: Number(values.hour) % 24, minute: Number(values.minute), second: Number(values.second) };
  };
  const zone: Zone = {
    hour: (t) => read(t).hour,
    hourStart: (t) => { const r = read(t); return Math.floor(t) - r.minute * 60 - r.second; },
    clock: (t) => clock.format(new Date(t * 1000)).replace(/ /g, ' '),
  };
  zones.set(key, zone);
  return zone;
}
