/**
 * Task schedules: repeat rules and the plain-English phrases the editor turns
 * into task tokens. Markdown stays the source of truth, so a schedule is two
 * tokens on the task line:
 *
 *   - [ ] calc review due:2026-10-29 every:1w-thu/20
 *
 * `every:` is `<n><unit>[-<days>][/<limit>]`: unit `d`/`w`/`m`/`y`, weekly
 * days `mon,thu`, and a limit that is either the occurrences left (this one
 * included) or the last date (`/2027-09-20`). Typed shorthand works too:
 * `every:thu`, `every:other-thu`, `every:weekdays`, `every:month/12`.
 *
 * Completing a repeating line leaves it done (history, done counts) and adds
 * the next occurrence as a new open line right below it (`completeRepeat`).
 */
import { dateKey, resolveTaskDate } from './lineTasks';

export type RepeatUnit = 'd' | 'w' | 'm' | 'y';
export type RepeatRule = {
  /** Every `n` units. */
  n: number;
  unit: RepeatUnit;
  /** Weekly only: weekdays (0 = Sunday), Monday-first order. */
  days?: number[];
  /** Occurrences left, this one included. */
  count?: number;
  /** The last day an occurrence may fall on. */
  until?: string;
};

/** How many times a repeat runs when nothing says otherwise (Settings can change it; 0 = forever). */
export const DEFAULT_REPEAT_TIMES = 20;

const DAY_CODES = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const DAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DAY_NAMES = new Map(Object.entries({
  sun: 0, sunday: 0, mon: 1, monday: 1, tue: 2, tues: 2, tuesday: 2, wed: 3, weds: 3, wednesday: 3,
  thu: 4, thur: 4, thurs: 4, thursday: 4, fri: 5, friday: 5, sat: 6, saturday: 6,
}));
const MONTHS = new Map(Object.entries({
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4, may: 5, jun: 6, june: 6,
  jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9, september: 9, oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12,
}));
const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const NUMBER_WORDS = new Map(Object.entries({
  a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, fifteen: 15, twenty: 20, thirty: 30,
  first: 1, second: 2, third: 3, fourth: 4, fifth: 5, other: 2,
}));
const WEEKDAYS = [1, 2, 3, 4, 5];
const mondayIndex = (day: number) => (day + 6) % 7;
const byMonday = (days: number[]) => [...new Set(days)].sort((a, b) => mondayIndex(a) - mondayIndex(b));

function parseKey(key: string): Date {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d);
}
function addDays(key: string, days: number): string {
  const d = parseKey(key); return dateKey(new Date(d.getFullYear(), d.getMonth(), d.getDate() + days));
}
/** Months later, on the same day or the month's last day (Jan 31 → Feb 28). */
function addMonths(key: string, months: number): string {
  const d = parseKey(key);
  const last = new Date(d.getFullYear(), d.getMonth() + months + 1, 0).getDate();
  return dateKey(new Date(d.getFullYear(), d.getMonth() + months, Math.min(d.getDate(), last)));
}

// ── `every:` tokens ──────────────────────────────────────────────────────

function dayList(value: string): number[] | undefined {
  const days = value.split(',').map(part => DAY_NAMES.get(part.replace(/s$/, '')) ?? DAY_NAMES.get(part));
  return days.length && days.every(d => d !== undefined) ? byMonday(days as number[]) : undefined;
}

