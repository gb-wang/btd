/** Markdown is the task source of truth. Dates stay beside their task in the body. */
import { rollRepeat } from './taskSchedule';
/** `- [ ]` open, `- [/]` doing (in progress), `- [x]` done. */
export type TaskStatus = 'backlog' | 'open' | 'doing' | 'done';
/** 0 none, 1 `!` important, 2 `!!` very important, 3 `!!!` most important. */
export type Importance = 0 | 1 | 2 | 3;
/** 0 none, 1 due within two days, 2 due today, 3 overdue. */
export type Urgency = 0 | 1 | 2 | 3;
/**
 * `importance`: the line's standalone `!`, `!!` or `!!!` (removed from `text`,
 * like `due:`); `important` is importance > 0. `repeat`: the raw `every:`
 * value (see taskSchedule), also removed from `text`.
 */
export type LineTask = { line: number; text: string; checked: boolean; status: TaskStatus; important: boolean; importance: Importance; due: string | null; explicitDue?: string | null; repeat?: string | null; key: string };
/**
 * An importance mark: `!`, `!!` or `!!!` standing alone or glued to the start
 * of a word (`calc hw !! due:tmr`, `!!today`, `!call mom`), or `!!`/`!!!` glued
 * to the end of one (`call mom!!`). A lone `!` after a word stays punctuation
 * (`hi!`), and `!=` / `!!!!` stay text. Match `[0]` is the marks alone.
 */
export const IMPORTANCE_MARKS = /(?<=^|\s)!{1,3}(?![!=])|(?<=[^\s!])!{2,3}(?=\s|$)/g;
/** The importance marks in `text`, left to right. */
export function importanceMarks(text: string): { from: number; to: number; level: Importance }[] {
  return [...text.matchAll(IMPORTANCE_MARKS)].map(m => ({ from: m.index!, to: m.index! + m[0].length, level: m[0].length as Importance }));
}
/** `text` with its importance marks removed and spaces tidied. */
export function stripImportance(text: string): string {
  return text.replace(IMPORTANCE_MARKS, '').replace(/[ \t]{2,}/g, ' ').trim();
}
/**
 * Stage tags on a task line set its checkbox and are dropped, so they never
 * become tags: `#back`/`#backlog`, `#todo`, `#doing`, `#done`. The last wins.
 */
export const STAGE_TAGS: Record<string, TaskStatus> = { back: 'backlog', backlog: 'backlog', todo: 'open', doing: 'doing', done: 'done' };
export const STAGE_TAG = /(^|\s)#(backlog|back|todo|doing|done)(?=\s|$)/gi;
/** A task line's text without its stage tags, and the stage the last one names. */
export function takeStageTags(text: string): { text: string; status: TaskStatus | null } {
  let status: TaskStatus | null = null;
  const rest = text.replace(STAGE_TAG, (_full, lead: string, tag: string) => { status = STAGE_TAGS[tag.toLowerCase()]; return lead; });
  return { text: status ? rest.replace(/[ \t]{2,}/g, ' ').trim() : text, status };
}
/**
 * Ordinary `#tags` on a task line. A tag is a word of letters, digits, `_`,
 * `-` or `/` (`#school/calc` is one tag with a path) and holds at least one
 * letter, so `#42` stays an issue reference. Stage tags are not tags, and a
 * `#` that starts a heading or a URL fragment is left alone.
 */
