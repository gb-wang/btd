/**
 * The task input's syntax: one line becomes a work item. Tokens start at a word boundary
 * and are removed from the title when they resolve; one that does not resolve stays in
 * the title and is shown as unrecognised. Pure; capture.test.ts checks it.
 *
 *   #calc +calc   project, by identifier or name; a # that names no project is a label
 *   ~doing        state, by name or group (backlog, todo, doing, done, cancelled)
 *   !high !!      priority: !urgent !high !medium !low, !1–!4, !!! urgent, !! high
 *   #design       label of the project, by name
 *   @fri          due date: @today @tomorrow @tmr @mon…@sun @next-week @+3d @+2w @nov20 @2026-11-20
 *   ^mon          start date, same forms as @
 *
 * Each also has a word form: project: (proj:), state: (status:), priority: (p:),
 * label: (tag:), due: and start:, as in due:fri or p:high.
 */
import type { Label, Priority, State, StateGroup, WorkItemProject } from '@btd/shared/work-items';

export type TokenKind = 'project' | 'state' | 'priority' | 'label' | 'due' | 'start';
export type CaptureToken = { kind: TokenKind; start: number; end: number; text: string;
  /** What it resolved to ("Fri, Nov 13", "High"), or why not. */
  display: string; ok: boolean };
export type Capture = {
  name: string;
  projectId: string | null; stateId: string | null; priority: Priority | null;
  labelIds: string[]; targetDate: string | null; startDate: string | null;
  tokens: CaptureToken[];
};
export type CaptureContext = { projects: WorkItemProject[]; states: State[]; labels: Label[]; defaultProject: string | null; today: string };

const KEYWORDS: Record<string, TokenKind> = { project: 'project', proj: 'project', state: 'state', status: 'state', priority: 'priority', p: 'priority',
  label: 'label', tag: 'label', due: 'due', start: 'start' };
const TOKEN = /(^|\s)((?:project|proj|state|status|priority|p|label|tag|due|start):[^\s]+|[+~!#@^][^\s]*)/gi;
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

/** A date word relative to `today`, or null. */
export function resolveDate(word: string, today: string): string | null {
  const w = word.toLowerCase();
  if (w === 'today' || w === 'tod') return today;
  if (w === 'tomorrow' || w === 'tmr' || w === 'tom') return addDays(today, 1);
  if (w === 'yesterday') return addDays(today, -1);
  const weekday = day(today).getUTCDay();
  if (w === 'next-week' || w === 'nextweek') return addDays(today, ((8 - weekday) % 7) || 7);
  const wd = WEEKDAY_WORDS[w] ?? -1;
  if (wd >= 0) return addDays(today, (wd - weekday + 7) % 7);
  let m = /^\+?(\d{1,3})([dw])$/.exec(w);
  if (m) return addDays(today, Number(m[1]) * (m[2] === 'w' ? 7 : 1));
  m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(w);
  if (m) return valid(Number(m[1]), Number(m[2]), Number(m[3]));
  m = /^(\d{1,2})[-/](\d{1,2})$/.exec(w);
  if (m) return nextOf(today, Number(m[1]), Number(m[2]));
  m = /^([a-z]{3})[a-z]*-?(\d{1,2})$/.exec(w);
  if (m && MONTHS.includes(m[1]!)) return nextOf(today, MONTHS.indexOf(m[1]!) + 1, Number(m[2]));
  m = /^(\d{1,2})-?([a-z]{3})[a-z]*$/.exec(w);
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
  for (const match of input.matchAll(TOKEN)) {
    const text = match[2]!;
    const start = match.index! + match[1]!.length;
    const word = /^([a-z]+):/i.exec(text);
    const sigil = word ? word[0] : text[0]!;
    const body = text.slice(sigil.length).replace(/[.,;:]+$/, '');
    if (!body && sigil !== '!') continue;
    const kind: TokenKind = word ? KEYWORDS[word[1]!.toLowerCase()]!
      : sigil === '+' ? 'project' : sigil === '~' ? 'state' : sigil === '#' ? 'label' : sigil === '@' ? 'due' : sigil === '^' ? 'start' : 'priority';
    // "!" alone is punctuation; "!!" and "!!!" and "!word" are priority.
    if (!word && kind === 'priority' && !/^!(!{1,2}|[a-z0-9]+)$/i.test(text)) continue;
    found.push({ kind, start, end: start + sigil.length + body.length, text: sigil + body, body, hash: sigil === '#' });
  }

  const tokens: CaptureToken[] = [];
  const out: Capture = { name: '', projectId: null, stateId: null, priority: null, labelIds: [], targetDate: null, startDate: null, tokens };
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
      const p = t.text === '!!!' || t.body === '!!!' ? 'urgent' : t.text === '!!' || t.body === '!!' ? 'high' : PRIORITY_WORDS[t.body.replace(/^!/, '').toLowerCase()];
      const ok = !!p && !out.priority;
      if (ok) out.priority = p!;
      tokens.push({ ...t, display: p ? PRIORITY_LABEL[p] : `No priority “${t.body}”`, ok });
    } else if (t.kind === 'label') {
      const l = ctx.labels.find((l) => l.project_id === projectId && norm(l.name) === norm(t.body));
      const ok = !!l && !out.labelIds.includes(l.id);
      if (ok) out.labelIds.push(l!.id);
      tokens.push({ ...t, display: l ? l.name : `No label “${t.body}”`, ok });
    } else {
      const value = resolveDate(t.body, ctx.today);
      const key = t.kind === 'due' ? 'targetDate' : 'startDate';
      const ok = !!value && !out[key];
      if (ok) out[key] = value;
      tokens.push({ ...t, display: value ? dateDisplay(value, ctx.today) : `Not a date “${t.body}”`, ok });
    }
  }
  tokens.sort((a, b) => a.start - b.start);
  if (out.startDate && out.targetDate && out.startDate > out.targetDate) {
    const start = tokens.find((t) => t.kind === 'start' && t.ok)!;
    start.ok = false; start.display = 'Starts after it is due';
    out.startDate = null;
  }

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
