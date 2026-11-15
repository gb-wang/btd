import { useDom } from '../../test/dom';
import { describe, expect, test } from 'bun:test';
import { morphParts, pageMotion } from './motion';

useDom();

describe('the calendar changing what it shows', () => {
  test('later days slide in from the right, earlier from the left, and a change of view morphs', () => {
    expect(pageMotion({ mode: 'month', first: '2026-10-25' }, { mode: 'month', first: '2026-11-29' })).toBe('next');
    expect(pageMotion({ mode: 'week', first: '2026-11-15' }, { mode: 'week', first: '2026-11-08' })).toBe('prev');
    expect(pageMotion({ mode: 'month', first: '2026-10-25' }, { mode: 'month', first: '2026-10-25' })).toBeNull();
    expect(pageMotion({ mode: 'week', first: '2026-11-15' }, { mode: 'month', first: '2026-10-25' })).toBe('out');
    expect(pageMotion({ mode: 'month', first: '2026-10-25' }, { mode: 'day', first: '2026-11-15' })).toBe('in');
  });

  test('the selected week row becomes the week, its cell the day, and a day column the day view', () => {
    const root = document.createElement('div');
    root.innerHTML = `<div class="btd-month-row" id="row"><div data-grid-day="2026-11-18" id="cell"></div></div>
      <div class="btd-time-grid" id="grid"><button data-head-day="2026-11-18" id="head"></button><div data-allday-day="2026-11-18" id="allday"></div></div>`;
    const ids = (parts: (HTMLElement | null)[]) => parts.map((p) => p?.id ?? null);
    expect(ids(morphParts(root, 'month', 'week', '2026-11-18'))).toEqual(['row']);
    expect(ids(morphParts(root, 'month', 'day', '2026-11-18'))).toEqual(['cell']);
    expect(ids(morphParts(root, 'week', 'month', '2026-11-18'))).toEqual(['grid']);
    expect(ids(morphParts(root, 'week', 'day', '2026-11-18'))).toEqual(['head', 'allday']);
    expect(ids(morphParts(root, 'day', 'week', '2026-11-19'))).toEqual([null, null]);
  });
});
