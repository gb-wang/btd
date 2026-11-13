// Ported from bkemo, derived from Blinko under GPLv3. See docs/REFERENCE.md.
/**
 * Screen time: what the Mac tracker records, how a day is summarised, and the
 * insights drawn from those summaries.
 *
 * Pure and dependency-free (no zod), so the server runs `summarizeScreenTimeDay`
 * once when a day is uploaded and the web UI reuses the same rules for the
 * day view and the insight sentences.
 */

/** One uninterrupted stretch in one app and window. Times are Unix seconds. */
export type ScreenTimeSpan = {
  start: number;
  end: number;
  bundleId: string;
  appName: string;
  /** The focused window's title (needs Accessibility on the Mac). */
  title?: string | null;
  /** The focused window's document, when the app reports one. */
  path?: string | null;
  /** The page's host in a browser, e.g. `github.com`. */
  domain?: string | null;
  /** Page host and path without query or fragment, e.g. `github.com/jhu-ip/hw3`. Optional recorder signal. */
  page?: string | null;
  /**
   * The whole address of the page, with its query and fragment but never credentials
   * (`https://github.com/jhu-ip/hw3/issues?q=is:open`). Optional recorder signal.
   */
  url?: string | null;
  /** The focused control as Accessibility names it, e.g. `text field: Search`; never what it contains. Optional recorder signal. */
  element?: string | null;
  /** The git remote of the open file or folder, e.g. `github.com/jhu-ip/hw3`. Optional recorder signal. */
  repo?: string | null;
  /**
   * No keyboard or mouse input. Idle stretches are uploaded apart from `spans` and never
   * enter screen-time summaries; only project attribution reads them (docs/PROJECTS.md).
   */
  idle?: boolean;
};

export type ScreenTimeCategoryId =
  | 'code' | 'writing' | 'design' | 'research'
  | 'communication' | 'browsing' | 'other'
  | 'leisure' | 'utilities';

/** Focus categories count toward focus time; distractions toward the opposite. */
export type ScreenTimeCategoryKind = 'focus' | 'neutral' | 'distraction';

export type ScreenTimeCategory = { id: ScreenTimeCategoryId; label: string; kind: ScreenTimeCategoryKind };

/**
 * Categories in display (and stacking) order. Utilities are separate from
 * genuinely unknown apps; both are neutral. Preserve existing category order
 * when extending the native palette so historical colors keep their meaning.
 */
export const SCREEN_TIME_CATEGORIES: ScreenTimeCategory[] = [
  { id: 'code', label: 'Code', kind: 'focus' },
  { id: 'writing', label: 'Writing & docs', kind: 'focus' },
  { id: 'design', label: 'Design & media', kind: 'focus' },
  { id: 'research', label: 'Reading & research', kind: 'focus' },
  { id: 'communication', label: 'Communication & planning', kind: 'neutral' },
  { id: 'browsing', label: 'Browsing', kind: 'neutral' },
  { id: 'leisure', label: 'Social & entertainment', kind: 'distraction' },
  { id: 'utilities', label: 'Utilities', kind: 'neutral' },
  { id: 'other', label: 'Other', kind: 'neutral' },
];

const CATEGORY_BY_ID = new Map(SCREEN_TIME_CATEGORIES.map((c) => [c.id, c]));

export function screenTimeCategory(id: ScreenTimeCategoryId): ScreenTimeCategory {
  return CATEGORY_BY_ID.get(id) ?? CATEGORY_BY_ID.get('other')!;
}

// ───────────────────────── classification ─────────────────────────

