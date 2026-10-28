/**
 * The D10 conversion classifier (docs/plans/BTD.md, T5). Read-only: it
 * decides, per legacy note, whether it becomes one btd task or is purged, and
 * records why, with field provenance, so the owner approves an exact list
 * before anything is applied. It never writes.
 */
import { createHash } from 'node:crypto';
import { dateKey, parseLineTasks, resolveTaskDate } from './lineTasks';
import { stageFromLegacy, type BtdStage } from './btdTask';

/** Bump when any decision or derived field could change for the same input. */
export const CLASSIFIER_VERSION = '1';

/** One legacy note with what the classifier needs to judge it. */
export type LegacyNote = {
  id: number;
  portableId: string;
  accountId: number | null;
  type: number;
  content: string;
  isArchived: boolean;
  isRecycle: boolean;
  isImportant: boolean;
  dueDate: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
  tags: string[];
  attachmentCount: number;
  /** Notes whose `parentNoteId` points here (a cascading relation today). */
  childCount: number;
  /** Links to and from other notes. */
  referenceCount: number;
  /** Latest transition into Done per task key, from task events. */
  doneTransitions: Record<string, string>;
};

export type Decision = 'convert' | 'convert-archived' | 'purge';

export type PurgeReason =
  | 'blank'
  | 'plain-prose'
  | 'legacy-todo-without-task-line'
  | 'checkbox-only-in-code'
  | 'prose-before-task'
  | 'multiple-tasks';

export type ConvertedFields = {
  title: string;
  notes: string;
  stage: BtdStage;
  importance: 0 | 1 | 2 | 3;
  due: string | null;
  repeat: string | null;
  tags: string[];
  recordedAt: string;
  finishedAt: string | null;
  archivedAt: string | null;
  deletedAt: string | null;
};

export type ManifestEntry = {
  id: number;
  portableId: string;
  accountId: number | null;
  sourceHash: string;
  decision: Decision;
  reason: PurgeReason | 'single-task';
  /** Facts the owner should see; `blocking` ones stop apply until resolved. */
  flags: string[];
  blocking: boolean;
  after: ConvertedFields | null;
  provenance: Partial<Record<keyof ConvertedFields, string>>;
  relations: { attachments: number; children: number; references: number; disposition: 'kept' | 'purged-with-note' };
  /** First line, for the owner's review. Real content: keep the report out of Git. */
  preview: string;
};

export type ClassifyOptions = {
  /** When the transfer runs; unknown archive and deletion times start here. */
  transferAt: string;
};

export function sourceHash(note: LegacyNote): string {
  const fields = [note.content, note.updatedAt, note.isArchived, note.isRecycle, note.completedAt, note.dueDate, note.isImportant, note.tags];
  return createHash('sha256').update(JSON.stringify(fields)).digest('hex');
}

