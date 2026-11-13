import { describe, expect, test } from 'bun:test';
import { resolve } from 'node:path';
import { randomCases } from './projectsFixture';
import { proposedRule, suggestRules, titleStem, type RuleKind } from './projects';
import { attributeDay, bestRule, mergeAttributionTotals, normalizeLocation, ruleMatches, type AttributionInput, type DayAttribution, type ProjectRule } from './projects';

const fixture = await Bun.file(resolve(import.meta.dir, '../../app/BtdKit/Tests/BtdKitTests/Fixtures/projects.json')).json() as { input: AttributionInput; expected: DayAttribution };
const rule = (fields: Partial<ProjectRule>): ProjectRule => ({ id: 'r', kind: 'app', pattern: 'x', project: 'p', from: '2026-01-01', to: null, countsWhileIdle: false, createdAt: '2026-01-01T00:00:00.000Z', ...fields });
const span = { start: 0, end: 60, bundleId: 'com.apple.Safari', appName: 'Safari' };

describe('project attribution', () => {
  test('matches the shared fixture the Swift engine reads', () => {
    expect(attributeDay(fixture.input)).toEqual(fixture.expected);
  });

  test('fixture totals follow the precedence by hand', () => {
    const day = fixture.expected;
    expect(day.projects).toEqual([
      { project: 'calc', seconds: 6300, manual: 1800, timer: 0, rule: 4500 },
      { project: 'ip', seconds: 5400, manual: 0, timer: 1800, rule: 3600 },
      { project: 'fys', seconds: 4500, manual: 900, timer: 0, rule: 3600 },
    ]);
    expect(day.tasks).toEqual([{ taskId: 'task-ip', project: 'ip', seconds: 1800 }, { taskId: 'task-none', project: null, seconds: 1800 }]);
    expect(day.leftOut).toEqual({ leisure: 1800, idle: 1800 });
    // Every counted second once: overlapping Obsidian adds nothing and the span past midnight is clipped.
    expect(day.total).toBe(22000);
    const counted = day.pieces.filter((p) => p.counted).reduce((sum, p) => sum + p.end - p.start, 0);
    expect(counted).toBe(day.total);
    for (let i = 1; i < day.pieces.length; i++) expect(day.pieces[i]!.start).toBeGreaterThanOrEqual(day.pieces[i - 1]!.end);
  });

  test('a manual period beats a timer, and a timer beats a rule', () => {
    const base = { date: '2026-11-02', dayStart: 0, dayEnd: 86400, projects: [{ tag: 'a', color: '#000', archivedOn: null }, { tag: 'b', color: '#000', archivedOn: null }, { tag: 'c', color: '#000', archivedOn: null }],
      rules: [rule({ pattern: 'Safari', project: 'c' })], spans: [{ ...span, start: 0, end: 300 }] };
    const timers = [{ sessionId: 's', taskId: 't', project: 'b', segments: [{ start: 0, end: 200 }] }];
    const periods = [{ id: 'm', start: 0, end: 100, project: 'a', createdAt: '2026-11-02T00:00:00.000Z' }];
    expect(attributeDay({ ...base, timers, periods }).projects.map((p) => [p.project, p.seconds])).toEqual([['a', 100], ['b', 100], ['c', 100]]);
  });

  test('timer and manual time count without any recording', () => {
    const day = attributeDay({ date: '2026-11-02', dayStart: 0, dayEnd: 86400, projects: [{ tag: 'a', color: '#000', archivedOn: null }], rules: [], spans: [],
      periods: [{ id: 'm', start: 0, end: 60, project: 'a', createdAt: '2026-11-02T00:00:00.000Z' }, { id: 'n', start: 100, end: 160, project: null, createdAt: '2026-11-02T00:00:00.000Z' }],
      timers: [{ sessionId: 's', taskId: 't', project: 'a', segments: [{ start: 60, end: 120 }] }] });
    // The cleared period overrides the timer from 100 to 120 and, with nothing recorded, counts nowhere.
    expect(day.projects).toEqual([{ project: 'a', seconds: 100, manual: 60, timer: 40, rule: 0 }]);
    expect(day.total).toBe(100);
  });

  test('a period for a demoted project is ignored rather than clearing time', () => {
    const day = attributeDay({ date: '2026-11-02', dayStart: 0, dayEnd: 86400, projects: [{ tag: 'a', color: '#000', archivedOn: null }],
      rules: [rule({ pattern: 'Safari', project: 'a' })], spans: [span], timers: [],
      periods: [{ id: 'gone', start: 0, end: 60, project: 'demoted', createdAt: '2026-11-02T00:00:00.000Z' }] });
    expect(day.pieces[0]).toEqual(expect.objectContaining({ source: 'rule', periodId: null, project: 'a' }));
  });

  test('archived projects keep timer and manual time, and their ended rules apply only before the end', () => {
    const projects = [{ tag: 'old', color: '#000', archivedOn: '2026-10-01' }];
    const input = { dayStart: 0, dayEnd: 86400, projects, spans: [span], timers: [{ sessionId: 's', taskId: 't', project: 'old', segments: [{ start: 100, end: 200 }] }],
      periods: [{ id: 'm', start: 300, end: 400, project: 'old', createdAt: '2026-11-02T00:00:00.000Z' }], rules: [rule({ pattern: 'Safari', project: 'old', to: '2026-10-01' })] };
    expect(attributeDay({ ...input, date: '2026-11-02' }).projects).toEqual([{ project: 'old', seconds: 200, manual: 100, timer: 100, rule: 0 }]);
    expect(attributeDay({ ...input, date: '2026-10-01' }).projects[0]!.rule).toBe(60);
  });

  test('stays fast on a heavy day', () => {
    const spans = Array.from({ length: 20000 }, (_, i) => ({ start: i * 4, end: i * 4 + 4, bundleId: i % 3 ? 'com.apple.Safari' : 'com.apple.dt.Xcode', appName: 'App', title: 'Problem set ' + (i % 50), domain: i % 3 ? 'github.com' : null, page: i % 3 ? 'github.com/jhu-ip/' + (i % 7) : null }));
    const rules = Array.from({ length: 100 }, (_, i) => rule({ id: 'r' + i, kind: (['app', 'title', 'site', 'repo', 'path'] as const)[i % 5], pattern: ['Safari', 'set 1', 'github.com/jhu-ip/3', 'github.com/', '/x/'][i % 5]!, project: 'a' }));
    const periods = Array.from({ length: 200 }, (_, i) => ({ id: 'p' + i, start: i * 400, end: i * 400 + 100, project: 'a', createdAt: '2026-11-02T00:00:00.000Z' }));
    const started = performance.now();
    const day = attributeDay({ date: '2026-11-02', dayStart: 0, dayEnd: 86400, projects: [{ tag: 'a', color: '#000', archivedOn: null }], rules, periods, timers: [], spans });
    expect(performance.now() - started).toBeLessThan(2000);
    expect(day.total).toBe(80000);
  });

  test('idle time counts only under a timer or an idle-friendly rule', () => {
    const base = { date: '2026-11-02', dayStart: 0, dayEnd: 86400, projects: [{ tag: 'a', color: '#000', archivedOn: null }], periods: [], spans: [{ ...span, idle: true }] };
    expect(attributeDay({ ...base, rules: [rule({ pattern: 'Safari', project: 'a' })], timers: [] }).leftOut.idle).toBe(60);
    expect(attributeDay({ ...base, rules: [rule({ pattern: 'Safari', project: 'a', countsWhileIdle: true })], timers: [] }).projects[0]!.seconds).toBe(60);
    expect(attributeDay({ ...base, rules: [], timers: [{ sessionId: 's', taskId: 't', project: 'a', segments: [{ start: 0, end: 60 }] }] }).projects[0]!.timer).toBe(60);
  });

  test('rules for unknown projects and outside their dates are ignored', () => {
    const projects = [{ tag: 'a', color: '#000', archivedOn: null }];
    const day = (rules: ProjectRule[]) => attributeDay({ date: '2026-11-02', dayStart: 0, dayEnd: 86400, projects, rules, periods: [], timers: [], spans: [span] }).projects;
    expect(day([rule({ pattern: 'Safari', project: 'gone' })])).toEqual([]);
    expect(day([rule({ pattern: 'Safari', project: 'a', to: '2026-11-01' })])).toEqual([]);
    expect(day([rule({ pattern: 'Safari', project: 'a', from: '2026-11-03' })])).toEqual([]);
    expect(day([rule({ pattern: 'Safari', project: 'A', from: '2026-11-02', to: '2026-11-02' })])).toEqual([{ project: 'a', seconds: 60, manual: 0, timer: 0, rule: 60 }]);
  });
});