const APPS: Record<string, ScreenTimeCategoryId> = {
  // code
  'com.apple.dt.Xcode': 'code', 'com.microsoft.VSCode': 'code', 'com.microsoft.VSCodeInsiders': 'code',
  'com.todesktop.230313mzl4w4u92': 'code', 'dev.zed.Zed': 'code', 'com.sublimetext.4': 'code',
  'com.apple.Terminal': 'code', 'com.googlecode.iterm2': 'code', 'com.mitchellh.ghostty': 'code',
  'dev.warp.Warp-Stable': 'code', 'net.kovidgoyal.kitty': 'code', 'io.alacritty': 'code',
  'com.github.GitHubClient': 'code', 'com.fournova.Tower3': 'code', 'com.docker.docker': 'code',
  'com.apple.iphonesimulator': 'code', 'com.apple.dt.instruments': 'code', 'com.postmanlabs.mac': 'code',
  'com.tinyapp.TablePlus': 'code', 'com.sequel-ace.sequel-ace': 'code', 'com.apple.ScriptEditor2': 'code',
  'com.panic.Nova': 'code', 'com.barebones.bbedit': 'code', 'com.anthropic.claude-code': 'code',
  'com.vscodium': 'code', 'com.openai.codex': 'code', 'com.tableplus.TablePlus': 'code',
  'ai.thinkrail.app': 'code',
  // writing & docs
  'md.obsidian': 'writing', 'notion.id': 'writing', 'com.apple.Notes': 'writing', 'com.apple.iWork.Pages': 'writing',
  'com.apple.iWork.Numbers': 'writing', 'com.apple.iWork.Keynote': 'writing', 'com.microsoft.Word': 'writing',
  'com.microsoft.Excel': 'writing', 'com.microsoft.Powerpoint': 'writing', 'net.shinyfrog.bear': 'writing',
  'com.ulyssesapp.mac': 'writing', 'pro.writer.mac': 'writing', 'com.lukilabs.lukiapp': 'writing',
  'com.apple.TextEdit': 'writing', 'me.hax429.bk': 'writing', 'me.hax429.bk.capture': 'writing',
  'com.typora.typora': 'writing', 'abnerworks.Typora': 'writing', 'com.agiletortoise.Drafts-OSX': 'writing',
  // design & media
  'com.figma.Desktop': 'design', 'com.bohemiancoding.sketch3': 'design', 'com.pixelmatorteam.pixelmator.x': 'design',
  'com.apple.FinalCut': 'design', 'com.apple.logic10': 'design', 'com.blackmagic-design.DaVinciResolve': 'design',
  'com.apple.garageband10': 'design', 'com.apple.iMovieApp': 'design', 'com.apple.Photos': 'design',
  'com.linearity.vd': 'design', 'com.apple.IconComposer': 'design',
  // reading & research
  'com.apple.Preview': 'research', 'com.readdle.PDFExpert-Mac': 'research', 'com.apple.iBooksX': 'research',
  'com.amazon.Kindle': 'research', 'org.zotero.zotero': 'research', 'com.openai.chat': 'research',
  'com.anthropic.claudefordesktop': 'research', 'com.apple.Dictionary': 'research', 'com.kapeli.dashdoc': 'research',
  'net.highlightsapp.Highlights': 'research', 'com.reederapp.5.macOS': 'research', 'com.superace.updf.mac': 'research',
  'io.readwise.read': 'research', 'com.ranchero.NetNewsWire-Evergreen': 'research', 'pro.simpread': 'research',
  'com.bilingify.readest': 'research',
  // communication
  'com.apple.mail': 'communication', 'com.apple.MobileSMS': 'communication', 'com.tinyspeck.slackmacgap': 'communication',
  'com.hnc.Discord': 'communication', 'us.zoom.xos': 'communication', 'com.microsoft.teams2': 'communication',
  'ru.keepcoder.Telegram': 'communication', 'net.whatsapp.WhatsApp': 'communication', 'com.tencent.xinWeChat': 'communication',
  'com.apple.FaceTime': 'communication', 'com.readdle.smartemail-Mac': 'communication', 'com.superhuman.electron': 'communication',
  'com.microsoft.Outlook': 'communication', 'org.whispersystems.signal-desktop': 'communication', 'com.tencent.qq': 'communication',
  'com.granola.app': 'communication',
  // planning
  'com.apple.iCal': 'communication', 'com.apple.reminders': 'communication', 'com.culturedcode.ThingsMac': 'communication',
  'com.flexibits.fantastical2.mac': 'communication', 'com.linear': 'communication', 'com.todoist.mac.Todoist': 'communication',
  'com.cron.electron': 'communication', 'com.omnigroup.OmniFocus3': 'communication', 'com.omnigroup.OmniFocus4': 'communication',
  'btd.gbwang.me': 'communication', 'me.gbwang.btd.local': 'communication',
  'me.gbwang.btd.preview': 'communication', 'me.gbwang.btd.ios': 'communication',
  // browsers (refined by domain)
  'com.apple.Safari': 'browsing', 'com.apple.SafariTechnologyPreview': 'browsing', 'com.google.Chrome': 'browsing',
  'com.google.Chrome.canary': 'browsing', 'company.thebrowser.Browser': 'browsing', 'org.mozilla.firefox': 'browsing',
  'com.microsoft.edgemac': 'browsing', 'com.brave.Browser': 'browsing', 'com.kagi.kagimacOS': 'browsing',
  'com.vivaldi.Vivaldi': 'browsing', 'app.zen-browser.zen': 'browsing', 'com.operasoftware.Opera': 'browsing',
  'company.thebrowser.dia': 'browsing', 'com.ardia.browser': 'browsing', 'com.pauldavis.crest': 'browsing',
  // utilities
  'com.apple.finder': 'utilities', 'com.apple.systempreferences': 'utilities', 'com.apple.ActivityMonitor': 'utilities',
  'com.1password.1password': 'utilities', 'com.agilebits.onepassword7': 'utilities', 'com.apple.AppStore': 'utilities',
  'com.raycast.macos': 'utilities', 'com.runningwithcrayons.Alfred': 'utilities', 'com.apple.Passwords': 'utilities',
  'com.apple.ScreenSharing': 'utilities', 'com.apple.archiveutility': 'utilities', 'com.apple.DiskUtility': 'utilities',
  'com.apple.Console': 'utilities', 'com.apple.calculator': 'utilities', 'com.apple.Maps': 'utilities',
  // social
  'maccatalyst.com.atebits.Tweetie2': 'leisure', 'com.atebits.Tweetie2': 'leisure', 'com.tapbots.Ivory': 'leisure',
  'com.burbn.instagram': 'leisure', 'com.reddit.Reddit': 'leisure', 'xyz.blueskyweb.app': 'leisure',
  // entertainment
  'com.apple.TV': 'leisure', 'com.apple.Music': 'leisure', 'com.spotify.client': 'leisure',
  'com.valvesoftware.steam': 'leisure', 'com.apple.podcasts': 'leisure', 'tv.plex.desktop': 'leisure',
  'com.colliderli.iina': 'leisure', 'org.videolan.vlc': 'leisure', 'com.netflix.Netflix': 'leisure',
  'com.apple.Arcade': 'leisure', 'com.apple.QuickTimePlayerX': 'leisure', 'com.bilibili.bilibiliPC': 'leisure',
  'com.tinycast.app': 'leisure',
};

/** Bundle-ID prefixes for vendors whose apps share a category. */
const APP_PREFIXES: [string, ScreenTimeCategoryId][] = [
  ['com.jetbrains.', 'code'],
  ['com.valvesoftware.', 'leisure'],
  ['com.kurogame.', 'leisure'],
  ['com.blobfishgames', 'leisure'],
  ['com.mihoyo.', 'leisure'],
  ['com.adobe.', 'design'],
  ['com.seriflabs.', 'design'],
  ['com.microsoft.VSCode', 'code'],
];

