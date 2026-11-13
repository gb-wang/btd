/**
 * The dashboard's feed: which open work items deserve attention now, in what order and
 * why. A port of btd's earlier DashboardFeed (commit c9c695a, docs/DASHBOARD-FEED.md) to
 * Plane-shaped work items: importance is Plane priority (urgent 3, high 2, medium 1),
 * Doing is the started group, To do is unstarted. Ranking never changes an item.
 *
 * Kept pure so it is tested directly (feed.test.ts).
 */
import { isClosedGroup, type Priority, type WorkItem, type WorkItemFeed } from '@btd/shared/work-items';

export type FeedGroup = 'overdue' | 'doing' | 'today' | 'upcoming' | 'important' | 'olderOverdue' | 'revisit' | 'later';
/** Group order for ties; sections themselves follow their best score. */
export const FEED_GROUPS: readonly FeedGroup[] = ['overdue', 'doing', 'today', 'upcoming', 'important', 'olderOverdue', 'revisit', 'later'];
export const FEED_TITLES: Record<FeedGroup, string> = {
  overdue: 'Overdue', doing: 'In progress', today: 'Due today', upcoming: 'Next 7 days',
  important: 'Important', olderOverdue: 'Older overdue', revisit: 'Worth a look', later: 'Later',
};
/** Always shown in full: never trimmed by the recommendation budget. */
const REQUIRED = new Set<FeedGroup>(['overdue', 'olderOverdue', 'doing', 'today']);

export type Entry = {
  item: WorkItem; group: FeedGroup;
  /** 0–100, internal; never shown. */
  score: number;
  /** Whole days until the due date; negative when overdue; null without one. */
  days: number | null;
  importance: number;
  /** In a started state, whatever its group. */
  started: boolean;
  /** Unattended days for overdue work, after which its priority fades. */
  unattended: number;
};
export type Section = { group: FeedGroup; entries: Entry[] };
export type Feed = { entries: Entry[]; remaining: Entry[]; ranked: Entry[] };

