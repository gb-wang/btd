/**
 * Card 29: triage like pigeon (DESIGN.md 7 to 9). The inbox's sections with Due, New senders,
 * No reply yet and Waiting; rows folded by sender; the greeting line; the selection model; the
 * undo stack behind z; g then a letter; reminder and due presets in a time zone. Pure, so tested.
 */
import { at, wall } from './composeModel';
import type { InboxResponse, InboxRow, MailSummary } from './model';

export const TZ = 'America/New_York';
export type TriageKey = 'due' | 'pinned' | 'people' | 'new_senders' | 'newsletters' | 'notifications' | 'no_reply' | 'waiting';
export const TRIAGE_TITLES: Record<TriageKey, string> = { due: 'Due', pinned: 'Pinned', people: 'People', new_senders: 'New senders', newsletters: 'Newsletters',
  notifications: 'Notifications', no_reply: 'No reply yet', waiting: 'Waiting on reply' };
export type TriageSection = { key: TriageKey; title: string; rows: InboxRow[]; count: number };
const dueOrder = (r: InboxRow) => `${r.due?.overdue ? 0 : 1}${r.due?.date}${r.due?.time ?? '99:99'}`;

/** Each thread shows once: due, then no reply yet, then new sender, then waiting, else its own section. */
export function triageSections(inbox: InboxResponse, waiting: InboxRow[] = []): TriageSection[] {
  const all = [...inbox.pinned, ...inbox.people, ...inbox.newsletters, ...inbox.notifications];
  const by: Record<TriageKey, InboxRow[]> = { due: [], pinned: [], people: [], new_senders: [], newsletters: [], notifications: [], no_reply: [], waiting: [] };
  const place = (r: InboxRow, own: TriageKey) => by[r.due ? 'due' : r.noReply ? 'no_reply' : r.newSender ? 'new_senders' : r.waiting ? 'waiting' : own].push(r);
  inbox.pinned.forEach((r) => place(r, 'pinned')); inbox.people.forEach((r) => place(r, 'people'));
  inbox.newsletters.forEach((r) => place(r, 'newsletters')); inbox.notifications.forEach((r) => place(r, 'notifications'));
  by.due.sort((a, b) => dueOrder(a).localeCompare(dueOrder(b)));
  for (const r of waiting) if (!all.some((x) => x.id === r.id)) by.waiting.push(r);
  return (Object.keys(TRIAGE_TITLES) as TriageKey[]).map((key) => ({ key, title: TRIAGE_TITLES[key], rows: by[key], count: by[key].length })).filter((s) => s.count > 0);
}

