import { describe, expect, test } from 'bun:test';
import type { Home, HomeRow } from '@btd/shared/goals';
import { dateText, dueLabel, greeting, initials, markSegments, reviewGroups, sortRows, suggestFor, timeLabel, tone } from './model';

const today = '2026-12-08'; // a Tuesday
const row = (p: Partial<HomeRow>): HomeRow => ({ kind: 'task', id: p.id ?? 'x', ref: 'SYN-1', title: 't', snippet: null, time: null, due: null, urgency: 'none', level: 1,
  reason: null, by: null, avatar: { name: null, email: null, color: null }, ...p });

describe('urgency is color only: now, soon, later', () => {
  test('late and today are now', () => { expect(tone('late')).toBe('now'); expect(tone('today')).toBe('now'); });
  test('soon', () => expect(tone('soon')).toBe('soon'));
  test('later and no date are later', () => { expect(tone('later')).toBe('later'); expect(tone('none')).toBe('later'); });
});

describe('labels', () => {
  test('due', () => {
    expect(dueLabel('2026-12-07', today)).toBe('Yesterday');
    expect(dueLabel('2026-12-08', today)).toBe('Today');
    expect(dueLabel('2026-12-09', today)).toBe('Tomorrow');
    expect(dueLabel('2026-12-11', today)).toBe('Fri');
    expect(dueLabel('2026-12-16', today)).toBe('Dec 16');
    expect(dueLabel('2026-11-30', today)).toBe('Nov 30');
    expect(dueLabel(null, today)).toBe('No date');
  });
  test('time: a clock today, a day before', () => {
    expect(timeLabel(new Date(2026, 11, 8, 9, 5).toISOString(), today)).toBe('09:05');
    expect(timeLabel(new Date(2026, 11, 6, 9, 5).toISOString(), today)).toBe('Dec 6');
    expect(timeLabel(null, today)).toBe('');
  });
  test('date text in the bar', () => {
    expect(dateText('2026-12-08', today)).toBe('Today, Tue, Dec 8');
    expect(dateText('2026-12-09', today)).toBe('Tomorrow, Wed, Dec 9');
    expect(dateText('2026-12-16', today)).toBe('Wed, Dec 16');
  });
  test('greeting by hour', () => { expect(greeting(3)).toBe('Good night'); expect(greeting(9)).toBe('Good morning'); expect(greeting(14)).toBe('Good afternoon'); expect(greeting(20)).toBe('Good evening'); });
  test('initials', () => { expect(initials('Prof. Hale', null)).toBe('PH'); expect(initials(null, 'ana@example.com')).toBe('A'); expect(initials('SYN', null)).toBe('S'); expect(initials(null, null)).toBe(''); });
});

test('rows sort most urgent first, then most important', () => {
  const rows = [row({ id: 'a', urgency: 'later', level: 3 }), row({ id: 'b', urgency: 'late', level: 1 }), row({ id: 'c', urgency: 'soon', level: 2 }), row({ id: 'd', urgency: 'today', level: 3 })];
  expect(sortRows(rows).map((r) => r.id)).toEqual(['d', 'b', 'c', 'a']);
});

test('review groups: no due date, from your agents, waiting on a reply; empty groups drop', () => {
  const home = { toReview: { undatedTasks: [row({ id: 'u' })], agentDrafts: [], waitingOnReply: [row({ id: 'w', kind: 'mail' })] } } as unknown as Home;
  expect(reviewGroups(home).map((g) => [g.label, g.rows.map((r) => r.id)])).toEqual([['No due date', ['u']], ['Waiting on a reply', ['w']]]);
});

describe('grammar marks behind the text', () => {
  const tokens = [{ kind: 'due' as const, start: 5, end: 13, text: 'due: fri', display: 'Fri', ok: true }, { kind: 'priority' as const, start: 14, end: 17, text: '!!!', display: 'Urgent', ok: true }];
  test('splits the line around each token', () => {
    expect(markSegments('call due: fri !!! now', tokens)).toEqual([{ text: 'call ' }, { text: 'due: fri', kind: 'due', ok: true }, { text: ' ' }, { text: '!!!', kind: 'priority', ok: true }, { text: ' now' }]);
  });
  test('a bad token still under the caret is not marked yet', () => {
    const bad = [{ kind: 'project' as const, start: 5, end: 8, text: '#zz', display: 'No project', ok: false }];
    expect(markSegments('call #zz', bad, 8)).toEqual([{ text: 'call #zz' }]);
    expect(markSegments('call #zz ', bad, 9)).toEqual([{ text: 'call ' }, { text: '#zz', kind: 'project', ok: false }, { text: ' ' }]);
  });
});

describe('suggestions where the caret is', () => {
  const projects = [{ identifier: 'BTD', name: 'btd' }, { identifier: 'CALC', name: 'Calculus' }];
  test('dates after due:', () => {
    const s = suggestFor('pay rent due: ne', projects, today);
    expect(s[0]).toEqual({ label: 'next wednesday', note: 'Wed, Dec 16', ins: 'next wednesday', from: 14 });
  });
  test('spaced and unspaced due', () => expect(suggestFor('x due:to', projects, today).map((s) => s.label)).toEqual(['today', 'tomorrow']));
  test('projects after #', () => expect(suggestFor('x #c', projects, today)).toEqual([{ label: '#calc', note: 'Calculus', ins: 'calc', from: 3 }]));
  test('priorities after !', () => expect(suggestFor('x !', projects, today).map((s) => s.label)).toEqual(['!!!', '!!', '!low']));
  test('nothing in plain words', () => expect(suggestFor('just a thought', projects, today)).toEqual([]));
});