const IMPORTANCE: Record<Priority, number> = { urgent: 3, high: 2, medium: 1, low: 0, none: 0 };
const DAY = 86_400_000;
const dayNumber = (day: string) => Math.round(Date.parse(day + 'T12:00:00Z') / DAY);
const between = (from: string, to: string) => dayNumber(to) - dayNumber(from);
/** A timestamp's local day, as `YYYY-MM-DD`. */
function localDayOf(iso: string): string {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * Every open, unarchived item with its group and score, best first. `opened` holds when
 * the owner last opened each item: opening restores an overdue item's faded priority.
 */
export function rank(feed: WorkItemFeed, today: string, opened: Record<string, string> = {}, now = Date.now()): Entry[] {
  const groups = new Map(feed.states.map((s) => [s.id, s.group]));
  const entries = feed.items.flatMap((item): Entry[] => {
    const state = groups.get(item.state_id) ?? 'backlog';
    if (isClosedGroup(state) || item.archived_at) return [];
    const doing = state === 'started';
    const ready = state === 'unstarted' ? 1 : 0;
    const importance = IMPORTANCE[item.priority];
    const capturedDay = localDayOf(item.created_at);
    const age = Math.max(0, between(capturedDay, today));
    const ageBonus = Math.min(2, Math.floor(age / 14));
    const days = item.target_date ? between(today, item.target_date) : null;
    // Attention starts at the latest of the due date, the capture and the last opening.
    const openedAt = opened[item.id] && Date.parse(opened[item.id]!) <= now ? localDayOf(opened[item.id]!) : null;
    const attention = [item.target_date ?? capturedDay, capturedDay, openedAt ?? capturedDay].sort().at(-1)!;
    const unattended = Math.max(0, between(attention, today));
    let group: FeedGroup, score: number;
    if (days !== null && days < 0) {
      group = unattended >= 7 ? 'olderOverdue' : 'overdue';
      const base = 90 + importance * 2 + (doing ? 1 : 0);
      const floor = 12 + importance * 2 + (doing ? 1 : 0);
      score = Math.max(floor, Math.round(base * 0.5 ** (Math.max(0, unattended - 3) / 7)));
    } else if (doing) {
      group = 'doing'; score = 80 + importance * 2 + (days === 0 ? 2 : 0) + Math.min(1, ageBonus);
    } else if (days === 0) {
      group = 'today'; score = 70 + importance * 2 + ready + Math.min(1, ageBonus);
    } else if (days !== null && days <= 7) {
      group = 'upcoming'; score = 50 + (7 - days) + importance * 3 + ready + Math.min(1, ageBonus);
    } else if (importance > 0) {
      group = 'important'; score = 30 + importance * 4 + ready * 2 + ageBonus;
    } else if (days === null) {
      group = 'revisit'; score = 10 + ready * 3 + Math.min(5, Math.floor(age / 7));
    } else {
      group = 'later'; score = 5;
    }
    return [{ item, group, score: Math.min(100, score), days, importance, started: doing, unattended }];
  });
  return entries.sort((a, b) => {
    if (a.score !== b.score) return b.score - a.score;
    if (a.group !== b.group) return FEED_GROUPS.indexOf(a.group) - FEED_GROUPS.indexOf(b.group);
    // Undated work of equal standing rotates daily, without reshuffling on every render.
    if (a.group === 'revisit') { const x = rotation(a.item.id, today), y = rotation(b.item.id, today); if (x !== y) return x - y; }
    const due = (a.item.target_date ?? '9999-12-31').localeCompare(b.item.target_date ?? '9999-12-31');
    if (due) return due;
    if (a.importance !== b.importance) return b.importance - a.importance;
    return a.item.created_at.localeCompare(b.item.created_at) || a.item.id.localeCompare(b.item.id);
  });
}

/**
 * The feed: everything overdue, in progress and due today, plus a budget of
 * recommendations reserving places for the coming week (6), important work (4) and
 * undated work (2). Spare places fill from the rest; ordinary later deadlines stay out.
 */
export function makeFeed(ranked: Entry[], limit = 12): Feed {
  const required = ranked.filter((e) => REQUIRED.has(e.group));
  const candidates = ranked.filter((e) => !REQUIRED.has(e.group) && e.group !== 'later');
  const selected = new Set<string>();
  const quotas: [FeedGroup, number][] = [['upcoming', 6], ['important', 4], ['revisit', 2]];
  for (let round = 0; round < 6; round++) {
    for (const [group, quota] of quotas) {
      if (round >= quota || selected.size >= limit) continue;
      const pick = candidates.filter((e) => e.group === group)[round];
      if (pick) selected.add(pick.item.id);
    }
  }
  for (const e of candidates) { if (selected.size >= limit) break; selected.add(e.item.id); }
  return { entries: [...required, ...candidates.filter((e) => selected.has(e.item.id))], remaining: candidates.filter((e) => !selected.has(e.item.id)), ranked };
}

/** Sections in the order of their best entry, so stale overdue work can sink below today's. */
export function sections(entries: Entry[]): Section[] {
  const by = new Map<FeedGroup, Entry[]>();
  for (const e of entries) by.set(e.group, [...by.get(e.group) ?? [], e]);
  return [...by.entries()].map(([group, list]) => ({ group, entries: list }))
    .sort((a, b) => b.entries[0]!.score - a.entries[0]!.score || FEED_GROUPS.indexOf(a.group) - FEED_GROUPS.indexOf(b.group));
}

/** Why an entry is in the feed, in a few words: "3 days overdue", "Due in 2 days". */
export function reason(entry: Entry, today: string): string {
  const { days, group, unattended } = entry;
  if (days !== null && days < 0) {
    const late = -days === 1 ? '1 day overdue' : `${-days} days overdue`;
    return unattended > 3 ? `${late}, untouched ${unattended} days` : late;
  }
  if (days === 0) return 'Due today';
  if (days === 1) return 'Due tomorrow';
  if (days !== null && days <= 7) return `Due in ${days} days`;
  if (group === 'doing') return days === null ? 'In progress' : `In progress, due in ${days} days`;
  if (group === 'important') return days === null ? 'No due date' : `Due in ${days} days`;
  const age = Math.max(0, between(localDayOf(entry.item.created_at), today));
  return age >= 7 ? `No due date, added ${age} days ago` : 'No due date';
}

function rotation(id: string, day: string): number {
  // FNV-1a over day and id: stable across sessions and input order.
  let hash = 0x811c9dc5;
  for (const c of `${day}|${id}`) { hash ^= c.charCodeAt(0); hash = Math.imul(hash, 0x01000193) >>> 0; }
  return hash;
}

const OPENED_KEY = 'btd.dashboard.opened';
/** When each item was last opened, kept in this browser. Opening is attention. */
export function readOpened(): Record<string, string> {
  try { const value = JSON.parse(localStorage.getItem(OPENED_KEY) ?? '{}'); return value && typeof value === 'object' ? value : {}; }
  catch { return {}; }
}
export function markOpened(id: string, at = new Date().toISOString()) {
  try {
    const all = readOpened(); all[id] = at;
    // Keep the newest 500, so the map cannot grow without bound.
    const kept = Object.entries(all).sort((a, b) => b[1].localeCompare(a[1])).slice(0, 500);
    localStorage.setItem(OPENED_KEY, JSON.stringify(Object.fromEntries(kept)));
  } catch { /* Without storage, opening simply does not count. */ }
}
