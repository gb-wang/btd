import { expect, test } from 'bun:test';
import { blockDraft } from './blocks';
import { parseIcs, toIcs } from './ics';
import { activeSet, isQuietCalendar } from './sets';
import { suggestions } from './suggest';
import { sunTimes } from './sun';
import { applySnoozes } from './snoozes';
import { remindersFor } from './reminders';
import type { CalendarEvent } from './model';

const event = (patch: Partial<CalendarEvent>): CalendarEvent => ({ id: 'e', calendarId: 'c', title: 'Synthetic', start: '2026-11-20T15:00:00.000Z', end: '2026-11-20T16:00:00.000Z', allDay: false, location: null, link: null, ...patch });

test('a time block is an event for the item, linked to it', () => {
  const draft = blockDraft({ id: 'i1', key: 'BTD-7', name: 'Synthetic write-up' }, new Date('2026-11-23T05:00:00.000Z'), 9 * 60 + 30, 90, 'owner@example.com');
  expect(draft).toEqual({ calendarId: 'owner@example.com', title: 'Synthetic write-up', description: 'Time for BTD-7, from btd.', allDay: false,
    start: '2026-11-23T14:30:00.000Z', end: '2026-11-23T16:00:00.000Z', item: 'i1' });
});

test('past events are suggested by title, the frequent and recent first, with their place, length and guests', () => {
  const now = Date.parse('2026-11-21T12:00:00Z');
  const history = [
    event({ id: '1', title: 'Synthetic standup', start: '2026-11-18T14:00:00Z', end: '2026-11-18T14:15:00Z', attendees: [{ email: 'ada@example.com', name: null, response: 'accepted' }, { email: 'me@example.com', name: null, response: 'accepted', self: true }] }),
    event({ id: '2', title: 'Synthetic standup', start: '2026-11-19T14:00:00Z', end: '2026-11-19T14:15:00Z', location: 'Room 2' }),
    event({ id: '3', title: 'Synthetic review with the standup notes', start: '2026-11-10T14:00:00Z', end: '2026-11-10T15:00:00Z' }),
    event({ id: '4', title: 'Focus time', kind: 'focusTime' }),
  ];
  const found = suggestions(history, 'synthetic st', now);
  // Titles that start with what is typed come first; ones that hold its words follow.
  expect(found.map((s) => s.title)).toEqual(['Synthetic standup', 'Synthetic review with the standup notes']);
  expect(found[0]).toMatchObject({ minutes: 15, location: 'Room 2', times: 2 });
  expect(suggestions(history, 'standup', now).map((s) => s.title)).toEqual(['Synthetic standup', 'Synthetic review with the standup notes']);
  expect(suggestions(history, 's', now)).toEqual([]);
  // The title already typed in full is not offered again.
  expect(suggestions(history, 'synthetic standup', now).map((s) => s.title)).toEqual(['Synthetic review with the standup notes']);
  expect(suggestions(history, 'focus', now)).toEqual([]);
});

test('sets show their calendars, and holiday calendars are quiet', () => {
  const state = { hidden: ['b'], sets: [{ name: 'Work', calendars: ['a', 'c'] }] };
  expect(activeSet(state, ['a', 'b', 'c'])?.name).toBe('Work');
  expect(activeSet({ ...state, hidden: [] }, ['a', 'b', 'c'])).toBeNull();
  expect(isQuietCalendar('en.usa#holiday@group.v.calendar.google.com')).toBe(true);
  expect(isQuietCalendar('addressbook#contacts@group.v.calendar.google.com')).toBe(true);
  expect(isQuietCalendar('owner@example.com')).toBe(false);
});

test('the sun rises and sets where and when it should', () => {
  const { rise, set } = sunTimes('2026-06-21', 51.51, -0.13);
  // London at midsummer: about 3:43 and 20:21 UTC.
  expect(Math.abs(rise!.getTime() - Date.parse('2026-06-21T03:43:00Z'))).toBeLessThan(4 * 60_000);
  expect(Math.abs(set!.getTime() - Date.parse('2026-06-21T20:21:00Z'))).toBeLessThan(4 * 60_000);
  expect(sunTimes('2026-06-21', 78.2, 15.6)).toEqual({ rise: null, set: null });
});

