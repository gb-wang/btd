/**
 * Work item views without React: grouping, filtering and ordering, as Plane's list and
 * board do them. Kept pure so it is tested directly (model.test.ts).
 */
import { FIRST_SORT_ORDER, PRIORITIES, SORT_ORDER_GAP, isClosedGroup, type Priority, type State, type StateGroup, type WorkItem, type WorkItemFeed } from '@btd/shared/work-items';

/** Plane lists state groups in this order. */
export const GROUP_ORDER: readonly StateGroup[] = ['backlog', 'unstarted', 'started', 'completed', 'cancelled'];
export const GROUP_TITLES: Record<StateGroup, string> = { backlog: 'Backlog', unstarted: 'Unstarted', started: 'Started', completed: 'Completed', cancelled: 'Cancelled' };
export const PRIORITY_TITLES: Record<Priority, string> = { urgent: 'Urgent', high: 'High', medium: 'Medium', low: 'Low', none: 'None' };

export type GroupBy = 'state' | 'priority' | 'none';
export type Filters = {
  /** One project, or null for all of them. */
  projectId: string | null;
  /** Show completed and cancelled items. */
  showClosed: boolean;
  /** Show sub-items as rows of their own, as Plane's "Sub-work items" display option does. */
  showSubItems: boolean;
  search: string;
};
export const DEFAULT_FILTERS: Filters = { projectId: null, showClosed: true, showSubItems: false, search: '' };

/** The filter bar's URL-backed facets (`?state=started&priority=urgent,high&label=design&due=overdue`). */
export type Facets = { groups: StateGroup[]; priorities: Priority[]; labels: string[]; due: DueFacet[] };
export type DueFacet = 'overdue' | 'today' | 'week' | 'later' | 'none';
export const DUE_TITLES: Record<DueFacet, string> = { overdue: 'Overdue', today: 'Due today', week: 'Next 7 days', later: 'Later', none: 'No due date' };
export const NO_FACETS: Facets = { groups: [], priorities: [], labels: [], due: [] };

/** Which due bucket a date falls in, relative to today. */
export function dueFacet(target: string | null, today: string): DueFacet {
  if (!target) return 'none';
  if (target < today) return 'overdue';
  if (target === today) return 'today';
  const week = new Date(Date.parse(today + 'T12:00:00Z') + 7 * 86_400_000).toISOString().slice(0, 10);
  return target <= week ? 'week' : 'later';
}
const labelKey = (name: string) => name.trim().toLowerCase();

export type Group = {
  id: string; title: string;
  /** What a new item added in this group gets. */
  defaults: { state_id?: string; priority?: Priority };
  state?: State; priority?: Priority;
  items: WorkItem[];
};

/** States in Plane's order: by group, then sequence. */
export function orderedStates(states: State[]): State[] {
  return [...states].sort((a, b) => GROUP_ORDER.indexOf(a.group) - GROUP_ORDER.indexOf(b.group) || a.sequence - b.sequence || a.name.localeCompare(b.name));
}

export function visibleItems(feed: WorkItemFeed, filters: Filters, facets: Facets = NO_FACETS, today = localDay()): WorkItem[] {
  const states = new Map(feed.states.map((s) => [s.id, s]));
  const labelNames = new Map(feed.labels.map((l) => [l.id, labelKey(l.name)]));
  const wantedLabels = new Set(facets.labels.map(labelKey));
  const query = filters.search.trim().toLowerCase();
  return feed.items.filter((item) => {
    // Labels match by name, so one filter works across projects.
    if (facets.groups.length && !facets.groups.includes(states.get(item.state_id)?.group as StateGroup)) return false;
    if (facets.priorities.length && !facets.priorities.includes(item.priority)) return false;
    if (wantedLabels.size && !item.label_ids.some((id) => wantedLabels.has(labelNames.get(id) ?? ''))) return false;
    if (facets.due.length && !facets.due.includes(dueFacet(item.target_date, today))) return false;
    if (filters.projectId && item.project_id !== filters.projectId) return false;
    const state = states.get(item.state_id);
    if (!filters.showClosed && state && isClosedGroup(state.group)) return false;
    if (!filters.showSubItems && item.parent_id) return false;
    if (query && !`${item.key} ${item.name}`.toLowerCase().includes(query)) return false;
    return true;
  });
}

const bySortOrder = (a: WorkItem, b: WorkItem) => a.sort_order - b.sort_order || a.sequence_id - b.sequence_id;

/**
 * Groups for the list and the board. By state needs one project: states belong to a
 * project, so across projects the groups are Plane's state groups instead.
 */
