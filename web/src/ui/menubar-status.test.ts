import { expect, test } from 'bun:test';
import type { TimerSession } from '../api';
import type { CalendarEvent } from './calendar/model';
import { meetingStatus, timerStatus } from './menubar-status';

const session = (patch: Partial<TimerSession>): TimerSession => ({
  id: 's1', project: 'BTD', itemId: null, title: '', deviceId: 'web-synthetic', startedAt: '2026-11-21T10:00:00.000Z', endedAt: null,
  status: 'running', lastHeartbeatAt: '2026-11-21T10:30:00.000Z', stopReason: null, segments: [], revision: 1, ...patch,
});

test('a running timer counts from its open segment, less the time already worked', () => {
  const s = session({ segments: [{ start: '2026-11-21T10:00:00.000Z', end: '2026-11-21T10:10:00.000Z' }, { start: '2026-11-21T10:20:00.000Z', end: null }] });
  const t = timerStatus(s, 'BTD', 0)!;
  expect(t.running).toBe(true);
  expect(new Date(t.since).toISOString()).toBe('2026-11-21T10:10:00.000Z');
  // The server two seconds ahead: the local start is two seconds earlier.
  expect(timerStatus(s, 'BTD', 2000)!.since).toBe(t.since - 2000);
  const paused = timerStatus(session({ status: 'paused', segments: [{ start: '2026-11-21T10:00:00.000Z', end: '2026-11-21T10:01:30.000Z' }] }), '', 0)!;
  expect(paused).toEqual({ running: false, since: 0, seconds: 90, label: '' });
  expect(timerStatus(null, '', 0)).toBeNull();
});

test('meetings are the next day of timed events not declined', () => {
  const now = Date.parse('2026-11-21T10:00:00.000Z');
  const event = (id: string, start: string, end: string, patch: Partial<CalendarEvent> = {}) =>
    ({ id, calendarId: 'c', title: id, start, end, allDay: false, ...patch }) as CalendarEvent;
  const events = [
    event('later', '2026-11-21T15:00:00.000Z', '2026-11-21T15:30:00.000Z'),
    event('on', '2026-11-21T09:30:00.000Z', '2026-11-21T10:30:00.000Z'),
    event('over', '2026-11-21T08:00:00.000Z', '2026-11-21T09:00:00.000Z'),
    event('allday', '2026-11-21T00:00:00.000Z', '2026-11-22T00:00:00.000Z', { allDay: true }),
    event('declined', '2026-11-21T11:00:00.000Z', '2026-11-21T12:00:00.000Z', { attendees: [{ email: 'owner@example.test', self: true, response: 'declined' }] } as Partial<CalendarEvent>),
    event('tomorrow', '2026-11-22T11:00:00.000Z', '2026-11-22T12:00:00.000Z'),
    event('on', '2026-11-21T09:30:00.000Z', '2026-11-21T10:30:00.000Z'),
  ];
  expect(meetingStatus(events, now).map((m) => m.title)).toEqual(['on', 'later']);
});
