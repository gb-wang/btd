import { describe, expect, test } from 'bun:test';
import { reminderText, remindersFor } from './reminders';
import { rakazoNotification } from '../agents/RakazoTab';
import type { CalendarEvent } from './model';

const event = (id: string, start: string, fields: Partial<CalendarEvent> = {}): CalendarEvent =>
  ({ id, calendarId: 'c', title: `Synthetic ${id}`, start, end: start, allDay: false, location: null, link: null, ...fields });
const now = Date.parse('2026-11-15T09:00:00Z');

describe('event reminders', () => {
  test('one per timed event still ahead, soonest first, at the lead time', () => {
    const reminders = remindersFor([
      event('late', '2026-11-15T12:00:00Z'),
      event('soon', '2026-11-15T09:20:00Z', { location: 'Room 1' }),
      event('passed', '2026-11-15T09:10:00Z'),
      event('day', '2026-11-16', { allDay: true }),
    ], 15, now);
    expect(reminders.map((r) => [r.title, new Date(r.at).toISOString(), r.hash])).toEqual([
      ['Synthetic soon', '2026-11-15T09:05:00.000Z', '#calendar'], ['Synthetic late', '2026-11-15T11:45:00.000Z', '#calendar']]);
    expect(reminders[0]!.body).toMatch(/^In 15 min · .+\nRoom 1$/);
    expect(new Set(reminders.map((r) => r.id)).size).toBe(2);
  });
  test('off means none, and at most sixty', () => {
    expect(remindersFor([event('a', '2026-11-15T12:00:00Z')], null, now)).toEqual([]);
    const many = Array.from({ length: 80 }, (_, i) => event(`e${i}`, new Date(now + (i + 1) * 3_600_000).toISOString()));
    expect(remindersFor(many, 0, now)).toHaveLength(60);
  });
  test('the lead time in words', () => {
    expect([0, 5, 60, 120, 90, 1440].map(reminderText)).toEqual(['Starting now', 'In 5 min', 'In 1 hour', 'In 2 hours', 'In 90 min', 'In 24 hours']);
  });
  test('only well-formed notifications from the rakazo frame are taken', () => {
    expect(rakazoNotification({ source: 'btd-rakazo', notification: { id: '1', title: 'Chief', body: 'Hi' } })).toEqual({ id: '1', title: 'Chief', body: 'Hi' });
    expect(rakazoNotification({ source: 'btd-rakazo', path: '/app' })).toBeNull();
    expect(rakazoNotification({ source: 'other', notification: { id: '1', title: 'x' } })).toBeNull();
    expect(rakazoNotification({ source: 'btd-rakazo', notification: { id: 1, title: 'x' } })).toBeNull();
  });
});