export function groupItems(feed: WorkItemFeed, filters: Filters, by: GroupBy, facets: Facets = NO_FACETS, today = localDay()): Group[] {
  const items = visibleItems(feed, filters, facets, today);
  if (by === 'none') return [{ id: 'all', title: 'All work items', defaults: {}, items: [...items].sort(bySortOrder) }];
  if (by === 'priority') {
    return PRIORITIES.map((priority) => ({ id: priority, title: PRIORITY_TITLES[priority], priority, defaults: { priority },
      items: items.filter((i) => i.priority === priority).sort(bySortOrder) }));
  }
  const states = new Map(feed.states.map((s) => [s.id, s]));
  if (filters.projectId) {
    return orderedStates(feed.states.filter((s) => s.project_id === filters.projectId))
      .filter((s) => (filters.showClosed || !isClosedGroup(s.group)) && (!facets.groups.length || facets.groups.includes(s.group)))
      .map((state) => ({ id: state.id, title: state.name, state, defaults: { state_id: state.id }, items: items.filter((i) => i.state_id === state.id).sort(bySortOrder) }));
  }
  // A State filter also hides the other groups, so a board shows only matching columns.
  return GROUP_ORDER.filter((g) => (filters.showClosed || !isClosedGroup(g)) && (!facets.groups.length || facets.groups.includes(g))).map((group) => ({ id: group, title: GROUP_TITLES[group], defaults: {},
    items: items.filter((i) => states.get(i.state_id)?.group === group).sort(bySortOrder) }));
}

/**
 * The sort order for an item dropped between two neighbours: the midpoint, as Plane
 * does, or a gap past the end of the column.
 */
export function sortOrderBetween(before: WorkItem | undefined, after: WorkItem | undefined): number {
  if (before && after) return (before.sort_order + after.sort_order) / 2;
  if (before) return before.sort_order + SORT_ORDER_GAP;
  if (after) return after.sort_order - SORT_ORDER_GAP;
  return FIRST_SORT_ORDER;
}

/** What a drop on a group changes: the state for a state group, the priority for a priority group. */
export function dropPatch(group: Group, item: WorkItem, feed: WorkItemFeed): Partial<Pick<WorkItem, 'state_id' | 'priority'>> | null {
  if (group.state) return group.state.project_id === item.project_id ? { state_id: group.state.id } : null;
  if (group.priority) return { priority: group.priority };
  if (GROUP_ORDER.includes(group.id as StateGroup)) {
    // Across projects a column is a state group: the item's own project's first state in it.
    const state = orderedStates(feed.states.filter((s) => s.project_id === item.project_id && s.group === group.id))[0];
    return state ? { state_id: state.id } : null;
  }
  return {};
}

/** "Today", "Tomorrow", "Yesterday", or a short date; with whether it is overdue. */
export function dueLabel(day: string, today: string): { text: string; overdue: boolean } {
  const days = Math.round((Date.parse(day + 'T12:00:00Z') - Date.parse(today + 'T12:00:00Z')) / 86_400_000);
  const text = days === 0 ? 'Today' : days === 1 ? 'Tomorrow' : days === -1 ? 'Yesterday'
    : new Date(day + 'T12:00:00Z').toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC', ...(day.slice(0, 4) !== today.slice(0, 4) ? { year: 'numeric' } : {}) });
  return { text, overdue: days < 0 };
}

export function localDay(date = new Date()): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

/**
 * The state a ring click moves an item to: an open item to its project's first completed
 * state; a closed one back to the default open state, else the first unstarted, else the
 * first open state (as the older `done` route does).
 */
/**
 * The state a click on the ring moves an item to, one step at a time: an item not yet
 * started to its project's first started state, a started one to its first completed
 * state, and a closed one back as `toggledState` reopens it.
 */
export function steppedState(item: WorkItem, states: State[]): string | null {
  const own = orderedStates(states.filter((s) => s.project_id === item.project_id));
  const current = own.find((s) => s.id === item.state_id);
  if (current && isClosedGroup(current.group)) return toggledState(item, states);
  if (current?.group !== 'started') { const started = own.find((s) => s.group === 'started'); if (started) return started.id; }
  return toggledState(item, states);
}

/** What the next ring click does, for its label. */
export function ringAction(state: State | undefined): 'Start' | 'Mark done' | 'Reopen' {
  return state && isClosedGroup(state.group) ? 'Reopen' : state?.group === 'started' ? 'Mark done' : 'Start';
}

export function toggledState(item: WorkItem, states: State[]): string | null {
  const own = orderedStates(states.filter((s) => s.project_id === item.project_id));
  const current = own.find((s) => s.id === item.state_id);
  if (!current || !isClosedGroup(current.group)) return own.find((s) => s.group === 'completed')?.id ?? null;
  const open = (s: State) => !isClosedGroup(s.group);
  return (own.find((s) => s.default && open(s)) ?? own.find((s) => s.group === 'unstarted') ?? own.find(open))?.id ?? null;
}
