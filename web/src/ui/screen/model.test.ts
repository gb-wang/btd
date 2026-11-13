import { describe, expect, test } from 'bun:test';
import type { AttributedPiece } from '@btd/shared/projects';
import type { ScreenTimeDaySummary } from '@btd/shared/screen-time';
import { activityTree, appRuns, categoryParts, mergeDays, periodRange, place, projectSegments, shift, timelineWindow, type ScreenOverviewDay } from './model';

const summary = (total: number, extra: Partial<ScreenTimeDaySummary> = {}): ScreenTimeDaySummary => ({
  total, spanCount: 1, first: null, last: null, categories: { code: total }, hourly: Array.from({ length: 24 }, () => ({})), apps: [], domains: [],
  focus: { seconds: total, sessions: 1, deepSessions: 0, longest: null }, switches: 0, lateNight: 0, ...extra,
});
const piece = (start: number, end: number, project: string | null): AttributedPiece => ({ start, end, span: null, category: 'code', project, taskId: null, sessionId: null, ruleId: null, periodId: null } as AttributedPiece);

describe('screen time periods and timelines', () => {
  test('a period is its day, its week from the chosen first day, or its calendar month', () => {
    expect(periodRange('day', '2026-11-18', 0)).toEqual({ from: '2026-11-18', to: '2026-11-18' });
    expect(periodRange('week', '2026-11-18', 1)).toEqual({ from: '2026-11-16', to: '2026-11-22' });
    expect(periodRange('month', '2026-02-10', 0)).toEqual({ from: '2026-02-01', to: '2026-02-28' });
    expect(shift('month', '2026-12-31', 1)).toBe('2027-01-01');
    expect(shift('week', '2026-11-18', -1)).toBe('2026-11-11');
  });

  test('days merge into one summary, windows included', () => {
    const day = (date: string, total: number, windows: { key: string; seconds: number }[]): ScreenOverviewDay => ({ date, dayStart: 0, timeZone: 'UTC',
      summary: { ...summary(total), windows: windows.map((w) => ({ ...w, label: w.key, bundleId: 'b', category: 'code' as const })) } });
    const merged = mergeDays([day('2026-11-09', 3600, [{ key: 'Draft', seconds: 600 }]), day('2026-11-10', 1800, [{ key: 'Draft', seconds: 300 }, { key: 'Mail', seconds: 900 }])])!;
    expect(merged.total).toBe(5400);
    expect(merged.windows!.map((w) => [w.key, w.seconds])).toEqual([['Draft', 900], ['Mail', 900]]);
    expect(mergeDays([])).toBeNull();
    expect(categoryParts({ writing: 60, code: 120, leisure: 0 }).map((c) => c.id)).toEqual(['code', 'writing']);
  });

  test('the timeline spans the active hours, at least eight, inside the day', () => {
    const start = 1_000_000 * 3600;
    expect(timelineWindow(start, start + 86400, start + 9.5 * 3600, start + 20.2 * 3600)).toEqual({ start: start + 9 * 3600, end: start + 21 * 3600 });
    expect(timelineWindow(start, start + 86400, start + 22 * 3600, start + 23 * 3600)).toEqual({ start: start + 16 * 3600, end: start + 24 * 3600 });
    expect(place({ start: start + 10 * 3600, end: start + 11 * 3600 }, { start: start + 8 * 3600, end: start + 16 * 3600 })).toEqual({ left: 25, width: 12.5 });
  });

  test('neighbouring pieces of one project join; unassigned time is its own segment', () => {
    const segments = projectSegments([piece(0, 100, 'ess'), piece(130, 200, 'ess'), piece(200, 300, null), piece(500, 600, 'ess')]);
    expect(segments.map((s) => [s.start, s.end, s.label])).toEqual([[0, 200, '#ess'], [200, 300, 'Unassigned'], [500, 600, '#ess']]);
  });
});

describe('activity tree', () => {
  // Synthetic spans only.
  const span = (start: number, end: number, appName: string, bundleId: string, extra: Partial<import('@btd/shared/screen-time').ScreenTimeSpan> = {}) => ({ start, end, appName, bundleId, ...extra });
  const spans = [
    span(0, 600, 'Code', 'com.synthetic.code', { title: 'model.ts — btd', path: '/Users/someone/dev/btd/model.ts' }),
    span(600, 900, 'Safari', 'com.apple.Safari', { domain: 'example.com', title: 'Example' }),
    span(900, 1200, 'Code', 'com.synthetic.code', { title: 'model.ts — btd', path: '/Users/someone/dev/btd/model.ts' }),
    span(5000, 5300, 'Mail', 'com.apple.mail', { title: 'Inbox' }),
  ];
  const blocks = [
    { start: 0, end: 1200, bundleId: 'com.synthetic.code', category: 'code' as const, summary: 'Code: model.ts', activeSeconds: 1200, spans: spans.slice(0, 3) },
    { start: 5000, end: 5300, bundleId: 'com.apple.mail', category: 'communication' as const, summary: 'Mail: Inbox', activeSeconds: 300, spans: spans.slice(3) },
  ];
  test('unified: app, then where, then title, largest first', () => {
    const tree = activityTree(blocks, 'unified');
    expect(tree.map((n) => [n.label, n.seconds])).toEqual([['Code', 900], ['Mail', 300], ['Safari', 300]]);
    expect(tree[0]!.children[0]).toMatchObject({ kind: 'place', label: '~/dev/btd/model.ts', seconds: 900 });
    expect(tree[0]!.children[0]!.children[0]).toMatchObject({ kind: 'title', label: 'model.ts — btd' });
    expect(tree.find((n) => n.label === 'Safari')!.children[0]).toMatchObject({ label: 'example.com', children: [{ label: 'Example' }] });
  });
  test('by category puts categories on top; chronological keeps block order', () => {
    expect(activityTree(blocks, 'category').map((n) => n.kind)).toEqual(['category', 'category', 'category']);
    expect(activityTree(blocks, 'chronological').map((n) => n.label)).toEqual(['Code: model.ts', 'Mail: Inbox']);
  });
  test('a selected range clips spans', () => {
    const tree = activityTree(blocks, 'unified', { start: 500, end: 700 });
    expect(tree.map((n) => [n.label, n.seconds])).toEqual([['Code', 100], ['Safari', 100]]);
    expect(activityTree(blocks, 'chronological', { start: 5100, end: 9999 }).map((n) => [n.label, n.start, n.seconds])).toEqual([['Mail: Inbox', 5100, 200]]);
  });
  test('app runs join neighbours of one app', () => {
    expect(appRuns(blocks).map((r) => [r.appName, r.start, r.end])).toEqual([['Code', 0, 600], ['Safari', 600, 900], ['Code', 900, 1200], ['Mail', 5000, 5300]]);
  });
});
