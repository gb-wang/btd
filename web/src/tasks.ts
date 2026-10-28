/**
 * The task views the browser client shows. Every view re-slices the same
 * list of tasks; none of them owns a copy.
 */
import { taskUrgency, type Importance, type Urgency } from '@btd/shared/grammar';
import type { BtdTask } from '@btd/shared/types';

export type Stage = BtdTask['stage'];

/** The four stages, in the order they move through. */
export const STAGES: { stage: Stage; label: string }[] = [
  { stage: 'backlog', label: 'Backlog' },
  { stage: 'todo', label: 'To do' },
  { stage: 'doing', label: 'Doing' },
  { stage: 'done', label: 'Done' },
];

export const STAGE_LABEL: Record<Stage, string> = {
  backlog: 'Backlog', todo: 'To do', doing: 'Doing', done: 'Done',
};

/** One click moves a task forward; Done reopens to To do. */
export function nextStage(stage: Stage): Stage {
  if (stage === 'done') return 'todo';
  return STAGES[STAGES.findIndex((s) => s.stage === stage) + 1].stage;
}

/** The urgency of a task, from its due date. Done tasks are never urgent. */
export function urgencyOf(task: BtdTask, now = new Date()): Urgency {
  const stage = task.stage === 'todo' ? 'open' : task.stage;
  return taskUrgency({ due: task.due, status: stage }, now);
}

/** Most pressing first: urgency, then importance, then the due date. */
export function byPriority(a: BtdTask, b: BtdTask, now = new Date()): number {
  return urgencyOf(b, now) - urgencyOf(a, now)
    || b.importance - a.importance
    || (a.due ?? '9999').localeCompare(b.due ?? '9999')
    || a.recordedAt.localeCompare(b.recordedAt);
}

export type TaskCounts = {
  overdue: number;
  today: number;
  doing: number;
  doneThisWeek: number;
  open: number;
  backlog: number;
};

export function countTasks(tasks: BtdTask[], now = new Date()): TaskCounts {
  const today = keyOf(now);
  const weekAgo = now.valueOf() - 7 * 86_400_000;
  const live = tasks.filter((t) => !t.deletedAt);
  const open = live.filter((t) => t.stage !== 'done');
  return {
    overdue: open.filter((t) => t.due && t.due < today).length,
    today: open.filter((t) => t.due === today).length,
    doing: live.filter((t) => t.stage === 'doing').length,
    doneThisWeek: live.filter((t) => t.finishedAt && Date.parse(t.finishedAt) >= weekAgo).length,
    open: open.length,
    backlog: live.filter((t) => t.stage === 'backlog').length,
  };
}

/** The tasks the Due panel shows: overdue first, then due today, then soon. */
export function dueTasks(tasks: BtdTask[], now = new Date()): BtdTask[] {
  return tasks
    .filter((t) => !t.deletedAt && t.stage !== 'done' && t.due)
    .sort((a, b) => byPriority(a, b, now));
}

/** The open tasks, in priority order. */
export function openTasks(tasks: BtdTask[], now = new Date()): BtdTask[] {
  return tasks.filter((t) => !t.deletedAt && t.stage !== 'done').sort((a, b) => byPriority(a, b, now));
}

/** The tasks in one stage, in priority order. */
export function tasksInStage(tasks: BtdTask[], stage: Stage, now = new Date()): BtdTask[] {
  return tasks.filter((t) => !t.deletedAt && t.stage === stage).sort((a, b) => byPriority(a, b, now));
}

/** The tasks in one quadrant of the matrix: urgent and important. */
export function quadrantTasks(tasks: BtdTask[], urgent: boolean, important: boolean, now = new Date()): BtdTask[] {
  return tasks
    .filter((t) => !t.deletedAt && t.stage !== 'done')
    .filter((t) => (urgencyOf(t, now) > 0) === urgent && (t.importance > 0) === important)
    .sort((a, b) => byPriority(a, b, now));
}

/** The tags in use, with the number of open tasks on each. */
export function tagCounts(tasks: BtdTask[]): { name: string; count: number; urgent: boolean }[] {
  const counts = new Map<string, { count: number; urgent: boolean }>();
  for (const task of tasks) {
    if (task.deletedAt) continue;
    for (const tag of task.tags) {
      const entry = counts.get(tag) ?? { count: 0, urgent: false };
      entry.count += 1;
      if (task.stage !== 'done' && urgencyOf(task) > 0) entry.urgent = true;
      counts.set(tag, entry);
    }
  }
  return [...counts.entries()]
    .map(([name, entry]) => ({ name, count: entry.count, urgent: entry.urgent }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** The seven tag roster colours, in order. */
const TAG_ROSTER = ['--tag-1', '--tag-2', '--tag-3', '--tag-4', '--tag-5', '--tag-6', '--tag-7'];

/** A stable colour for a tag, from its name. */
export function tagColor(name: string): string {
  let sum = 0;
  for (const ch of name) sum = (sum + ch.codePointAt(0)!) % 997;
  return `var(${TAG_ROSTER[sum % TAG_ROSTER.length]})`;
}

/** Today, as `YYYY-MM-DD`. */
export function keyOf(now = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

/** The label a due date carries: Today, Tomorrow, Fri, Oct 2. */
export function dueLabel(due: string, now = new Date()): string {
  const [y, m, d] = due.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const days = Math.round((date.valueOf() - today.valueOf()) / 86_400_000);
  if (days === 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  if (days === -1) return 'Yesterday';
  if (days > 1 && days < 7) return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][date.getDay()];
  const month = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][m - 1];
  return `${month} ${d}${y === now.getFullYear() ? '' : `, ${y}`}`;
}

/** The importance bars, as three levels. */
export const IMPORTANCE_COLOURS: Record<Importance, string> = {
  0: 'var(--ink-quiet)',
  1: 'var(--importance-1)',
  2: 'var(--importance-2)',
  3: 'var(--importance-3)',
};
