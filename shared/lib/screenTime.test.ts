// Ported from bkemo, derived from Blinko under GPLv3. See docs/REFERENCE.md.
import { describe, expect, test } from 'bun:test';
import {
  SCREEN_TIME_CATEGORIES, categorizeSpan, cleanWindowTitle, dayInsights, domainCategory, focusSessions, formatScreenDuration,
  mergeScreenTimeSummaries, rangeInsights, screenTimeBlocks, summarizeScreenTimeDay, totalsUntil, type ScreenTimeSpan,
} from './screenTime';

// Local midnight of 2026-10-12 in the test's time zone.
const midnight = new Date(2026, 9, 12).getTime() / 1000;
const at = (h: number, m = 0) => midnight + h * 3600 + m * 60;
const span = (from: number, to: number, bundleId: string, appName: string, extra: Partial<ScreenTimeSpan> = {}): ScreenTimeSpan =>
  ({ start: from, end: to, bundleId, appName, ...extra });

describe('screen time classification', () => {
  test('recognizes Readest, ThinkRail and btd by verified bundle identifiers', () => {
    for (const [bundleId, category] of [
      ['com.bilingify.readest', 'research'], ['ai.thinkrail.app', 'code'],
      ['btd.gbwang.me', 'communication'], ['me.gbwang.btd.local', 'communication'],
      ['me.gbwang.btd.preview', 'communication'], ['me.gbwang.btd.ios', 'communication'],
    ] as const) expect(categorizeSpan({ bundleId, appName: 'Synthetic fixture' })).toBe(category);
  });

  test('utilities are distinct from unknown apps and remain neutral', () => {
    for (const bundleId of ['com.apple.finder', 'com.apple.systempreferences', 'com.apple.ActivityMonitor',
      'com.1password.1password', 'com.raycast.macos', 'com.apple.DiskUtility', 'com.apple.calculator']) {
      expect(categorizeSpan({ bundleId, appName: 'Synthetic utility' })).toBe('utilities');
    }
    expect(categorizeSpan({ bundleId: 'com.example.unknown', appName: 'Unknown fixture' })).toBe('other');
    expect(SCREEN_TIME_CATEGORIES.find((category) => category.id === 'utilities')).toEqual({ id: 'utilities', label: 'Utilities', kind: 'neutral' });
    const summary = summarizeScreenTimeDay([span(at(9), at(10), 'com.apple.finder', 'Finder')], midnight);
    expect(summary.categories.utilities).toBe(3600);
    expect(summary.hourly[9].utilities).toBe(3600);
    expect(summary.apps[0].category).toBe('utilities');
    expect(summary.focus.seconds).toBe(0);
    expect(focusSessions([span(at(9), at(10), 'com.apple.finder', 'Finder')])).toEqual([]);
  });

  test('apps by bundle ID, vendor prefix, then name', () => {
    expect(categorizeSpan({ bundleId: 'com.apple.dt.Xcode', appName: 'Xcode' })).toBe('code');
    expect(categorizeSpan({ bundleId: 'com.jetbrains.intellij', appName: 'IntelliJ IDEA' })).toBe('code');
    expect(categorizeSpan({ bundleId: 'com.example.unknown', appName: 'Mystery Notes' })).toBe('writing');
    expect(categorizeSpan({ bundleId: 'com.example.unknown', appName: 'Thing' })).toBe('other');
  });

  test('a browser takes its website’s category, matching subdomains', () => {
    expect(categorizeSpan({ bundleId: 'com.apple.Safari', appName: 'Safari', domain: 'gist.github.com' })).toBe('code');
    expect(categorizeSpan({ bundleId: 'com.google.Chrome', appName: 'Chrome', domain: 'www.youtube.com' })).toBe('leisure');
    expect(categorizeSpan({ bundleId: 'com.google.Chrome', appName: 'Chrome', domain: 'example.org' })).toBe('browsing');
    expect(categorizeSpan({ bundleId: 'com.google.Chrome', appName: 'Chrome' })).toBe('browsing');
    expect(domainCategory('docs.example.dev')).toBe('research');
    for (const host of ['canvas.jhu.edu', 'jhu.instructure.com', 'gbwang.me', 'blog.gbwang.me', 'file.localhost', 'claude.ai']) {
      expect(categorizeSpan({ bundleId: 'com.google.Chrome', appName: 'Chrome', domain: host })).toBe('research');
    }
    expect(categorizeSpan({ bundleId: 'com.google.Chrome', appName: 'Chrome', domain: 'docs.google.com' })).toBe('writing');
    expect(categorizeSpan({ bundleId: 'app.zen-browser.zen', appName: 'Zen', domain: 'youtube.com' })).toBe('leisure');
    // A site never recategorises a non-browser app.
    expect(categorizeSpan({ bundleId: 'com.apple.dt.Xcode', appName: 'Xcode', domain: 'youtube.com' })).toBe('code');
  });

  test('apps from real use are recognised', () => {
    expect(categorizeSpan({ bundleId: 'com.bilibili.bilibiliPC', appName: '哔哩哔哩' })).toBe('leisure');
    expect(categorizeSpan({ bundleId: 'com.vscodium', appName: 'VSCodium' })).toBe('code');
    expect(categorizeSpan({ bundleId: 'com.superace.updf.mac', appName: 'UPDF' })).toBe('research');
    expect(categorizeSpan({ bundleId: 'com.example.pdfreader', appName: 'Thing' })).toBe('research');
    expect(categorizeSpan({ bundleId: 'com.kurogame.wutheringwaves.global', appName: 'Wuthering Waves' })).toBe('leisure');
    expect(categorizeSpan({ bundleId: '85C27NK92C.com.flexibits.fantastical2.mac.helper', appName: 'Fantastical Helper' })).toBe('communication');
  });

  test('browser time with no recorded site falls back to the page title', () => {
    const zen = (title: string) => categorizeSpan({ bundleId: 'app.zen-browser.zen', appName: 'Zen', title });
    expect(zen('Why cats knock things over - YouTube — Zen Browser')).toBe('leisure');
    expect(zen('Quiz: Open-Book Quiz 5 — Zen Browser')).toBe('research');
    expect(zen('hax429/bkemo · GitHub')).toBe('code');
    expect(zen('Google Gemini')).toBe('research');
    // Zen is kept for work, so an unknown page there is focus; Chrome's is not.
    expect(zen('Some page')).toBe('research');
    expect(categorizeSpan({ bundleId: 'com.google.Chrome', appName: 'Chrome', title: 'Some page' })).toBe('browsing');
    // Ardia and Crest are work browsers too.
    expect(categorizeSpan({ bundleId: 'com.ardia.browser', appName: 'Ardia', title: 'Some page' })).toBe('research');
    expect(categorizeSpan({ bundleId: 'com.pauldavis.crest', appName: 'Crest', title: 'Some page' })).toBe('research');
    expect(categorizeSpan({ bundleId: 'com.pauldavis.crest', appName: 'Crest', domain: 'youtube.com' })).toBe('leisure');
    expect(zen('notes.html')).toBe('research');
    // A recorded site wins over the title.
    expect(categorizeSpan({ bundleId: 'app.zen-browser.zen', appName: 'Zen', title: 'YouTube', domain: 'github.com' })).toBe('code');
  });

  test('the lock screen is not screen time', () => {
    const s = summarizeScreenTimeDay([
      span(at(1), at(2), 'com.apple.loginwindow', 'loginwindow'),
      span(at(3), at(4), 'com.apple.dt.Xcode', 'Xcode'),
    ], midnight);
    expect(s.total).toBe(3600);
    expect(s.apps.map((a) => a.label)).toEqual(['Xcode']);
  });

  test('window titles lose the trailing app name', () => {
    expect(cleanWindowTitle('Quarterly report — Pages', 'Pages')).toBe('Quarterly report');
    expect(cleanWindowTitle('main.swift - bkemo', 'Xcode')).toBe('main.swift - bkemo');
    expect(cleanWindowTitle('', 'Xcode')).toBeNull();
  });
});