/** Hosts by suffix: `github.com` also matches `gist.github.com`. */
const DOMAINS: Record<string, ScreenTimeCategoryId> = {
  'github.com': 'code', 'gitlab.com': 'code', 'bitbucket.org': 'code', 'stackoverflow.com': 'code',
  'stackexchange.com': 'code', 'vercel.com': 'code', 'developer.apple.com': 'code', 'developer.mozilla.org': 'code',
  'npmjs.com': 'code', 'docs.rs': 'code', 'crates.io': 'code', 'pypi.org': 'code', 'localhost': 'code',
  '127.0.0.1': 'code', 'dash.cloudflare.com': 'code', 'console.cloud.google.com': 'code', 'codepen.io': 'code',
  'replit.com': 'code', 'huggingface.co': 'code', 'expo.dev': 'code', 'supabase.com': 'code',
  'docs.google.com': 'writing', 'notion.so': 'writing', 'notion.site': 'writing', 'bk.hax429.me': 'writing',
  'overleaf.com': 'writing', 'dropbox.com': 'writing', 'quip.com': 'writing', 'coda.io': 'writing',
  'figma.com': 'design', 'canva.com': 'design', 'dribbble.com': 'design', 'behance.net': 'design',
  'wikipedia.org': 'research', 'arxiv.org': 'research', 'scholar.google.com': 'research', 'chatgpt.com': 'research',
  'chat.openai.com': 'research', 'claude.ai': 'research', 'perplexity.ai': 'research', 'gemini.google.com': 'research',
  'kagi.com': 'research', 'jstor.org': 'research', 'coursera.org': 'research', 'khanacademy.org': 'research',
  'canvas.jhu.edu': 'research', 'jhu.instructure.com': 'research', 'gbwang.me': 'research',
  // Local HTML files (`file://`), which the Mac tracker records under this host.
  'file.localhost': 'research',
  'mail.google.com': 'communication', 'outlook.live.com': 'communication', 'outlook.office.com': 'communication',
  'slack.com': 'communication', 'discord.com': 'communication', 'web.whatsapp.com': 'communication',
  'messenger.com': 'communication', 'teams.microsoft.com': 'communication', 'meet.google.com': 'communication',
  'zoom.us': 'communication', 'web.telegram.org': 'communication', 'mail.proton.me': 'communication',
  'calendar.google.com': 'communication', 'linear.app': 'communication', 'trello.com': 'communication', 'asana.com': 'communication',
  'todoist.com': 'communication', 'clickup.com': 'communication', 'atlassian.net': 'communication', 'monday.com': 'communication',
  'twitter.com': 'leisure', 'x.com': 'leisure', 'reddit.com': 'leisure', 'instagram.com': 'leisure', 'facebook.com': 'leisure',
  'linkedin.com': 'leisure', 'threads.net': 'leisure', 'bsky.app': 'leisure', 'tiktok.com': 'leisure', 'weibo.com': 'leisure',
  'xiaohongshu.com': 'leisure', 'mastodon.social': 'leisure', 'news.ycombinator.com': 'leisure', 'zhihu.com': 'leisure',
  'douban.com': 'leisure', 'pinterest.com': 'leisure', 'tumblr.com': 'leisure', 'v2ex.com': 'leisure',
  'youtube.com': 'leisure', 'youtu.be': 'leisure', 'netflix.com': 'leisure', 'twitch.tv': 'leisure',
  'bilibili.com': 'leisure', 'disneyplus.com': 'leisure', 'hulu.com': 'leisure',
  'primevideo.com': 'leisure', 'open.spotify.com': 'leisure', 'music.apple.com': 'leisure',
  'iqiyi.com': 'leisure', 'store.steampowered.com': 'leisure', 'steamcommunity.com': 'leisure',
  'max.com': 'leisure', 'tv.apple.com': 'leisure', 'crunchyroll.com': 'leisure',
};

/** Words in an app's name, for apps the tables above don't know. */
const NAME_HINTS: [RegExp, ScreenTimeCategoryId][] = [
  [/\b(code|terminal|xcode|studio|git|shell|console|debug|sql|api)\b/i, 'code'],
  [/\b(notes?|writer|word|docs?|markdown|journal|pages)\b/i, 'writing'],
  [/\b(photo|design|draw|paint|sketch|video|audio|music studio|figma|render)\b/i, 'design'],
  [/(\b(reader|books?|kindle|dictionary|research)\b|pdf)/i, 'research'],
  [/\b(mail|chat|messages?|slack|meet|call)\b/i, 'communication'],
  [/\b(calendar|tasks?|todo|reminders?|planner)\b/i, 'communication'],
  [/\b(browser)\b/i, 'browsing'],
  [/\b(game|games|tv|movies?|player|stream)\b/i, 'leisure'],
];

export function domainCategory(domain: string | null | undefined): ScreenTimeCategoryId | null {
  if (!domain) return null;
  let host = domain.toLowerCase().replace(/^www\./, '');
  while (host) {
    const hit = DOMAINS[host];
    if (hit) return hit;
    const dot = host.indexOf('.');
    if (dot < 0) break;
    host = host.slice(dot + 1);
  }
  if (/^docs?\./.test(domain)) return 'research';
  return null;
}

/**
 * Site names browsers put in page titles, for browser time with no recorded
 * site (browsers without Apple Events, or history imported from older trackers).
 */
const TITLE_SITES: [RegExp, ScreenTimeCategoryId][] = [
  [/\b(youtube|bilibili|哔哩哔哩|netflix|twitch|reddit|instagram|tiktok|小红书|微博|disney\+|prime video)\b|(^|[\s|·—-])x$/i, 'leisure'],
  [/\b(github|gitlab|stack overflow|app store connect|vercel|cloudflare|localhost|mdn web docs|npm)\b/i, 'code'],
  [/\b(gemini|chatgpt|claude|perplexity|wikipedia|readwise|arxiv|google scholar|webwork|canvas|gradescope|piazza|quiz|assignments?|lecture|syllabus|coursera)\b|少数派|简悦|\.(pdf|html?)\b/i, 'research'],
  [/\b(gmail|outlook|slack|discord|calendar|teams|zoom|google meet|whatsapp|telegram)\b/i, 'communication'],
  [/\b(google docs|google sheets|google slides|notion|overleaf|blinko|bkemo)\b/i, 'writing'],
  [/\b(figma|canva|dribbble)\b/i, 'design'],
];

export function titleCategory(title: string | null | undefined): ScreenTimeCategoryId | null {
  if (!title) return null;
  return TITLE_SITES.find(([pattern]) => pattern.test(title))?.[1] ?? null;
}

/** Browsers kept for work: a page no rule knows counts as reading rather than browsing. */
const FOCUS_BROWSERS = new Set(['app.zen-browser.zen', 'com.ardia.browser', 'com.pauldavis.crest']);

/** A browser span takes its website's category (from its site, else its title); anything else its app's. */
export function categorizeSpan(span: Pick<ScreenTimeSpan, 'bundleId' | 'appName' | 'domain'> & { title?: string | null }): ScreenTimeCategoryId {
  const fromApp = categorizeApp(span.bundleId, span.appName);
  if (fromApp === 'browsing') {
    const fallback = FOCUS_BROWSERS.has(span.bundleId) ? 'research' : 'browsing';
    return domainCategory(span.domain) ?? (span.domain ? null : titleCategory(span.title)) ?? fallback;
  }
  return fromApp;
}

export function categorizeApp(bundleId: string, appName = ''): ScreenTimeCategoryId {
  const exact = APPS[bundleId];
  if (exact) return exact;
  const prefix = APP_PREFIXES.find(([p]) => bundleId.startsWith(p));
  if (prefix) return prefix[1];
  // Helpers named after their app (Fantastical Helper, Passwords Extension Helper (Zen)…).
  const helper = Object.entries(APPS).find(([id]) => bundleId.endsWith(`.${id}.helper`) || bundleId.includes(`${id}.helper`));
  if (helper) return helper[1];
  const hint = NAME_HINTS.find(([pattern]) => pattern.test(appName) || pattern.test(bundleId.split('.').pop() ?? ''));
  return hint ? hint[1] : 'other';
}

