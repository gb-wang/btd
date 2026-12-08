/**
 * The task input's syntax: one line becomes a work item. Tokens start at a word boundary
 * and are removed from the title when they resolve; one that does not resolve stays in
 * the title and is shown as unrecognised. Pure; capture.test.ts checks it.
 *
 *   #calc +calc   project, by identifier or name; a # that names no project is a label
 *   ~doing        state, by name or group (backlog, todo, doing, done, cancelled)
 *   !high !!      priority: !urgent !high !medium !low, !1–!4, !!! urgent, !! high, ! medium
 *   #design       label of the project, by name
 *   @fri          due date: @today @tomorrow @tmr @mon…@sun @next-week @+3d @+2w @nov20 @2026-11-20
 *   ^mon          start date, same forms as @
 *
 * Each also has a word form: project: (proj:), state: (status:), priority: (p:),
 * label: (tag:), due: and start:, as in due:fri or p:high; a space is allowed (p: high,
 * project: calc) and the one word after it is a token only when it resolves.
 * The date words (due:, start:, until:) also take a space and a phrase of up to three
 * words: due: today, due: next wednesday, start: in 2 weeks, due: dec 20. The longest
 * phrase that is a date wins; @ and ^ take one word, so @next-wed is the short form.
 */
import type { Label, Priority, State, StateGroup, WorkItemProject } from '@btd/shared/work-items';

export type TokenKind = 'project' | 'state' | 'priority' | 'label' | 'due' | 'start' | 'repeat' | 'until';
export type CaptureToken = { kind: TokenKind; start: number; end: number; text: string;
  /** What it resolved to ("Fri, Nov 13", "High"), or why not. */
  display: string; ok: boolean };
export type Capture = {
  name: string;
  projectId: string | null; stateId: string | null; priority: Priority | null;
  labelIds: string[]; targetDate: string | null; startDate: string | null;
  /** The dates a repeating line makes one work item for, each due that day; null when it does not repeat. */
  series: string[] | null;
  tokens: CaptureToken[];
};
export type CaptureContext = { projects: WorkItemProject[]; states: State[]; labels: Label[]; defaultProject: string | null; today: string;
  /** Where a series starts when the line names no due date, such as the calendar's selected day. */
  start?: string };

const KEYWORDS: Record<string, TokenKind> = { project: 'project', proj: 'project', state: 'state', status: 'state', priority: 'priority', p: 'priority',
  label: 'label', tag: 'label', due: 'due', start: 'start', every: 'repeat', until: 'until' };