describe('seeded parity cases', () => {
  const file = resolve(import.meta.dir, '../../app/BtdKit/Tests/BtdKitTests/Fixtures/projects-random.json');
  test('the fixture the Swift port reads is current', async () => {
    // Fails after an engine change until `bun scripts/generate-project-fixtures.ts` is run.
    expect((await Bun.file(file).json()).cases).toEqual(randomCases());
  });
  test('every case counts each second once and stays inside the day', () => {
    for (const { input, expected } of randomCases()) {
      for (let i = 0; i < expected.pieces.length; i++) {
        const piece = expected.pieces[i]!;
        expect(piece.end).toBeGreaterThan(piece.start);
        expect(piece.start).toBeGreaterThanOrEqual(input.dayStart);
        expect(piece.end).toBeLessThanOrEqual(input.dayEnd);
        if (i) expect(piece.start).toBeGreaterThanOrEqual(expected.pieces[i - 1]!.end);
        if (piece.project) expect(input.projects.some((p) => p.tag === piece.project)).toBe(true);
      }
      const counted = expected.pieces.filter((p) => p.counted).reduce((sum, p) => sum + p.end - p.start, 0);
      expect(counted).toBe(expected.total);
      const inProjects = expected.projects.reduce((sum, p) => sum + p.seconds, 0);
      for (const p of expected.projects) expect(p.manual + p.timer + p.rule).toBe(p.seconds);
      const unassigned = expected.unassigned.reduce((sum, u) => sum + u.seconds, 0);
      const timerNoProject = expected.pieces.filter((p) => p.counted && !p.project && p.category === null).reduce((sum, p) => sum + p.end - p.start, 0);
      expect(inProjects + unassigned + timerNoProject).toBe(expected.total);
    }
  });
});