export const TAG_TOKEN = /(^|\s)#([\p{L}\p{N}_/-]*\p{L}[\p{L}\p{N}_/-]*)/gu;
/** The tags in a line's text, in order, without duplicates. */
export function takeTags(text: string): { text: string; tags: string[] } {
  const tags: string[] = [];
  const rest = text.replace(TAG_TOKEN, (full, lead: string, tag: string) => {
    if (STAGE_TAGS[tag.toLowerCase()] !== undefined) return full;
    if (!tags.includes(tag)) tags.push(tag);
    return lead;
  });
  return { text: rest.replace(/[ \t]{2,}/g, ' ').trim(), tags };
}
/** Open tasks due within this many days (or overdue) are urgent. Nothing else makes a task urgent. */
export const URGENT_WITHIN_DAYS = 2;
/** How urgent an open task is, from its due date: 3 overdue, 2 today, 1 within two days, 0 otherwise. */
export function taskUrgency(task: Pick<LineTask, 'due' | 'status'>, now = new Date()): Urgency {
  if (!task.due || task.status === 'done') return 0;
  const today = dateKey(now);
  if (task.due < today) return 3;
  if (task.due === today) return 2;
  const limit = new Date(now.getFullYear(), now.getMonth(), now.getDate() + URGENT_WITHIN_DAYS);
  return task.due <= dateKey(limit) ? 1 : 0;
}
/** Urgent = urgency of 1 or more: open and overdue, due today, or due within two days. */
export function isTaskUrgent(task: Pick<LineTask, 'due' | 'status'>, now = new Date()): boolean {
  return taskUrgency(task, now) > 0;
}
/** The `!` mark for an importance level ('' for none). */
export const importanceMark = (level: Importance): string => '!'.repeat(level);
const checkbox = /^([ \t]*)(?:[-*+])[ \t]*\[([ xX/?]?)\][ \t]*(.*)$/;
/** The box mark for a status, and the status a mark means. */
export const STATUS_MARK: Record<TaskStatus, string> = { backlog: '?', open: ' ', doing: '/', done: 'x' };
export function statusOfMark(mark: string | undefined): TaskStatus {
  const m = (mark ?? '').trim().toLowerCase();
  return m === '?' ? 'backlog' : m === 'x' ? 'done' : m === '/' ? 'doing' : 'open';
}
const dueToken = /(^|\s)due:([^\s]+)/gi;
const repeatToken = /(^|\s)every:(\S+)/gi;
export function dateKey(date = new Date()): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}
/** `2026-09-28` → `09/28/2026`, for task date labels. */
export function formatDue(due: string): string {
  const [y, m, d] = due.split('-');
  return `${m}/${d}/${y}`;
}
const weekdays = new Map(Object.entries({
  sun: 0, sunday: 0, mon: 1, monday: 1, tue: 2, tues: 2, tuesday: 2, wed: 3, wednesday: 3,
  thu: 4, thur: 4, thurs: 4, thursday: 4, fri: 5, friday: 5, sat: 6, saturday: 6,
}));
/** A real calendar date in a plausible range, or undefined (partial years like `0002` included). */
function calendarDate(y: number, m: number, d: number): string | undefined {
  if (y < 1900 || y > 2999) return undefined;
  const date = new Date(y, m - 1, d);
  return date.getFullYear() === y && date.getMonth() === m - 1 && date.getDate() === d ? dateKey(date) : undefined;
}
/**
 * `due:` values: today/tod, tomorrow/tmr/tom, none/clear/inbox, weekdays
 * (`fri`, `friday` — the next one, today included), offsets (`3d`, `2w`),
 * `2026-09-27`, month-first `9/27/2026`, `9/27/26`, `9/27` (next occurrence),
 * with `/`, `-` or `.` between parts, or digits only: `0927`, `092726`, `09272026`.
 */
