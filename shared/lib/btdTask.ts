/**
 * The btd task contract (docs/BTD.md, T0): one task per record, the
 * shape every client and the server exchange, and the lifecycle rules they
 * all apply the same way. Pure functions only; persistence lives elsewhere.
 */
import { z } from 'zod';
import { STATUS_MARK, parseLineTasks, type TaskStatus } from './lineTasks';
import { BTD_PROTOCOL_VERSION } from './btdProtocol';
import { splitCaptureArrow, type CaptureArrow } from './btdArrows';

export { BTD_PROTOCOL_VERSION };
export { splitCaptureArrow, type CaptureArrow };

export const BTD_STAGES = ['backlog', 'todo', 'doing', 'done'] as const;
export type BtdStage = (typeof BTD_STAGES)[number];

/** The parser says `open`; the wire says `todo`. */
export function stageFromLegacy(status: TaskStatus): BtdStage {
  return status === 'open' ? 'todo' : status;
}
export function stageToLegacy(stage: BtdStage): TaskStatus {
  return stage === 'todo' ? 'open' : stage;
}

/** Done tasks archive themselves this long after they are finished (D9). */
export const AUTO_ARCHIVE_MS = 3 * 86_400_000;
/** Deleted tasks are purged this long after deletion (D9). */
export const DELETED_RETENTION_MS = 30 * 86_400_000;

const isoInstant = z.string().datetime({ offset: true });
const calendarDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** One task as REST, tRPC, the gateway and Swift exchange it. */
export const btdTaskSchema = z.object({
  id: z.number().int().positive(),
  portableId: z.string().uuid(),
  revision: z.number().int().positive(),
  title: z.string().min(1).refine((s) => !s.includes('\n'), 'title is one line'),
  /** Light markdown under the title. */
  notes: z.string(),
  stage: z.enum(BTD_STAGES),
  importance: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]),
  priorityScore: z.number().int().min(0).max(100).optional(),
  priorityCalculatedAt: isoInstant.nullable().optional(),
  lastOpenedAt: isoInstant.nullable().optional(),
  /** A calendar day in the account's timezone, resolved once at capture or edit. */
  due: calendarDay.nullable(),
  /** The raw `every:` value (see taskSchedule). */
  repeat: z.string().nullable(),
  tags: z.array(z.string()),
  attachments: z.array(z.object({ id: z.number().int(), name: z.string(), path: z.string(), size: z.number(), type: z.string() })),
  /** Parents of this task, by portable id. Links are stored child → parent. */
  parentIds: z.array(z.string().uuid()),
  recordedAt: isoInstant,
  finishedAt: isoInstant.nullable(),
  archivedAt: isoInstant.nullable(),
  deletedAt: isoInstant.nullable(),
  calendarEventId: z.string().nullable(),
  updatedAt: isoInstant,
});
export type BtdTask = z.infer<typeof btdTaskSchema>;

type Lifecycle = Pick<BtdTask, 'stage' | 'finishedAt' | 'archivedAt' | 'deletedAt'>;

/**
 * Moving a task to a stage. Entering Done stamps `finishedAt`; leaving Done
 * clears it and `archivedAt`, so finishing again starts a new three-day clock.
 */
export function withStage<T extends Lifecycle>(task: T, stage: BtdStage, now: Date): T {
  if (stage === task.stage) return task;
  if (stage === 'done') return { ...task, stage, finishedAt: now.toISOString(), archivedAt: null };
  return { ...task, stage, finishedAt: null, archivedAt: null };
}

/** True once a Done task has waited three days and isn't archived yet. */
export function shouldAutoArchive(task: Lifecycle, now: Date): boolean {
  return task.stage === 'done' && !task.archivedAt && !task.deletedAt && !!task.finishedAt
    && now.valueOf() - Date.parse(task.finishedAt) >= AUTO_ARCHIVE_MS;
}

/** Delete keeps the snapshot and its archive state; restore clears only `deletedAt`. */
export function withDeleted<T extends Lifecycle>(task: T, now: Date): T {
  return task.deletedAt ? task : { ...task, deletedAt: now.toISOString() };
}
export function withRestored<T extends Lifecycle>(task: T): T {
  return task.deletedAt ? { ...task, deletedAt: null } : task;
}

export function shouldPurge(task: Lifecycle, now: Date): boolean {
  return !!task.deletedAt && now.valueOf() - Date.parse(task.deletedAt) >= DELETED_RETENTION_MS;
}

/**
 * The legacy `content` generated from canonical fields, for clients that
 * still read Markdown. Never parsed back as a second source of task state.
 */
export function taskContent(task: Pick<BtdTask, 'title' | 'notes' | 'stage' | 'importance' | 'due' | 'repeat'>): string {
  const tokens = [
    task.title,
    task.importance ? '!'.repeat(task.importance) : '',
    task.due ? `due:${task.due}` : '',
    task.repeat ? `every:${task.repeat}` : '',
  ].filter(Boolean).join(' ');
  const line = `- [${STATUS_MARK[stageToLegacy(task.stage)]}] ${tokens}`;
  return task.notes.trim() ? `${line}\n\n${task.notes.trim()}` : line;
}

/** Reads one task line back into canonical fields (title without its tokens). */
export function taskFieldsFromLine(line: string, now: Date) {
  const [task] = parseLineTasks(line, now);
  if (!task) return null;
  return {
    title: task.text,
    stage: stageFromLegacy(task.status),
    importance: task.importance,
    due: task.explicitDue ?? null,
    repeat: task.repeat ?? null,
  };
}

/**
 * Child → parent links. Refuses self links and any link that would close a
 * cycle, given every existing link of the account.
 */
export function linkWouldCycle(childId: string, parentId: string, links: { childId: string; parentId: string }[]): boolean {
  if (childId === parentId) return true;
  const parentsOf = new Map<string, string[]>();
  for (const l of links) parentsOf.set(l.childId, [...(parentsOf.get(l.childId) ?? []), l.parentId]);
  // A cycle exists if the child is already an ancestor of the new parent.
  const seen = new Set<string>();
  const stack = [parentId];
  while (stack.length) {
    const id = stack.pop()!;
    if (id === childId) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    stack.push(...(parentsOf.get(id) ?? []));
  }
  return false;
}