/** The lock screen and screen saver aren't time spent on the Mac. */
const IGNORED_APPS = new Set(['com.apple.loginwindow', 'com.apple.ScreenSaver.Engine', 'com.apple.screensaver']);

export function isIgnoredApp(bundleId: string): boolean {
  return IGNORED_APPS.has(bundleId);
}

/**
 * Bump when classification or summary rules change: the server recomputes
 * stored days whose summary is older, so past days follow the new rules.
 */
export const SUMMARY_VERSION = 6;

// ───────────────────────── a day's summary ─────────────────────────

export type ScreenTimeTotal = { key: string; label: string; bundleId: string; category: ScreenTimeCategoryId; seconds: number };

export type ScreenTimeFocusSession = { start: number; end: number; seconds: number; apps: string[] };

export type ScreenTimeDaySummary = {
  /** SUMMARY_VERSION when it was computed (absent before versioning). */
  version?: number;
  /** Active seconds. */
  total: number;
  spanCount: number;
  /** First and last recorded activity, Unix seconds. */
  first: number | null;
  last: number | null;
  /** Seconds per category. */
  categories: Partial<Record<ScreenTimeCategoryId, number>>;
  /** 24 local hours, seconds per category in each. */
  hourly: Partial<Record<ScreenTimeCategoryId, number>>[];
  /** Busiest apps, largest first. */
  apps: ScreenTimeTotal[];
  /** Busiest websites, largest first. */
  domains: ScreenTimeTotal[];
  focus: {
    /** Seconds in focus categories. */
    seconds: number;
    /** Stretches of mostly-focus work; see FOCUS_RULES. */
    sessions: number;
    /** Sessions of at least DEEP_WORK_SECONDS. */
    deepSessions: number;
    longest: ScreenTimeFocusSession | null;
  };
  /** Times the frontmost app changed while active. */
  switches: number;
  /** Seconds between 23:00 and 05:00. */
  lateNight: number;
};

export const SUMMARY_LIMITS = { apps: 24, domains: 20 };
/** Idle longer than this ends a focus session or block of activity. */
export const IDLE_GAP_SECONDS = 5 * 60;
/** A non-focus interruption shorter than this doesn't end a focus session. */
export const FOCUS_INTERRUPTION_SECONDS = 90;
/** Focus sessions shorter than this aren't counted. */
export const MIN_FOCUS_SESSION_SECONDS = 10 * 60;
export const DEEP_WORK_SECONDS = 25 * 60;

const duration = (s: ScreenTimeSpan) => Math.max(0, s.end - s.start);

function addTo<K extends string>(map: Partial<Record<K, number>>, key: K, seconds: number) {
  map[key] = (map[key] ?? 0) + seconds;
}

function topTotals(map: Map<string, ScreenTimeTotal>, limit: number): ScreenTimeTotal[] {
  return [...map.values()]
    .map((t) => ({ ...t, seconds: Math.round(t.seconds) }))
    .sort((a, b) => b.seconds - a.seconds || a.key.localeCompare(b.key))
    .slice(0, limit);
}

/**
 * Summarises one local day. `dayStart` is that day's local midnight (Unix
 * seconds) on the device that recorded it, so hours are the user's hours.
 */
export function summarizeScreenTimeDay(input: ScreenTimeSpan[], dayStart: number): ScreenTimeDaySummary {
  const spans = [...input].filter((s) => s.end > s.start && !isIgnoredApp(s.bundleId)).sort((a, b) => a.start - b.start);
  const categories: Partial<Record<ScreenTimeCategoryId, number>> = {};
  const hourly: Partial<Record<ScreenTimeCategoryId, number>>[] = Array.from({ length: 24 }, () => ({}));
  const apps = new Map<string, ScreenTimeTotal>();
  const domains = new Map<string, ScreenTimeTotal>();
  let total = 0;
  let lateNight = 0;
  let switches = 0;
  let previous: ScreenTimeSpan | null = null;

  for (const span of spans) {
    const seconds = duration(span);
    const category = categorizeSpan(span);
    total += seconds;
    addTo(categories, category, seconds);

    const app = apps.get(span.bundleId) ?? { key: span.bundleId, label: span.appName, bundleId: span.bundleId, category: categorizeApp(span.bundleId, span.appName), seconds: 0 };
    app.seconds += seconds;
    apps.set(span.bundleId, app);

    if (span.domain) {
      const host = span.domain.toLowerCase().replace(/^www\./, '');
      const site = domains.get(host) ?? { key: host, label: host, bundleId: span.bundleId, category, seconds: 0 };
      site.seconds += seconds;
      domains.set(host, site);
    }

    // Split across hour boundaries.
    let t = span.start;
    while (t < span.end) {
      const hour = Math.floor((t - dayStart) / 3600);
      const hourEnd = Math.min(span.end, dayStart + (hour + 1) * 3600);
      const slice = hourEnd - t;
      const index = Math.min(23, Math.max(0, hour));
      addTo(hourly[index], category, slice);
      if (index >= 23 || index < 5) lateNight += slice;
      t = hourEnd;
    }

    if (previous && previous.bundleId !== span.bundleId && span.start - previous.end < IDLE_GAP_SECONDS) switches += 1;
    previous = span;
  }

  const sessions = focusSessions(spans);
  return {
    version: SUMMARY_VERSION,
    total: Math.round(total),
    spanCount: spans.length,
    first: spans[0]?.start ?? null,
    last: spans.length ? spans.reduce((max, s) => Math.max(max, s.end), -Infinity) : null,
    categories: roundValues(categories),
    hourly: hourly.map(roundValues),
    apps: topTotals(apps, SUMMARY_LIMITS.apps),
    domains: topTotals(domains, SUMMARY_LIMITS.domains),
    focus: {
      seconds: Math.round(SCREEN_TIME_CATEGORIES.filter((c) => c.kind === 'focus').reduce((sum, c) => sum + (categories[c.id] ?? 0), 0)),
      sessions: sessions.length,
      deepSessions: sessions.filter((s) => s.seconds >= DEEP_WORK_SECONDS).length,
      longest: sessions.reduce<ScreenTimeFocusSession | null>((best, s) => (!best || s.seconds > best.seconds ? s : best), null),
    },
    switches,
    lateNight: Math.round(lateNight),
  };
}

function roundValues<T extends Partial<Record<string, number>>>(map: T): T {
  const out: Partial<Record<string, number>> = {};
  for (const [k, v] of Object.entries(map)) if (v && v >= 0.5) out[k] = Math.round(v);
  return out as T;
}