describe('rule matching', () => {
  test('sites match a host suffix, or a host and path prefix', () => {
    const page = { ...span, domain: 'webwork.jhu.edu', page: 'webwork.jhu.edu/calc3/hw' };
    expect(ruleMatches({ kind: 'site', pattern: 'jhu.edu' }, page)).toBe(true);
    expect(ruleMatches({ kind: 'site', pattern: 'hu.edu' }, page)).toBe(false);
    expect(ruleMatches({ kind: 'site', pattern: 'https://www.webwork.jhu.edu/calc3' }, page)).toBe(true);
    expect(ruleMatches({ kind: 'site', pattern: 'webwork.jhu.edu/calc2' }, page)).toBe(false);
    // A path rule needs the recorded path; a host alone is not enough.
    expect(ruleMatches({ kind: 'site', pattern: 'webwork.jhu.edu/calc3' }, { ...span, domain: 'webwork.jhu.edu' })).toBe(false);
  });

  test('repos match the editor remote or the page, files match a path prefix', () => {
    expect(ruleMatches({ kind: 'repo', pattern: 'github.com/jhu-ip/' }, { ...span, repo: 'git@x:ignored' })).toBe(false);
    expect(ruleMatches({ kind: 'repo', pattern: 'github.com/jhu-ip/' }, { ...span, repo: 'https://github.com/JHU-IP/hw3' })).toBe(true);
    expect(ruleMatches({ kind: 'repo', pattern: 'github.com/jhu-ip/' }, { ...span, page: 'github.com/jhu-ip/hw3/issues' })).toBe(true);
    expect(ruleMatches({ kind: 'path', pattern: '/Users/me/Vault/Calc III/' }, { ...span, path: '/Users/me/Vault/calc iii/Lecture 4.md' })).toBe(true);
    expect(ruleMatches({ kind: 'path', pattern: '/Users/me/Vault/Calc III/' }, { ...span, path: '/Users/me/Vault/FYS/Seminar.md' })).toBe(false);
  });

  test('apps match a bundle id or a name; titles match a substring', () => {
    expect(ruleMatches({ kind: 'app', pattern: 'COM.APPLE.SAFARI' }, span)).toBe(true);
    expect(ruleMatches({ kind: 'app', pattern: 'safari' }, span)).toBe(true);
    expect(ruleMatches({ kind: 'app', pattern: 'Saf' }, span)).toBe(false);
    expect(ruleMatches({ kind: 'title', pattern: 'set 7' }, { ...span, title: 'Problem Set 7.pdf' })).toBe(true);
    expect(ruleMatches({ kind: 'title', pattern: '  ' }, { ...span, title: 'anything' })).toBe(false);
  });

  test('the most specific rule wins, then the newest', () => {
    const page = { ...span, title: 'hw', domain: 'github.com', page: 'github.com/jhu-ip/hw3' };
    const rules = [rule({ id: 'app', pattern: 'Safari' }), rule({ id: 'title', kind: 'title', pattern: 'hw' }), rule({ id: 'host', kind: 'site', pattern: 'github.com' }),
      rule({ id: 'path', kind: 'site', pattern: 'github.com/jhu-ip' })];
    expect(bestRule(page, rules, '2026-11-02')?.id).toBe('path');
    expect(bestRule(page, [...rules, rule({ id: 'repo', kind: 'repo', pattern: 'github.com/jhu-ip/' })], '2026-11-02')?.id).toBe('repo');
    const older = rule({ id: 'older', pattern: 'Safari', createdAt: '2026-01-01T00:00:00.000Z' }), newer = rule({ id: 'newer', pattern: 'Safari', createdAt: '2026-02-01T00:00:00.000Z' });
    expect(bestRule(span, [newer, older], '2026-11-02')?.id).toBe('newer');
  });

  test('normalizes locations without keeping queries', () => {
    expect(normalizeLocation(' HTTPS://www.GitHub.com/Org/Repo?tab=1#x ')).toBe('github.com/org/repo');
  });
});

