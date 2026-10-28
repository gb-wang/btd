import { describe, expect, test } from 'bun:test';
import type { z } from 'zod';
import fixtures from '../fixtures/btd/contract.json';
import { STATUS_MARK } from './lineTasks';
import {
  btdTaskSchema, linkWouldCycle, shouldAutoArchive, shouldPurge, splitCaptureArrow, stageFromLegacy, stageToLegacy,
  taskContent, taskFieldsFromLine, withDeleted, withRestored, withStage, type BtdStage,
} from './btdTask';
import type { BtdTask } from './btdTypes';

const anchor = new Date(fixtures.anchor);

describe('btd contract fixtures', () => {
  test('stages map between the parser and the wire', () => {
    for (const s of fixtures.stages) {
      expect(stageFromLegacy(s.legacy as never)).toBe(s.wire as BtdStage);
      expect(stageToLegacy(s.wire as BtdStage)).toBe(s.legacy as never);
      expect(STATUS_MARK[s.legacy as keyof typeof STATUS_MARK]).toBe(s.mark);
    }
  });

  test('task lines read into canonical fields', () => {
    for (const f of fixtures.lines) {
      expect({ line: f.line, ...taskFieldsFromLine(f.line, anchor) }).toEqual({
        line: f.line, title: f.title, stage: f.stage as BtdStage, importance: f.importance as never, due: f.due, repeat: f.repeat,
      });
    }
  });

  test('legacy content is generated from fields and reads back the same', () => {
    for (const f of fixtures.content) {
      const fields = f.fields as Parameters<typeof taskContent>[0];
      expect(taskContent(fields)).toBe(f.content);
      const back = taskFieldsFromLine(f.content.split('\n')[0], anchor)!;
      expect(back).toEqual({ title: fields.title, stage: fields.stage, importance: fields.importance, due: fields.due, repeat: fields.repeat });
    }
  });

  test('capture arrows split the new task from its query', () => {
    for (const f of fixtures.arrows) {
      const { text, arrow } = splitCaptureArrow(f.text);
      expect(text).toBe(f.title);
      expect(arrow?.direction ?? null).toBe(f.direction as never);
      expect(arrow?.query ?? null).toBe(f.query);
    }
  });

  test('stage changes follow the lifecycle rules', () => {
    for (const f of fixtures.lifecycle) {
      const from = f.from as Parameters<typeof withStage>[0];
      expect(withStage(from, f.step.stage as BtdStage, new Date(f.step.at))).toEqual(f.to as typeof from);
    }
  });

  test('Done archives itself after exactly three days', () => {
    for (const f of fixtures.autoArchive) expect(shouldAutoArchive(f.task as never, new Date(f.now))).toBe(f.archive);
  });

  test('Deleted is purged after exactly thirty days', () => {
    for (const f of fixtures.purge) {
      expect(shouldPurge({ stage: 'todo', finishedAt: null, archivedAt: null, deletedAt: f.deletedAt }, new Date(f.now))).toBe(f.purge);
    }
  });

  test('cycles are refused, second parents are not', () => {
    for (const c of fixtures.cycles.cases) expect(linkWouldCycle(c.childId, c.parentId, fixtures.cycles.links)).toBe(c.cycle);
  });
});

describe('btd lifecycle', () => {
  const done = { stage: 'done' as const, finishedAt: '2026-10-20T09:00:00.000Z', archivedAt: '2026-10-23T09:00:00.000Z', deletedAt: null as string | null };

  test('delete keeps the archive state and restore brings it back', () => {
    const deleted = withDeleted(done, anchor);
    expect(deleted).toEqual({ ...done, deletedAt: anchor.toISOString() });
    expect(withRestored(deleted)).toEqual(done);
  });

  test('deleting twice keeps the first deletion time', () => {
    const first = withDeleted(done, anchor);
    expect(withDeleted(first, new Date('2026-11-01T00:00:00Z'))).toBe(first);
  });

  test('finishing again starts a new three-day clock', () => {
    const reopened = withStage(done, 'todo', anchor);
    const refinished = withStage(reopened, 'done', new Date('2026-10-28T08:00:00.000Z'));
    expect(refinished.finishedAt).toBe('2026-10-28T08:00:00.000Z');
    expect(shouldAutoArchive(refinished, new Date('2026-10-30T08:00:00.000Z'))).toBe(false);
  });
});

describe('btd wire schema', () => {
  const task = {
    id: 42, portableId: '7b0c3f8e-4c1d-4b6a-9f2e-1a2b3c4d5e6f', revision: 3, title: 'Calc HW 6.2', notes: '',
    stage: 'todo' as const, importance: 3 as const, due: '2026-10-27', repeat: null, tags: ['calc'], attachments: [], parentIds: [],
    recordedAt: '2026-10-20T09:14:03.000Z', finishedAt: null, archivedAt: null, deletedAt: null, calendarEventId: null,
    updatedAt: '2026-10-27T12:00:00.000Z',
  };

  test('accepts a canonical task', () => {
    expect(btdTaskSchema.safeParse(task).success).toBe(true);
  });

  test('rejects a multi-line title, the legacy stage name and a relative due', () => {
    expect(btdTaskSchema.safeParse({ ...task, title: 'A\nB' }).success).toBe(false);
    expect(btdTaskSchema.safeParse({ ...task, stage: 'open' }).success).toBe(false);
    expect(btdTaskSchema.safeParse({ ...task, due: 'today' }).success).toBe(false);
  });

  test('the dependency-free type and the schema agree', () => {
    // The browser client imports the type without zod, so the two must match.
    const fromSchema: z.infer<typeof btdTaskSchema> = task;
    const fromType: BtdTask = fromSchema;
    expect(fromType).toEqual(task);
    expect(btdTaskSchema.safeParse(fromType).success).toBe(true);
  });
});
