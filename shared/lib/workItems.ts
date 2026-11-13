/**
 * Work items: btd's tasks, shaped like Plane's (docs/adr/0003-plane-shaped-tasks.md).
 * Field names follow Plane's web type `TBaseIssue` (packages/types/src/issues/issue.ts
 * in makeplane/plane) so ported Plane components need little rewiring. The rules that
 * maintain these fields live in server/src/workItems.ts.
 */
export const STATE_GROUPS = ['backlog', 'unstarted', 'started', 'completed', 'cancelled'] as const;
export type StateGroup = (typeof STATE_GROUPS)[number];
export const PRIORITIES = ['urgent', 'high', 'medium', 'low', 'none'] as const;
export type Priority = (typeof PRIORITIES)[number];

/** Plane's default states for a new project (apps/api/plane/db/models/state.py), without Triage. */
export const DEFAULT_STATES: readonly { name: string; color: string; sequence: number; group: StateGroup; default?: true }[] = [
  { name: 'Backlog', color: '#60646C', sequence: 15000, group: 'backlog', default: true },
  { name: 'Todo', color: '#60646C', sequence: 25000, group: 'unstarted' },
  { name: 'In Progress', color: '#F59E0B', sequence: 35000, group: 'started' },
  { name: 'Done', color: '#46A758', sequence: 45000, group: 'completed' },
  { name: 'Cancelled', color: '#9AA4BC', sequence: 55000, group: 'cancelled' },
];
/** Plane's sort order for the first item in a state, and the gap after the last one. */
export const FIRST_SORT_ORDER = 65535;
export const SORT_ORDER_GAP = 10000;

export type State = {
  id: string; project_id: string; name: string; color: string;
  group: StateGroup; sequence: number; default: boolean;
};
export type Label = {
  id: string; project_id: string; name: string; color: string;
  sort_order: number; parent: string | null;
};
export type WorkItemProject = {
  id: string;
  /** The project's tag, which prefixes item keys (`BTD-12`) and names it in screen-time rules. */
  identifier: string; name: string; color: string; archived_on: string | null;
};
export type WorkItem = {
  id: string; project_id: string; sequence_id: number;
  /** `identifier-sequence_id`, for example `BTD-12`. */
  key: string;
  name: string;
  /** Plain text for now; whether it becomes rich text is still open. */
  description: string;
  state_id: string; priority: Priority;
  label_ids: string[]; parent_id: string | null; sub_issues_count: number;
  /** Local days, YYYY-MM-DD. */
  start_date: string | null; target_date: string | null;
  sort_order: number;
  completed_at: string | null; archived_at: string | null;
  created_at: string; updated_at: string;
};
export type WorkItemActivity = {
  id: string; issue_id: string;
  verb: 'created' | 'updated' | 'archived' | 'restored' | 'deleted';
  field: string | null; old_value: string | null; new_value: string | null;
  created_at: string;
};
/** What `GET /api/v1/work-items` answers: the items plus what is needed to draw them. */
export type WorkItemFeed = { projects: WorkItemProject[]; states: State[]; labels: Label[]; items: WorkItem[] };

export const isClosedGroup = (group: StateGroup) => group === 'completed' || group === 'cancelled';