export type DisplayRow = InboxRow & { members?: InboxRow[] };
/** Rows of one sender fold into the first of them, with all of them as members, unless that sender is expanded. */
export function groupBySender(rows: InboxRow[], expanded: ReadonlySet<string>): DisplayRow[] {
  const key = (r: InboxRow) => r.groupKey ?? r.from.email.toLowerCase();
  const count = new Map<string, InboxRow[]>();
  for (const r of rows) count.set(key(r), [...(count.get(key(r)) ?? []), r]);
  const out: DisplayRow[] = [];
  for (const r of rows) {
    const members = count.get(key(r))!;
    if (members.length < 2 || expanded.has(key(r))) out.push(r);
    else if (members[0] === r) out.push({ ...r, members });
  }
  return out;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
/** pigeon's greeting: hello by the hour where the owner lives, then the parts that are not 0, each a jump to its section. */
export function greeting(s: MailSummary, now: Date, tz = TZ): { hello: string; parts: { key: TriageKey; text: string }[]; clear: boolean } {
  const h = wall(now.valueOf(), tz).h;
  const hello = h < 12 ? 'Good morning.' : h < 18 ? 'Good afternoon.' : 'Good evening.';
  const parts: { key: TriageKey; text: string }[] = [];
  if (s.people) parts.push({ key: 'people', text: `${plural(s.people, 'person', 'people')} wrote` });
  if (s.dueToday) parts.push({ key: 'due', text: `${plural(s.dueToday, 'thing is', 'things are')} due today` });
  if (s.overdue) parts.push({ key: 'due', text: `${plural(s.overdue, 'thing is', 'things are')} overdue` });
  if (s.newSenders) parts.push({ key: 'new_senders', text: plural(s.newSenders, 'new sender', 'new senders') });
  if (s.noReply) parts.push({ key: 'no_reply', text: `${s.noReply} got no reply` });
  if (s.waiting) parts.push({ key: 'waiting', text: `${plural(s.waiting, 'is', 'are')} waiting on a reply` });
  return { hello, parts, clear: !parts.length };
}

/** x: all of ids leave the selection when all were in it, else all join (a folded row is all of its threads). */
export function toggleSel(sel: ReadonlySet<string>, ids: string[]): Set<string> {
  const next = new Set(sel);
  if (ids.every((id) => next.has(id))) ids.forEach((id) => next.delete(id)); else ids.forEach((id) => next.add(id));
  return next;
}
/** Shift click: everything from the last picked row to this one joins. */
export function rangeSel(sel: ReadonlySet<string>, order: string[], anchor: string | null, id: string): Set<string> {
  const a = anchor ? order.indexOf(anchor) : -1, b = order.indexOf(id);
  const next = new Set(sel);
  for (const x of a < 0 ? [id] : order.slice(Math.min(a, b), Math.max(a, b) + 1)) next.add(x);
  return next;
}

export type UndoEntry = { text: string; undo: () => Promise<unknown> };
export const UNDO_MAX = 20;
export const pushUndo = (stack: UndoEntry[], e: UndoEntry) => [...stack, e].slice(-UNDO_MAX);
/** z: runs the newest reverse; text is what was undone, or null with nothing to undo. */
export async function undoLast(stack: UndoEntry[]): Promise<{ stack: UndoEntry[]; text: string | null }> {
  const e = stack.at(-1);
  if (!e) return { stack, text: null };
  await e.undo();
  return { stack: stack.slice(0, -1), text: e.text };
}

export const GO: Record<string, string> = { i: 'inbox', p: 'pinned', w: 'waiting', d: 'done', s: 'aside', h: 'snoozed' };
export const GO_MS = 1500;
/** g, then within 1.5 s a letter. consumed: the key belongs to the sequence and fires nothing else. */
export function goKey(pendingAt: number | null, key: string, now: number): { pendingAt: number | null; consumed: boolean; go?: string } {
  if (pendingAt !== null && now - pendingAt <= GO_MS) { const go = GO[key.toLowerCase()]; return go ? { pendingAt: null, consumed: true, go } : { pendingAt: null, consumed: true }; }
  if (key === 'g') return { pendingAt: now, consumed: true };
  return { pendingAt: null, consumed: false };
}

const ymd = (t: number, tz: string) => { const w = wall(t, tz); return `${w.y}-${String(w.m).padStart(2, '0')}-${String(w.d).padStart(2, '0')}`; };
/** Remind me if no reply: in 1, 3 or 7 days at 8:00 where the owner lives. */
export function remindPresets(now: Date, tz = TZ) {
  const w = wall(now.valueOf(), tz);
  return [1, 3, 7].map((d) => ({ id: `d${d}`, label: `In ${d} day${d === 1 ? '' : 's'}`, at: new Date(at(w.y, w.m, w.d + d, 8, tz)).toISOString() }));
}
/** Due quick picks as dates where the owner lives: Today, Tomorrow, the coming Friday (next one on Friday and after), next Monday. */
export function duePicks(now: Date, tz = TZ) {
  const w = wall(now.valueOf(), tz);
  const day = (d: number) => ymd(at(w.y, w.m, w.d + d, 12, tz), tz);
  const toFriday = (5 - w.weekday + 7) % 7 || 7;
  return [{ id: 'today', label: 'Today', date: day(0) }, { id: 'tomorrow', label: 'Tomorrow', date: day(1) },
    { id: 'friday', label: 'Friday', date: day(w.weekday === 6 ? 6 : toFriday) }, { id: 'nextWeek', label: 'Next week', date: day(((8 - w.weekday) % 7) || 7) }];
}
