import { attributeDay, type AttributionInput, type DayAttribution, type ProjectRule, type RuleKind } from './projects';
import type { ScreenTimeSpan } from './screenTime';

/**
 * Seeded random attribution cases shared with the Swift port, so both engines are
 * checked far beyond the hand-written fixture: overlapping devices, ties, empty and
 * reversed rule ranges, idle stretches, unknown and archived projects, cleared
 * periods and timers. Synthetic values only. Regenerate with
 * `bun scripts/generate-project-fixtures.ts` after an intended engine change.
 */
export const RANDOM_SEED = 20261103;
export const RANDOM_CASES = 80;

function generator(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (low: number, high: number) => low + Math.floor(next() * (high - low + 1));
  const pick = <T>(values: readonly T[]): T => values[int(0, values.length - 1)]!;
  const chance = (p: number) => next() < p;
  return { int, pick, chance };
}

// Apps and sites both classifiers know, so categories agree.
const APPS = [
  { bundleId: 'com.apple.dt.Xcode', appName: 'Xcode', titles: ['Synthetic.swift', 'Problem set 4.swift'] },
  { bundleId: 'com.apple.Safari', appName: 'Safari', titles: ['WeBWorK', 'hw3 · Pull requests', 'video', 'Problem Set 7'], domains: ['webwork.jhu.edu', 'github.com', 'youtube.com', 'youtube.com', 'developer.apple.com'] },
  { bundleId: 'md.obsidian', appName: 'Obsidian', titles: ['Lecture 4', 'Seminar notes'], paths: ['/Users/synthetic/Vault/Calc III/Lecture 4.md', '/Users/synthetic/Vault/FYS/Seminar notes.md'] },
  { bundleId: 'com.apple.mail', appName: 'Mail', titles: ['Inbox'] },
  { bundleId: 'com.apple.Preview', appName: 'Preview', titles: ['Problem Set 7.pdf', 'Reading.pdf'], paths: ['/Users/synthetic/Downloads/Problem Set 7.pdf'] },
  { bundleId: 'com.apple.Terminal', appName: 'Terminal', titles: ['tests'], repos: ['github.com/jhu-ip/hw3', 'github.com/synthetic/btd'] },
] as const;
const PAGES: Record<string, string[]> = {
  'webwork.jhu.edu': ['webwork.jhu.edu/calc3/hw', 'webwork.jhu.edu/calc2/hw'],
  'github.com': ['github.com/jhu-ip/hw3', 'github.com/other/thing'],
};
const TAGS = ['calc', 'fys', 'ip', 'old'];
const PATTERNS: Record<RuleKind, string[]> = {
  app: ['com.apple.dt.Xcode', 'Safari', 'obsidian', 'Mail', 'Missing'],
  title: ['problem set', 'hw3', 'lecture', 'zzz'],
  site: ['webwork.jhu.edu', 'jhu.edu', 'github.com', 'https://www.github.com/jhu-ip/', 'webwork.jhu.edu/calc3', 'youtube.com'],
  repo: ['github.com/jhu-ip/', 'GitHub.com/synthetic', 'gitlab.com/'],
  path: ['/Users/synthetic/Vault/Calc III/', '/users/synthetic/vault/', '/Users/synthetic/Downloads/'],
};
const DATES = ['2026-10-01', '2026-11-01', '2026-11-02', '2026-11-03'];
const STAMPS = ['2026-09-01T00:00:00.000Z', '2026-10-01T00:00:00.000Z', '2026-10-01T00:00:00.000Z'];

export function randomCase(seed: number): AttributionInput {
  const { int, pick, chance } = generator(seed);
  const date = '2026-11-02', dayStart = 0, dayEnd = 86400;
  const spans: ScreenTimeSpan[] = [];
  for (let device = 0; device < int(1, 2); device++) {
    let cursor = int(-600, 3000);
    for (let i = 0; i < int(2, 9); i++) {
      cursor += int(0, 1) * int(60, 900);
      const length = int(60, 2400), app = pick(APPS);
      const span: ScreenTimeSpan = { start: cursor, end: cursor + length, bundleId: app.bundleId, appName: app.appName, title: chance(0.85) ? pick(app.titles) : null };
      if ('domains' in app && chance(0.9)) {
        span.domain = pick(app.domains);
        const pages = PAGES[span.domain];
        if (pages && chance(0.7)) span.page = pick(pages);
      }
      if ('paths' in app && chance(0.7)) span.path = pick(app.paths);
      if ('repos' in app && chance(0.7)) span.repo = pick(app.repos);
      if (chance(0.15)) span.idle = true;
      spans.push(span);
      cursor += length;
    }
  }
  const projects = TAGS.slice(0, int(2, 4)).map((tag, i) => ({ tag, color: '#4F6BED', archivedOn: chance(0.15) ? pick(DATES) : null }));
  const rules: ProjectRule[] = [];
  for (let i = 0; i < int(2, 10); i++) {
    const kind = pick(['app', 'title', 'site', 'repo', 'path'] as const);
    const from = pick(DATES);
    rules.push({ id: 'r' + int(0, 5) + i, kind, pattern: pick(PATTERNS[kind]), project: chance(0.1) ? 'gone' : chance(0.3) ? pick(TAGS).toUpperCase() : pick(TAGS.slice(0, 2)),
      from, to: chance(0.3) ? pick(DATES) : null, countsWhileIdle: chance(0.3), createdAt: pick(STAMPS) });
  }
  const last = spans.reduce((m, s) => Math.max(m, s.end), 4000);
  const periods = Array.from({ length: int(0, 3) }, (_, i) => {
    const start = int(0, last), end = start + int(60, 3600);
    return { id: 'p' + (i % 2), start, end, project: chance(0.25) ? null : chance(0.1) ? 'gone' : pick(TAGS), createdAt: pick(STAMPS) };
  });
  const timers = Array.from({ length: int(0, 2) }, (_, i) => {
    const start = int(0, last);
    return { sessionId: 's' + i, taskId: 't' + i, project: chance(0.2) ? null : pick(TAGS),
      segments: [{ start, end: start + int(120, 3600) }, ...(chance(0.4) ? [{ start: start + 4000, end: start + 4000 + int(60, 1200) }] : [])] };
  });
  return { date, dayStart, dayEnd, spans, projects, rules, periods, timers };
}

export function randomCases(): { input: AttributionInput; expected: DayAttribution }[] {
  return Array.from({ length: RANDOM_CASES }, (_, i) => {
    const input = randomCase(RANDOM_SEED + i);
    return { input, expected: attributeDay(input) };
  });
}
