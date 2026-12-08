import { describe, expect, test } from 'bun:test';
import { capturedItem, parseCapture, resolveDate, type CaptureContext } from './capture';

// Synthetic projects only.
const ctx: CaptureContext = {
  today: '2026-11-11', // a Wednesday
  defaultProject: 'p1',
  projects: [
    { id: 'p1', identifier: 'BTD', name: 'btd app', color: '#0072f5', archived_on: null },
    { id: 'p2', identifier: 'HOME', name: 'Household', color: '#45a557', archived_on: null },
    { id: 'p3', identifier: 'OLD', name: 'Old', color: '#8f8f8f', archived_on: '2026-01-01' },
  ],
  states: [
    { id: 's1', project_id: 'p1', name: 'Backlog', color: '', group: 'backlog', sequence: 1, default: true },
    { id: 's2', project_id: 'p1', name: 'Todo', color: '', group: 'unstarted', sequence: 2, default: false },
    { id: 's3', project_id: 'p1', name: 'In Progress', color: '', group: 'started', sequence: 3, default: false },
    { id: 's4', project_id: 'p1', name: 'Done', color: '', group: 'completed', sequence: 4, default: false },
    { id: 's5', project_id: 'p2', name: 'Doing', color: '', group: 'started', sequence: 1, default: false },
  ],
  labels: [
    { id: 'l1', project_id: 'p1', name: 'design', color: '', sort_order: 1, parent: null },
    { id: 'l2', project_id: 'p1', name: 'Bug fix', color: '', sort_order: 2, parent: null },
    { id: 'l3', project_id: 'p2', name: 'errands', color: '', sort_order: 1, parent: null },
  ],
};

describe('resolveDate', () => {
  test('relative words', () => {
    expect(resolveDate('today', ctx.today)).toBe('2026-11-11');
    expect(resolveDate('tmr', ctx.today)).toBe('2026-11-12');
    expect(resolveDate('fri', ctx.today)).toBe('2026-11-13');
    expect(resolveDate('Wednesday', ctx.today)).toBe('2026-11-11');
    expect(resolveDate('mon', ctx.today)).toBe('2026-11-16');
    expect(resolveDate('next-week', ctx.today)).toBe('2026-11-16');
    expect(resolveDate('+3d', ctx.today)).toBe('2026-11-14');
    expect(resolveDate('2w', ctx.today)).toBe('2026-11-25');
  });
  test('calendar dates roll into next year once passed', () => {
    expect(resolveDate('nov20', ctx.today)).toBe('2026-11-20');
    expect(resolveDate('20-nov', ctx.today)).toBe('2026-11-20');
    expect(resolveDate('jan5', ctx.today)).toBe('2027-01-05');
    expect(resolveDate('2026-12-31', ctx.today)).toBe('2026-12-31');
    expect(resolveDate('2026-02-30', ctx.today)).toBeNull();
    expect(resolveDate('soon', ctx.today)).toBeNull();
  });
});

