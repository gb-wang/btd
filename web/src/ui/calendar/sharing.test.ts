import { expect, test } from 'bun:test';
import { bookingUrl, openRanges, openingsText } from './sharing';

test('a booking link lives under /book', () => {
  expect(bookingUrl('synthetic-intro', 'https://btd.example')).toBe('https://btd.example/book/synthetic-intro');
});

test('open starts join into ranges, by day in the zone', () => {
  const slots = ['2026-11-23T14:00:00.000Z', '2026-11-23T14:30:00.000Z', '2026-11-23T15:00:00.000Z', '2026-11-23T19:00:00.000Z', '2026-11-24T14:00:00.000Z'];
  const ranges = openRanges(slots, 30, 'America/New_York');
  expect(ranges.map((r) => r.day)).toEqual(['2026-11-23', '2026-11-24']);
  expect(ranges[0]!.ranges.map(([a, b]) => [new Date(a).toISOString(), new Date(b).toISOString()])).toEqual([
    ['2026-11-23T14:00:00.000Z', '2026-11-23T15:30:00.000Z'], ['2026-11-23T19:00:00.000Z', '2026-11-23T19:30:00.000Z']]);
  // Starts every half hour of an hour's meeting overlap, and still make one range.
  expect(openRanges(['2026-11-23T14:00:00.000Z', '2026-11-23T14:30:00.000Z'], 60, 'UTC')[0]!.ranges).toHaveLength(1);
});

test('open times read as lines of text, with the zone', () => {
  const text = openingsText(['2026-11-23T14:00:00.000Z', '2026-11-23T14:30:00.000Z', '2026-11-24T15:00:00.000Z'], 30, 'America/New_York', 5, 'en-US');
  expect(text.split('\n')).toEqual(['Mon, Nov 23: 9:00 AM – 10:00 AM', 'Tue, Nov 24: 10:00 AM – 10:30 AM', '(EST)']);
  expect(openingsText([], 30, 'UTC')).toBe('');
  expect(openingsText(['2026-11-23T14:00:00.000Z', '2026-11-24T14:00:00.000Z'], 30, 'UTC', 1, 'en-US').split('\n')).toHaveLength(2);
});
