/**
 * The task shape on the wire, as types only.
 *
 * The schema in `btdTask.ts` is the truth, but it needs a validation library,
 * and the browser client only reads tasks: it never has to validate one. So
 * the type lives here, in a module with no imports, and a test checks the
 * schema against it. One shape, two homes, and a test that keeps them
 * honest.
 */

export const BTD_STAGES = ['backlog', 'todo', 'doing', 'done'] as const;
export type BtdStage = (typeof BTD_STAGES)[number];

/** One task as REST, tRPC, the gateway and Swift exchange it. */
export type BtdTask = {
  id: number;
  portableId: string;
  revision: number;
  title: string;
  /** Light markdown under the title. */
  notes: string;
  stage: BtdStage;
  importance: 0 | 1 | 2 | 3;
  /** Derived ranking metadata; never shown as a task rating in the UI. */
  priorityScore?: number;
  priorityCalculatedAt?: string | null;
  lastOpenedAt?: string | null;
  /** A calendar day in the account's timezone, resolved once at capture or edit. */
  due: string | null;
  /** The raw `every:` value (see taskSchedule). */
  repeat: string | null;
  tags: string[];
  attachments: { id: number; name: string; path: string; size: number; type: string }[];
  /** Parents of this task, by portable id. Links are stored child → parent. */
  parentIds: string[];
  recordedAt: string;
  finishedAt: string | null;
  archivedAt: string | null;
  deletedAt: string | null;
  calendarEventId: string | null;
  updatedAt: string;
};