/** An `every:` value (canonical or shorthand), or undefined when it isn't one. */
export function parseRepeat(value: string, now = new Date()): RepeatRule | undefined {
  const [body, limit, extra] = value.toLowerCase().split('/');
  if (extra !== undefined || !body) return undefined;
  let rule: RepeatRule | undefined;
  const named: Record<string, RepeatRule> = {
    day: { n: 1, unit: 'd' }, daily: { n: 1, unit: 'd' }, week: { n: 1, unit: 'w' }, weekly: { n: 1, unit: 'w' },
    biweekly: { n: 2, unit: 'w' }, month: { n: 1, unit: 'm' }, monthly: { n: 1, unit: 'm' },
    year: { n: 1, unit: 'y' }, yearly: { n: 1, unit: 'y' }, annually: { n: 1, unit: 'y' },
    weekday: { n: 1, unit: 'w', days: WEEKDAYS }, weekdays: { n: 1, unit: 'w', days: WEEKDAYS },
    weekend: { n: 1, unit: 'w', days: [6, 0] },
  };
  const other = /^other-(.+)$/.exec(body);
  const parts = /^(\d{1,3})([dwmy])(?:-([a-z,]+))?$/.exec(body);
  if (named[body]) rule = { ...named[body] };
  else if (other) {
    const inner = parseRepeat(other[1], now);
    if (inner && inner.n === 1) rule = { ...inner, n: 2 };
  } else if (parts) {
    const days = parts[3] ? dayList(parts[3]) : undefined;
    if (+parts[1] >= 1 && (!parts[3] || (days && parts[2] === 'w'))) rule = { n: +parts[1], unit: parts[2] as RepeatUnit, ...(days ? { days } : {}) };
  } else {
    const days = dayList(body);
    if (days) rule = { n: 1, unit: 'w', days };
  }
  if (!rule) return undefined;
  if (limit === undefined || limit === '') return rule;
  if (/^\d{1,4}$/.test(limit)) return +limit >= 1 ? { ...rule, count: +limit } : undefined;
  const until = resolveTaskDate(limit, now);
  return until ? { ...rule, until } : undefined;
}

/** The canonical `every:` value: `1w-thu/20`, `2w-mon,thu/2027-09-20`, `1m`. */
export function formatRepeat(rule: RepeatRule): string {
  const days = rule.unit === 'w' && rule.days?.length ? `-${byMonday(rule.days).map(d => DAY_CODES[d]).join(',')}` : '';
  const limit = rule.count ? `/${rule.count}` : rule.until ? `/${rule.until}` : '';
  return `${rule.n}${rule.unit}${days}${limit}`;
}

/** `Daily`, `Weekdays`, `Every Thu`, `Every other Thu`, `Every 3 weeks on Mon, Thu`, `Monthly`. */
export function repeatLabel(rule: RepeatRule): string {
  const days = rule.unit === 'w' && rule.days?.length ? byMonday(rule.days) : null;
  const dayText = days?.map(d => DAY_SHORT[d]).join(', ');
  const isWeekdays = days?.length === 5 && WEEKDAYS.every(d => days.includes(d));
  const unitWord = { d: 'day', w: 'week', m: 'month', y: 'year' }[rule.unit];
  if (rule.n === 1) {
    if (isWeekdays) return 'Weekdays';
    if (days) return `Every ${dayText}`;
    return { d: 'Daily', w: 'Weekly', m: 'Monthly', y: 'Yearly' }[rule.unit];
  }
  if (rule.n === 2 && days) return isWeekdays ? 'Every other week on weekdays' : `Every other ${dayText}`;
  if (rule.n === 2) return `Every other ${unitWord}`;
  return `Every ${rule.n} ${unitWord}s${days ? ` on ${dayText}` : ''}`;
}

/** `20 times`, `until Sep 20`, `forever`. */
export function repeatLimitLabel(rule: RepeatRule, now = new Date()): string {
  if (rule.count) return rule.count === 1 ? 'last time' : `${rule.count} times`;
  if (rule.until) {
    const d = parseKey(rule.until);
    return `until ${MONTH_SHORT[d.getMonth()]} ${d.getDate()}${d.getFullYear() === now.getFullYear() ? '' : `, ${d.getFullYear()}`}`;
  }
  return 'forever';
}

/** The first day on or after `from` the rule lands on. */
export function firstOccurrence(rule: RepeatRule, from: string): string {
  if (rule.unit !== 'w' || !rule.days?.length) return from;
  for (let i = 0; i < 7; i++) {
    const key = addDays(from, i);
    if (rule.days.includes(parseKey(key).getDay())) return key;
  }
  return from;
}

/** The occurrence after `due`. */
export function nextOccurrence(rule: RepeatRule, due: string): string {
  if (rule.unit === 'd') return addDays(due, rule.n);
  if (rule.unit === 'm') return addMonths(due, rule.n);
  if (rule.unit === 'y') return addMonths(due, rule.n * 12);
  if (!rule.days?.length) return addDays(due, 7 * rule.n);
  const days = byMonday(rule.days);
  const at = mondayIndex(parseKey(due).getDay());
  const later = days.find(d => mondayIndex(d) > at);
  if (later !== undefined) return addDays(due, mondayIndex(later) - at);
  return addDays(due, 7 * rule.n - at + mondayIndex(days[0]));
}