describe('parseCapture', () => {
  test('extracts every kind and leaves the title', () => {
    const c = parseCapture('Ship the inspector #design !high ~doing @fri ^tmr', ctx);
    expect(c.name).toBe('Ship the inspector');
    expect(c.projectId).toBeNull();
    expect(c.labelIds).toEqual(['l1']);
    expect(c.priority).toBe('high');
    expect(c.stateId).toBe('s3');
    expect(c.targetDate).toBe('2026-11-13');
    expect(c.startDate).toBe('2026-11-12');
    expect(c.tokens.map((t) => t.kind)).toEqual(['label', 'priority', 'state', 'due', 'start']);
  });
  test('the project scopes states and labels', () => {
    const c = parseCapture('Buy bulbs +home #errands ~doing', ctx);
    expect(c.projectId).toBe('p2');
    expect(c.labelIds).toEqual(['l3']);
    expect(c.stateId).toBe('s5');
    expect(c.name).toBe('Buy bulbs');
  });
  test('archived projects and unknown tokens stay in the title', () => {
    const c = parseCapture('Fix #nope +old @someday', ctx);
    expect(c.projectId).toBeNull();
    expect(c.name).toBe('Fix #nope +old @someday');
    expect(c.tokens.every((t) => !t.ok)).toBe(true);
  });
  test('labels with spaces match hyphens; bangs and punctuation', () => {
    expect(parseCapture('Crash on save #bug-fix !!!', ctx)).toMatchObject({ labelIds: ['l2'], priority: 'urgent', name: 'Crash on save' });
    expect(parseCapture('Ship it! now !!', ctx)).toMatchObject({ priority: 'high', name: 'Ship it! now' });
    expect(parseCapture('Call @tmr, then rest', ctx)).toMatchObject({ targetDate: '2026-11-12', name: 'Call , then rest' });
  });
  test('only the first of a kind applies', () => {
    const c = parseCapture('Plan !low !high', ctx);
    expect(c.priority).toBe('low');
    expect(c.name).toBe('Plan !high');
  });
  test('a start after the due date is refused', () => {
    const c = parseCapture('Trip @fri ^mon', ctx);
    expect(c.targetDate).toBe('2026-11-13');
    expect(c.startDate).toBeNull();
    expect(c.tokens.find((t) => t.kind === 'start')?.ok).toBe(false);
  });
  test('# names a project when one matches exactly, otherwise a label', () => {
    expect(parseCapture('Buy bulbs #home #errands', ctx)).toMatchObject({ projectId: 'p2', labelIds: ['l3'], name: 'Buy bulbs' });
    expect(parseCapture('Ship #BTD #design', ctx)).toMatchObject({ projectId: 'p1', labelIds: ['l1'], name: 'Ship' });
    expect(parseCapture('Tidy #house', ctx)).toMatchObject({ projectId: null, name: 'Tidy #house' });
    expect(parseCapture('Tidy +house', ctx).projectId).toBe('p2');
    expect(parseCapture('Old work #old', ctx).projectId).toBeNull();
  });
  test('word forms: due:, start:, state:, p:, label:, project:', () => {
    const c = parseCapture('Draft due:fri start:tmr status:doing p:high label:design', ctx);
    expect(c).toMatchObject({ name: 'Draft', targetDate: '2026-11-13', startDate: '2026-11-12', stateId: 's3', priority: 'high', labelIds: ['l1'] });
    expect(parseCapture('Errand project:home tag:errands priority:!!!', ctx)).toMatchObject({ projectId: 'p2', labelIds: ['l3'], priority: 'urgent', name: 'Errand' });
    expect(parseCapture('Pay rent DUE:2026-11-20', ctx)).toMatchObject({ targetDate: '2026-11-20', name: 'Pay rent' });
    expect(parseCapture('Read due:someday', ctx)).toMatchObject({ targetDate: null, name: 'Read due:someday' });
    expect(parseCapture('See https://example.com and note: ok', ctx).tokens).toEqual([]);
  });
  test('repeats: plain words and word forms make one date per occurrence', () => {
    // 2026-11-11 is a Wednesday; Tue and Thu from there to Dec 8.
    const plain = parseCapture('Analytical note every tuesday and thursday until dec 8', ctx);
    expect(plain.name).toBe('Analytical note');
    expect(plain.series).toEqual(['2026-11-12', '2026-11-17', '2026-11-19', '2026-11-24', '2026-11-26', '2026-12-01', '2026-12-03', '2026-12-08']);
    expect(plain.tokens.find((t) => t.kind === 'repeat')?.display).toBe('Tue, Thu until Tue, Dec 8 · 8 items');
    const word = parseCapture('Analytical note every:tue,thu until:dec8 #BTD', ctx);
    expect(word).toMatchObject({ name: 'Analytical note', projectId: 'p1' });
    expect(word.series).toEqual(plain.series);
  });
  test('a series starts at the due date or the context start, and runs four weeks by default', () => {
    expect(parseCapture('Standup every weekday @fri', ctx).series?.slice(0, 3)).toEqual(['2026-11-13', '2026-11-16', '2026-11-17']);
    expect(parseCapture('Run every:mon', { ...ctx, start: '2026-11-20' }).series).toEqual(['2026-11-23', '2026-11-30', '2026-12-07', '2026-12-14']);
    expect(parseCapture('Review every week until:dec1', ctx).series).toEqual(['2026-11-11', '2026-11-18', '2026-11-25']);
    expect(parseCapture('Rent every month until:2027-02-28 @nov30', ctx).series).toEqual(['2026-11-30', '2026-12-30', '2027-01-30']);
    expect(parseCapture('Water plants every day until:tmr', ctx).series).toEqual(['2026-11-11', '2026-11-12']);
  });
  test('what is not a repeat stays in the title', () => {
    expect(parseCapture('Read every chapter', ctx)).toMatchObject({ series: null, name: 'Read every chapter' });
    expect(parseCapture('Ship until:fri', ctx)).toMatchObject({ series: null, name: 'Ship until:fri' });
    expect(parseCapture('Call every:sometimes', ctx).series).toBeNull();
    expect(parseCapture('Call every tue until 2026-11-01', ctx)).toMatchObject({ series: null });
  });
  test('email addresses and hashtags inside words are left alone', () => {
    expect(parseCapture('Reply to ana@example.com about C#', ctx).tokens).toEqual([]);
  });
});