/**
 * Stretches of focus work: focus-category spans with idle gaps under
 * IDLE_GAP_SECONDS, tolerating short detours (a quick Slack reply) under
 * FOCUS_INTERRUPTION_SECONDS each. A session's length is wall-clock time.
 */
export function focusSessions(sorted: ScreenTimeSpan[]): ScreenTimeFocusSession[] {
  const out: ScreenTimeFocusSession[] = [];
  let current: { start: number; end: number; apps: Map<string, number> } | null = null;
  let lastActive = -Infinity;

  const close = () => {
    if (!current) return;
    const seconds = Math.round(current.end - current.start);
    if (seconds >= MIN_FOCUS_SESSION_SECONDS) {
      const apps = [...current.apps.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([name]) => name);
      out.push({ start: current.start, end: current.end, seconds, apps });
    }
    current = null;
  };

  for (const span of sorted) {
    const isFocus = screenTimeCategory(categorizeSpan(span)).kind === 'focus';
    const gap = span.start - lastActive;
    if (current && gap >= IDLE_GAP_SECONDS) close();
    if (isFocus) {
      if (!current) current = { start: span.start, end: span.end, apps: new Map() };
      current.end = Math.max(current.end, span.end);
      current.apps.set(span.appName, (current.apps.get(span.appName) ?? 0) + duration(span));
    } else if (current && duration(span) >= FOCUS_INTERRUPTION_SECONDS) {
      close();
    }
    lastActive = Math.max(lastActive, span.end);
  }
  close();
  return out;
}

export type ScreenTimeSittings = {
  /** Stretches at the Mac with no gap of IDLE_GAP_SECONDS or more. */
  count: number;
  average: number;
  longest: number;
  /** The longest gap between two sittings. */
  longestBreak: { start: number; end: number; seconds: number } | null;
};

/** How the day broke into sittings at the Mac, and the breaks between them. */
export function screenTimeSittings(input: ScreenTimeSpan[]): ScreenTimeSittings {
  const spans = input.filter((s) => s.end > s.start && !isIgnoredApp(s.bundleId)).sort((a, b) => a.start - b.start);
  const sittings: { start: number; end: number }[] = [];
  let longestBreak: ScreenTimeSittings['longestBreak'] = null;
  for (const span of spans) {
    const last = sittings[sittings.length - 1];
    if (last && span.start - last.end < IDLE_GAP_SECONDS) {
      last.end = Math.max(last.end, span.end);
      continue;
    }
    if (last) {
      const seconds = Math.round(span.start - last.end);
      if (!longestBreak || seconds > longestBreak.seconds) longestBreak = { start: last.end, end: span.start, seconds };
    }
    sittings.push({ start: span.start, end: span.end });
  }
  const lengths = sittings.map((s) => s.end - s.start);
  return {
    count: sittings.length,
    average: lengths.length ? Math.round(lengths.reduce((a, b) => a + b, 0) / lengths.length) : 0,
    longest: Math.round(Math.max(0, ...lengths)),
    longestBreak,
  };
}

/** Daily limit and focus goal, in minutes; null when off. */
export type ScreenTimeGoals = { dailyGoalMinutes: number | null; focusGoalMinutes: number | null };

/** How a run of finished days did against the goals. */
export function goalInsights(days: ScreenTimeDated[], goals: ScreenTimeGoals): ScreenTimeInsight[] {
  const active = days.filter((d) => d.summary.total >= MIN_DAY_SECONDS);
  if (!active.length) return [];
  const out: ScreenTimeInsight[] = [];
  const plural = (n: number) => `${n} day${n === 1 ? '' : 's'}`;
  if (goals.dailyGoalMinutes) {
    const limit = goals.dailyGoalMinutes * 60;
    const under = active.filter((d) => d.summary.total <= limit).length;
    const over = active.filter((d) => d.summary.total > limit);
    out.push({
      id: 'goal-limit', tone: under === active.length ? 'good' : under >= active.length / 2 ? 'neutral' : 'warn',
      title: `Within your ${formatScreenDuration(limit)} limit on ${under} of ${plural(active.length)}`,
      detail: over.length
        ? `Over by ${formatScreenDuration(mean(over.map((d) => d.summary.total - limit)))} on average when you went past it.`
        : 'Every day stayed under it.',
    });
  }
  if (goals.focusGoalMinutes) {
    const target = goals.focusGoalMinutes * 60;
    const met = active.filter((d) => d.summary.focus.seconds >= target).length;
    out.push({
      id: 'goal-focus', tone: met >= active.length / 2 ? 'good' : 'neutral',
      title: `Focus goal met on ${met} of ${plural(active.length)}`,
      detail: `${formatScreenDuration(target)} of code, writing, design or reading a day; you averaged ${formatScreenDuration(mean(active.map((d) => d.summary.focus.seconds)))}.`,
    });
  }
  return out;
}

/** Merges summaries of the same date from several Macs. */
export function mergeScreenTimeSummaries(parts: ScreenTimeDaySummary[]): ScreenTimeDaySummary {
  if (parts.length === 1) return parts[0]!;
  const categories: Partial<Record<ScreenTimeCategoryId, number>> = {};
  const hourly: Partial<Record<ScreenTimeCategoryId, number>>[] = Array.from({ length: 24 }, () => ({}));
  const apps = new Map<string, ScreenTimeTotal>();
  const domains = new Map<string, ScreenTimeTotal>();
  for (const part of parts) {
    for (const [k, v] of Object.entries(part.categories)) addTo(categories, k as ScreenTimeCategoryId, v ?? 0);
    part.hourly.forEach((hour, i) => { for (const [k, v] of Object.entries(hour)) addTo(hourly[i]!, k as ScreenTimeCategoryId, v ?? 0); });
    for (const [list, map] of [[part.apps, apps], [part.domains, domains]] as const) {
      for (const t of list) {
        const prev = map.get(t.key);
        map.set(t.key, prev ? { ...prev, seconds: prev.seconds + t.seconds } : { ...t });
      }
    }
  }
  const longest = parts.map((p) => p.focus.longest).filter(Boolean).sort((a, b) => b!.seconds - a!.seconds)[0] ?? null;
  const firsts = parts.map((p) => p.first).filter((v): v is number => v != null);
  const lasts = parts.map((p) => p.last).filter((v): v is number => v != null);
  return {
    version: Math.min(...parts.map((p) => p.version ?? 0)),
    total: parts.reduce((s, p) => s + p.total, 0),
    spanCount: parts.reduce((s, p) => s + p.spanCount, 0),
    first: firsts.length ? Math.min(...firsts) : null,
    last: lasts.length ? Math.max(...lasts) : null,
    categories,
    hourly,
    apps: topTotals(apps, SUMMARY_LIMITS.apps),
    domains: topTotals(domains, SUMMARY_LIMITS.domains),
    focus: {
      seconds: parts.reduce((s, p) => s + p.focus.seconds, 0),
      sessions: parts.reduce((s, p) => s + p.focus.sessions, 0),
      deepSessions: parts.reduce((s, p) => s + p.focus.deepSessions, 0),
      longest,
    },
    switches: parts.reduce((s, p) => s + p.switches, 0),
    lateNight: parts.reduce((s, p) => s + p.lateNight, 0),
  };
}

