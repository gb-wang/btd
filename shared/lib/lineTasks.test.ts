import { describe, expect, test } from 'bun:test';
import { parseLineTasks, normalizeTaskMarkdown, editLineTask, noteTaskMarkdown, taskCompletionTimes, isTaskUrgent, taskUrgency } from './lineTasks';
const now = new Date(2026, 8, 27, 12);
describe('line tasks', () => {
  test('only leading checkbox lines are tasks, excluding code and escapes', () => {
    expect(parseLineTasks('prose -[] no\n-[] yes\n\\-[] no\n```\n-[] code\n```\n  - [X] nested').map(t => t.text)).toEqual(['yes', 'nested']);
  });
  test('one explicit date is inherited; two dates stop inheritance', () => {
    expect(parseLineTasks('-[] A due:today\n-[] B\n-[] C', now).map(t => t.due)).toEqual(['2026-09-27', '2026-09-27', '2026-09-27']);
    expect(parseLineTasks('-[] A due:today\n-[] B due:today\n-[] C', now).map(t => t.due)).toEqual(['2026-09-27', '2026-09-27', null]);
  });
  test('explicit clearing overrides inheritance and unknown tokens remain text', () => {
    const tasks = parseLineTasks('-[] A due:today\n-[] B due:none\n-[] C due:nope', now);
    expect(tasks[1].due).toBeNull(); expect(tasks[2].text).toBe('C due:nope');
  });
  test('normalization fixes dates without deleting task syntax or code', () => {
    expect(normalizeTaskMarkdown('-[] Task due:today\n```\n-[] code due:today\n```', now)).toBe('- [ ] Task due:2026-09-27\n```\n-[] code due:today\n```');
  });
  test('toggle targets duplicate lines by position and preserves surrounding prose', () => {
    expect(editLineTask('Title\n-[] same\n-[] same\n\nAfter', 2, { checked: true })).toBe('Title\n-[] same\n- [x] same\n\nAfter');
    expect(() => editLineTask('not a task', 0, { checked: true })).toThrow();
  });
  test('[/] is a doing task: parsed, kept by normalization, and set by status edits', () => {
    const tasks = parseLineTasks('- [ ] A\n- [/] B\n-[/] C\n- [x] D');
    expect(tasks.map(t => t.status)).toEqual(['open', 'doing', 'doing', 'done']);
    expect(tasks.map(t => t.checked)).toEqual([false, false, false, true]);
    expect(normalizeTaskMarkdown('-[/] B due:today', now)).toBe('- [/] B due:2026-09-27');
    expect(editLineTask('- [ ] A', 0, { status: 'doing' })).toBe('- [/] A');
    expect(editLineTask('- [/] A', 0, { status: 'done' })).toBe('- [x] A');
    expect(editLineTask('- [/] A due:2026-09-27', 0, { due: null })).toBe('- [/] A due:none');
    expect(editLineTask('- [x] A', 0, { checked: false })).toBe('- [ ] A');
    expect(editLineTask('- [/] A', 0, { checked: true })).toBe('- [x] A');
  });
  test('a standalone ! marks a task important and leaves the text', () => {
    const [a, b, c, d] = parseLineTasks('- [ ] calc hw ! due:tomorrow\n- [ ] ! call mom\n- [ ] hi!\n- [ ] plain', now);
    expect([a.important, b.important, c.important, d.important]).toEqual([true, true, false, false]);
    expect([a.text, b.text, c.text]).toEqual(['calc hw', 'call mom', 'hi!']);
    expect(a.due).toBe('2026-09-28');
  });
  test('!, !! and !!! set importance levels; the highest wins', () => {
    const tasks = parseLineTasks('- [ ] a !\n- [ ] b !!\n- [ ] c !!! due:today\n- [ ] d ! !!\n- [ ] e !!!!\n- [ ] f', now);
    expect(tasks.map((t) => t.importance)).toEqual([1, 2, 3, 2, 0, 0]);
    expect(tasks.map((t) => t.text)).toEqual(['a', 'b', 'c', 'd', 'e !!!!', 'f']);
  });
  test('marks may be glued to a word; a lone ! after a word and != stay text', () => {
    const tasks = parseLineTasks('- [ ] !!today\n- [ ] !call mom\n- [ ] ship it!!\n- [ ] hi!\n- [ ] x != y\n- [ ] a !!!!b', now);
    expect(tasks.map((t) => [t.text, t.importance])).toEqual([['today', 2], ['call mom', 1], ['ship it', 2], ['hi!', 0], ['x != y', 0], ['a !!!!b', 0]]);
  });
  test('stage tags set the checkbox and never stay as tags; the last wins', () => {
    expect(normalizeTaskMarkdown('- [ ] call mom #doing due:tmr\n- [?] plan #done #todo\n-[] #back idea\nnot a task #doing', now))
      .toBe('- [/] call mom due:2026-09-28\n- [ ] plan\n- [?] idea\nnot a task #doing');
    expect(parseLineTasks('- [ ] ship #DONE #dev').map((t) => [t.status, t.text])).toEqual([['done', 'ship #dev']]);
    expect(normalizeTaskMarkdown('- [ ] read #doingit #todos', now)).toBe('- [ ] read #doingit #todos');
  });
  test('urgency has layers: overdue 3, today 2, within two days 1', () => {
    const levels = parseLineTasks('- [ ] a due:2026-09-20\n- [ ] b due:today\n- [ ] c due:2026-09-28\n- [ ] d due:2026-09-29\n- [ ] e due:2026-09-30\n- [ ] f\n- [x] g due:2026-09-20', now)
      .map((t) => taskUrgency(t, now));
    expect(levels).toEqual([3, 2, 1, 1, 0, 0, 0]);
  });
  test('urgent means open and overdue or due within two days', () => {
    const [late, today, inTwo, inThree, none, done] = parseLineTasks(
      '- [ ] a due:2026-09-20\n- [ ] b due:today\n- [ ] c due:2026-09-29\n- [ ] d due:2026-09-30\n- [ ] e\n- [x] f due:today', now);
    expect([late, today, inTwo, inThree, none, done].map((t) => isTaskUrgent(t, now))).toEqual([true, true, true, false, false, false]);
    const doing = parseLineTasks('- [/] g due:today', now)[0];
    expect(isTaskUrgent(doing, now)).toBe(true);
  });
  test('legacy tasks migrate without dropping completion, dates, or supporting paragraphs', () => {
    const text = noteTaskMarkdown({ type: 2, content: 'Title\n\nDetails', completedAt: now, dueDate: now });
    expect(text).toBe('- [x] Title due:2026-09-27\n\nDetails');
    expect(noteTaskMarkdown({ type: 0, content: 'Ordinary note' })).toBe('Ordinary note');
  });
  test('legacy checklist states stay independent of the card completion', () => {
    expect(parseLineTasks(noteTaskMarkdown({ type: 2, completedAt: now, content: '-[] open\n-[x] done' })).map(t => t.checked)).toEqual([false, true]);
  });
  test('a line without checkbox syntax is never a task, even carrying a due: token', () => {
    expect(parseLineTasks('Task due:today')).toEqual([]);
    expect(normalizeTaskMarkdown('Task due:today', now)).toBe('Task due:today');
  });
  test('completion timestamps survive unrelated edits and disappear on undo', () => {
    const before = '-[] A\n-[] B'; const after = '-[x] A\n-[] B';
    const times = taskCompletionTimes(before, after, {}, '2026-09-27T12:00:00Z');
    expect(Object.values(times)).toEqual(['2026-09-27T12:00:00Z']);
    expect(taskCompletionTimes(after, `Title\n${after}`, times)).toEqual(times);
    expect(taskCompletionTimes(after, before, times)).toEqual({});
  });
});

test('all four stages preserve task identity, due date and importance', () => {
  let md = '- [?] Plan due:2026-12-01 !!\n- [ ] Existing';
  const key = parseLineTasks(md)[0].key;
  for (const status of ['doing', 'done', 'open', 'backlog'] as const) {
    md = editLineTask(md, 0, { status });
    const tasks = parseLineTasks(normalizeTaskMarkdown(md));
    expect(tasks[0]).toMatchObject({ key, status, due: '2026-12-01', importance: 2, checked: status === 'done' });
    expect(tasks[1].status).toBe('open');
  }
});