describe('date phrases (due: today, due: next wednesday)', () => {
  // 2026-11-11 is a Wednesday.
  test('resolveDate reads phrases', () => {
    expect(resolveDate('next wednesday', ctx.today)).toBe('2026-11-18');
    expect(resolveDate('next mon', ctx.today)).toBe('2026-11-16');
    expect(resolveDate('next-sun', ctx.today)).toBe('2026-11-22');
    expect(resolveDate('next week', ctx.today)).toBe('2026-11-16');
    expect(resolveDate('this friday', ctx.today)).toBe('2026-11-13');
    expect(resolveDate('this wed', ctx.today)).toBe('2026-11-11');
    expect(resolveDate('in 3 days', ctx.today)).toBe('2026-11-14');
    expect(resolveDate('in 2 weeks', ctx.today)).toBe('2026-11-25');
    expect(resolveDate('in 1 month', ctx.today)).toBe('2026-12-11');
    expect(resolveDate('in 1 month', '2027-01-31')).toBe('2027-02-28');
    expect(resolveDate('dec 20', ctx.today)).toBe('2026-12-20');
    expect(resolveDate('20 dec', ctx.today)).toBe('2026-12-20');
    expect(resolveDate('next soon', ctx.today)).toBeNull();
  });
  test('a space after due: and multi word dates', () => {
    expect(parseCapture('Pay rent due: today', ctx)).toMatchObject({ name: 'Pay rent', targetDate: '2026-11-11' });
    expect(parseCapture('Demo video due: next wednesday !!! #btd', ctx)).toMatchObject({ name: 'Demo video', targetDate: '2026-11-18', priority: 'urgent', projectId: 'p1' });
    expect(parseCapture('Demo due:next wednesday', ctx)).toMatchObject({ name: 'Demo', targetDate: '2026-11-18' });
    expect(parseCapture('Lease due: dec 15, call first', ctx)).toMatchObject({ name: 'Lease , call first', targetDate: '2026-12-15' });
    expect(parseCapture('Trip start: in 2 weeks due: dec 20', ctx)).toMatchObject({ name: 'Trip', startDate: '2026-11-25', targetDate: '2026-12-20' });
    expect(parseCapture('Count due:fri 3 apples', ctx)).toMatchObject({ name: 'Count 3 apples', targetDate: '2026-11-13' });
    expect(parseCapture('Standup every weekday until: next friday', ctx).series?.at(-1)).toBe('2026-11-20');
  });
  test('a space with no date leaves the words alone', () => {
    expect(parseCapture('Ask what is due: the essay', ctx)).toMatchObject({ name: 'Ask what is due: the essay', targetDate: null, tokens: [] });
    expect(parseCapture('Read due:someday', ctx)).toMatchObject({ name: 'Read due:someday', targetDate: null });
  });
  test('tokens report where they are, for highlighting', () => {
    const line = 'Demo due: next wednesday !!!';
    const due = parseCapture(line, ctx).tokens[0]!;
    expect(line.slice(due.start, due.end)).toBe('due: next wednesday');
    expect(due.display).toBe('Wed, Nov 18');
  });
});