describe('a day summary', () => {
  const spans = [
    span(at(9), at(9, 50), 'com.apple.dt.Xcode', 'Xcode'),
    span(at(9, 50), at(9, 51), 'com.tinyspeck.slackmacgap', 'Slack'), // short detour
    span(at(9, 51), at(10, 30), 'com.apple.Terminal', 'Terminal'),
    span(at(10, 30), at(11, 0), 'com.apple.Safari', 'Safari', { domain: 'youtube.com', title: 'A video' }),
    span(at(23, 30), at(23, 50), 'com.apple.Safari', 'Safari', { domain: 'reddit.com' }),
  ];
  const summary = summarizeScreenTimeDay(spans, midnight);

  test('totals, categories, hours and late night', () => {
    expect(summary.total).toBe(140 * 60);
    expect(summary.categories.code).toBe(89 * 60);
    expect(summary.categories.leisure).toBe(50 * 60);
    expect(summary.hourly[9]!.code).toBe(59 * 60);
    expect(summary.hourly[10]!.code).toBe(30 * 60);
    expect(summary.hourly[23]!.leisure).toBe(20 * 60);
    expect(summary.lateNight).toBe(20 * 60);
    expect(summary.first).toBe(at(9));
    expect(summary.last).toBe(at(23, 50));
    expect(summary.apps[0]!.label).toBe('Xcode');
    expect(summary.domains.map((d) => d.key)).toEqual(['youtube.com', 'reddit.com']);
    expect(summary.switches).toBe(3);
  });

  test('a short detour does not break a focus session, a long one does', () => {
    expect(summary.focus.sessions).toBe(1);
    expect(summary.focus.longest).toMatchObject({ start: at(9), end: at(10, 30), seconds: 90 * 60, apps: ['Xcode', 'Terminal'] });
    expect(summary.focus.deepSessions).toBe(1);
    const broken = focusSessions([
      span(at(9), at(9, 20), 'com.apple.dt.Xcode', 'Xcode'),
      span(at(9, 20), at(9, 30), 'com.tinyspeck.slackmacgap', 'Slack'),
      span(at(9, 30), at(9, 50), 'com.apple.dt.Xcode', 'Xcode'),
    ]);
    expect(broken.map((s) => s.seconds)).toEqual([20 * 60, 20 * 60]);
  });

  test('idle gaps end a session; tiny sessions are not counted', () => {
    const sessions = focusSessions([
      span(at(9), at(9, 15), 'com.apple.dt.Xcode', 'Xcode'),
      span(at(9, 30), at(9, 35), 'com.apple.dt.Xcode', 'Xcode'),
    ]);
    expect(sessions.map((s) => s.seconds)).toEqual([15 * 60]);
  });

  test('summaries from two Macs merge', () => {
    const other = summarizeScreenTimeDay([span(at(14), at(15), 'com.apple.dt.Xcode', 'Xcode')], midnight);
    const merged = mergeScreenTimeSummaries([summary, other]);
    expect(merged.total).toBe(summary.total + 3600);
    expect(merged.apps.find((a) => a.key === 'com.apple.dt.Xcode')!.seconds).toBe(50 * 60 + 3600);
    expect(merged.hourly[14]!.code).toBe(3600);
    expect(merged.first).toBe(at(9));
  });

  test('blocks cut at idle gaps and after an hour', () => {
    const blocks = screenTimeBlocks(spans);
    expect(blocks.map((b) => [b.start, b.end])).toEqual([[at(9), at(10, 30)], [at(10, 30), at(11)], [at(23, 30), at(23, 50)]]);
    expect(blocks[1]!.summary).toBe('Safari: A video');
  });
});

