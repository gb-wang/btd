/**
 * Plane work items as btd mirrors them (server/src/plane.ts). Tasks live in the
 * owner's Plane; every client reads and writes them through the btd server.
 */
export const PLANE_PRIORITIES = ['urgent', 'high', 'medium', 'low', 'none'] as const;
export type PlanePriority = (typeof PLANE_PRIORITIES)[number];
/** Plane's state groups. Completed and cancelled items are closed; the rest are open. */
export const PLANE_GROUPS = ['backlog', 'unstarted', 'started', 'completed', 'cancelled', 'triage'] as const;
export type PlaneGroup = (typeof PLANE_GROUPS)[number];

export type PlaneState = { id: string; name: string; group: PlaneGroup; color: string; isDefault: boolean; sequence: number };
export type PlaneProject = { id: string; identifier: string; name: string; enabled: boolean; states: PlaneState[] };
export type PlaneItem = {
  id: string; projectId: string;
  /** The key shown in Plane, for example `BTD-12`. */
  identifier: string; title: string;
  state: { id: string; name: string; group: PlaneGroup; color: string } | null;
  priority: PlanePriority;
  /** Local days, YYYY-MM-DD. */
  start: string | null; due: string | null;
  completedAt: string | null; updatedAt: string | null;
  assigneeIds: string[]; parentId: string | null;
  /** Opens the work item in Plane. */
  link: string;
};
/** What `GET /api/v1/plane/items` answers. */
export type PlaneFeed = { connected: boolean; syncedAt: string | null; error: string | null; user: { id: string; name: string } | null; projects: PlaneProject[]; items: PlaneItem[] };

export const planeOpen = (item: Pick<PlaneItem, 'state'>) => !item.state || (item.state.group !== 'completed' && item.state.group !== 'cancelled');

/** 3 overdue, 2 due today, 1 due within two days, 0 otherwise; closed items are never urgent. */
export function planeUrgency(item: Pick<PlaneItem, 'state' | 'due'>, today: string): 0 | 1 | 2 | 3 {
  if (!item.due || !planeOpen(item)) return 0;
  if (item.due < today) return 3;
  if (item.due === today) return 2;
  const soon = new Date(Date.parse(today + 'T12:00:00Z') + 2 * 86400000).toISOString().slice(0, 10);
  return item.due <= soon ? 1 : 0;
}
const RANK: Record<PlanePriority, number> = { urgent: 4, high: 3, medium: 2, low: 1, none: 0 };
export const planePriorityRank = (priority: PlanePriority) => RANK[priority];

/** Most pressing first: urgency, then Plane priority, then the due date, then the key. */
export function byPlanePriority(a: PlaneItem, b: PlaneItem, today: string): number {
  return planeUrgency(b, today) - planeUrgency(a, today) || RANK[b.priority] - RANK[a.priority]
    || (a.due ?? '9999').localeCompare(b.due ?? '9999') || a.identifier.localeCompare(b.identifier, undefined, { numeric: true });
}

export type AgendaGroup = 'overdue' | 'today' | 'upcoming' | 'undated';
/** Open items in the four agenda groups, each in priority order. */
export function planeAgenda(items: PlaneItem[], today: string): Record<AgendaGroup, PlaneItem[]> {
  const groups: Record<AgendaGroup, PlaneItem[]> = { overdue: [], today: [], upcoming: [], undated: [] };
  for (const item of items.filter(planeOpen)) groups[!item.due ? 'undated' : item.due < today ? 'overdue' : item.due === today ? 'today' : 'upcoming'].push(item);
  for (const list of Object.values(groups)) list.sort((a, b) => byPlanePriority(a, b, today));
  return groups;
}
