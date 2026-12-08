/**
 * The new shell's pages (card 37), pure parts: mail rows grouped by day with filters and search, open tasks
 * by project with filters, goal reorder and screen time numbers. model.test.ts checks them.
 */
import { isClosedGroup, type WorkItem, type WorkItemFeed, type WorkItemProject } from '@btd/shared/work-items';
import type { InboxRow } from '../../ui/mail/model';

const DAY = 86_400_000;
const localIso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const between = (from: string, to: string) => Math.round((Date.parse(to + 'T12:00:00Z') - Date.parse(from + 'T12:00:00Z')) / DAY);

export const DAY_GROUPS = ['Today', 'Yesterday', 'This week', 'Earlier'] as const;
export type DayGroup = (typeof DAY_GROUPS)[number];
export function dayOf(time: string, today: string): DayGroup {
  const ago = between(localIso(new Date(time)), today);
  return ago <= 0 ? 'Today' : ago === 1 ? 'Yesterday' : ago < 7 ? 'This week' : 'Earlier';
}
export function groupByDay<R extends { time: string }>(rows: R[], today: string): { title: DayGroup; rows: R[] }[] {
  const sorted = [...rows].sort((a, b) => Date.parse(b.time) - Date.parse(a.time));
  return DAY_GROUPS.map((title) => ({ title, rows: sorted.filter((r) => dayOf(r.time, today) === title) })).filter((g) => g.rows.length);
}

export const MAIL_FILTERS = [['all', 'All'], ['important', 'Important'], ['notifications', 'Notifications'], ['newsletters', 'Newsletters'], ['receipts', 'Receipts']] as const;
export type MailFilter = (typeof MAIL_FILTERS)[number][0];
const RECEIPT = /\b(receipts?|invoices?|order|orders|payment|paid|refund|billing|statement)\b/i;
export function mailKind(r: InboxRow): 'people' | 'notifications' | 'newsletters' | 'receipts' {
  if (RECEIPT.test(r.subject)) return 'receipts';
  return r.kind === 'notification' ? 'notifications' : r.kind === 'newsletter' ? 'newsletters' : 'people';
}
export function matchesMail(r: InboxRow, filter: MailFilter, q: string, important: Set<string>): boolean {
  if (filter === 'important' ? !important.has(r.id) : filter !== 'all' && mailKind(r) !== filter) return false;
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const from = `${r.from.name ?? ''} ${r.from.email}`.toLowerCase(), subject = r.subject.toLowerCase();
  const hay = `${from} ${subject} ${r.snippet.toLowerCase()}`;
  // Card 48: from: and subject: narrow a word to the sender or the subject (A5 keeps them in the field's tooltip).
  return words.every((w) => w.startsWith('from:') ? from.includes(w.slice(5)) : w.startsWith('subject:') ? subject.includes(w.slice(8)) : hay.includes(w));
}
export const SEARCH_TIP = 'Words match the sender, subject and text. from:name looks at the sender only, subject:word at the subject only.';

export type Urgency = 'late' | 'today' | 'soon' | 'later' | 'none';
/** Color shows urgency only (GOAL-ui check 3): red late or today, amber within 3 days, gray later. */
export function urgencyFor(date: string | null | undefined, today: string): Urgency {
  if (!date) return 'none';
  const d = between(today, date);
  return d < 0 ? 'late' : d === 0 ? 'today' : d <= 3 ? 'soon' : 'later';
}
export const urgencyOf = (r: InboxRow, today: string) => r.due?.overdue ? 'late' : urgencyFor(r.due?.date, today);

export const TASK_FILTERS = [['all', 'All'], ['important', 'Important'], ['week', 'This week'], ['nodate', 'No date']] as const;
export type TaskFilter = (typeof TASK_FILTERS)[number][0];
export type TaskGroup = { project: WorkItemProject; open: WorkItem[]; done: number; total: number };
export const isImportant = (i: WorkItem) => i.priority === 'urgent' || i.priority === 'high';
const keep = (i: WorkItem, f: TaskFilter, today: string) => f === 'all' ? true : f === 'important' ? isImportant(i)
  : f === 'nodate' ? !i.target_date : !!i.target_date && between(today, i.target_date) <= 7;
/** Every open task by project, in the feed's order; done counts the project's closed items for its ring. */
export function groupTasks(feed: WorkItemFeed, filter: TaskFilter, today: string): TaskGroup[] {
  const closed = new Set(feed.states.filter((s) => isClosedGroup(s.group)).map((s) => s.id));
  return feed.projects.filter((p) => !p.archived_on).map((project) => {
    const mine = feed.items.filter((i) => i.project_id === project.id && !i.archived_at);
    const done = mine.filter((i) => closed.has(i.state_id)).length;
    return { project, open: mine.filter((i) => !closed.has(i.state_id) && keep(i, filter, today)), done, total: mine.length };
  }).filter((g) => g.open.length || (filter === 'all' && g.total));
}

/** Moves id one place up (-1) or down (1). */
export function moveId(ids: string[], id: string, by: -1 | 1): string[] {
  const i = ids.indexOf(id), j = i + by;
  if (i < 0 || j < 0 || j >= ids.length) return ids;
  const next = [...ids]; [next[i], next[j]] = [next[j]!, next[i]!]; return next;
}

export const hourTotals = (hourly: Partial<Record<string, number>>[]) => hourly.map((h) => Object.values(h).reduce<number>((a, b) => a + (b ?? 0), 0));
export function duration(seconds: number): string {
  const m = Math.round(seconds / 60), h = Math.floor(m / 60);
  return h ? `${h}h ${m % 60}m` : `${m}m`;
}
