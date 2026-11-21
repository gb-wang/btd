import { expect, test } from 'bun:test';
import { WORK_HOURS, blocks, dayIn, openings, wallClock } from './booking';

const base = { hours: WORK_HOURS, timeZone: 'Europe/Berlin', minutes: 60, buffer: 0, notice: 0, horizon: 30, dailyLimit: null, now: Date.parse('2026-11-02T06:00:00Z'), busy: [] };

test('wall clocks follow the zone, across a change of summer time', () => {
  expect(new Date(wallClock('2026-11-02', 9 * 60, 'Europe/Berlin')).toISOString()).toBe('2026-11-02T08:00:00.000Z');
  expect(new Date(wallClock('2026-07-01', 9 * 60, 'Europe/Berlin')).toISOString()).toBe('2026-07-01T07:00:00.000Z');
  expect(new Date(wallClock('2026-11-01', 9 * 60, 'America/New_York')).toISOString()).toBe('2026-11-01T14:00:00.000Z');
  expect(dayIn(Date.parse('2026-11-02T23:30:00Z'), 'Europe/Berlin')).toBe('2026-11-03');
});

test('openings keep to the hours, skip weekends and leave out busy time with its buffer', () => {
  const monday = openings({ ...base, from: '2026-11-02', to: '2026-11-02' });
  expect(monday[0]).toBe('2026-11-02T08:00:00.000Z');
  expect(monday.at(-1)).toBe('2026-11-02T15:00:00.000Z');
  expect(monday).toHaveLength(15);
  expect(openings({ ...base, from: '2026-11-07', to: '2026-11-08' })).toEqual([]);
  const busy = [{ start: Date.parse('2026-11-02T10:00:00Z'), end: Date.parse('2026-11-02T11:00:00Z') }];
  const around = openings({ ...base, buffer: 15, busy, from: '2026-11-02', to: '2026-11-02' });
  expect(around).toContain('2026-11-02T08:30:00.000Z');
  expect(around).not.toContain('2026-11-02T09:00:00.000Z');
  expect(around).not.toContain('2026-11-02T11:00:00.000Z');
  expect(around).toContain('2026-11-02T11:30:00.000Z');
});

test('notice, how far ahead and the daily limit', () => {
  const soon = openings({ ...base, notice: 4 * 60, from: '2026-11-02', to: '2026-11-02' });
  expect(soon[0]).toBe('2026-11-02T10:00:00.000Z');
  expect(openings({ ...base, horizon: 1, from: '2026-11-02', to: '2026-11-10' }).every((s) => s < '2026-11-04')).toBe(true);
  expect(openings({ ...base, dailyLimit: 2, bookedOn: (d) => d === '2026-11-02' ? 2 : 0, from: '2026-11-02', to: '2026-11-03' }).every((s) => s.startsWith('2026-11-03'))).toBe(true);
  expect(openings({ ...base, minutes: 15, from: '2026-11-02', to: '2026-11-02' })[1]).toBe('2026-11-02T08:15:00.000Z');
});

test('what takes time: not working locations, all-day events or declined invitations; out of office does', () => {
  const event = { id: 'x', calendarId: 'c', title: 'x', start: '2026-11-02T08:00:00Z', end: '2026-11-02T09:00:00Z', allDay: false, location: null, link: null };
  expect(blocks(event)).toBe(true);
  expect(blocks({ ...event, kind: 'workingLocation' })).toBe(false);
  expect(blocks({ ...event, allDay: true, start: '2026-11-02', end: '2026-11-03' })).toBe(false);
  expect(blocks({ ...event, allDay: true, kind: 'outOfOffice' })).toBe(true);
  expect(blocks({ ...event, attendees: [{ email: 'o@example.com', name: null, response: 'declined', self: true }] })).toBe(false);
});
