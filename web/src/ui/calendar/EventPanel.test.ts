import { describe, expect, test } from 'bun:test';
import { changes, draftOf, formFor } from './EventPanel';
import type { CalendarEvent } from './model';

const calendars = [
  { id: 'classes@example.com', name: 'Classes', color: '#b8659a', primary: false, enabled: true, writable: false },
  { id: 'owner@example.com', name: 'Personal', color: '#4f9d8f', primary: true, enabled: true, writable: true },
];
const timed: CalendarEvent = { id: 'e1', calendarId: 'owner@example.com', title: 'Synthetic review', start: new Date(2026, 10, 15, 14, 0).toISOString(),
  end: new Date(2026, 10, 15, 15, 30).toISOString(), allDay: false, location: 'Room 2', link: null, description: 'Notes' };

describe('the event panel’s form', () => {
  test('a timed event round-trips, and an untouched form changes nothing', () => {
    const form = formFor({ event: timed }, calendars);
    expect(form).toMatchObject({ startDay: '2026-11-15', startTime: '14:00', endDay: '2026-11-15', endTime: '15:30', allDay: false });
    const draft = draftOf(form)!;
    expect(draft).toMatchObject({ start: timed.start, end: timed.end, title: 'Synthetic review', location: 'Room 2' });
    expect(changes(draft, draft)).toEqual({});
  });

  test('only what changed is sent, times together', () => {
    const before = draftOf(formFor({ event: timed }, calendars))!;
    expect(changes(before, { ...before, title: 'Renamed' })).toEqual({ title: 'Renamed' });
    expect(changes(before, { ...before, description: null })).toEqual({ description: null });
    const later = draftOf({ ...formFor({ event: timed }, calendars), endTime: '16:00' })!;
    expect(changes(before, later)).toEqual({ allDay: false, start: before.start, end: later.end });
  });

  test('all day: shown by its last day, sent with the day after', () => {
    const holiday: CalendarEvent = { ...timed, allDay: true, start: '2026-11-17', end: '2026-11-19' };
    const form = formFor({ event: holiday }, calendars);
    expect([form.startDay, form.endDay]).toEqual(['2026-11-17', '2026-11-18']);
    expect(draftOf(form)).toMatchObject({ allDay: true, start: '2026-11-17', end: '2026-11-19' });
  });

  test('a new event lands on a writable calendar, the next hour today or 9:00 another day; a backwards range is refused', () => {
    const now = new Date(2026, 10, 15, 10, 20);
    expect(formFor({ day: '2026-11-15' }, calendars, now)).toMatchObject({ calendarId: 'owner@example.com', startTime: '11:00', endTime: '12:00', title: '' });
    expect(formFor({ day: '2026-11-20' }, calendars, now)).toMatchObject({ startDay: '2026-11-20', startTime: '09:00', endTime: '10:00' });
    expect(draftOf({ ...formFor({ day: '2026-11-20' }, calendars, now), endTime: '08:00' })).toBeNull();
  });

  test('a drag on the grid gives the times, through midnight; one across days gives an all-day span', () => {
    expect(formFor({ day: '2026-11-20', start: 17 * 60, end: 19 * 60 }, calendars)).toMatchObject({ allDay: false, startDay: '2026-11-20', startTime: '17:00', endDay: '2026-11-20', endTime: '19:00' });
    expect(formFor({ day: '2026-11-20', start: 23 * 60, end: 24 * 60 }, calendars)).toMatchObject({ startTime: '23:00', endDay: '2026-11-21', endTime: '00:00' });
    const span = formFor({ day: '2026-11-05', allDay: true, endDay: '2026-11-07' }, calendars);
    expect(span).toMatchObject({ allDay: true, startDay: '2026-11-05', endDay: '2026-11-07' });
    expect(draftOf(span)).toMatchObject({ start: '2026-11-05', end: '2026-11-08' });
  });
});