describe('capturedItem', () => {
  const parse = (line: string, defaultProject: string | null = 'p1') => parseCapture(line, { ...ctx, defaultProject });
  test('a plain line takes the group\'s state and priority', () => {
    expect(capturedItem(parse('Write the brief'), { projectId: 'p1', stateId: 's2', priority: 'low' }, ctx.states))
      .toEqual({ project_id: 'p1', name: 'Write the brief', state_id: 's2', priority: 'low' });
  });
  test('tokens win over the group', () => {
    expect(capturedItem(parse('Fix sync ~done !!! #design @tmr ^today'), { projectId: 'p1', stateId: 's2', priority: 'low' }, ctx.states))
      .toEqual({ project_id: 'p1', name: 'Fix sync', state_id: 's4', priority: 'urgent', label_ids: ['l1'], target_date: '2026-11-12', start_date: '2026-11-11' });
  });
  test('another project keeps the group\'s state group, in that project', () => {
    expect(capturedItem(parse('Buy milk +HOME'), { projectId: 'p1', stateId: 's3', stateGroup: 'started' }, ctx.states))
      .toEqual({ project_id: 'p2', name: 'Buy milk', state_id: 's5' });
    expect(capturedItem(parse('Buy milk +HOME'), { projectId: 'p1', stateGroup: 'completed' }, ctx.states))
      .toEqual({ project_id: 'p2', name: 'Buy milk' });
  });
  test('no title or no project makes nothing', () => {
    expect(capturedItem(parse('+HOME @fri'), { projectId: 'p1' }, ctx.states)).toBeNull();
    expect(capturedItem(parse('Loose', null), { projectId: null }, ctx.states)).toBeNull();
  });
});

// GOAL-ui.md check 4 unit table. Synthetic: today is Tuesday 2026-12-08.
describe('GOAL-ui check 4 unit table', () => {
  const tue: CaptureContext = { ...ctx, today: '2026-12-08',
    projects: [...ctx.projects, { id: 'p4', identifier: 'CALC', name: 'Calculator', color: '#8f8f8f', archived_on: null }] };
  const p = (line: string) => parseCapture(line, tue);
  test.each([
    ['Pay rent due: today', '2026-12-08'],
    ['Pay rent due:today', '2026-12-08'],
    ['Pay rent due: wed', '2026-12-09'],
    ['Pay rent due: next wednesday', '2026-12-16'],
    ['Pay rent due:next-wed', '2026-12-16'],
    ['Pay rent @next-wed', '2026-12-16'],
    ['Pay rent due: tomorrow', '2026-12-09'],
    ['Pay rent due: next week', '2026-12-14'],
    ['Pay rent due: this friday', '2026-12-11'],
    ['Pay rent due: in 3 days', '2026-12-11'],
    ['Pay rent due: in 2 weeks', '2026-12-22'],
  ])('%s', (line, date) => {
    expect(p(line)).toMatchObject({ targetDate: date, name: 'Pay rent' });
  });
  test.each([['!!!', 'urgent'], ['!!', 'high'], ['!', 'medium'], ['p: high', 'high']])('%s priority', (tok, pr) => {
    expect(p(`Ship ${tok} now`)).toMatchObject({ priority: pr, name: 'Ship now' });
  });
  test('#calc and project: calc name the CALC project', () => {
    expect(p('Fix rounding #calc')).toMatchObject({ projectId: 'p4', name: 'Fix rounding' });
    expect(p('Fix rounding project: calc')).toMatchObject({ projectId: 'p4', name: 'Fix rounding' });
  });
  test('every token leaves the title', () => {
    expect(p('Demo video due: next wednesday ! #calc')).toMatchObject({ name: 'Demo video', targetDate: '2026-12-16', priority: 'medium', projectId: 'p4' });
  });
  test('a "!" after a word stays punctuation; "p:" before prose stays prose', () => {
    expect(p('Ship it! now')).toMatchObject({ priority: null, name: 'Ship it! now' });
    expect(p('what is p: the point')).toMatchObject({ priority: null, name: 'what is p: the point' });
  });
});
