import { describe, expect, test } from 'bun:test';
import { allReminders, dueRemindersFor, reminderText, remindersFor } from './reminders';
import type { State, WorkItem, WorkItemFeed } from '@btd/shared/work-items';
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

const state = (id: string, group: State['group']): State => ({ id, project_id: 'p', name: id, color: '#000', group, sequence: 0, default: false });
const item = (n: number, target: string | null, fields: Partial<WorkItem> = {}): WorkItem => ({
  id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, project_id: 'p', sequence_id: n, key: `SYN-${n}`, name: `Synthetic item ${n}`,
  description: '', state_id: 'todo', priority: 'none', label_ids: [], parent_id: null, sub_issues_count: 0, start_date: null, target_date: target,
  sort_order: n, completed_at: null, archived_at: null, created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z', ...fields });
const feed = (items: WorkItem[]): WorkItemFeed => ({ projects: [], labels: [], items,
  states: [state('todo', 'unstarted'), state('done', 'completed'), state('cancelled', 'cancelled')] });
const local = (day: string, hour: number) => { const [y, m, d] = day.split('-').map(Number); return new Date(y!, m! - 1, d!, hour).getTime(); };

describe('due reminders', () => {
  const start = local('2026-11-17', 10);
  test('at the hour on each chosen day before the due date, still ahead, for open items only', () => {
    const reminders = dueRemindersFor(feed([
      item(1, '2026-11-18'),
      item(2, '2026-11-17'),
      item(3, '2026-11-20', { state_id: 'done' }),
      item(4, '2026-11-20', { state_id: 'cancelled' }),
      item(5, '2026-11-20', { archived_at: '2026-11-16T00:00:00Z' }),
      item(6, null),
    ]), { days: [1, 0], hour: 9 }, start);
    // Item 2 is due today, but 9:00 today and yesterday have passed; item 1's day before has too.
    expect(reminders.map((r) => [r.title, r.at, r.body, r.hash])).toEqual([
      ['Synthetic item 1', local('2026-11-18', 9), 'Due today · SYN-1', '#items/00000000-0000-4000-8000-000000000001']]);
    const evening = dueRemindersFor(feed([item(1, '2026-11-18')]), { days: [1, 0], hour: 18 }, start);
    expect(evening.map((r) => [r.at, r.body])).toEqual([[local('2026-11-17', 18), 'Due tomorrow · SYN-1'], [local('2026-11-18', 18), 'Due today · SYN-1']]);
    expect(new Set(evening.map((r) => r.id)).size).toBe(2);
  });
  test('off means none', () => {
    expect(dueRemindersFor(feed([item(1, '2026-11-18')]), null, start)).toEqual([]);
  });
  test('events and due dates share one schedule, soonest first, within the limit', () => {
    const due = dueRemindersFor(feed(Array.from({ length: 50 }, (_, i) => item(i + 1, `2026-12-${String(i % 28 + 1).padStart(2, '0')}`))), { days: [0], hour: 9 }, start);
    const events = remindersFor([event('soon', new Date(start + 3_600_000).toISOString())], 15, start);
    const all = allReminders(events, due, due);
    expect(all).toHaveLength(60);
    expect(all[0]!.id.startsWith('event:')).toBe(true);
    expect(all.every((r, i) => i === 0 || all[i - 1]!.at <= r.at)).toBe(true);
  });
});
