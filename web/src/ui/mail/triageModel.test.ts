import { describe, expect, mock, test } from 'bun:test';
import type { InboxResponse, InboxRow } from './model';
import { duePicks, goKey, greeting, groupBySender, pushUndo, rangeSel, remindPresets, toggleSel, triageSections, undoLast } from './triageModel';

const row = (id: string, p: Partial<InboxRow> = {}): InboxRow => ({ id, accountId: 'acc', from: { email: `${id}@example.test` }, subject: id, snippet: '', time: '2026-12-01T10:00:00Z',
  count: 1, labels: [], unread: false, pinned: false, kind: 'people', groupKey: `${id}@example.test`, ...p });
const inbox = (p: Partial<InboxResponse>): InboxResponse => ({ pinned: [], people: [], newsletters: [], notifications: [], ...p });
const NY = 'America/New_York';

describe('card 29: sections', () => {
  test('Due first (overdue first), Pinned, People, New senders, Newsletters, Notifications, No reply yet, Waiting; empty ones hidden', () => {
    const i = inbox({
      pinned: [row('p1')],
      people: [row('a'), row('due2', { due: { date: '2026-12-10', time: null, overdue: false } }), row('new1', { newSender: true }), row('nr', { noReply: true }),
        row('due1', { due: { date: '2026-12-01', time: null, overdue: true } }), row('w1', { waiting: true })],
      newsletters: [row('n1', { kind: 'newsletter' })],
    });
    const s = triageSections(i, [row('w1', { waiting: true }), row('w2', { waiting: true })]);
    expect(s.map((x) => [x.key, x.rows.map((r) => r.id)])).toEqual([['due', ['due1', 'due2']], ['pinned', ['p1']], ['people', ['a']], ['new_senders', ['new1']],
      ['newsletters', ['n1']], ['no_reply', ['nr']], ['waiting', ['w1', 'w2']]]);
    expect(s.map((x) => x.title)).toEqual(['Due', 'Pinned', 'People', 'New senders', 'Newsletters', 'No reply yet', 'Waiting on reply']);
  });

  test('group by sender folds rows of one sender into one row with its members; an expanded sender stays open', () => {
    const rows = [row('g1', { groupKey: 'rowan@busy.example' }), row('x'), row('g2', { groupKey: 'rowan@busy.example' }), row('g3', { groupKey: 'rowan@busy.example' })];
    const folded = groupBySender(rows, new Set());
    expect(folded.map((r) => [r.id, r.members?.map((m) => m.id) ?? null])).toEqual([['g1', ['g1', 'g2', 'g3']], ['x', null]]);
    expect(groupBySender(rows, new Set(['rowan@busy.example'])).map((r) => r.id)).toEqual(['g1', 'x', 'g2', 'g3']);
  });
});

describe('card 29: greeting', () => {
  const zero = { people: 0, newSenders: 0, dueToday: 0, overdue: 0, waiting: 0, noReply: 0 };
  test('time of day in New York, phrases that are 0 left out, each tied to its section', () => {
    const g = greeting({ ...zero, people: 3, dueToday: 1, waiting: 2 }, new Date('2026-12-08T13:00:00Z'), NY);
    expect(g.hello).toBe('Good morning.');
    expect(g.parts).toEqual([{ key: 'people', text: '3 people wrote' }, { key: 'due', text: '1 thing is due today' }, { key: 'waiting', text: '2 are waiting on a reply' }]);
    expect(greeting({ ...zero, people: 1, overdue: 2, newSenders: 1, noReply: 1 }, new Date('2026-12-08T20:00:00Z'), NY).parts.map((p) => p.text))
      .toEqual(['1 person wrote', '2 things are overdue', '1 new sender', '1 got no reply']);
    expect(greeting(zero, new Date('2026-12-09T02:00:00Z'), NY)).toEqual({ hello: 'Good evening.', parts: [], clear: true });
  });
});

