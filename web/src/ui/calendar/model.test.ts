import { describe, expect, test } from 'bun:test';
import type { State, WorkItem, WorkItemFeed } from '@btd/shared/work-items';
import { findFreeSlot, fuzzyScore, itemsByDay, joinable, layoutTimed, searchCalendar, step, visibleDays, zonedClock, zonedInstant, type CalendarEvent } from './model';
import { ringAction, steppedState, toggledState } from '../items/model';

const state = (id: string, group: State['group'], sequence: number, isDefault = false): State => ({ id, project_id: 'p', name: id, color: '#888888', group, sequence, default: isDefault });
const item = (id: string, fields: Partial<WorkItem> = {}): WorkItem => ({
  id, project_id: 'p', sequence_id: 1, key: 'SYN-' + id, name: 'Synthetic ' + id, description: '', state_id: 'todo', priority: 'none', label_ids: [], parent_id: null,
  sub_issues_count: 0, start_date: null, target_date: null, sort_order: 65535, completed_at: null, archived_at: null, created_at: '', updated_at: '', ...fields,
});
const states = [state('back', 'backlog', 1, true), state('todo', 'unstarted', 2), state('doing', 'started', 2.5), state('done', 'completed', 3), state('gone', 'cancelled', 4)];
const event = (id: string, start: string, end: string, allDay = false): CalendarEvent => ({ id, calendarId: 'c', title: id, start, end, allDay, location: null, link: null });

describe('calendar days', () => {
  test('a month shows six weeks from the week holding the first; a week starts on the chosen day', () => {
    const month = visibleDays('month', '2026-11-18', 0);
    expect([month.length, month[0], month[41]]).toEqual([42, '2026-11-01', '2026-12-12']);
    expect(visibleDays('month', '2026-11-18', 1)[0]).toBe('2026-10-26');
    expect(visibleDays('week', '2026-11-18', 1)).toEqual(['2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20', '2026-11-21', '2026-11-22']);
    expect(visibleDays('day', '2026-11-18', 0)).toEqual(['2026-11-18']);
  });

  test('stepping moves by a month, a week or a day', () => {
    expect(step('month', '2026-01-31', 1)).toBe('2026-02-01');
    expect(step('month', '2026-01-15', -1)).toBe('2025-12-01');
    expect(step('week', '2026-11-18', -1)).toBe('2026-11-11');
    expect(step('day', '2026-12-31', 1)).toBe('2027-01-01');
  });

  test('open items land on their due day, completed ones on their local completion day, overdue ones also under today', () => {
    const feed: WorkItemFeed = { projects: [], labels: [], states, items: [
      item('due', { target_date: '2026-11-11', priority: 'low' }),
      item('urgent', { target_date: '2026-11-11', priority: 'urgent' }),
      item('late', { target_date: '2026-11-02' }),
      // 22:30 on the 10th in New York is the 11th in UTC.
      item('done', { state_id: 'done', completed_at: '2026-11-11T03:30:00.000Z', target_date: '2026-11-01' }),
      item('cancelled', { state_id: 'gone', completed_at: '2026-11-10T12:00:00.000Z' }),
    ] };
    const { byDay, overdue } = itemsByDay(feed, ['2026-11-10', '2026-11-11'], '2026-11-10', 'America/New_York');
    expect(byDay.get('2026-11-11')!.due.map((i) => i.id)).toEqual(['urgent', 'due']);
    expect(byDay.get('2026-11-10')!.done.map((i) => i.id)).toEqual(['done']);
    expect(overdue.map((i) => i.id)).toEqual(['late']);
    expect(itemsByDay(feed, ['2026-11-11'], '2026-11-10', 'UTC', 'SYN-urg').byDay.get('2026-11-11')!.due.map((i) => i.id)).toEqual(['urgent']);
  });

  test('overlapping events share the width; the rest take it all', () => {
    const blocks = layoutTimed([
      event('a', '2026-11-10T09:00:00Z', '2026-11-10T10:00:00Z'),
      event('b', '2026-11-10T09:30:00Z', '2026-11-10T11:00:00Z'),
      event('c', '2026-11-10T10:15:00Z', '2026-11-10T10:45:00Z'),
      event('d', '2026-11-10T13:00:00Z', '2026-11-10T13:05:00Z'),
      event('all', '2026-11-10', '2026-11-11', true),
    ], '2026-11-10', 'UTC');
    expect(blocks.map((b) => [b.event.id, b.top, b.height, b.column, b.columns])).toEqual([
      ['a', 540, 60, 0, 2], ['b', 570, 90, 1, 2], ['c', 615, 30, 0, 2], ['d', 780, 15, 0, 1]]);
    // An event that began the day before starts at midnight.
    expect(layoutTimed([event('night', '2026-11-09T22:00:00Z', '2026-11-10T02:00:00Z')], '2026-11-10', 'UTC')[0]).toMatchObject({ top: 0, height: 120 });
  });

  test('the ring completes an open item and reopens a closed one in the default open state', () => {
    expect(toggledState(item('x'), states)).toBe('done');
    expect(toggledState(item('x', { state_id: 'done' }), states)).toBe('back');
    expect(toggledState(item('x', { state_id: 'gone' }), states)).toBe('back');
  });

  test('a ring click starts an item, then completes it, then reopens it', () => {
    expect(steppedState(item('x'), states)).toBe('doing');
    expect(steppedState(item('x', { state_id: 'todo' }), states)).toBe('doing');
    expect(steppedState(item('x', { state_id: 'doing' }), states)).toBe('done');
    expect(steppedState(item('x', { state_id: 'done' }), states)).toBe('back');
    expect(steppedState(item('x'), states.filter((s) => s.group !== 'started'))).toBe('done');
    expect([undefined, states[1], states[2], states[3]].map(ringAction)).toEqual(['Start', 'Start', 'Mark done', 'Reopen']);
  });

  test('fuzzy matching forgives typos, partial words and accents, and rejects the unrelated', () => {
    expect(fuzzyScore('meeting', 'Team meeting')).toBe(1);
    expect(fuzzyScore('meetnig', 'Team meeting')).not.toBeNull();
    expect(fuzzyScore('dentst', 'Dentist appointment')).not.toBeNull();
    expect(fuzzyScore('cafe', 'Café with Sam')).toBe(1);
    expect(fuzzyScore('tm mtg', 'Team meeting')).not.toBeNull();
    expect(fuzzyScore('budget', 'Team meeting')).toBeNull();
  });

  test('search ranks exact matches from any date, then loose ones in view, then loose ones elsewhere', () => {
    const hits = searchCalendar({
      query: 'review', states, from: '2026-11-08', to: '2026-11-14', anchor: '2026-11-11', timeZone: 'UTC',
      events: [
        event('Design review', '2026-12-20T10:00:00Z', '2026-12-20T11:00:00Z'),
        event('Code reveiw', '2026-11-10T09:00:00Z', '2026-11-10T10:00:00Z'),
        event('Reviw notes', '2027-03-01', '2027-03-02', true),
        event('Weekly review', '2026-11-12T09:00:00Z', '2026-11-12T10:00:00Z'),
        event('Weekly review', '2026-11-12T09:00:00Z', '2026-11-12T10:00:00Z'),
        event('Lunch', '2026-11-12T12:00:00Z', '2026-11-12T13:00:00Z'),
      ],
      items: [item('a', { name: 'Revew the budget', target_date: '2026-11-09' }), item('b', { name: 'Review later', target_date: null }),
        item('c', { name: 'Old review', target_date: '2026-01-01', archived_at: '2026-02-01T00:00:00Z' })],
    });
    expect(hits.map((h) => [h.tier, h.kind === 'event' ? h.event.title : h.item.name, h.day])).toEqual([
      ['exact', 'Weekly review', '2026-11-12'], ['exact', 'Design review', '2026-12-20'], ['exact', 'Review later', null],
      ['inView', 'Revew the budget', '2026-11-09'], ['inView', 'Code reveiw', '2026-11-10'],
      ['elsewhere', 'Reviw notes', '2027-03-01'],
    ]);
  });
});