/** The next occurrence and the rule it carries, or null when the repeat has run out. */
export function advanceRepeat(rule: RepeatRule, due: string): { due: string; rule: RepeatRule } | null {
  if (rule.count !== undefined && rule.count <= 1) return null;
  const next = nextOccurrence(rule, due);
  if (rule.until && next > rule.until) return null;
  return { due: next, rule: rule.count ? { ...rule, count: rule.count - 1 } : rule };
}

// ── Completing a repeating line ──────────────────────────────────────────

const repeatToken = /(^|\s)every:(\S+)/i;
const dueTokenOne = /(^|\s)due:(\S+)/i;

/** The line text's repeat rule, if it has a valid `every:` token. */
export function lineRepeat(text: string, now = new Date()): RepeatRule | undefined {
  const raw = repeatToken.exec(text)?.[2];
  return raw ? parseRepeat(raw, now) : undefined;
}

/**
 * For a task line's text (after the checkbox) that was just completed: the
 * text the done line keeps (its `every:` dropped, so it never repeats twice)
 * and the text of the next occurrence, or null when it doesn't repeat (any
 * more). Text that only reads tokens, so marks and tags come along as typed.
 */
export function rollRepeat(text: string, now = new Date()): { done: string; next: string | null } | null {
  const rule = lineRepeat(text, now);
  if (!rule) return null;
  const dueRaw = dueTokenOne.exec(text)?.[2];
  const due = (dueRaw && resolveTaskDate(dueRaw, now)) || dateKey(now);
  const done = text.replace(repeatToken, '$1').replace(/\s{2,}/g, ' ').trimEnd();
  const step = advanceRepeat(rule, due);
  if (!step) return { done, next: null };
  return { done, next: setScheduleTokens(text, step.due, step.rule) };
}

/** Replaces (or appends) the line's `due:` and, when given, `every:` tokens. `rule: null` removes the repeat. */
export function setScheduleTokens(text: string, due: string | null | undefined, rule?: RepeatRule | null): string {
  let out = text;
  if (due !== undefined) {
    const token = `due:${due ?? 'none'}`;
    out = dueTokenOne.test(out) ? out.replace(dueTokenOne, (_f, lead) => `${lead}${token}`) : `${out.trimEnd()} ${token}`;
  }
  if (rule === null) out = out.replace(repeatToken, '$1');
  else if (rule) {
    const token = `every:${formatRepeat(rule)}`;
    out = repeatToken.test(out) ? out.replace(repeatToken, (_f, lead) => `${lead}${token}`) : `${out.trimEnd()} ${token}`;
  }
  return out.replace(/[ \t]{2,}/g, ' ').trimEnd();
}

// ── Plain-English phrases ────────────────────────────────────────────────

export type SchedulePhrase = {
  /** Where the phrase sits in the text it was found in. */
  from: number;
  to: number;
  due: string;
  repeat?: RepeatRule;
};

type Word = { text: string; from: number; to: number };