export function emptyScreenTimeSummary(): ScreenTimeDaySummary {
  return summarizeScreenTimeDay([], 0);
}

// ───────────────────────── a day's detail (timeline) ─────────────────────────

/** "Report — Pages" → "Report": drops the trailing app name many apps add. */
export function cleanWindowTitle(title: string | null | undefined, appName: string): string | null {
  if (!title) return null;
  let out = title.trim();
  for (const separator of [' — ', ' - ', ' – ']) {
    const at = out.lastIndexOf(separator);
    if (at < 0) continue;
    const tail = out.slice(at + separator.length).toLowerCase();
    const app = appName.toLowerCase();
    if (tail && (tail.includes(app) || app.includes(tail))) out = out.slice(0, at);
  }
  return out || null;
}

export type ScreenTimeBlock = {
  start: number;
  end: number;
  /** The app with the most time in the block. */
  bundleId: string;
  category: ScreenTimeCategoryId;
  /** "App: title, title; App: title", busiest first. */
  summary: string;
  activeSeconds: number;
  spans: ScreenTimeSpan[];
};

/** Blocks are cut at the first span boundary past this length. */
export const BLOCK_LENGTH_SECONDS = 60 * 60;

/** The day cut into blocks that each read as one line, like Timing. */
export function screenTimeBlocks(input: ScreenTimeSpan[]): ScreenTimeBlock[] {
  const spans = [...input].sort((a, b) => a.start - b.start);
  const groups: ScreenTimeSpan[][] = [];
  for (const span of spans) {
    const group = groups[groups.length - 1];
    const last = group?.[group.length - 1];
    if (group && last && span.start - last.end < IDLE_GAP_SECONDS && last.end - group[0]!.start < BLOCK_LENGTH_SECONDS) group.push(span);
    else groups.push([span]);
  }
  return groups.map((group) => {
    const apps = totalsBy(group, (s) => s.bundleId, (s) => s.appName);
    const summary = apps.slice(0, 3).map((app) => {
      const titles = totalsBy(group.filter((s) => s.bundleId === app.key), (s) => cleanWindowTitle(s.title, s.appName), (s) => cleanWindowTitle(s.title, s.appName) ?? '')
        .slice(0, 2).map((t) => t.label);
      return titles.length ? `${app.label}: ${titles.join(', ')}` : app.label;
    });
    const top = group.find((s) => s.bundleId === apps[0]?.key) ?? group[0]!;
    return {
      start: group[0]!.start,
      end: Math.max(...group.map((s) => s.end)),
      bundleId: top.bundleId,
      category: categorizeSpan(top),
      summary: summary.join('; '),
      activeSeconds: Math.round(group.reduce((sum, s) => sum + duration(s), 0)),
      spans: group,
    };
  });
}

/** Sums durations per key, largest first; spans whose key is null are left out. */
export function totalsBy(
  spans: ScreenTimeSpan[],
  key: (s: ScreenTimeSpan) => string | null | undefined,
  label: (s: ScreenTimeSpan) => string,
): ScreenTimeTotal[] {
  const map = new Map<string, ScreenTimeTotal>();
  for (const span of spans) {
    const k = key(span);
    if (!k) continue;
    const id = `${span.bundleId}\u001f${k}`;
    const t = map.get(id) ?? { key: k, label: label(span), bundleId: span.bundleId, category: categorizeSpan(span), seconds: 0 };
    t.seconds += duration(span);
    map.set(id, t);
  }
  return [...map.values()].sort((a, b) => b.seconds - a.seconds || a.key.localeCompare(b.key));
}

// ───────────────────────── insights ─────────────────────────

export type ScreenTimeInsightTone = 'good' | 'warn' | 'neutral';

export type ScreenTimeInsight = {
  id: string;
  tone: ScreenTimeInsightTone;
  /** A short headline, e.g. "1h 34m of unbroken focus". */
  title: string;
  /** One sentence of context. */
  detail: string;
};

export type ScreenTimeDated = { date: string; summary: ScreenTimeDaySummary };

/** Days with less than this recorded don't count toward averages. */
const MIN_DAY_SECONDS = 15 * 60;