describe('card 29: selection', () => {
  test('x toggles, a folded row toggles all of its threads, shift click adds the range, select section adds all', () => {
    let s = toggleSel(new Set(), ['a']);
    expect([...s]).toEqual(['a']);
    s = toggleSel(s, ['g1', 'g2']);
    expect([...s]).toEqual(['a', 'g1', 'g2']);
    expect([...toggleSel(s, ['g1', 'g2'])]).toEqual(['a']);
    expect([...rangeSel(new Set(['b']), ['a', 'b', 'c', 'd', 'e'], 'b', 'd')].sort()).toEqual(['b', 'c', 'd']);
    expect([...rangeSel(new Set(), ['a', 'b', 'c'], null, 'c')]).toEqual(['c']);
    expect([...toggleSel(new Set(['a']), ['a', 'b', 'c'])].sort()).toEqual(['a', 'b', 'c']);
  });
});

describe('card 29: undo stack', () => {
  test('keeps the last 20; Z runs the newest reverse and drops it', async () => {
    let stack = [] as ReturnType<typeof pushUndo>;
    const calls: number[] = [];
    for (let n = 0; n < 25; n++) stack = pushUndo(stack, { text: `Action ${n}`, undo: mock(async () => { calls.push(n); }) });
    expect(stack.length).toBe(20);
    expect(stack[0]!.text).toBe('Action 5');
    const r = await undoLast(stack);
    expect(r.text).toBe('Action 24');
    expect(calls).toEqual([24]);
    expect(r.stack.length).toBe(19);
    expect((await undoLast([])).text).toBeNull();
  });
});

describe('card 29: G then a letter', () => {
  test('g waits 1.5 s for i, p, w, d, s or h; other keys and late keys do nothing', () => {
    const t = 1_000_000;
    const a = goKey(null, 'g', t);
    expect(a).toEqual({ pendingAt: t, consumed: true });
    expect(goKey(a.pendingAt, 'w', t + 1000)).toEqual({ pendingAt: null, consumed: true, go: 'waiting' });
    expect(['i', 'p', 'd', 's', 'h'].map((k) => goKey(t, k, t + 10).go)).toEqual(['inbox', 'pinned', 'done', 'aside', 'snoozed']);
    expect(goKey(t, 'w', t + 1600)).toEqual({ pendingAt: null, consumed: false });
    expect(goKey(t, 'q', t + 10)).toEqual({ pendingAt: null, consumed: true });
    expect(goKey(null, 'w', t)).toEqual({ pendingAt: null, consumed: false });
  });
});

describe('card 29: presets in New York', () => {
  test('Remind me if no reply: in 1, 3 and 7 days at 8:00 New York time', () => {
    expect(remindPresets(new Date('2026-12-08T20:00:00Z'), NY)).toEqual([{ id: 'd1', label: 'In 1 day', at: '2026-12-09T13:00:00.000Z' },
      { id: 'd3', label: 'In 3 days', at: '2026-12-11T13:00:00.000Z' }, { id: 'd7', label: 'In 7 days', at: '2026-12-15T13:00:00.000Z' }]);
    // Late evening in New York is already the next day in UTC; days count from New York's date. Summer time is 12:00 UTC.
    expect(remindPresets(new Date('2026-07-01T03:30:00Z'), NY)[0]!.at).toBe('2026-07-01T12:00:00.000Z');
  });
  test('due quick picks: Today, Tomorrow, Friday, Next week (Monday) as New York dates', () => {
    expect(duePicks(new Date('2026-12-09T03:00:00Z'), NY)).toEqual([{ id: 'today', label: 'Today', date: '2026-12-08' }, { id: 'tomorrow', label: 'Tomorrow', date: '2026-12-09' },
      { id: 'friday', label: 'Friday', date: '2026-12-11' }, { id: 'nextWeek', label: 'Next week', date: '2026-12-14' }]);
    expect(duePicks(new Date('2026-12-11T15:00:00Z'), NY)[2]!.date).toBe('2026-12-18');
  });
});
