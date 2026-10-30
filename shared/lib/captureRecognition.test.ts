import { describe, expect, test } from 'bun:test';
import { recognizeCapture } from './captureRecognition';
import { parseCapture } from './btdCapture';
const now = new Date('2026-10-27T12:00:00');

describe('capture recognition source spans', () => {
  test('UTF-16 offsets, canonical source and arrow query isolation', () => {
    const text = '📚 Review section 25 !! today -> today !!';
    const spans = recognizeCapture(text, now);
    expect(spans.map(s => [s.kind, s.source, s.canonical])).toEqual([
      ['importance', '!!', '!!'], ['due', 'today', 'due:2026-10-27'],
    ]);
    for (const s of spans) expect(text.slice(s.from, s.to)).toBe(s.source);
    expect(spans[0].from).toBe(text.indexOf('!!'));
    expect(recognizeCapture('Read -> today !!', now)).toEqual([]);
    expect(recognizeCapture('Read -> ', now)).toEqual([]);
  });
  test('recognition stays on the first line', () => {
    const text = 'Read today\nnotes tomorrow !!';
    const spans = recognizeCapture(text, now);
    expect(spans.map(s => s.source)).toEqual(['today']);
    expect(spans[0].to).toBe(text.indexOf('\n'));
  });
  test('natural date and repeat use schedule grammar', () => {
    const draft = parseCapture('Water plants every other thu for 15 times', now);
    expect(draft.title).toBe('Water plants');
    expect(draft.due).toBe('2026-10-29');
    expect(draft.repeat).toBe('2w-thu/15');
    expect(parseCapture('Read in three days', now).due).toBe('2026-10-30');
    expect(parseCapture('Review by Friday #work !!', now).title).toBe('Review');
  });
  test('explicit dates and none win without consuming a natural phrase', () => {
    expect(parseCapture('Read today due:none', now)).toMatchObject({ title: 'Read today', due: null });
    expect(parseCapture('Read today due:tomorrow', now)).toMatchObject({ title: 'Read today', due: '2026-10-28' });
    expect(parseCapture('Read today due:nope', now)).toMatchObject({ title: 'Read due:nope', due: '2026-10-27' });
  });
  test('invalid expressions and punctuation survive; isolated date is a title', () => {
    expect(parseCapture('Read due:nope every:nope hi!', now).title).toBe('Read due:nope hi!');
    expect(parseCapture('Review today.', now)).toMatchObject({ title: 'Review.', due: '2026-10-27' });
    expect(parseCapture('Review due:2026-10-27 .', now)).toMatchObject({ title: 'Review.', due: '2026-10-27' });
    expect(recognizeCapture('Review today.', now).at(-1)?.source).toBe('today');
    expect(parseCapture('!!today call mom', now)).toMatchObject({ title: 'call mom', due: '2026-10-27', importance: 2 });
    expect(parseCapture('tomorrow', now)).toMatchObject({ title: 'tomorrow', due: null });
    expect(parseCapture('Read in the sun', now).due).toBeNull();
    expect(parseCapture('Review section 25', now).due).toBeNull();
  });
});