export function resolveTaskDate(raw: string, now = new Date()): string | null | undefined {
  const value = raw.toLowerCase();
  if (['none', 'clear', 'inbox'].includes(value)) return null;
  const plus = (days: number) => { const d = new Date(now); d.setDate(d.getDate() + days); return dateKey(d); };
  if (['today', 'tod'].includes(value)) return plus(0);
  if (['tomorrow', 'tmr', 'tom'].includes(value)) return plus(1);
  const weekday = weekdays.get(value);
  if (weekday !== undefined) return plus((weekday - now.getDay() + 7) % 7);
  let parts = /^\+?(\d{1,3})([dw])$/.exec(value);
  if (parts) return plus(+parts[1] * (parts[2] === 'w' ? 7 : 1));
  parts = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(value);
  if (parts) return calendarDate(+parts[1], +parts[2], +parts[3]);
  parts = /^(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2}|\d{4}))?$/.exec(value) ?? /^(\d{2})(\d{2})(\d{2}|\d{4})?$/.exec(value);
  if (parts?.[3]) return calendarDate(parts[3].length === 2 ? 2000 + +parts[3] : +parts[3], +parts[1], +parts[2]);
  if (parts) {
    const thisYear = calendarDate(now.getFullYear(), +parts[1], +parts[2]);
    if (!thisYear || thisYear >= dateKey(now)) return thisYear;
    return calendarDate(now.getFullYear() + 1, +parts[1], +parts[2]);
  }
  return undefined;
}
const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
/** Friendly chip text: Today, Tomorrow, Yesterday, `Fri` this week, `Oct 2`, `Oct 2, 2027`. */
export function dueLabel(due: string, now = new Date()): string {
  const [y, m, d] = due.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const days = Math.round((date.valueOf() - today.valueOf()) / 86_400_000);
  if (days === 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  if (days === -1) return 'Yesterday';
  if (days > 1 && days < 7) return dayNames[date.getDay()];
  return `${monthNames[m - 1]} ${d}${y === now.getFullYear() ? '' : `, ${y}`}`;
}
/** Skip fenced code and escaped markers. Indented items are allowed. */
function visitLines(markdown: string, visit: (line: string, index: number) => string): string {
  let fence: string | null = null;
  return markdown.split('\n').map((line, index) => {
    const marker = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    if (marker) { if (!fence) fence = marker; else if (marker[0] === fence[0] && marker.length >= fence.length) fence = null; return line; }
    return fence ? line : visit(line, index);
  }).join('\n');
}
export function normalizeTaskMarkdown(markdown: string, now = new Date()): string {
  return visitLines(markdown, line => {
    const match = checkbox.exec(line); if (!match) return line;
    const staged = takeStageTags(match[3]);
    return `${match[1]}- [${STATUS_MARK[staged.status ?? statusOfMark(match[2])]}] ${staged.text.replace(dueToken, (full, lead, raw) => {
      const date = resolveTaskDate(raw, now); return date === undefined ? full : `${lead}due:${date ?? 'none'}`;
    })}`;
  });
}
export function parseLineTasks(markdown: string, now = new Date()): LineTask[] {
  const tasks: LineTask[] = [];
  const counts = new Map<string, number>();
  visitLines(markdown, (raw, line) => {
    const match = checkbox.exec(raw); if (!match) return raw;
    let explicitDue: string | null | undefined;
    const staged = takeStageTags(match[3]);
    const dated = staged.text.replace(dueToken, (full, lead, value) => {
      const date = resolveTaskDate(value, now); if (date === undefined) return full;
      explicitDue = date; return lead;
    }).trim();
    let repeat: string | null = null;
    let importance: Importance = 0;
    const text = dated.replace(repeatToken, (_full, lead, value: string) => { repeat ??= value; return lead; }).replace(IMPORTANCE_MARKS, (bangs: string) => {
      importance = Math.max(importance, bangs.length) as Importance; return '';
    }).replace(/\s{2,}/g, ' ').trim();
    const occurrence = counts.get(text) ?? 0; counts.set(text, occurrence + 1);
    const status = staged.status ?? statusOfMark(match[2]);
    tasks.push({ line, text, checked: status === 'done', status, important: importance > 0, importance, due: explicitDue ?? null, explicitDue, repeat, key: JSON.stringify([text, occurrence]) });
    return raw;
  });
  const dates = tasks.filter(t => t.explicitDue != null);
  if (dates.length === 1) tasks.forEach(t => { if (t.explicitDue === undefined) t.due = dates[0].explicitDue!; });
  return tasks;
}
/**
 * Edits one task line in place. `status` wins over `checked`; unchecking a
 * done task reopens it. Completing a repeating line (`every:`) adds its next
 * occurrence as an open line right below; reopening that line again takes the
 * untouched next occurrence back, so a misclick leaves no duplicate.
 */
export function editLineTask(markdown: string, line: number, patch: { checked?: boolean; status?: TaskStatus; due?: string | null }, now = new Date()): string {
  if (!parseLineTasks(markdown).some(t => t.line === line)) throw new Error('This task changed. Reopen the note and try again.');
  const lines = markdown.split('\n'); const match = checkbox.exec(lines[line])!;
  let text = match[3];
  if (patch.due !== undefined) {
    text = text.replace(dueToken, (full, lead, raw) => resolveTaskDate(raw) === undefined ? full : lead).trimEnd();
    text += ` due:${patch.due ?? 'none'}`;
  }
  const before = statusOfMark(match[2]);
  const status: TaskStatus = patch.status ?? (patch.checked === undefined ? before : patch.checked ? 'done' : 'open');
  if (status === 'done' && before !== 'done') {
    const rolled = rollRepeat(text, now);
    if (rolled) {
      text = rolled.done;
      if (rolled.next) lines.splice(line + 1, 0, `${match[1]}- [ ] ${rolled.next}`);
    }
  } else if (status !== 'done' && before === 'done') {
    const next = checkbox.exec(lines[line + 1] ?? '');
    const sameTask = (s: string) => s.replace(dueToken, '$1').replace(repeatToken, '$1').replace(/\s+/g, ' ').trim();
    const repeat = next && /(^|\s)every:\S+/i.exec(next[3]);
    if (next && repeat && next[1] === match[1] && statusOfMark(next[2]) === 'open' && sameTask(next[3]) === sameTask(text)) {
      lines.splice(line + 1, 1);
      const count = /\/(\d+)$/.exec(repeat[0]);
      text = `${text.trimEnd()} ${repeat[0].trim().replace(/\/(\d+)$/, count ? `/${+count[1] + 1}` : '')}`;
    }
  }
  lines[line] = `${match[1]}- [${STATUS_MARK[status]}] ${text}`;
  return lines.join('\n');
}
/** Lazy compatibility conversion. Saving writes this representation permanently. */
export function noteTaskMarkdown(note: { content?: string | null; type?: number; dueDate?: unknown; completedAt?: unknown }): string {
  let content = normalizeTaskMarkdown(note.content ?? '');
  if (!parseLineTasks(content).length && (note.type === 2 || note.dueDate != null || note.completedAt != null)) {
    const lines = content.split('\n');
    const first = lines.findIndex(line => !!line.trim());
    const index = first < 0 ? 0 : first;
    lines[index] = `- [${note.completedAt ? 'x' : ' '}] ${(lines[index] ?? '').replace(/^#{1,6}\s+|^[-*+]\s+/, '')}`;
    content = lines.join('\n');
  }
  const tasks = parseLineTasks(content);
  if (note.dueDate && tasks.length && !tasks.some(t => t.explicitDue !== undefined)) {
    const d = new Date(note.dueDate as string); if (!Number.isNaN(d.valueOf())) content = editLineTask(content, tasks[0].line, { due: dateKey(d) });
  }
  return content;
}
export function taskCompletionTimes(before: string, after: string, previous: Record<string, string> = {}, now = new Date().toISOString()): Record<string, string> {
  const prior = new Map(parseLineTasks(before).map(t => [t.key, t]));
  return Object.fromEntries(parseLineTasks(after).filter(t => t.checked).map(t => [t.key, previous[t.key] ?? (prior.get(t.key)?.checked ? '' : now)]));
}
