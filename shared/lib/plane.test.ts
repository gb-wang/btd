import { describe, expect, test } from 'bun:test';
import { byPlanePriority, planeAgenda, planeOpen, planeUrgency, type PlaneItem } from './plane';

const state = (group: NonNullable<PlaneItem['state']>['group']) => ({ id: group, name: group, group, color: '#888888' });
const item = (identifier: string, fields: Partial<PlaneItem> = {}): PlaneItem => ({ id: identifier, projectId: 'p', identifier, title: 'Synthetic ' + identifier, state: state('unstarted'),
  priority: 'none', start: null, due: null, completedAt: null, updatedAt: null, assigneeIds: [], parentId: null, link: 'https://plane.example.test', ...fields });
const today = '2026-11-09';

describe('Plane work items', () => {
  test('completed and cancelled are closed; everything else, even with no state, is open', () => {
    expect(['backlog', 'unstarted', 'started', 'triage', 'completed', 'cancelled'].map((g) => planeOpen(item('A', { state: state(g as never) })))).toEqual([true, true, true, true, false, false]);
    expect(planeOpen(item('A', { state: null }))).toBe(true);
  });

  test('urgency follows the due date and is never set on a closed item', () => {
    expect([['2026-11-08', 3], ['2026-11-09', 2], ['2026-11-10', 1], ['2026-11-11', 1], ['2026-11-12', 0], [null, 0]]
      .map(([due]) => planeUrgency(item('A', { due: due as string | null }), today))).toEqual([3, 2, 1, 1, 0, 0]);
    expect(planeUrgency(item('A', { due: '2026-11-01', state: state('completed') }), today)).toBe(0);
    // The two-day window crosses a month end.
    expect(planeUrgency(item('A', { due: '2026-12-02' }), '2026-11-30')).toBe(1);
  });

  test('order: urgency, then priority, then the earlier date, then the key read as a number', () => {
    const list = [item('SYN-10'), item('SYN-9'), item('SYN-3', { priority: 'low' }), item('SYN-4', { priority: 'urgent' }),
      item('SYN-5', { due: '2026-11-20' }), item('SYN-6', { due: '2026-11-09' }), item('SYN-7', { due: '2026-11-01', priority: 'low' }), item('SYN-8', { due: '2026-11-02', priority: 'high' })];
    expect(list.sort((a, b) => byPlanePriority(a, b, today)).map((i) => i.identifier)).toEqual(['SYN-8', 'SYN-7', 'SYN-6', 'SYN-4', 'SYN-3', 'SYN-5', 'SYN-9', 'SYN-10']);
  });

  test('the agenda holds each open item once, in its group', () => {
    const agenda = planeAgenda([item('A', { due: '2026-11-08' }), item('B', { due: today }), item('C', { due: '2026-12-01' }), item('D'),
      item('E', { due: '2026-11-08', state: state('completed') }), item('F', { state: state('cancelled') })], today);
    expect(Object.fromEntries(Object.entries(agenda).map(([group, list]) => [group, list.map((i) => i.identifier)])))
      .toEqual({ overdue: ['A'], today: ['B'], upcoming: ['C'], undated: ['D'] });
    expect(planeAgenda([], today)).toEqual({ overdue: [], today: [], upcoming: [], undated: [] });
  });
});
