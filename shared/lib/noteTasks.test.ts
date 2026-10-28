import { describe, expect, test } from 'bun:test';
import { hasNoteTaskFilter, markImportant, nextDue, noteMatchesTaskFilter, setAllTasksDone, tasksDoneBetween } from './noteTasks';
import { parseLineTasks, taskCompletionTimes } from './lineTasks';

const now = new Date(2026, 9, 26, 12); // Mon 26 Oct 2026
const note = (content: string, extra: Record<string, unknown> = {}) => ({ content, type: 0, ...extra });

describe('note task filters', () => {
  test('a note with no task lines matches no task filter', () => {
    expect(noteMatchesTaskFilter(note('just a memo', { isImportant: true }), { isImportant: true }, now)).toBe(false);
    expect(noteMatchesTaskFilter(note('just a memo'), {}, now)).toBe(true);
    expect(hasNoteTaskFilter({ quadrant: null, isUrgent: null })).toBe(false);
  });

  test('urgency comes from the due date, never a stored flag', () => {
    const overdue = note('- [ ] file taxes due:2026-10-20');
    const later = note('- [ ] renew passport due:2026-12-01', { isUrgent: true });
    expect(noteMatchesTaskFilter(overdue, { isUrgent: true }, now)).toBe(true);
    expect(noteMatchesTaskFilter(later, { isUrgent: true }, now)).toBe(false);
    expect(noteMatchesTaskFilter(note('- [ ] call bank due:2026-10-28'), { isUrgent: true }, now)).toBe(true);
  });

  test('importance is the line `!` or the whole-note flag', () => {
    expect(noteMatchesTaskFilter(note('- [ ] calc hw !!'), { isImportant: true }, now)).toBe(true);
    expect(noteMatchesTaskFilter(note('- [ ] calc hw', { isImportant: true }), { isImportant: true }, now)).toBe(true);
    expect(noteMatchesTaskFilter(note('- [ ] calc hw'), { isImportant: true }, now)).toBe(false);
  });

  test('quadrants look at open tasks, one task at a time', () => {
    const mixed = note('- [ ] quiz ! due:2026-10-26\n- [ ] tidy desk due:2026-12-01');
    expect(noteMatchesTaskFilter(mixed, { quadrant: 'do' }, now)).toBe(true);
    expect(noteMatchesTaskFilter(mixed, { quadrant: 'eliminate' }, now)).toBe(true);
    expect(noteMatchesTaskFilter(mixed, { quadrant: 'schedule' }, now)).toBe(false);
    expect(noteMatchesTaskFilter(note('- [x] quiz ! due:2026-10-26'), { quadrant: 'do' }, now)).toBe(false);
    expect(noteMatchesTaskFilter(note('- [/] quiz ! due:2026-10-26'), { quadrant: 'do' }, now)).toBe(true);
  });

  test('completed means every task is done; Doing is not done', () => {
    expect(noteMatchesTaskFilter(note('- [x] a\n- [x] b'), { isCompleted: true }, now)).toBe(true);
    expect(noteMatchesTaskFilter(note('- [x] a\n- [/] b'), { isCompleted: true }, now)).toBe(false);
    expect(noteMatchesTaskFilter(note('- [x] a\n- [/] b'), { isCompleted: false }, now)).toBe(true);
  });

  test('due filters read the dates beside each task, including legacy note dates', () => {
    const dated = note('- [ ] essay due:2026-10-30');
    expect(noteMatchesTaskFilter(dated, { hasDueDate: true }, now)).toBe(true);
    expect(noteMatchesTaskFilter(dated, { dueStart: '2026-10-27', dueEnd: '2026-10-31' }, now)).toBe(true);
    expect(noteMatchesTaskFilter(dated, { dueEnd: '2026-10-29' }, now)).toBe(false);
    expect(noteMatchesTaskFilter(note('Old todo', { type: 2, dueDate: new Date(2026, 9, 25) }), { isUrgent: true }, now)).toBe(true);
    expect(nextDue(note('- [x] done due:2026-10-01\n- [ ] b due:2026-11-02\n- [ ] a due:2026-10-29'), now)).toBe('2026-10-29');
  });
});

describe('note task edits', () => {
  test('checking a note off marks every line done; reopening keeps Doing', () => {
    expect(setAllTasksDone('- [ ] a\n- [/] b\ntext\n- [x] c', true)).toBe('- [x] a\n- [x] b\ntext\n- [x] c');
    expect(setAllTasksDone('- [x] a\n- [/] b', false)).toBe('- [ ] a\n- [/] b');
  });

  test('important becomes a `!` on a single task, otherwise the note flag', () => {
    expect(markImportant('- [ ] ship it due:2026-10-30')).toEqual({ content: '- [ ] ship it due:2026-10-30 !', noteFlag: false });
    expect(parseLineTasks(markImportant('- [ ] ship it').content)[0].importance).toBe(1);
    expect(markImportant('- [ ] ship it !!')).toEqual({ content: '- [ ] ship it !!', noteFlag: false });
    expect(markImportant('- [ ] a\n- [ ] b').noteFlag).toBe(true);
    expect(markImportant('a plain memo').noteFlag).toBe(true);
  });

  test('done titles come from the per-line done times in range', () => {
    const at = '2026-10-26T15:00:00.000Z';
    const metadata = { lineTaskCompletedAt: { ...taskCompletionTimes('- [ ] calc hw', '- [x] calc hw', {}, at), '["older",0]': '', bad: at } };
    const start = new Date('2026-10-26T04:00:00Z'); const end = new Date('2026-10-27T04:00:00Z');
    expect(tasksDoneBetween(metadata, start, end)).toEqual(['calc hw']);
    expect(tasksDoneBetween(metadata, end, new Date('2026-10-28T04:00:00Z'))).toEqual([]);
  });
});