describe('proposals and suggestions', () => {
  test('match the shared proposal cases the Swift port reads', async () => {
    const fixture = await Bun.file(resolve(import.meta.dir, '../../app/BtdKit/Tests/BtdKitTests/Fixtures/project-proposals.json')).json() as
      { stems: [string, string | null][]; cases: { span: any; kind: RuleKind; pattern: string }[] };
    for (const [name, stem] of fixture.stems) expect(titleStem(name)).toBe(stem);
    for (const item of fixture.cases) expect(proposedRule(item.span)).toEqual({ kind: item.kind, pattern: item.pattern });
  });

  test('suggest only after three separate hand assignments not already covered', () => {
    const projects = [{ tag: 'calc', color: '#000', archivedOn: null }, { tag: 'old', color: '#000', archivedOn: '2026-10-01' }];
    const pdf = (start: number, n: number) => ({ start, end: start + 600, bundleId: 'com.updf', appName: 'UPDF', title: `Problem Set ${n}.pdf`, path: `/Users/synthetic/Downloads/Problem Set ${n}.pdf` });
    const days = [{ date: '2026-11-01', spans: [pdf(0, 1), pdf(1000, 2)] }, { date: '2026-11-02', spans: [pdf(100000, 3), { ...pdf(200000, 4), idle: true }] }];
    const period = (id: string, start: number, project: string | null = 'calc') => ({ id, start, end: start + 600, project, createdAt: '2026-11-02T00:00:00.000Z' });
    const base = { days, projects, rules: [], dismissed: [], today: '2026-11-03' };
    expect(suggestRules({ ...base, periods: [period('a', 0), period('b', 1000)] })).toEqual([]);
    const three = [period('a', 0), period('b', 1000), period('c', 100000)];
    expect(suggestRules({ ...base, periods: three })).toEqual([{ kind: 'title', pattern: 'Problem Set', project: 'calc', periods: 3, seconds: 1800, from: '2026-11-01' }]);
    // Idle time, cleared periods and archived projects never count; neither does one long period.
    expect(suggestRules({ ...base, periods: [period('a', 0), period('b', 1000), period('d', 200000)] })).toEqual([]);
    expect(suggestRules({ ...base, periods: [period('a', 0, 'old'), period('b', 1000, 'old'), period('c', 100000, 'old')] })).toEqual([]);
    expect(suggestRules({ ...base, periods: [{ ...period('a', 0), end: 200000 }] })).toEqual([]);
    expect(suggestRules({ ...base, periods: three, dismissed: ['title|problem set|calc'] })).toEqual([]);
    const rule = { id: 'r', kind: 'title' as const, pattern: 'problem', project: 'calc', from: '2026-01-01', to: null, countsWhileIdle: false, createdAt: '2026-01-01T00:00:00.000Z' };
    expect(suggestRules({ ...base, periods: three, rules: [rule] })).toEqual([]);
  });
});

describe('ranges and work items', () => {
  test('range totals add day totals', () => {
    const { pieces: _p, ...day } = fixture.expected;
    const week = mergeAttributionTotals([day, day]);
    expect(week.total).toBe(44000);
    expect(week.projects[0]).toEqual({ project: 'calc', seconds: 12600, manual: 3600, timer: 0, rule: 9000 });
    expect(week.unassigned.find((u) => u.category === 'leisure')?.seconds).toBe(3600);
    expect(week.leftOut).toEqual({ leisure: 3600, idle: 3600 });
  });

  test('a timer with no work item counts for its project and for no item', () => {
    const base = { date: '2026-10-27', dayStart: 0, dayEnd: 86400, spans: [], projects: [{ tag: 'calc', color: '#000', archivedOn: null }], rules: [], periods: [] };
    const plain = attributeDay({ ...base, timers: [{ sessionId: 's1', taskId: null, project: 'Calc', segments: [{ start: 3600, end: 7200 }] }] });
    expect(plain.projects).toEqual([{ project: 'calc', seconds: 3600, manual: 0, timer: 3600, rule: 0 }]);
    expect(plain.tasks).toEqual([]);
    const named = attributeDay({ ...base, timers: [{ sessionId: 's1', taskId: 'item-1', project: 'calc', segments: [{ start: 3600, end: 7200 }] }] });
    expect(named.tasks).toEqual([{ taskId: 'item-1', project: 'calc', seconds: 3600 }]);
    // A session from before Plane whose task had no project still counts as time, unassigned to any project.
    const loose = attributeDay({ ...base, timers: [{ sessionId: 's2', taskId: null, project: null, segments: [{ start: 0, end: 600 }] }] });
    expect(loose.projects).toEqual([]); expect(loose.total).toBe(600);
  });
});
