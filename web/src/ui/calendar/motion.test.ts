import { describe, expect, test } from 'bun:test';
import { pageMotion } from './motion';

describe('the calendar turning a page', () => {
  test('later days slide in from the right, earlier from the left, and a change of view zooms', () => {
    expect(pageMotion({ mode: 'month', first: '2026-10-25' }, { mode: 'month', first: '2026-11-29' })).toBe('next');
    expect(pageMotion({ mode: 'week', first: '2026-11-15' }, { mode: 'week', first: '2026-11-08' })).toBe('prev');
    expect(pageMotion({ mode: 'month', first: '2026-10-25' }, { mode: 'month', first: '2026-10-25' })).toBeNull();
    expect(pageMotion({ mode: 'week', first: '2026-11-15' }, { mode: 'month', first: '2026-10-25' })).toBe('out');
    expect(pageMotion({ mode: 'month', first: '2026-10-25' }, { mode: 'day', first: '2026-11-15' })).toBe('in');
  });
});
