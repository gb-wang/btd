import { describe, expect, test } from 'bun:test';
import { entry, homeSlot, rawTarget } from './routes';

const id = '0b6f3c1e-9d2a-4c55-8e7f-1a2b3c4d5e6f';

describe('old hashes at / go to /raw with the same hash', () => {
  for (const hash of ['#dashboard', '#items', `#items/${id}`, `#calendar/${id}`, `#dashboard/${id}`,
    `#tasks/${id}`, `#project/${id}`, '#mail/thread-123', '#screentime', '#/items']) {
    test(hash, () => expect(rawTarget(hash)).toBe(`/raw${hash}`));
  }
  test('keeps a query string', () => expect(rawTarget('#items', '?settings=calendar&section=booking')).toBe('/raw?settings=calendar&section=booking#items'));
});

describe('the new shell keeps its own hashes', () => {
  for (const hash of ['', '#', '#home', '#mail', '#calendar', '#tasks', '#goals', '#screen', '#settings', '#menubar', '#unknown']) {
    test(hash || '(none)', () => expect(rawTarget(hash)).toBeNull());
  }
});

describe('slots', () => {
  test('home is the default', () => { expect(homeSlot('')).toBe('home'); expect(homeSlot('#nope')).toBe('home'); });
  for (const slot of ['home', 'mail', 'calendar', 'tasks', 'goals', 'screen', 'settings'] as const) test(slot, () => expect(homeSlot(`#${slot}`)).toBe(slot));
});

describe('entry', () => {
  test('/raw and /raw/ draw the old App', () => {
    expect(entry('/raw', '#calendar')).toEqual({ kind: 'raw' });
    expect(entry('/raw/', '')).toEqual({ kind: 'raw' });
  });
  test('/#menubar draws the old App (the Mac shell panel)', () => expect(entry('/', '#menubar')).toEqual({ kind: 'raw' }));
  test('an old hash at / moves to /raw', () => expect(entry('/', '#items')).toEqual({ kind: 'redirect', to: '/raw#items' }));
  test('/ draws the new shell', () => {
    expect(entry('/', '')).toEqual({ kind: 'home' });
    expect(entry('/', '#mail')).toEqual({ kind: 'home' });
  });
  test('/rawx is not /raw', () => expect(entry('/rawx', '')).toEqual({ kind: 'home' }));
});