test('.ics files go out with every event and come back in', () => {
  const text = toIcs([event({ id: 'x1', title: 'Synthetic, with; marks', description: 'Line one\nLine two', location: 'Café' }),
    event({ id: 'x2', title: 'Synthetic day', allDay: true, start: '2026-11-25', end: '2026-11-26' })], new Date('2026-11-21T00:00:00Z'));
  expect(text).toContain('DTSTART:20261120T150000Z');
  expect(text).toContain('DTSTART;VALUE=DATE:20261125');
  expect(text).toContain('SUMMARY:Synthetic\\, with\; marks');
  expect(text.split('\r\n').every((l) => l.length <= 75)).toBe(true);
  const back = parseIcs(text, 'UTC');
  expect(back).toEqual([
    { title: 'Synthetic, with; marks', allDay: false, start: '2026-11-20T15:00:00.000Z', end: '2026-11-20T16:00:00.000Z', location: 'Café', description: 'Line one\nLine two', recurring: false },
    { title: 'Synthetic day', allDay: true, start: '2026-11-25', end: '2026-11-26', location: null, description: null, recurring: false },
  ]);
  const other = parseIcs(['BEGIN:VCALENDAR', 'BEGIN:VTIMEZONE', 'TZID:America/New_York', 'BEGIN:STANDARD', 'DTSTART:19701101T020000', 'END:STANDARD', 'END:VTIMEZONE',
    'BEGIN:VEVENT', 'DTSTART;TZID=America/New_York:20261123T090000', 'DURATION:PT1H30M', 'SUMMARY:Synthetic weekly', 'RRULE:FREQ=WEEKLY', 'BEGIN:VALARM', 'TRIGGER:-PT15M', 'END:VALARM', 'END:VEVENT',
    'BEGIN:VEVENT', 'DTSTART:20261124T100000Z', 'STATUS:CANCELLED', 'END:VEVENT',
    'BEGIN:VEVENT', 'DTSTART;VALUE=DATE:20261127', 'SUMMARY:Synthetic long', 'DESCRIPTION:folded', ' text', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n'), 'UTC');
  expect(other).toEqual([
    { title: 'Synthetic weekly', allDay: false, start: '2026-11-23T14:00:00.000Z', end: '2026-11-23T15:30:00.000Z', location: null, description: null, recurring: true },
    { title: 'Synthetic long', allDay: true, start: '2026-11-27', end: '2026-11-28', location: null, description: 'foldedtext', recurring: false },
  ]);
});

test("Google's reminders give each event as many as it has, and snoozes and dismissals shape the schedule", () => {
  const now = Date.parse('2026-11-20T12:00:00Z');
  const events = [event({ reminders: [30, 10] }), event({ id: 'f', reminders: [], defaultReminders: true })];
  const google = remindersFor(events, 15, now, 'google');
  expect(google.map((r) => [r.id, new Date(r.at).toISOString()])).toEqual([
    [`event:c:e:${Date.parse('2026-11-20T15:00:00Z')}:30`, '2026-11-20T14:30:00.000Z'], [`event:c:e:${Date.parse('2026-11-20T15:00:00Z')}:10`, '2026-11-20T14:50:00.000Z']]);
  const start = Date.parse('2026-11-20T15:00:00Z');
  expect(remindersFor(events, 15, now).map((r) => r.id)).toEqual([`event:c:e:${start}`, `event:c:f:${start}`]);
  expect(remindersFor(events, null, now, 'google')).toHaveLength(2);
  const first = google[0]!;
  const snoozed = applySnoozes(google, { dismissed: { [first.id]: now }, snoozed: [{ ...first, id: `snooze:${first.id}`, at: now + 600_000 }] }, now);
  expect(snoozed.map((r) => r.id)).toEqual([`snooze:${first.id}`, google[1]!.id]);
  expect(applySnoozes(google, { dismissed: { [google[1]!.id]: now }, snoozed: [] }, now).map((r) => r.id)).toEqual([first.id]);
});