/** Kept after a phrase: tags, `!` marks and tokens (`#dev`, `!!`, `due:fri`). */
const TRAILING = /^(#\S+|!{1,3}|due:\S+|every:\S+)$/i;
/** Weekday abbreviations that are ordinary words on their own ("in the sun"). */
const BARE_AMBIGUOUS = new Set(['sun', 'sat']);
const MAX_PHRASE_WORDS = 10;

class Reader {
  i = 0;
  constructor(readonly words: string[], readonly now: Date) {}
  get done() { return this.i >= this.words.length; }
  peek(offset = 0) { return this.words[this.i + offset]; }
  take(...options: string[]) {
    if (options.includes(this.peek())) { this.i++; return true; }
    return false;
  }
  attempt<T>(fn: () => T | undefined): T | undefined {
    const at = this.i;
    const value = fn();
    if (value === undefined) this.i = at;
    return value;
  }
}

const today = (now: Date) => dateKey(now);

function number(word: string | undefined): number | undefined {
  if (!word) return undefined;
  const digits = /^(\d{1,3})(?:st|nd|rd|th)?$/.exec(word);
  if (digits) return +digits[1] || undefined;
  return NUMBER_WORDS.get(word);
}

function unitOf(word: string | undefined): RepeatUnit | undefined {
  if (!word) return undefined;
  return ({ day: 'd', days: 'd', week: 'w', weeks: 'w', wk: 'w', wks: 'w', month: 'm', months: 'm', year: 'y', years: 'y' } as Record<string, RepeatUnit>)[word];
}

/** A weekday name, plural too (thursdays). */
function weekday(word: string | undefined): number | undefined {
  if (!word) return undefined;
  return DAY_NAMES.get(word) ?? DAY_NAMES.get(word.replace(/s$/, ''));
}

/**
 * A date: today, tmr, fri, next week, in 3 days, 9/27, oct 2, 2 october.
 * `bare`: nothing before it (no due/by/on), so `sun` and `sat` stay words.
 */
function readDate(r: Reader, bare = false): string | undefined {
  const now = r.now;
  const word = r.peek();
  if (!word) return undefined;
  const plus = (days: number) => addDays(today(now), days);
  if (r.take('today', 'tonight')) return plus(0);
  if (r.take('tomorrow', 'tmr', 'tmrw', 'tmw')) return plus(1);
  if (r.take('weekend')) return firstOccurrence({ n: 1, unit: 'w', days: [6] }, today(now));
  if (word === 'this' || word === 'next') {
    return r.attempt(() => {
      r.i++;
      const target = r.peek();
      if (target === 'weekend') { r.i++; const sat = firstOccurrence({ n: 1, unit: 'w', days: [6] }, today(now)); return word === 'next' ? addDays(sat, 7) : sat; }
      if (target === 'week' && word === 'next') { r.i++; return plus(7 - mondayIndex(now.getDay())); }
      if (target === 'month' && word === 'next') { r.i++; return dateKey(new Date(now.getFullYear(), now.getMonth() + 1, 1)); }
      const day = weekday(target);
      if (day === undefined) return undefined;
      r.i++;
      if (word === 'this') return firstOccurrence({ n: 1, unit: 'w', days: [day] }, today(now));
      // "next thu": that day in next week (Monday-first).
      return plus(7 - mondayIndex(now.getDay()) + mondayIndex(day));
    });
  }
  if (word === 'in') {
    return r.attempt(() => {
      r.i++;
      const compact = /^(\d{1,3})([dw])$/.exec(r.peek() ?? '');
      if (compact) { r.i++; return plus(+compact[1] * (compact[2] === 'w' ? 7 : 1)); }
      const n = number(r.peek());
      const unit = unitOf(r.peek(1));
      if (!n || !unit) return undefined;
      r.i += 2;
      if (unit === 'd') return plus(n);
      if (unit === 'w') return plus(7 * n);
      return addMonths(today(now), unit === 'm' ? n : 12 * n);
    });
  }
  const day = DAY_NAMES.get(word);
  if (day !== undefined && !(bare && BARE_AMBIGUOUS.has(word))) {
    r.i++;
    return firstOccurrence({ n: 1, unit: 'w', days: [day] }, today(now));
  }
  // Numeric dates need a separator (9/27, 2026-10-02): bare digits are too often just numbers.
  if (/^\d{1,4}[/.-]\d{1,2}(?:[/.-]\d{2,4})?$/.test(word)) {
    const date = resolveTaskDate(word, now);
    if (date) { r.i++; return date; }
    return undefined;
  }
  return r.attempt(() => {
    // oct 2 [2027] | 2 oct [2027] | october 2nd
    let month = MONTHS.get(word.replace(/\.$/, ''));
    let dayOfMonth: number | undefined;
    if (month) { r.i++; dayOfMonth = number(r.peek()); }
    else { dayOfMonth = number(word); if (dayOfMonth !== undefined && /^\d/.test(word)) { r.i++; month = MONTHS.get(r.peek() ?? ''); } }
    if (!month || !dayOfMonth || dayOfMonth > 31) return undefined;
    r.i++;
    const year = /^\d{4}$/.test(r.peek() ?? '') ? +r.peek()! : undefined;
    if (year) r.i++;
    return resolveTaskDate(year ? `${year}-${month}-${dayOfMonth}` : `${month}/${dayOfMonth}`, now) ?? undefined;
  });
}

/** A whole typed date in plain English (`dec 18`, `next thu`, `in 3 days`), for pickers' text fields. */
export function parseDatePhrase(text: string, now = new Date()): string | undefined {
  const words = text.toLowerCase().split(/[\s,]+/).filter(Boolean);
  if (!words.length) return undefined;
  const r = new Reader(words, now);
  r.take('due', 'by', 'on', 'until', 'till');
  const date = readDate(r);
  return date && r.done ? date : undefined;
}

/** mon, mon and thu, mon wed fri, thursdays. */
function readDays(r: Reader): number[] | undefined {
  const days: number[] = [];
  for (;;) {
    const day = weekday(r.peek());
    if (day === undefined) break;
    days.push(day); r.i++;
    if (!r.take('and', '&') && weekday(r.peek()) === undefined) break;
  }
  return days.length ? byMonday(days) : undefined;
}

/** daily, weekly, every other thu, every 3 days, every mon and thu, every weekday, biweekly. */
function readRepeat(r: Reader): RepeatRule | undefined {
  if (r.take('daily', 'everyday')) return { n: 1, unit: 'd' };
  if (r.take('weekly')) return { n: 1, unit: 'w' };
  if (r.take('biweekly', 'fortnightly')) return { n: 2, unit: 'w' };
  if (r.take('monthly')) return { n: 1, unit: 'm' };
  if (r.take('yearly', 'annually')) return { n: 1, unit: 'y' };
  if (r.peek() !== 'every') return undefined;
  return r.attempt(() => {
    r.i++;
    if (r.take('weekday', 'weekdays')) return { n: 1, unit: 'w', days: WEEKDAYS };
    if (r.take('weekend', 'weekends')) return { n: 1, unit: 'w', days: [6, 0] };
    const unit = unitOf(r.peek());
    if (unit) { r.i++; return { n: 1, unit }; }
    const n = number(r.peek());
    if (n !== undefined && r.peek() !== 'a' && r.peek() !== 'an') {
      r.i++;
      const counted = unitOf(r.peek());
      if (counted) {
        r.i++;
        if (counted === 'w' && r.take('on')) {
          const days = readDays(r);
          if (!days) return undefined;
          return { n, unit: 'w', days };
        }
        return { n, unit: counted };
      }
      if (r.take('weekday', 'weekdays')) return { n, unit: 'w', days: WEEKDAYS };
      const days = readDays(r);
      return days ? { n, unit: 'w', days } : undefined;
    }
    const days = readDays(r);
    return days ? { n: 1, unit: 'w', days } : undefined;
  });
}

/** until 9/20 · for 15 times · 15 times · x15 · for 10 weeks · forever. Returns the patch and whether a limit was read. */
function readLimit(r: Reader, start: () => string): Partial<RepeatRule> | 'forever' | undefined {
  if (r.take('forever', 'indefinitely')) return 'forever';
  const word = r.peek();
  if (word && ['until', 'till', 'til', 'through', 'thru', 'ending', 'ends'].includes(word)) {
    return r.attempt(() => { r.i++; r.take('on'); const date = readDate(r); return date ? { until: date } : undefined; });
  }
  const compact = /^(?:x(\d{1,4})|(\d{1,4})x)$/.exec(word ?? '');
  if (compact) { r.i++; const n = +(compact[1] ?? compact[2]); return n >= 1 ? { count: n } : undefined; }
  return r.attempt(() => {
    r.take('for');
    const n = number(r.peek());
    if (!n || r.peek() === 'other') return undefined;
    r.i++;
    if (r.take('times', 'time', 'x', 'occurrences', 'reps')) return { count: n };
    const unit = unitOf(r.peek());
    if (!unit) return undefined;
    r.i++;
    const from = start();
    const end = unit === 'd' ? addDays(from, n - 1) : unit === 'w' ? addDays(from, 7 * n - 1) : addDays(addMonths(from, unit === 'm' ? n : 12 * n), -1);
    return { until: end };
  });
}

/** The whole word list as one schedule phrase, or undefined. */
function readPhrase(words: string[], now: Date, defaultTimes: number): Omit<SchedulePhrase, 'from' | 'to'> | undefined {
  const r = new Reader(words, now);
  const repeat = readRepeat(r);
  if (!repeat) {
    const bare = !r.take('due', 'by', 'on', 'before');
    const due = readDate(r, bare);
    return due && r.done ? { due } : undefined;
  }
  let start: string | undefined;
  let limit: Partial<RepeatRule> | 'forever' | undefined;
  const begin = () => start ?? today(now);
  // "starting 11/5" and the limit may come in either order.
  for (let pass = 0; pass < 2 && !r.done; pass++) {
    if (!start && r.peek() && ['starting', 'from', 'beginning', 'start'].includes(r.peek())) {
      const date = r.attempt(() => { r.i++; r.take('on'); return readDate(r); });
      if (date) { start = date; continue; }
    }
    if (!limit) { limit = readLimit(r, () => firstOccurrence(repeat, begin())); if (limit) continue; }
    break;
  }
  if (!r.done) return undefined;
  const rule: RepeatRule = { ...repeat, ...(limit && limit !== 'forever' ? limit : {}) };
  if (!limit && defaultTimes > 0) rule.count = defaultTimes;
  const due = firstOccurrence(rule, begin());
  if (rule.until && rule.until < due) return undefined;
  return { due, repeat: rule };
}

/**
 * The schedule phrase at the end of a task's text — before any trailing tags,
 * `!` marks and tokens — or right after leading `!` marks, or null. At least
 * one other word (or a `!` mark) must stay, so a line that is only "tomorrow"
 * stays a task called tomorrow. Marks may be glued on (`!!today`).
 *
 *   "calc review sheet creation today"          → due today
 *   "finish chap 6 by fri #school !!"           → due Friday
 *   "lab meeting every other thu for 15 times"  → due next Thu, every:2w-thu/15
 *   "pay rent monthly until 9/20"               → due today, every:1m/<next Sep 20>
 */
export function findSchedulePhrase(text: string, now = new Date(), defaultTimes = DEFAULT_REPEAT_TIMES): SchedulePhrase | null {
  const words: Word[] = [];
  for (const m of text.matchAll(/[^\s,]+/g)) {
    // Importance marks glued to a word are words of their own: `!!today`, `today!!`.
    let from = m.index!, to = from + m[0].length;
    const lead = /^!{1,3}(?![!=])/.exec(m[0])?.[0].length ?? 0;
    const trail = /[^!]!{2,3}$/.test(m[0]) ? /!+$/.exec(m[0])![0].length : 0;
    if (lead && lead < m[0].length) { words.push({ text: m[0].slice(0, lead), from, to: from + lead }); from += lead; }
    if (trail && to - trail > from) { words.push({ text: text.slice(from, to - trail), from, to: to - trail }); from = to - trail; }
    words.push({ text: text.slice(from, to), from, to });
  }
  let tail = words.length;
  while (tail > 0 && TRAILING.test(words[tail - 1].text)) tail--;
  const lower = words.slice(0, tail).map(w => w.text.toLowerCase().replace(/[.;:]+$/, ''));
  for (let start = Math.max(1, tail - MAX_PHRASE_WORDS); start < tail; start++) {
    const found = readPhrase(lower.slice(start, tail), now, defaultTimes);
    if (found) return { ...found, from: words[start].from, to: words[tail - 1].to };
  }
  // Marks first, then the date, then the title: `!!today call mom`.
  if (tail > 1 && /^!{1,3}$/.test(words[0].text)) {
    for (let end = Math.min(tail, 1 + MAX_PHRASE_WORDS); end > 1; end--) {
      const found = readPhrase(lower.slice(1, end), now, defaultTimes);
      if (found) return { ...found, from: words[1].from, to: words[end - 1].to };
    }
  }
  return null;
}

/**
 * Writes the phrase as tokens: the phrase leaves the title and `due:` (plus
 * `every:` for a repeat) take its meaning. A date phrase keeps any repeat the
 * line already has.
 */
export function applySchedulePhrase(text: string, phrase: SchedulePhrase): string {
  const rest = `${text.slice(0, phrase.from).trimEnd()} ${text.slice(phrase.to).trimStart()}`.trim();
  return setScheduleTokens(rest, phrase.due, phrase.repeat);
}
