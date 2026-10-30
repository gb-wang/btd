import { describe, expect, test } from 'bun:test';
import { parseCapture, isCaptureable } from './btdCapture';
import { takeTags } from './lineTasks';

const anchor = new Date('2026-10-27T12:00:00');

describe('capture grammar', () => {
  test('plain date and importance leave the title', () => {
    const draft = parseCapture('Review section 25 !! today', anchor);
    expect(draft.title).toBe('Review section 25');
    expect(draft.due).toBe('2026-10-27');
    expect(draft.importance).toBe(2);
  });

  test('explicit due:none keeps natural language literal and disables its inference', () => {
    expect(parseCapture('Review today due:none', anchor)).toMatchObject({
      title: 'Review today', due: null,
    });
  });

  test('natural dates and punctuation match a serialized inline block', () => {
    expect(parseCapture('Review tomorrow.', anchor)).toEqual(parseCapture('Review due:2026-10-28 .', anchor));
    expect(parseCapture('Review tomorrow.', anchor).title).toBe('Review.');
  });

  test('a plain line is a backlog task with no extras', () => {
    expect(parseCapture('Buy milk', anchor)).toEqual({
      title: 'Buy milk', stage: 'backlog', importance: 0, due: null, repeat: null, tags: [], arrow: null,
    });
  });

  test('a due token becomes a calendar day', () => {
    expect(parseCapture('Pay bill due:tomorrow', anchor).due).toBe('2026-10-28');
    expect(parseCapture('Pay bill due:3d', anchor).due).toBe('2026-10-30');
    expect(parseCapture('Pay bill due:2026-11-01', anchor).due).toBe('2026-11-01');
  });

  test('a due token that cannot be read stays in the title', () => {
    const draft = parseCapture('Pay bill due:soonish', anchor);
    expect(draft.due).toBeNull();
    expect(draft.title).toBe('Pay bill due:soonish');
  });

  test('importance marks are read and removed', () => {
    expect(parseCapture('Call mom !!', anchor).importance).toBe(2);
    expect(parseCapture('Call mom!!', anchor).importance).toBe(2);
    expect(parseCapture('Call mom!!!', anchor).importance).toBe(3);
    expect(parseCapture('Call mom', anchor).importance).toBe(0);
  });

  test('a lone bang after a word stays punctuation', () => {
    const draft = parseCapture('hi!', anchor);
    expect(draft.importance).toBe(0);
    expect(draft.title).toBe('hi!');
  });

  test('a stage tag sets the stage and is not a tag', () => {
    const draft = parseCapture('Review notes #doing', anchor);
    expect(draft.stage).toBe('doing');
    expect(draft.tags).toEqual([]);
    expect(draft.title).toBe('Review notes');
  });

  test('ordinary tags are read and removed from the title', () => {
    const draft = parseCapture('Read chapter #books #school/calc', anchor);
    expect(draft.tags).toEqual(['books', 'school/calc']);
    expect(draft.title).toBe('Read chapter');
  });

  test('a repeat token is kept raw', () => {
    const draft = parseCapture('Water plants due:today every:3d', anchor);
    expect(draft.repeat).toBe('3d');
    expect(draft.due).toBe('2026-10-27');
    expect(draft.title).toBe('Water plants');
  });

  test('an arrow splits the new task from its query', () => {
    const right = parseCapture('Outline section 2 -> Draft essay outline', anchor);
    expect(right.title).toBe('Outline section 2');
    expect(right.arrow).toEqual({ direction: 'subtask-of', query: 'Draft essay outline' });

    const left = parseCapture('Exam 2 prep <- Calc quiz 5', anchor);
    expect(left.title).toBe('Exam 2 prep');
    expect(left.arrow).toEqual({ direction: 'parent-of', query: 'Calc quiz 5' });
  });

  test('an arrow inside a word is not an arrow', () => {
    const draft = parseCapture('Compare a->b in code', anchor);
    expect(draft.arrow).toBeNull();
    expect(draft.title).toBe('Compare a->b in code');
  });

  test('everything at once', () => {
    const draft = parseCapture('Finish chap 6 by friday !! due:fri every:2w #school', anchor);
    expect(draft.title).toBe('Finish chap 6 by friday');
    expect(draft.importance).toBe(2);
    expect(draft.due).toBe('2026-10-30');
    expect(draft.repeat).toBe('2w');
    expect(draft.tags).toEqual(['school']);
  });

  test('a line with no title is not a task', () => {
    expect(isCaptureable('   ')).toBe(false);
    expect(isCaptureable('!!')).toBe(false);
    expect(isCaptureable('!! buy milk')).toBe(true);
  });
});

describe('tag extraction', () => {
  test('stage tags are not tags', () => {
    expect(takeTags('Plan #todo #work').tags).toEqual(['work']);
  });

  test('a hashtag inside a word is left alone', () => {
    expect(takeTags('issue #42 filed').tags).toEqual([]);
  });

  test('the same tag twice is one tag', () => {
    expect(takeTags('#home #home #errands').tags).toEqual(['home', 'errands']);
  });
});
