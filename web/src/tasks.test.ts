import { describe, expect, test } from 'bun:test';
import { formatDuration, todayKey } from './api';
import {
  countTasks, dueLabel, keyOf, nextStage, openTasks, quadrantTasks, tagCounts, tasksInStage, urgencyOf,
} from './tasks';
import type { BtdTask } from '@btd/shared/types';

const now = new Date('2026-10-27T12:00:00');

function task(overrides: Partial<BtdTask> = {}): BtdTask {
  return {
    id: 1, portableId: '7b0c3f8e-4c1d-4b6a-9f2e-1a2b3c4d5e6f', revision: 1,
    title: 'A task', notes: '', stage: 'todo', importance: 0, due: null, repeat: null,
    tags: [], attachments: [], parentIds: [], recordedAt: '2026-10-20T09:14:03.000Z',
    finishedAt: null, archivedAt: null, deletedAt: null, calendarEventId: null,
    updatedAt: '2026-10-20T09:14:03.000Z',
    ...overrides,
  };
}

describe('task views', () => {
  test('a stage moves forward and Done reopens to To do', () => {
    expect(nextStage('backlog')).toBe('todo');
    expect(nextStage('todo')).toBe('doing');
    expect(nextStage('doing')).toBe('done');
    expect(nextStage('done')).toBe('todo');
  });

  test('urgency comes from the due date alone', () => {
    expect(urgencyOf(task({ due: '2026-10-26' }), now)).toBe(3);
    expect(urgencyOf(task({ due: '2026-10-27' }), now)).toBe(2);
    expect(urgencyOf(task({ due: '2026-10-29' }), now)).toBe(1);
    expect(urgencyOf(task({ due: '2026-10-30' }), now)).toBe(0);
    expect(urgencyOf(task({ due: null }), now)).toBe(0);
  });

  test('a done task is never urgent', () => {
    expect(urgencyOf(task({ due: '2026-10-20', stage: 'done' }), now)).toBe(0);
  });

  test('the counts name what the owner must act on', () => {
    const tasks = [
      task({ id: 1, due: '2026-10-26' }),
      task({ id: 2, due: '2026-10-27' }),
      task({ id: 3, stage: 'doing' }),
      task({ id: 4, stage: 'backlog' }),
      task({ id: 5, stage: 'done', finishedAt: '2026-10-26T09:00:00.000Z' }),
      task({ id: 6, stage: 'done', finishedAt: '2026-01-01T09:00:00.000Z' }),
      task({ id: 7, deletedAt: '2026-10-26T09:00:00.000Z', due: '2026-10-20' }),
    ];
    const counts = countTasks(tasks, now);
    expect(counts.overdue).toBe(1);
    expect(counts.today).toBe(1);
    expect(counts.doing).toBe(1);
    expect(counts.doneThisWeek).toBe(1);
    expect(counts.open).toBe(4);
    expect(counts.backlog).toBe(1);
  });

  test('open tasks come back in priority order', () => {
    const tasks = [
      task({ id: 1, due: '2026-11-20' }),
      task({ id: 2, due: '2026-10-26' }),
      task({ id: 3, due: '2026-10-27', importance: 2 }),
      task({ id: 4, due: '2026-10-27' }),
    ];
    expect(openTasks(tasks, now).map((t) => t.id)).toEqual([2, 3, 4, 1]);
  });

  test('a deleted task is never in a view', () => {
    const tasks = [task({ id: 1, deletedAt: '2026-10-27T00:00:00.000Z' })];
    expect(openTasks(tasks, now)).toEqual([]);
    expect(tasksInStage(tasks, 'todo', now)).toEqual([]);
  });

  test('the matrix splits urgent and important', () => {
    const tasks = [
      task({ id: 1, due: '2026-10-26', importance: 2 }),
      task({ id: 2, due: '2026-10-26' }),
      task({ id: 3, due: '2026-12-01', importance: 2 }),
      task({ id: 4, due: '2026-12-01' }),
    ];
    expect(quadrantTasks(tasks, true, true, now).map((t) => t.id)).toEqual([1]);
    expect(quadrantTasks(tasks, true, false, now).map((t) => t.id)).toEqual([2]);
    expect(quadrantTasks(tasks, false, true, now).map((t) => t.id)).toEqual([3]);
    expect(quadrantTasks(tasks, false, false, now).map((t) => t.id)).toEqual([4]);
  });

  test('a tag counts its open tasks and shows when one is urgent', () => {
    const tasks = [
      task({ id: 1, tags: ['home'], due: '2026-10-26' }),
      task({ id: 2, tags: ['home'] }),
      task({ id: 3, tags: ['work'] }),
    ];
    const counts = tagCounts(tasks);
    expect(counts.find((c) => c.name === 'home')?.count).toBe(2);
    expect(counts.find((c) => c.name === 'home')?.urgent).toBe(true);
    expect(counts.find((c) => c.name === 'work')?.urgent).toBe(false);
  });

  test('a due date reads as a word', () => {
    expect(dueLabel('2026-10-27', now)).toBe('Today');
    expect(dueLabel('2026-10-28', now)).toBe('Tomorrow');
    expect(dueLabel('2026-10-30', now)).toBe('Fri');
    expect(dueLabel('2026-10-31', now)).toBe('Sat');
    // Past a week, the day and month are shown instead of the weekday.
    expect(dueLabel('2026-11-02', now)).toBe('Mon');
    expect(dueLabel('2026-12-02', now)).toBe('Dec 2');
  });

  test('today is a calendar day', () => {
    expect(keyOf(now)).toBe('2026-10-27');
    expect(todayKey(now)).toBe('2026-10-27');
  });
});

describe('screen time labels', () => {
  test('seconds read as hours and minutes', () => {
    expect(formatDuration(0)).toBe('0m');
    expect(formatDuration(720)).toBe('12m');
    expect(formatDuration(3600)).toBe('1h');
    expect(formatDuration(12_000)).toBe('3h 20m');
    expect(formatDuration(-5)).toBe('0m');
  });
});