const fence = /^\s*(`{3,}|~{3,})/;
const checkboxAnywhere = /^\s*[-*+][ \t]*\[[ xX/?]?\]/m;
const dueToken = /(?:^|\s)due:(\S+)/i;

/** Lines outside fenced code, with their index, so shape checks ignore code. */
function proseLines(content: string): { index: number; text: string; inFence: boolean }[] {
  let open: string | null = null;
  return content.split('\n').map((text, index) => {
    const marker = fence.exec(text)?.[1];
    if (marker) {
      const inFence = true;
      if (!open) open = marker; else if (marker[0] === open[0] && marker.length >= open.length) open = null;
      return { index, text, inFence };
    }
    return { index, text, inFence: open !== null };
  });
}

export function classifyNote(note: LegacyNote, options: ClassifyOptions): ManifestEntry {
  const lines = proseLines(note.content);
  const firstLine = lines.find((l) => l.text.trim());
  const base = {
    id: note.id,
    portableId: note.portableId,
    accountId: note.accountId,
    sourceHash: sourceHash(note),
    preview: (firstLine?.text ?? '').trim().slice(0, 120),
  };
  const relations = { attachments: note.attachmentCount, children: note.childCount, references: note.referenceCount };
  const purge = (reason: PurgeReason, flags: string[] = []): ManifestEntry => {
    const all = [...flags];
    if (note.attachmentCount) all.push(`purges ${note.attachmentCount} attachment record(s); files kept through the rollback window`);
    // A purged parent would cascade to its subtasks today; detach first.
    const blocking = note.childCount > 0;
    if (blocking) all.push(`has ${note.childCount} legacy subtask(s) by parentNoteId: detach before purge`);
    return { ...base, decision: 'purge', reason, flags: all, blocking, after: null, provenance: {}, relations: { ...relations, disposition: 'purged-with-note' } };
  };

  // parseLineTasks resolves relative dates against `now`; anchor them to the
  // note's last edit, never to migration day.
  const anchor = new Date(note.updatedAt);
  const tasks = parseLineTasks(note.content, anchor);

  if (!tasks.length) {
    if (!note.content.trim()) return purge('blank');
    if (note.type === 2 || note.dueDate || note.completedAt) return purge('legacy-todo-without-task-line');
    if (checkboxAnywhere.test(note.content)) return purge('checkbox-only-in-code');
    return purge('plain-prose');
  }
  if (tasks.length > 1) {
    const repeats = tasks.some((t) => t.repeat) || new Set(tasks.map((t) => t.text)).size < tasks.length;
    return purge('multiple-tasks', repeats ? [`repeat series: ${tasks.length} lines of one repeating task`] : [`${tasks.length} task lines`]);
  }
  const [task] = tasks;
  if (!firstLine || firstLine.inFence || firstLine.index !== task.line) return purge('prose-before-task');

  // One task on the first line: convert in place.
  const flags: string[] = [];
  const provenance: ManifestEntry['provenance'] = { title: 'task line', recordedAt: 'createdAt' };
  let blocking = note.childCount > 0;
  if (blocking) flags.push(`has ${note.childCount} legacy subtask(s) by parentNoteId: map to parent links before apply`);

  const stage = stageFromLegacy(task.status);
  if (note.completedAt && stage !== 'done') flags.push('completedAt set but the line is not done: the line wins');

  let importance = task.importance;
  provenance.importance = 'task line';
  if (note.isImportant && importance === 0) {
    importance = 1;
    provenance.importance = 'isImportant flag';
  }

  let due: string | null = task.explicitDue ?? null;
  const raw = dueToken.exec(note.content.split('\n')[task.line])?.[1];
  if (raw && resolveTaskDate(raw, anchor) !== undefined) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(raw) || ['none', 'clear', 'inbox'].includes(raw.toLowerCase())) {
      provenance.due = 'explicit date';
    } else {
      provenance.due = `relative "${raw}" anchored to updatedAt ${note.updatedAt}`;
      flags.push(`relative due "${raw}" → ${due}: confirm the anchor before apply`);
      blocking = true;
    }
  } else if (note.dueDate) {
    due = dateKey(new Date(note.dueDate));
    provenance.due = 'legacy dueDate column';
    // dateKey reads the instant in the process timezone: run with TZ set to the account's.
    flags.push(`legacy dueDate ${note.dueDate} read as ${due} in ${Intl.DateTimeFormat().resolvedOptions().timeZone}`);
  }

  let finishedAt: string | null = null;
  if (stage === 'done') {
    const fromEvent = note.doneTransitions[task.key];
    if (fromEvent) {
      finishedAt = fromEvent;
      provenance.finishedAt = 'latest task event into Done';
    } else if (note.completedAt) {
      finishedAt = note.completedAt;
      provenance.finishedAt = 'completedAt';
    } else {
      finishedAt = note.updatedAt;
      provenance.finishedAt = 'estimated from updatedAt';
      flags.push('finish time estimated from the last edit');
    }
  }

  let archivedAt: string | null = null;
  if (stage === 'done') {
    archivedAt = options.transferAt;
    provenance.archivedAt = 'Done converts archived (D10)';
  } else if (note.isArchived) {
    archivedAt = options.transferAt;
    provenance.archivedAt = 'legacy archived, kept archived';
    flags.push('archived but not done: stays archived');
  }

  let deletedAt: string | null = null;
  if (note.isRecycle) {
    deletedAt = options.transferAt;
    provenance.deletedAt = 'recycled: 30-day retention starts at transfer';
  }

  const notes = note.content.split('\n').slice(task.line + 1).join('\n').trim();
  provenance.notes = notes ? 'lines under the task' : 'none';

  return {
    ...base,
    decision: stage === 'done' ? 'convert-archived' : 'convert',
    reason: 'single-task',
    flags,
    blocking,
    after: {
      title: task.text,
      notes,
      stage,
      importance,
      due,
      repeat: task.repeat ?? null,
      tags: note.tags,
      recordedAt: note.createdAt,
      finishedAt,
      archivedAt,
      deletedAt,
    },
    provenance,
    relations: { ...relations, disposition: 'kept' },
  };
}

export type Manifest = {
  classifierVersion: string;
  generatedAt: string;
  transferAt: string;
  timezone: string;
  source: string;
  totals: Record<Decision, number> & { total: number; blocking: number; byReason: Record<string, number> };
  entries: ManifestEntry[];
};

export function buildManifest(notes: LegacyNote[], options: ClassifyOptions & { source: string; timezone: string; generatedAt?: string }): Manifest {
  const entries = notes.map((n) => classifyNote(n, options)).sort((a, b) => a.id - b.id);
  const count = (d: Decision) => entries.filter((e) => e.decision === d).length;
  const byReason: Record<string, number> = {};
  for (const e of entries) byReason[e.reason] = (byReason[e.reason] ?? 0) + 1;
  return {
    classifierVersion: CLASSIFIER_VERSION,
    generatedAt: options.generatedAt ?? new Date().toISOString(),
    transferAt: options.transferAt,
    timezone: options.timezone,
    source: options.source,
    totals: {
      total: entries.length,
      convert: count('convert'),
      'convert-archived': count('convert-archived'),
      purge: count('purge'),
      blocking: entries.filter((e) => e.blocking).length,
      byReason,
    },
    entries,
  };
}

const REASON_LABEL: Record<ManifestEntry['reason'], string> = {
  'single-task': 'one task on the first line',
  blank: 'blank',
  'plain-prose': 'plain prose, no task',
  'legacy-todo-without-task-line': 'legacy todo without a task line',
  'checkbox-only-in-code': 'checkboxes only inside code',
  'prose-before-task': 'prose before the task',
  'multiple-tasks': 'several task lines',
};

/** The owner-facing report: totals, blockers first, then every note. */
export function renderManifest(m: Manifest): string {
  const esc = (s: string) => s.replace(/\|/g, '\\|');
  const row = (e: ManifestEntry) => {
    const after = e.after
      ? `${e.after.stage}${e.after.importance ? ` ${'!'.repeat(e.after.importance)}` : ''}${e.after.due ? ` due ${e.after.due}` : ''}${e.after.archivedAt ? ' · archived' : ''}${e.after.deletedAt ? ' · deleted' : ''}`
      : '—';
    return `| ${e.id} | ${e.decision} | ${REASON_LABEL[e.reason]} | ${esc(e.preview)} | ${after} | ${esc(e.flags.join('; ')) || '—'} |`;
  };
  const blockers = m.entries.filter((e) => e.blocking);
  return [
    '# btd conversion report (dry run)',
    '',
    `Classifier ${m.classifierVersion} · generated ${m.generatedAt} · transfer at ${m.transferAt} · timezone ${m.timezone} · source ${m.source}`,
    '',
    'Nothing has been changed. Apply requires owner approval of this exact list; any changed source row (see `sourceHash` in the JSON) invalidates approval.',
    '',
    '| Total | Convert | Convert archived | Purge | Blocking |',
    '| --- | --- | --- | --- | --- |',
    `| ${m.totals.total} | ${m.totals.convert} | ${m.totals['convert-archived']} | ${m.totals.purge} | ${m.totals.blocking} |`,
    '',
    '## By reason',
    '',
    ...Object.entries(m.totals.byReason).map(([reason, n]) => `- ${REASON_LABEL[reason as ManifestEntry['reason']] ?? reason}: ${n}`),
    '',
    `## Blocking (${blockers.length})`,
    '',
    blockers.length ? '| Id | Decision | Reason | First line | After | Flags |\n| --- | --- | --- | --- | --- | --- |' : 'None.',
    ...blockers.map(row),
    '',
    '## Every note',
    '',
    '| Id | Decision | Reason | First line | After | Flags |',
    '| --- | --- | --- | --- | --- | --- |',
    ...m.entries.map(row),
    '',
  ].join('\n');
}
