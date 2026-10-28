/**
 * A note's task state, read from its task lines (see lineTasks). The note's own
 * `dueDate`, `completedAt` and `isUrgent` columns are legacy: saving a memo clears
 * the first two, and urgency only ever follows from the due date.
 */
import { dateKey, editLineTask, noteTaskMarkdown, parseLineTasks, taskUrgency, type Importance, type LineTask } from './lineTasks';

export type Quadrant = 'do' | 'schedule' | 'delegate' | 'eliminate';

/** What `notes.list`, the REST task list and the offline cache filter on. */
export type NoteTaskFilter = {
  /** Every task done (true) or at least one still open or doing (false). */
  isCompleted?: boolean | null;
  isImportant?: boolean | null;
  isUrgent?: boolean | null;
  /** An open task in this Eisenhower quadrant (important × urgent). */
  quadrant?: Quadrant | null;
  hasDueDate?: boolean | null;
  /** Inclusive due range, as `YYYY-MM-DD` or a date (read in this process's time zone). */
  dueStart?: Date | string | null;
  dueEnd?: Date | string | null;
};

type TaskNote = { content?: string | null; type?: number; dueDate?: unknown; completedAt?: unknown; isImportant?: boolean | null };

const QUADRANTS: Record<Quadrant, { important: boolean; urgent: boolean }> = {
  do: { important: true, urgent: true },
  schedule: { important: true, urgent: false },
  delegate: { important: false, urgent: true },
  eliminate: { important: false, urgent: false },
};

/** A task's `!` level, or 1 when the whole note is flagged important (`#important`). */
export function taskImportance(task: Pick<LineTask, 'importance'>, noteImportant?: boolean | null): Importance {
  return Math.max(task.importance ?? 0, noteImportant ? 1 : 0) as Importance;
}

export function hasNoteTaskFilter(filter: NoteTaskFilter): boolean {
  return filter.isCompleted != null || filter.isImportant != null || filter.isUrgent != null || !!filter.quadrant
    || filter.hasDueDate != null || !!filter.dueStart || !!filter.dueEnd;
}

function dayOf(value: Date | string): string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : dateKey(new Date(value));
}

/**
 * Whether a note matches a task filter. `isCompleted` is about the whole note;
 * every other condition must hold for one and the same task line. A note with
 * no task lines matches no task filter.
 */
export function noteMatchesTaskFilter(note: TaskNote, filter: NoteTaskFilter, now = new Date()): boolean {
  const tasks = parseLineTasks(noteTaskMarkdown(note), now);
  if (!tasks.length) return !hasNoteTaskFilter(filter);
  if (filter.isCompleted != null && tasks.every(t => t.status === 'done') !== filter.isCompleted) return false;
  const start = filter.dueStart ? dayOf(filter.dueStart) : null;
  const end = filter.dueEnd ? dayOf(filter.dueEnd) : null;
  const quadrant = filter.quadrant ? QUADRANTS[filter.quadrant] : null;
  return tasks.some(task => {
    const important = taskImportance(task, note.isImportant) > 0;
    const urgent = taskUrgency(task, now) > 0;
    if (filter.isImportant != null && important !== filter.isImportant) return false;
    if (filter.isUrgent != null && urgent !== filter.isUrgent) return false;
    if (quadrant && (task.status === 'done' || important !== quadrant.important || urgent !== quadrant.urgent)) return false;
    if (filter.hasDueDate != null && (task.due != null) !== filter.hasDueDate) return false;
    if (start && !(task.due && task.due >= start)) return false;
    if (end && !(task.due && task.due <= end)) return false;
    return true;
  });
}

/** The earliest due date among a note's unfinished tasks, for sorting task lists. */
export function nextDue(note: TaskNote, now = new Date()): string | null {
  return parseLineTasks(noteTaskMarkdown(note), now).filter(t => t.status !== 'done' && t.due).map(t => t.due!).sort()[0] ?? null;
}

/**
 * Marks every task line done, or reopens the done ones (Doing lines stay Doing).
 * Bottom-up, because completing a repeating line adds a line below it.
 */
export function setAllTasksDone(markdown: string, done: boolean): string {
  return parseLineTasks(markdown).reverse().reduce((content, task) => {
    if (done && task.status !== 'done') return editLineTask(content, task.line, { status: 'done' });
    if (!done && task.status === 'done') return editLineTask(content, task.line, { status: 'open' });
    return content;
  }, markdown);
}

/**
 * Flags a note important the way the editor does: a single task line gets a
 * `!` of its own; anything else is flagged as a whole note (`isImportant`).
 */
export function markImportant(markdown: string): { content: string; noteFlag: boolean } {
  const tasks = parseLineTasks(markdown);
  if (tasks.length !== 1) return { content: markdown, noteFlag: true };
  if (tasks[0].importance > 0) return { content: markdown, noteFlag: false };
  const lines = markdown.split('\n');
  lines[tasks[0].line] = lines[tasks[0].line].replace(/\s*$/, ' !');
  return { content: lines.join('\n'), noteFlag: false };
}

/**
 * Titles of the tasks a note finished in [start, end), from the per-line done
 * times saved in `metadata.lineTaskCompletedAt` (keyed `[text, occurrence]`).
 */
export function tasksDoneBetween(metadata: unknown, start: Date, end: Date): string[] {
  const times = ((metadata as any)?.lineTaskCompletedAt ?? {}) as Record<string, string>;
  return Object.entries(times).flatMap(([key, at]) => {
    if (!at) return [];
    const time = new Date(at).getTime();
    if (!(time >= start.getTime() && time < end.getTime())) return [];
    try { const [text] = JSON.parse(key); return typeof text === 'string' && text ? [text] : []; } catch { return []; }
  });
}