const TOKEN = /(^|\s)((?:project|proj|state|status|priority|p|label|tag|due|start|every|until):[^\s]+|[+~!#@^][^\s]*)/gi;
const DAY_WORD = '(?:mon|tue|tues|wed|weds|thu|thur|thurs|fri|sat|sun)(?:day|nesday|sday|rsday|urday)?|day|daily|weekdays?|week|weekly|month|monthly';
/** "every tue and thu until dec 8": the same as every:tue,thu until:dec8, in plain words. */
const NATURAL_REPEAT = new RegExp(`(^|\\s)(every\\s+((?:${DAY_WORD})(?:\\s*(?:,|\\+|&|and)\\s*(?:${DAY_WORD}))*))(?:(\\s+)(until\\s+([a-z]{3,9}\\s+\\d{1,2}|\\S+)))?(?=\\s|$)`, 'gi');
const SERIES_LIMIT = 100;
/** due: start: until:, with or without a space; the phrase after it is read in parseCapture. */
const DATE_WORD = /(^|\s)(due|start|until):(\s*)/gi;
/** project: state: priority: label: with a space take one word, kept only when it resolves. */
const SPACED_WORD = /(^|\s)((project|proj|state|status|priority|p|label|tag):\s+)([^\s]+)/gi;
const DATE_KIND: Record<string, TokenKind> = { due: 'due', start: 'start', until: 'until' };
const norm = (s: string) => s.toLowerCase().replace(/[\s_-]+/g, '');
const PRIORITY_WORDS: Record<string, Priority> = { urgent: 'urgent', u: 'urgent', '1': 'urgent', high: 'high', h: 'high', '2': 'high',
  medium: 'medium', med: 'medium', m: 'medium', '3': 'medium', low: 'low', l: 'low', '4': 'low', none: 'none' };
const PRIORITY_LABEL: Record<Priority, string> = { urgent: 'Urgent', high: 'High', medium: 'Medium', low: 'Low', none: 'No priority' };
const GROUP_WORDS: Record<string, StateGroup> = { backlog: 'backlog', triage: 'backlog', todo: 'unstarted', unstarted: 'unstarted', open: 'unstarted',
  doing: 'started', started: 'started', inprogress: 'started', progress: 'started', wip: 'started',
  done: 'completed', completed: 'completed', complete: 'completed', finished: 'completed', cancelled: 'cancelled', canceled: 'cancelled' };
const WEEKDAY_WORDS: Record<string, number> = { sun: 0, sunday: 0, mon: 1, monday: 1, tue: 2, tues: 2, tuesday: 2, wed: 3, weds: 3, wednesday: 3,
  thu: 4, thur: 4, thurs: 4, thursday: 4, fri: 5, friday: 5, sat: 6, saturday: 6 };
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

const day = (iso: string) => new Date(iso + 'T12:00:00Z');
const iso = (d: Date) => d.toISOString().slice(0, 10);
export const addDays = (from: string, n: number) => { const d = day(from); d.setUTCDate(d.getUTCDate() + n); return iso(d); };
const valid = (y: number, m: number, d: number) => { const t = new Date(Date.UTC(y, m - 1, d, 12)); return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? iso(t) : null; };
/** A month and day without a year: this year, or next year once it has passed. */
const nextOf = (today: string, m: number, d: number) => {
  const year = Number(today.slice(0, 4));
  const value = valid(year, m, d);
  return value && value >= today ? value : valid(year + 1, m, d);
};

/** N months after `from`, on the same day or the month's last day. */
const addMonths = (from: string, n: number) => {
  const [y, m, d] = from.split('-').map(Number) as [number, number, number];
  const total = m - 1 + n, year = y + Math.floor(total / 12), month = (total % 12) + 1;
  for (let dd = d; dd >= 28; dd--) { const v = valid(year, month, dd); if (v) return v; }
  return valid(year, month, d)!;
};

/**
 * A date word or phrase relative to `today`, or null. Words: today, tomorrow, fri,
 * next-week, +3d, nov20, 2026-11-20. Phrases (spaces or hyphens): next wednesday (that
 * day in the week after this one, so next-week plus the weekday), this friday (same as
 * fri), in 3 days, in 2 weeks, in 1 month, dec 20, 20 dec.
 */
export function resolveDate(word: string, today: string): string | null {
  const w = word.toLowerCase().trim().replace(/\s+/g, ' ');
  if (w === 'today' || w === 'tod') return today;
  if (w === 'tomorrow' || w === 'tmr' || w === 'tom') return addDays(today, 1);
  if (w === 'yesterday') return addDays(today, -1);
  const weekday = day(today).getUTCDay();
  const nextMonday = addDays(today, ((8 - weekday) % 7) || 7);
  if (/^next[ -]?week$/.test(w)) return nextMonday;
  const wd = WEEKDAY_WORDS[w] ?? -1;
  if (wd >= 0) return addDays(today, (wd - weekday + 7) % 7);
  let m = /^(next|this)[ -]([a-z]+)$/.exec(w);
  if (m && WEEKDAY_WORDS[m[2]!] !== undefined) {
    const d = WEEKDAY_WORDS[m[2]!]!;
    return m[1] === 'this' ? addDays(today, (d - weekday + 7) % 7) : addDays(nextMonday, (d + 6) % 7);
  }
  m = /^in[ -](\d{1,3})[ -]?(d|days?|w|weeks?|m|months?)$/.exec(w);
  if (m) return m[2]!.startsWith('m') ? addMonths(today, Number(m[1])) : addDays(today, Number(m[1]) * (m[2]!.startsWith('w') ? 7 : 1));
  m = /^\+?(\d{1,3})([dw])$/.exec(w);
  if (m) return addDays(today, Number(m[1]) * (m[2] === 'w' ? 7 : 1));
  m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(w);
  if (m) return valid(Number(m[1]), Number(m[2]), Number(m[3]));
  m = /^(\d{1,2})[-/](\d{1,2})$/.exec(w);
  if (m) return nextOf(today, Number(m[1]), Number(m[2]));
  m = /^([a-z]{3})[a-z]*[ -]?(\d{1,2})$/.exec(w);
  if (m && MONTHS.includes(m[1]!)) return nextOf(today, MONTHS.indexOf(m[1]!) + 1, Number(m[2]));
  m = /^(\d{1,2})[ -]?([a-z]{3})[a-z]*$/.exec(w);
  if (m && MONTHS.includes(m[2]!)) return nextOf(today, MONTHS.indexOf(m[2]!) + 1, Number(m[1]));
  return null;
}

const dateDisplay = (value: string, today: string) => {
  const diff = Math.round((day(value).getTime() - day(today).getTime()) / 86_400_000);
  const text = day(value).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC', ...(value.slice(0, 4) !== today.slice(0, 4) ? { year: 'numeric' } : {}) });
  return diff === 0 ? `Today, ${text}` : diff === 1 ? `Tomorrow, ${text}` : text;
};

export function parseCapture(input: string, ctx: CaptureContext): Capture {
  const found: { kind: TokenKind; start: number; end: number; text: string; body: string; hash?: boolean }[] = [];
  // due: start: until: read the longest phrase of up to three words that is a date.
  for (const match of input.matchAll(DATE_WORD)) {
    const start = match.index! + match[1]!.length;
    const after = start + match[2]!.length + 1 + match[3]!.length;
    const words = [...input.slice(after).matchAll(/\S+/g)].slice(0, 3);
    if (!words.length || (!match[3] && words[0]!.index !== 0)) continue;
    let n = words.length;
    const clean = (k: number) => input.slice(after, after + words[k - 1]!.index! + words[k - 1]![0].length).replace(/[.,;:]+$/, '');
    while (n > 1 && !resolveDate(clean(n), ctx.today)) n--;
    // A space with nothing that reads as a date leaves the line alone, so "due: x" in prose stays prose.
    if (match[3] && !resolveDate(clean(n), ctx.today)) continue;
    const body = clean(n);
    found.push({ kind: DATE_KIND[match[2]!.toLowerCase()]!, start, end: after + body.length, text: input.slice(start, after + body.length), body });
  }
  const spaced = new Set<number>();
  for (const match of input.matchAll(SPACED_WORD)) {
    const start = match.index! + match[1]!.length;
    const body = match[4]!.replace(/[.,;:]+$/, '');
    if (!body || found.some((p) => start < p.end && p.start < start + match[2]!.length + body.length)) continue;
    spaced.add(start);
    found.push({ kind: KEYWORDS[match[3]!.toLowerCase()]!, start, end: start + match[2]!.length + body.length, text: match[2]! + body, body });
  }
  const phrases = found.slice();
  for (const match of input.matchAll(TOKEN)) {
    const text = match[2]!;
    const start = match.index! + match[1]!.length;
    if (phrases.some((p) => start >= p.start && start < p.end)) continue;
    const word = /^([a-z]+):/i.exec(text);
    const sigil = word ? word[0] : text[0]!;
    const body = text.slice(sigil.length).replace(/[.,;:]+$/, '');
    if (!body && sigil !== '!') continue;
    const kind: TokenKind = word ? KEYWORDS[word[1]!.toLowerCase()]!
      : sigil === '+' ? 'project' : sigil === '~' ? 'state' : sigil === '#' ? 'label' : sigil === '@' ? 'due' : sigil === '^' ? 'start' : 'priority';
    // A lone "!" word is medium, "!!" high, "!!!" urgent, "!word" by name; "it!" is punctuation (not at a word start).
    if (!word && kind === 'priority' && !/^!(!{0,2}|[a-z0-9]+)$/i.test(text)) continue;
    found.push({ kind, start, end: start + sigil.length + body.length, text: sigil + body, body, hash: sigil === '#' });
  }

  for (const match of input.matchAll(NATURAL_REPEAT)) {
    const start = match.index! + match[1]!.length;
    found.push({ kind: 'repeat', start, end: start + match[2]!.length, text: match[2]!, body: match[3]! });
    if (match[5]) {
      const at = start + match[2]!.length + match[4]!.length;
      found.push({ kind: 'until', start: at, end: at + match[5].length, text: match[5], body: match[6]!.replace(/\s+/g, '') });
    }
  }
  found.sort((a, b) => a.start - b.start);

  const tokens: CaptureToken[] = [];
  const out: Capture = { name: '', projectId: null, stateId: null, priority: null, labelIds: [], targetDate: null, startDate: null, series: null, tokens };
  let repeat: { token: CaptureToken; rule: RepeatRule } | null = null;
  let until: CaptureToken & { date: string } | null = null;
  const open = ctx.projects.filter((p) => !p.archived_on);

  // The project first: states and labels belong to it. A # names a project only exactly,
  // so a label is never caught by a project whose name merely starts the same.
  const exact = (body: string) => open.find((p) => norm(p.identifier) === norm(body)) ?? open.find((p) => norm(p.name) === norm(body));
  for (const t of found) if (t.hash && exact(t.body)) t.kind = 'project';
  for (const t of found.filter((f) => f.kind === 'project')) {
    const p = exact(t.body) ?? (t.hash ? undefined : open.find((p) => norm(p.name).startsWith(norm(t.body))));
    if (p && !out.projectId) out.projectId = p.id;
    tokens.push({ ...t, display: p ? p.name : `No project “${t.body}”`, ok: !!p && out.projectId === p.id });
  }
  const projectId = out.projectId ?? ctx.defaultProject;
  const states = ctx.states.filter((s) => s.project_id === projectId).sort((a, b) => a.sequence - b.sequence);
  for (const t of found) {
    if (t.kind === 'project') continue;
    if (t.kind === 'state') {
      const s = states.find((s) => norm(s.name) === norm(t.body))
        ?? (GROUP_WORDS[norm(t.body)] ? states.find((s) => s.group === GROUP_WORDS[norm(t.body)] && s.default) ?? states.find((s) => s.group === GROUP_WORDS[norm(t.body)]) : undefined)
        ?? states.find((s) => norm(s.name).startsWith(norm(t.body)));
      const ok = !!s && !out.stateId;
      if (ok) out.stateId = s!.id;
      tokens.push({ ...t, display: s ? s.name : `No state “${t.body}”`, ok });
    } else if (t.kind === 'priority') {
      const p = t.text === '!!!' || t.body === '!!!' ? 'urgent' : t.text === '!!' || t.body === '!!' ? 'high' : t.text === '!' ? 'medium' : PRIORITY_WORDS[t.body.replace(/^!/, '').toLowerCase()];
      const ok = !!p && !out.priority;
      if (ok) out.priority = p!;
      tokens.push({ ...t, display: p ? PRIORITY_LABEL[p] : `No priority “${t.body}”`, ok });
    } else if (t.kind === 'label') {
      const l = ctx.labels.find((l) => l.project_id === projectId && norm(l.name) === norm(t.body));
      const ok = !!l && !out.labelIds.includes(l.id);
      if (ok) out.labelIds.push(l!.id);
      tokens.push({ ...t, display: l ? l.name : `No label “${t.body}”`, ok });
    } else if (t.kind === 'repeat') {
      const rule = repeatRule(t.body);
      const token: CaptureToken = { ...t, display: rule ? rule.display : `Not a repeat “${t.body}”`, ok: !!rule && !repeat };
      if (rule && !repeat) repeat = { token, rule };
      tokens.push(token);
    } else if (t.kind === 'until') {
      const date = resolveDate(t.body, ctx.today);
      const token: CaptureToken = { ...t, display: date ? dateDisplay(date, ctx.today) : `Not a date “${t.body}”`, ok: !!date && !until };
      if (date && !until) until = Object.assign(token, { date });
      tokens.push(token);
    } else {
      const value = resolveDate(t.body, ctx.today);
      const key = t.kind === 'due' ? 'targetDate' : 'startDate';
      const ok = !!value && !out[key];
      if (ok) out[key] = value;
      tokens.push({ ...t, display: value ? dateDisplay(value, ctx.today) : `Not a date “${t.body}”`, ok });
    }
  }
  // A spaced keyword that names nothing was prose ("what is p: the point"), not a token.
  for (let i = tokens.length - 1; i >= 0; i--) if (spaced.has(tokens[i]!.start) && !tokens[i]!.ok) tokens.splice(i, 1);
  tokens.sort((a, b) => a.start - b.start);
  if (out.startDate && out.targetDate && out.startDate > out.targetDate) {
    const start = tokens.find((t) => t.kind === 'start' && t.ok)!;
    start.ok = false; start.display = 'Starts after it is due';
    out.startDate = null;
  }

  // A repeat makes the series from the due date (or the context's start) to until, four weeks by default.
  if (repeat) {
    const first = out.targetDate ?? ctx.start ?? ctx.today;
    const last = until?.date ?? addDays(first, 27);
    const dates = seriesDates(repeat.rule, first, last);
    if (dates.length) {
      out.series = dates;
      repeat.token.display = `${repeat.rule.display} until ${dateDisplay(dates.at(-1)!, ctx.today)} · ${dates.length} item${dates.length === 1 ? '' : 's'}`;
    } else { repeat.token.ok = false; repeat.token.display = 'No dates before it ends'; }
    if (until && !repeat.token.ok) until.ok = false;
  } else if (until) { until.ok = false; until.display = 'Until needs every'; }

  // The title: the input without resolved tokens.
  let name = '';
  let at = 0;
  for (const t of tokens.filter((t) => t.ok)) { name += input.slice(at, t.start); at = t.end; }
  name += input.slice(at);
  out.name = name.replace(/\s{2,}/g, ' ').trim();
  return out;
}

/** Where a line added inside a list or board group lands (docs/DESIGN.md#task-input). */
export type GroupDefaults = { projectId: string | null; stateId?: string; stateGroup?: StateGroup; priority?: Priority };
export type CapturedItem = { project_id: string; name: string; state_id?: string; priority?: Priority; label_ids?: string[]; target_date?: string; start_date?: string };

/**
 * The work item a captured line makes when added in a group. Tokens win; otherwise the
 * group's state and priority apply. A group state from another project is matched by its
 * state group in the project the line names. Null when there is no title or no project.
 */
export function capturedItem(capture: Capture, group: GroupDefaults, states: State[]): CapturedItem | null {
  const projectId = capture.projectId ?? group.projectId;
  if (!capture.name || !projectId) return null;
  const own = states.filter((s) => s.project_id === projectId).sort((a, b) => a.sequence - b.sequence);
  const groupState = group.stateId && own.some((s) => s.id === group.stateId) ? group.stateId
    : group.stateGroup ? (own.find((s) => s.group === group.stateGroup && s.default) ?? own.find((s) => s.group === group.stateGroup))?.id
    : undefined;
  const item: CapturedItem = { project_id: projectId, name: capture.name };
  const state = capture.stateId ?? groupState;
  if (state) item.state_id = state;
  const priority = capture.priority ?? group.priority;
  if (priority) item.priority = priority;
  if (capture.labelIds.length) item.label_ids = capture.labelIds;
  if (capture.targetDate) item.target_date = capture.targetDate;
  if (capture.startDate) item.start_date = capture.startDate;
  return item;
}

type RepeatRule = { kind: 'days'; days: Set<number>; display: string } | { kind: 'week' | 'month'; display: string };
const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** "tue,thu", "weekday", "week"…: what every: names, or null. */
function repeatRule(body: string): RepeatRule | null {
  const words = body.toLowerCase().split(/\s*(?:,|\+|&|\band\b)\s*/).filter(Boolean);
  if (words.length === 1 && /^(week|weekly)$/.test(words[0]!)) return { kind: 'week', display: 'Weekly' };
  if (words.length === 1 && /^(month|monthly)$/.test(words[0]!)) return { kind: 'month', display: 'Monthly' };
  const days = new Set<number>();
  for (const word of words) {
    if (/^(day|daily|everyday)$/.test(word)) [0, 1, 2, 3, 4, 5, 6].forEach((d) => days.add(d));
    else if (/^weekdays?$/.test(word)) [1, 2, 3, 4, 5].forEach((d) => days.add(d));
    else {
      const day = WEEKDAY_WORDS[word] ?? WEEKDAY_WORDS[word.slice(0, 3)];
      if (day === undefined || !/^(mon|tue|wed|thu|fri|sat|sun)/.test(word)) return null;
      days.add(day);
    }
  }
  if (!days.size) return null;
  const display = days.size === 7 ? 'Daily' : days.size === 5 && [1, 2, 3, 4, 5].every((d) => days.has(d)) && !days.has(0) && !days.has(6) ? 'Weekdays'
    : [...days].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)).map((d) => DAY_NAMES[d]).join(', ');
  return { kind: 'days', days, display };
}

/** The dates from first to last (both included) a rule names, at most SERIES_LIMIT. */
function seriesDates(rule: RepeatRule, first: string, last: string): string[] {
  const out: string[] = [];
  if (rule.kind === 'month') {
    const [y, m, d] = first.split('-').map(Number) as [number, number, number];
    for (let i = 0; out.length < SERIES_LIMIT; i++) {
      const date = valid(y + Math.floor((m - 1 + i) / 12), ((m - 1 + i) % 12) + 1, d);
      if (date === null) continue;
      if (date > last) break;
      out.push(date);
    }
    return out;
  }
  for (let date = first; date <= last && out.length < SERIES_LIMIT; date = addDays(date, rule.kind === 'week' ? 7 : 1)) {
    if (rule.kind === 'week' || (rule.kind === 'days' && rule.days.has(day(date).getUTCDay()))) out.push(date);
  }
  return out;
}
