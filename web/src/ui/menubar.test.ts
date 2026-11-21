import { expect, test } from 'bun:test';
import { matching, untilText, upNext } from './MenuBarPanel';
import type { CalendarEvent } from './calendar/model';

const at = (iso: string) => Date.parse(iso);
const event = (fields: Partial<CalendarEvent>): CalendarEvent => ({ id: 'e', calendarId: 'c', title: 'Synthetic', start: '2026-11-20T15:00:00Z', end: '2026-11-20T16:00:00Z',
  allDay: false, location: null, link: null, ...fields });

test('up next is the timed event on now or soonest, never a working location, a declined one or one already over', () => {
  const now = at('2026-11-20T14:50:00Z');
  const events = [
    event({ id: 'over', start: '2026-11-20T13:00:00Z', end: '2026-11-20T14:00:00Z' }),
    event({ id: 'day', allDay: true, start: '2026-11-20', end: '2026-11-21' }),
    event({ id: 'home', kind: 'workingLocation', start: '2026-11-20T14:00:00Z' }),
    event({ id: 'no', start: '2026-11-20T14:55:00Z', attendees: [{ email: 'o@example.com', name: null, response: 'declined', self: true }] }),
    event({ id: 'later', start: '2026-11-20T17:00:00Z', end: '2026-11-20T18:00:00Z' }),
    event({ id: 'plain' }), event({ id: 'call', meeting: 'https://meet.google.com/abc-defg-hij' }),
  ];
  expect(upNext(events, now)?.id).toBe('call');
  expect(upNext([], now)).toBeNull();
});

test('how long until it, or how long is left', () => {
  const e = event({});
  expect(untilText(e, at('2026-11-20T14:48:00Z'))).toBe('in 12 min');
  expect(untilText(e, at('2026-11-20T13:55:00Z'))).toBe('in 1 h 5 min');
  expect(untilText(e, at('2026-11-20T15:40:00Z'))).toBe('now · 20 min left');
  expect(untilText(e, at('2026-11-18T09:00:00Z'))).not.toContain('in');
});

test('search matches every word across title, place and guests', () => {
  const events = [event({ id: 'a', title: 'Design review', location: 'Room 4' }), event({ id: 'b', title: 'Lunch', attendees: [{ email: 'ada@example.com', name: 'Ada Lovelace', response: 'accepted' }] })];
  expect(matching(events, 'review room').map((e) => e.id)).toEqual(['a']);
  expect(matching(events, 'ada').map((e) => e.id)).toEqual(['b']);
  expect(matching(events, 'nothing')).toEqual([]);
});