describe('views, zones, meetings and free time', () => {
  test('five days are Monday to Friday of the week, stepping a week at a time', () => {
    expect(visibleDays('fiveDay', '2026-11-18', 0)).toEqual(['2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20']);
    expect(visibleDays('fiveDay', '2026-11-22', 0)[0]).toBe('2026-11-16');
    expect(step('fiveDay', '2026-11-18', 1)).toBe('2026-11-25');
  });

  test('a wall clock in a zone is one instant, through daylight saving', () => {
    expect(zonedInstant('2026-11-20', '09:00', 'Asia/Tokyo').toISOString()).toBe('2026-11-20T00:00:00.000Z');
    expect(zonedInstant('2026-03-08', '12:00', 'America/New_York').toISOString()).toBe('2026-03-08T16:00:00.000Z');
    expect(zonedInstant('2026-03-07', '12:00', 'America/New_York').toISOString()).toBe('2026-03-07T17:00:00.000Z');
    expect(zonedClock('2026-11-20T00:00:00Z', 'Asia/Tokyo')).toEqual({ day: '2026-11-20', minutes: 540, time: '09:00' });
  });

  test('a meeting can be joined from ten minutes before until it ends', () => {
    const call = { ...event('c', '2026-11-20T15:00:00Z', '2026-11-20T15:30:00Z'), meeting: 'https://meet.google.com/abc-defg-hij' };
    expect(joinable(call, Date.parse('2026-11-20T14:49:00Z'))).toBe(false);
    expect(joinable(call, Date.parse('2026-11-20T14:51:00Z'))).toBe(true);
    expect(joinable(call, Date.parse('2026-11-20T15:30:00Z'))).toBe(false);
    expect(joinable({ ...call, meeting: null }, Date.parse('2026-11-20T15:10:00Z'))).toBe(false);
  });

  test('the next free span skips everyone\'s busy times, evenings and weekends', () => {
    const zone = 'America/New_York';
    const from = zonedInstant('2026-11-20', '09:00', zone);
    const busy = [{ start: zonedInstant('2026-11-20', '09:00', zone).toISOString(), end: zonedInstant('2026-11-20', '10:10', zone).toISOString() },
      { start: zonedInstant('2026-11-20', '10:30', zone).toISOString(), end: zonedInstant('2026-11-20', '17:30', zone).toISOString() }];
    // 10:15 to 10:30 is too short for 30 minutes; Friday ends at 18:00; the weekend is skipped.
    expect(findFreeSlot(busy, from, 30, zone)!.start.toISOString()).toBe(zonedInstant('2026-11-20', '17:30', zone).toISOString());
    expect(findFreeSlot(busy, from, 45, zone)!.start.toISOString()).toBe(zonedInstant('2026-11-23', '09:00', zone).toISOString());
    expect(findFreeSlot(busy, from, 15, zone)!.start.toISOString()).toBe(zonedInstant('2026-11-20', '10:15', zone).toISOString());
  });
});