describe('insights', () => {
  const dayStart = (date: string) => new Date(`${date}T00:00:00`).getTime() / 1000;
  const dayOf = (date: string, hours: number, focusShare: number, extra: ScreenTimeSpan[] = []) => {
    const base = dayStart(date) + 9 * 3600;
    const focusEnd = base + hours * 3600 * focusShare;
    return {
      date,
      summary: summarizeScreenTimeDay([
        span(base, focusEnd, 'com.apple.dt.Xcode', 'Xcode'),
        span(focusEnd, base + hours * 3600, 'com.tinyspeck.slackmacgap', 'Slack'),
        ...extra,
      ], dayStart(date)),
    };
  };

  test('a day is compared with the days before it', () => {
    const history = ['2026-10-05', '2026-10-06', '2026-10-07', '2026-10-08'].map((d) => dayOf(d, 4, 0.3));
    const today = dayOf('2026-10-12', 6, 0.7);
    const insights = dayInsights(today, history, { dayStart, limit: 10 });
    const ids = insights.map((i) => i.id);
    expect(ids).toContain('focus-share');
    expect(ids).toContain('total-vs-average');
    expect(insights.find((i) => i.id === 'focus-share')!.tone).toBe('good');
    expect(insights.find((i) => i.id === 'total-vs-average')!.title).toBe('2h more than usual');
  });

  test('a day in progress is compared with other days at the same time', () => {
    const history = ['2026-10-05', '2026-10-06', '2026-10-07', '2026-10-08'].map((d) => dayOf(d, 4, 0.5));
    // 10:00, an hour after the usual 9:00 start: the usual day has 1h by now, not 4h.
    const today = dayOf('2026-10-12', 1, 0.5);
    const asOf = 10 * 3600;
    const ids = dayInsights(today, history, { dayStart, asOf, limit: 10 }).map((i) => i.id);
    expect(ids).not.toContain('total-vs-average');
    const full = dayInsights(today, history, { dayStart, limit: 10 });
    expect(full.find((i) => i.id === 'total-vs-average')!.title).toBe('3h less than usual');
    expect(totalsUntil(history[0]!.summary, 9.5 * 3600).total).toBe(1800);
  });

  test('without history only the day’s own facts appear', () => {
    const ids = dayInsights(dayOf('2026-10-12', 3, 0.8), [], { dayStart, limit: 10 }).map((i) => i.id);
    expect(ids).toContain('longest-focus');
    expect(ids).not.toContain('total-vs-average');
  });

  test('an empty day has nothing to say', () => {
    expect(dayInsights({ date: '2026-10-12', summary: summarizeScreenTimeDay([], 0) }, [], { dayStart })).toEqual([]);
  });

  test('a run of days is compared with the run before', () => {
    const before = ['2026-09-28', '2026-09-29', '2026-09-30'].map((d) => dayOf(d, 3, 0.3));
    const week = ['2026-10-05', '2026-10-06', '2026-10-07'].map((d) => dayOf(d, 5, 0.6));
    const ids = rangeInsights(week, before, { limit: 10 }).map((i) => i.id);
    expect(ids).toEqual(expect.arrayContaining(['range-trend', 'range-focus', 'best-focus-day', 'range-top-app']));
  });

  test('durations read naturally', () => {
    expect(formatScreenDuration(20)).toBe('<1m');
    expect(formatScreenDuration(45 * 60)).toBe('45m');
    expect(formatScreenDuration(3600)).toBe('1h');
    expect(formatScreenDuration(5 * 3600 + 12 * 60)).toBe('5h 12m');
  });
});