export function formatScreenDuration(seconds: number): string {
  const minutes = Math.round(seconds / 60);
  if (minutes < 1) return '<1m';
  if (minutes < 60) return `${minutes}m`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${h}h ${m}m` : `${h}h`;
}

/** "9:40" from Unix seconds, in the viewer's time zone. */
export function formatClock(unix: number, timeZone?: string): string {
  return new Date(unix * 1000).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', timeZone });
}

function hourLabel(hour: number): string {
  const h = hour % 12 || 12;
  const suffix = hour < 12 ? 'am' : 'pm';
  return `${h} ${suffix}`;
}

const mean = (values: number[]) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0);

function distraction(s: ScreenTimeDaySummary): number {
  return s.categories.leisure ?? 0;
}

/**
 * A day's total and categories up to `secondsIntoDay` (from its hourly buckets,
 * the current hour pro rata) — so a day in progress is compared with other
 * days at the same time of day, not with their full totals.
 */
export function totalsUntil(s: ScreenTimeDaySummary, secondsIntoDay: number): { total: number; categories: Partial<Record<ScreenTimeCategoryId, number>> } {
  const categories: Partial<Record<ScreenTimeCategoryId, number>> = {};
  let total = 0;
  s.hourly.forEach((hour, i) => {
    const fraction = Math.min(1, Math.max(0, (secondsIntoDay - i * 3600) / 3600));
    if (!fraction) return;
    for (const [k, v] of Object.entries(hour)) {
      addTo(categories, k as ScreenTimeCategoryId, (v ?? 0) * fraction);
      total += (v ?? 0) * fraction;
    }
  });
  return { total, categories };
}

const focusOf = (categories: Partial<Record<ScreenTimeCategoryId, number>>) =>
  SCREEN_TIME_CATEGORIES.filter((c) => c.kind === 'focus').reduce((sum, c) => sum + (categories[c.id] ?? 0), 0);

/** Seconds after local midnight that the day started, from `first` and the day's midnight. */
function startOffset(day: ScreenTimeDated, dayStart: (date: string) => number): number | null {
  return day.summary.first == null ? null : day.summary.first - dayStart(day.date);
}

/**
 * Up to `limit` sentences about one day, compared against the days before it.
 * `history` should be the preceding days (any order); days with almost no
 * activity are ignored for averages. `dayStart` maps a date to its local
 * midnight so start times compare across days.
 */
export function dayInsights(
  day: ScreenTimeDated,
  history: ScreenTimeDated[],
  options: { dayStart: (date: string) => number; limit?: number; asOf?: number },
): ScreenTimeInsight[] {
  const s = day.summary;
  if (s.total < 60) return [];
  const past = history.filter((h) => h.date < day.date && h.summary.total >= MIN_DAY_SECONDS);
  const enough = past.length >= 3;
  // For a day still in progress (`asOf` seconds into it), past days count only up to the same time.
  const upTo = (h: ScreenTimeDated) => (options.asOf == null ? { total: h.summary.total, categories: h.summary.categories } : totalsUntil(h.summary, options.asOf));
  const usualLabel = options.asOf == null ? '' : ' by this time';
  const out: (ScreenTimeInsight & { weight: number })[] = [];

  const longest = s.focus.longest;
  if (longest && longest.seconds >= MIN_FOCUS_SESSION_SECONDS) {
    const usual = mean(past.map((h) => h.summary.focus.longest?.seconds ?? 0));
    const better = enough && longest.seconds > usual * 1.25 && usual > 0;
    out.push({
      id: 'longest-focus', tone: longest.seconds >= DEEP_WORK_SECONDS ? 'good' : 'neutral', weight: better ? 9 : 7,
      title: `${formatScreenDuration(longest.seconds)} of unbroken focus`,
      detail: `${longest.apps.join(', ')}, ${formatClock(longest.start)}–${formatClock(longest.end)}${better ? ` — longer than your usual ${formatScreenDuration(usual)}` : ''}.`,
    });
  }

  if (enough) {
    const avg = mean(past.map((h) => upTo(h).total));
    const delta = s.total - avg;
    if (Math.abs(delta) >= 20 * 60) {
      out.push({
        id: 'total-vs-average', tone: 'neutral', weight: 6,
        title: `${formatScreenDuration(Math.abs(delta))} ${delta > 0 ? 'more' : 'less'} than usual${usualLabel}`,
        detail: `${formatScreenDuration(s.total)} on your Mac against a ${past.length}-day average of ${formatScreenDuration(avg)}${usualLabel}.`,
      });
    }

    const share = s.total ? s.focus.seconds / s.total : 0;
    const usualShare = mean(past.map(upTo).filter((h) => h.total > 0).map((h) => focusOf(h.categories) / h.total));
    if (Math.abs(share - usualShare) >= 0.1) {
      out.push({
        id: 'focus-share', tone: share > usualShare ? 'good' : 'warn', weight: 8,
        title: `${Math.round(share * 100)}% focused`,
        detail: `${share > usualShare ? 'Up' : 'Down'} from your usual ${Math.round(usualShare * 100)}% — ${formatScreenDuration(s.focus.seconds)} in code, writing, design and reading.`,
      });
    }

    const lost = distraction(s);
    const usualLost = mean(past.map((h) => upTo(h).categories.leisure ?? 0));
    if (lost >= 15 * 60 && lost > usualLost * 1.5) {
      out.push({
        id: 'distraction-up', tone: 'warn', weight: 8,
        title: `${formatScreenDuration(lost)} on social & entertainment`,
        detail: `About ${(lost / Math.max(usualLost, 60)).toFixed(1)}× your usual ${formatScreenDuration(usualLost)}.`,
      });
    } else if (usualLost >= 15 * 60 && lost < usualLost * 0.5) {
      out.push({
        id: 'distraction-down', tone: 'good', weight: 7,
        title: `Only ${formatScreenDuration(lost)} on social & entertainment`,
        detail: `Less than half your usual ${formatScreenDuration(usualLost)}${usualLabel}.`,
      });
    }

    // An app well above its own average.
    const usualByApp = new Map<string, number>();
    for (const h of past) for (const a of h.summary.apps) usualByApp.set(a.key, (usualByApp.get(a.key) ?? 0) + a.seconds / past.length);
    const spike = s.apps
      .map((a) => ({ app: a, ratio: a.seconds / Math.max(usualByApp.get(a.key) ?? 0, 5 * 60) }))
      .filter(({ app, ratio }) => app.seconds >= 30 * 60 && ratio >= 2)
      .sort((a, b) => b.ratio - a.ratio)[0];
    if (spike) {
      out.push({
        id: `app-spike:${spike.app.key}`, tone: screenTimeCategory(spike.app.category).kind === 'distraction' ? 'warn' : 'neutral', weight: 5,
        title: `${spike.app.label}: ${formatScreenDuration(spike.app.seconds)}`,
        detail: `${spike.ratio >= 10 ? 'Far more than' : `${spike.ratio.toFixed(1)}×`} your usual ${formatScreenDuration(usualByApp.get(spike.app.key) ?? 0)} a day.`,
      });
    }

    const start = startOffset(day, options.dayStart);
    const usualStarts = past.map((h) => startOffset(h, options.dayStart)).filter((v): v is number => v != null);
    if (start != null && usualStarts.length >= 3) {
      const diff = start - mean(usualStarts);
      if (Math.abs(diff) >= 60 * 60) {
        out.push({
          id: 'start-time', tone: 'neutral', weight: 3,
          title: `Started ${formatScreenDuration(Math.abs(diff))} ${diff > 0 ? 'later' : 'earlier'} than usual`,
          detail: `First activity at ${formatClock(s.first!)}.`,
        });
      }
    }
  }

  const hours = s.hourly.map((h) => Object.values(h).reduce((a, b) => a + (b ?? 0), 0));
  const peak = hours.reduce((best, v, i) => (v > hours[best]! ? i : best), 0);
  if (hours[peak]! >= 20 * 60) {
    const focusInPeak = SCREEN_TIME_CATEGORIES.filter((c) => c.kind === 'focus').reduce((sum, c) => sum + (s.hourly[peak]![c.id] ?? 0), 0);
    out.push({
      id: 'peak-hour', tone: 'neutral', weight: 4,
      title: `Busiest hour: ${hourLabel(peak)}–${hourLabel((peak + 1) % 24)}`,
      detail: `${formatScreenDuration(hours[peak]!)} active, ${Math.round((focusInPeak / hours[peak]!) * 100)}% of it focused.`,
    });
  }

  const activeHours = s.total / 3600;
  if (activeHours >= 1 && s.switches > 0) {
    const rate = s.switches / activeHours;
    const usualRate = mean(past.filter((h) => h.summary.total >= 3600).map((h) => h.summary.switches / (h.summary.total / 3600)));
    const busy = rate >= 40 || (enough && usualRate > 0 && rate > usualRate * 1.4);
    out.push({
      id: 'switches', tone: busy ? 'warn' : rate <= 15 ? 'good' : 'neutral', weight: busy ? 6 : 2,
      title: `${s.switches} app switches`,
      detail: `About one every ${formatScreenDuration(3600 / rate)}${enough && usualRate > 0 ? ` (usually one every ${formatScreenDuration(3600 / usualRate)})` : ''}.`,
    });
  }

  if (s.focus.deepSessions >= 2) {
    out.push({
      id: 'deep-sessions', tone: 'good', weight: 5,
      title: `${s.focus.deepSessions} deep-work sessions`,
      detail: `Stretches of 25 minutes or more on focus work.`,
    });
  }

  if (s.lateNight >= 20 * 60) {
    out.push({
      id: 'late-night', tone: 'warn', weight: 5,
      title: `${formatScreenDuration(s.lateNight)} late at night`,
      detail: 'On your Mac between 11 pm and 5 am.',
    });
  }

  return out.sort((a, b) => b.weight - a.weight).slice(0, options.limit ?? 4).map(({ weight: _w, ...insight }) => insight);
}

/** Sentences about a run of days (a week or a month). */
export function rangeInsights(days: ScreenTimeDated[], previous: ScreenTimeDated[], options: { limit?: number } = {}): ScreenTimeInsight[] {
  const active = days.filter((d) => d.summary.total >= MIN_DAY_SECONDS);
  if (!active.length) return [];
  const out: (ScreenTimeInsight & { weight: number })[] = [];
  const weekday = (date: string) => new Date(`${date}T12:00:00`).toLocaleDateString(undefined, { weekday: 'long' });

  const total = active.reduce((s, d) => s + d.summary.total, 0);
  const avg = total / active.length;
  const prevActive = previous.filter((d) => d.summary.total >= MIN_DAY_SECONDS);
  if (prevActive.length >= 3) {
    const prevAvg = mean(prevActive.map((d) => d.summary.total));
    const change = (avg - prevAvg) / prevAvg;
    if (Math.abs(change) >= 0.1) {
      out.push({
        id: 'range-trend', tone: 'neutral', weight: 7,
        title: `${Math.round(Math.abs(change) * 100)}% ${change > 0 ? 'more' : 'less'} screen time`,
        detail: `${formatScreenDuration(avg)} a day, against ${formatScreenDuration(prevAvg)} in the period before.`,
      });
    }
    const share = active.reduce((s, d) => s + d.summary.focus.seconds, 0) / total;
    const prevTotal = prevActive.reduce((s, d) => s + d.summary.total, 0);
    const prevShare = prevActive.reduce((s, d) => s + d.summary.focus.seconds, 0) / prevTotal;
    if (Math.abs(share - prevShare) >= 0.05) {
      out.push({
        id: 'range-focus', tone: share > prevShare ? 'good' : 'warn', weight: 8,
        title: `Focus ${share > prevShare ? 'up' : 'down'} to ${Math.round(share * 100)}%`,
        detail: `From ${Math.round(prevShare * 100)}% in the period before.`,
      });
    }
  }

  const best = [...active].sort((a, b) => b.summary.focus.seconds - a.summary.focus.seconds)[0]!;
  if (best.summary.focus.seconds >= 30 * 60) {
    out.push({
      id: 'best-focus-day', tone: 'good', weight: 6,
      title: `Most focused: ${weekday(best.date)}`,
      detail: `${formatScreenDuration(best.summary.focus.seconds)} of focus work${best.summary.focus.longest ? `, the longest stretch ${formatScreenDuration(best.summary.focus.longest.seconds)}` : ''}.`,
    });
  }

  const ends = active.filter((d) => [0, 6].includes(new Date(`${d.date}T12:00:00`).getDay()));
  const weekdays = active.filter((d) => ![0, 6].includes(new Date(`${d.date}T12:00:00`).getDay()));
  if (ends.length && weekdays.length) {
    const we = mean(ends.map((d) => d.summary.total));
    const wd = mean(weekdays.map((d) => d.summary.total));
    if (Math.abs(we - wd) >= 30 * 60) {
      out.push({
        id: 'weekend', tone: 'neutral', weight: 4,
        title: `Weekends: ${formatScreenDuration(we)} a day`,
        detail: `${we > wd ? 'More' : 'Less'} than the ${formatScreenDuration(wd)} on weekdays.`,
      });
    }
  }

  const apps = new Map<string, ScreenTimeTotal>();
  for (const d of active) for (const a of d.summary.apps) {
    const prev = apps.get(a.key);
    apps.set(a.key, prev ? { ...prev, seconds: prev.seconds + a.seconds } : { ...a });
  }
  const top = [...apps.values()].sort((a, b) => b.seconds - a.seconds)[0];
  if (top) {
    out.push({
      id: 'range-top-app', tone: 'neutral', weight: 5,
      title: `${top.label} led with ${formatScreenDuration(top.seconds)}`,
      detail: `${Math.round((top.seconds / total) * 100)}% of all your time on the Mac.`,
    });
  }

  const late = active.filter((d) => d.summary.lateNight >= 20 * 60);
  if (late.length >= 2) {
    out.push({
      id: 'range-late', tone: 'warn', weight: 6,
      title: `${late.length} late nights`,
      detail: `Days with 20 minutes or more between 11 pm and 5 am.`,
    });
  }

  return out.sort((a, b) => b.weight - a.weight).slice(0, options.limit ?? 4).map(({ weight: _w, ...insight }) => insight);
}

// ───────────────────────── colours ─────────────────────────

/** A stable hue per app or site (FNV-1a), so a colour means the same thing everywhere. */
export function screenTimeHue(key: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) {
    hash ^= key.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash % 360;
}
