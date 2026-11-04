import { categorizeSpan, type ScreenTimeCategoryId, type ScreenTimeSpan } from './screenTime';

/**
 * Projects and screen-time attribution (docs/PROJECTS.md). A project is a
 * promoted tag. Each second of a day goes to at most one project, decided by
 * precedence: a manual period, then a running timer, then the most specific
 * enabled rule, then nothing. Times are Unix seconds; dates are local
 * YYYY-MM-DD keys. The Swift port in BtdKit reads the same fixture.
 */

export type Project = {
  tag: string;
  color: string;
  /** The local day the project was archived; its rules end on that day. */
  archivedOn: string | null;
};

export type RuleKind = 'app' | 'title' | 'site' | 'repo' | 'path';

export type ProjectRule = {
  id: string;
  kind: RuleKind;
  /** A plain, case-insensitive prefix or substring; never a regular expression. */
  pattern: string;
  project: string;
  /** First and last local day the rule applies (inclusive); `to` null means open-ended. */
  from: string;
  to: string | null;
  /** Idle time in a matching window still counts (for example reading a homework site). */
  countsWhileIdle: boolean;
  createdAt: string;
};

/** A range assigned by hand. A null project clears automatic attribution there. */
export type ManualPeriod = { id: string; start: number; end: number; project: string | null; createdAt: string };

/** Work intervals of one timer session; a running segment is closed at `now` by the caller. */
export type TimerWork = { sessionId: string; taskId: string; project: string | null; segments: { start: number; end: number }[] };

/** A span with the optional recorder signals rules read: `page`, `repo`, `path` and `idle`. */
export type AttributableSpan = ScreenTimeSpan;

export type AttributionSource = 'manual' | 'timer' | 'rule' | 'none';
/** Why time stayed out of a project: leisure during a timer, or idle with nothing to keep it. */
export type AttributionFlag = 'leisure' | 'idle' | null;

export type AttributedPiece = {
  start: number;
  end: number;
  /** Index into the input spans, or null for timer or manual time with no recording. */
  span: number | null;
  category: ScreenTimeCategoryId | null;
  project: string | null;
  taskId: string | null;
  sessionId: string | null;
  ruleId: string | null;
  periodId: string | null;
  source: AttributionSource;
  flag: AttributionFlag;
  /** False for idle time that nothing keeps; such time is in no total. */
  counted: boolean;
};

export type ProjectTotal = { project: string; seconds: number; manual: number; timer: number; rule: number };
export type TaskTotal = { taskId: string; project: string | null; seconds: number };
export type DayAttribution = {
  pieces: AttributedPiece[];
  projects: ProjectTotal[];
  tasks: TaskTotal[];
  /** Counted screen time with no project, by category. */
  unassigned: { category: ScreenTimeCategoryId; seconds: number }[];
  /** Leisure left out of a timer, and idle time that nothing kept. */
  leftOut: { leisure: number; idle: number };
  /** Every counted second, once. */
  total: number;
};

export type AttributionInput = {
  date: string;
  dayStart: number;
  dayEnd: number;
  spans: AttributableSpan[];
  projects: Project[];
  rules: ProjectRule[];
  periods: ManualPeriod[];
  timers: TimerWork[];
};

export const projectKey = (tag: string) => tag.trim().replace(/^#/, '').toLowerCase();

/** The project a task's time goes to: an explicit choice, else its first project tag. */
export function taskProject(tags: string[], projects: Project[], override?: string | null): string | null {
  const known = new Map(projects.map((p) => [projectKey(p.tag), p.tag]));
  if (override && known.has(projectKey(override))) return known.get(projectKey(override))!;
  for (const tag of tags) { const project = known.get(projectKey(tag)); if (project) return project; }
  return null;
}

/** Lowercases and strips a scheme and `www.` so `https://www.GitHub.com/org` matches `github.com/org`. */
export function normalizeLocation(value: string): string {
  return value.trim().toLowerCase().replace(/^[a-z][a-z0-9+.-]*:\/\//, '').replace(/^www\./, '').replace(/[?#].*$/, '');
}

/** Higher wins: file path › git repo › site with a path › site › title › app. */
export function ruleSpecificity(rule: Pick<ProjectRule, 'kind' | 'pattern'>): number {
  switch (rule.kind) {
    case 'path': return 5;
    case 'repo': return 4;
    case 'site': return normalizeLocation(rule.pattern).includes('/') ? 3 : 2;
    case 'title': return 1;
    case 'app': return 0;
  }
}

const hostMatches = (host: string, pattern: string) => host === pattern || host.endsWith('.' + pattern);

export function ruleMatches(rule: Pick<ProjectRule, 'kind' | 'pattern'>, span: AttributableSpan): boolean {
  const pattern = rule.pattern.trim().toLowerCase();
  if (!pattern) return false;
  switch (rule.kind) {
    case 'app': return span.bundleId.toLowerCase() === pattern || span.appName.trim().toLowerCase() === pattern;
    case 'title': return !!span.title && span.title.toLowerCase().includes(pattern);
    case 'site': {
      const wanted = normalizeLocation(pattern), slash = wanted.indexOf('/');
      const page = span.page ? normalizeLocation(span.page) : null;
      const host = page ? page.split('/')[0]! : span.domain ? normalizeLocation(span.domain) : null;
      if (!host) return false;
      if (slash < 0) return hostMatches(host, wanted);
      if (!page || !hostMatches(host, wanted.slice(0, slash))) return false;
      return page.slice(host.length).startsWith(wanted.slice(slash));
    }
    case 'repo': {
      const wanted = normalizeLocation(pattern);
      return [span.repo, span.page].some((value) => !!value && normalizeLocation(value).startsWith(wanted));
    }
    case 'path': return !!span.path && span.path.toLowerCase().startsWith(pattern);
  }
}

export const ruleActive = (rule: Pick<ProjectRule, 'from' | 'to'>, date: string) => rule.from <= date && (rule.to === null || date <= rule.to);

/** The enabled rule that decides a span on a day, or null. Equal specificity goes to the newest. */
export function bestRule(span: AttributableSpan, rules: ProjectRule[], date: string): ProjectRule | null {
  let best: ProjectRule | null = null;
  for (const rule of rules) {
    if (!ruleActive(rule, date) || !ruleMatches(rule, span)) continue;
    if (!best) { best = rule; continue; }
    const a = ruleSpecificity(rule), b = ruleSpecificity(best);
    if (a > b || a === b && (rule.createdAt > best.createdAt || rule.createdAt === best.createdAt && rule.id > best.id)) best = rule;
  }
  return best;
}

type Interval<T> = { start: number; end: number; value: T };

/** Values covering each elementary interval, found with one sweep rather than a search per cut. */
function sweep<T>(cuts: number[], items: Interval<T>[]): T[][] {
  const sorted = [...items].sort((a, b) => a.start - b.start), result: T[][] = [];
  let next = 0, active: Interval<T>[] = [];
  for (let i = 0; i + 1 < cuts.length; i++) {
    const start = cuts[i]!, end = cuts[i + 1]!;
    while (next < sorted.length && sorted[next]!.start <= start) active.push(sorted[next++]!);
    active = active.filter((item) => item.end > start);
    result.push(active.filter((item) => item.start < end).map((item) => item.value));
  }
  return result;
}

export function attributeDay(input: AttributionInput): DayAttribution {
  const { date, dayStart, dayEnd } = input;
  const clip = <T>(start: number, end: number, value: T): Interval<T>[] => {
    const s = Math.max(start, dayStart), e = Math.min(end, dayEnd);
    return e > s ? [{ start: s, end: e, value }] : [];
  };
  const projects = new Map(input.projects.map((p) => [projectKey(p.tag), p.tag]));
  const rules = input.rules.filter((r) => projects.has(projectKey(r.project)));
  const spans = input.spans.flatMap((s, index) => clip(s.start, s.end, index));
  // A period for a project that no longer exists (demoted) is ignored, not a clearing.
  const periods = input.periods.filter((p) => p.project === null || projects.has(projectKey(p.project))).flatMap((p) => clip(p.start, p.end, p));
  const timers = input.timers.flatMap((t) => t.segments.flatMap((s) => clip(s.start, s.end, t)));
  const cuts = [...new Set([...spans, ...periods, ...timers].flatMap((i) => [i.start, i.end]))].sort((a, b) => a - b);
  const spansAt = sweep(cuts, spans), periodsAt = sweep(cuts, periods), timersAt = sweep(cuts, timers);
  const ruleOf = new Map<number, ProjectRule | null>();
  const decide = (index: number) => {
    if (!ruleOf.has(index)) ruleOf.set(index, bestRule(input.spans[index]!, rules, date));
    return ruleOf.get(index)!;
  };
  const projectName = (value: string | null) => value === null ? null : projects.get(projectKey(value)) ?? null;
  const pieces: AttributedPiece[] = [];
  for (let i = 0; i + 1 < cuts.length; i++) {
    const covering = spansAt[i]!, period = periodsAt[i]!.reduce<ManualPeriod | null>((a, b) => !a || b.createdAt > a.createdAt || b.createdAt === a.createdAt && b.id > a.id ? b : a, null);
    const timer = timersAt[i]![0] ?? null;
    if (!covering.length && !period && !timer) continue;
    // With overlapping devices, the span with the most specific rule speaks for the moment.
    const primary = covering.length ? covering.reduce((a, b) => {
      const ra = decide(a), rb = decide(b);
      return rb && (!ra || ruleSpecificity(rb) > ruleSpecificity(ra)) ? b : a;
    }) : null;
    const span = primary === null ? null : input.spans[primary]!;
    const category = span ? categorizeSpan(span) : null;
    const base = { start: cuts[i]!, end: cuts[i + 1]!, span: primary, category, project: null, taskId: null, sessionId: null, ruleId: null, periodId: null, flag: null, counted: true } as const;
    let piece: AttributedPiece;
    if (period) {
      const project = projectName(period.project);
      piece = project ? { ...base, project, periodId: period.id, source: 'manual' }
        : { ...base, periodId: period.id, source: 'none', counted: !!span && !span.idle, flag: span?.idle ? 'idle' : null };
      if (!project && !span) continue;
    } else if (timer) {
      piece = category === 'leisure' ? { ...base, sessionId: timer.sessionId, taskId: timer.taskId, source: 'none', flag: 'leisure' }
        : { ...base, project: projectName(timer.project), sessionId: timer.sessionId, taskId: timer.taskId, source: 'timer' };
    } else {
      const rule = decide(primary!);
      if (span!.idle && !rule?.countsWhileIdle) piece = { ...base, source: 'none', flag: 'idle', counted: false };
      else piece = rule ? { ...base, project: projectName(rule.project), ruleId: rule.id, source: 'rule' } : { ...base, source: 'none' };
    }
    const last = pieces.at(-1);
    if (last && last.end === piece.start && same(last, piece)) last.end = piece.end;
    else pieces.push(piece);
  }
  return { pieces, ...totals(pieces) };
}

function same(a: AttributedPiece, b: AttributedPiece) {
  return a.span === b.span && a.project === b.project && a.taskId === b.taskId && a.sessionId === b.sessionId && a.ruleId === b.ruleId
    && a.periodId === b.periodId && a.source === b.source && a.flag === b.flag && a.counted === b.counted;
}

function totals(pieces: AttributedPiece[]): Omit<DayAttribution, 'pieces'> {
  const projects = new Map<string, ProjectTotal>(), tasks = new Map<string, TaskTotal>(), unassigned = new Map<ScreenTimeCategoryId, number>();
  const leftOut = { leisure: 0, idle: 0 };
  let total = 0;
  for (const p of pieces) {
    const seconds = p.end - p.start;
    if (!p.counted) { leftOut.idle += seconds; continue; }
    total += seconds;
    if (p.flag === 'leisure') leftOut.leisure += seconds;
    if (p.project) {
      const row = projects.get(p.project) ?? { project: p.project, seconds: 0, manual: 0, timer: 0, rule: 0 };
      row.seconds += seconds;
      if (p.source === 'manual' || p.source === 'timer' || p.source === 'rule') row[p.source] += seconds;
      projects.set(p.project, row);
    } else if (p.category) unassigned.set(p.category, (unassigned.get(p.category) ?? 0) + seconds);
    if (p.taskId && p.source === 'timer') {
      const row = tasks.get(p.taskId) ?? { taskId: p.taskId, project: p.project, seconds: 0 };
      row.seconds += seconds;
      tasks.set(p.taskId, row);
    }
  }
  return sorted({ projects: [...projects.values()], tasks: [...tasks.values()], unassigned: [...unassigned].map(([category, seconds]) => ({ category, seconds })), leftOut, total });
}

/** Adds day totals together, for a week or any range. */
export function mergeAttributionTotals(days: Omit<DayAttribution, 'pieces'>[]): Omit<DayAttribution, 'pieces'> {
  const projects = new Map<string, ProjectTotal>(), tasks = new Map<string, TaskTotal>(), unassigned = new Map<ScreenTimeCategoryId, number>();
  const leftOut = { leisure: 0, idle: 0 };
  let total = 0;
  for (const day of days) {
    total += day.total; leftOut.leisure += day.leftOut.leisure; leftOut.idle += day.leftOut.idle;
    for (const p of day.projects) {
      const row = projects.get(p.project) ?? { project: p.project, seconds: 0, manual: 0, timer: 0, rule: 0 };
      row.seconds += p.seconds; row.manual += p.manual; row.timer += p.timer; row.rule += p.rule;
      projects.set(p.project, row);
    }
    for (const t of day.tasks) {
      const row = tasks.get(t.taskId) ?? { taskId: t.taskId, project: t.project, seconds: 0 };
      row.seconds += t.seconds;
      tasks.set(t.taskId, row);
    }
    for (const u of day.unassigned) unassigned.set(u.category, (unassigned.get(u.category) ?? 0) + u.seconds);
  }
  return sorted({ projects: [...projects.values()], tasks: [...tasks.values()], unassigned: [...unassigned].map(([category, seconds]) => ({ category, seconds })), leftOut, total });
}

/** Code-point order, so the Swift port sorts identically. */
const order = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;

function sorted(value: Omit<DayAttribution, 'pieces'>): Omit<DayAttribution, 'pieces'> {
  return {
    projects: value.projects.sort((a, b) => b.seconds - a.seconds || order(a.project, b.project)),
    tasks: value.tasks.sort((a, b) => b.seconds - a.seconds || order(a.taskId, b.taskId)),
    unassigned: value.unassigned.sort((a, b) => b.seconds - a.seconds || order(a.category, b.category)),
    leftOut: value.leftOut, total: value.total,
  };
}

/** Folders too broad to be a rule: a file there suggests its name instead. */
const BROAD_FOLDERS = /^\/Users\/[^/]+\/(Downloads|Desktop|Documents)\/[^/]+$/;

/**
 * A file name without its extension and trailing numbering: "Problem Set 7.pdf" is
 * "Problem Set". Null when too little is left to be a useful title rule.
 */
export function titleStem(name: string): string | null {
  const stem = name.replace(/\.[A-Za-z0-9]{1,5}$/, '').replace(/[\s_\-.#()[\]]*\d+[\s_\-.)\]]*$/, '').trim();
  return stem.length >= 4 ? stem : null;
}

/**
 * The most specific matcher a span offers, as "Always" and rule suggestions propose it:
 * the file's folder (or its name, in Downloads, Desktop or Documents), the repo, the
 * site's first path segment, the host, then the app. BtdKit's
 * `ProjectsModel.proposedRule` is the same.
 */
export function proposedRule(span: AttributableSpan): { kind: RuleKind; pattern: string } {
  if (span.path) {
    if (BROAD_FOLDERS.test(span.path)) {
      const stem = titleStem(span.path.slice(span.path.lastIndexOf('/') + 1));
      if (stem) return { kind: 'title', pattern: stem };
    } else return { kind: 'path', pattern: span.path.slice(0, span.path.lastIndexOf('/') + 1) };
  }
  if (span.repo) return { kind: 'repo', pattern: normalizeLocation(span.repo) };
  if (span.page) {
    const parts = normalizeLocation(span.page).split('/').filter(Boolean);
    if (parts.length >= 2) return { kind: 'site', pattern: `${parts[0]}/${parts[1]}/` };
  }
  if (span.domain) return { kind: 'site', pattern: normalizeLocation(span.domain) };
  return { kind: 'app', pattern: span.bundleId };
}

export type RuleSuggestion = {
  kind: RuleKind; pattern: string; project: string
  /** Hand-assigned periods that put this matcher's time into the project. */
  periods: number
  seconds: number
  /** The earliest day those periods fall on, so an accepted rule covers them. */
  from: string
};

/** Suggestions need this many separate hand assignments of the same matcher. */
export const SUGGESTION_MINIMUM = 3;

/**
 * Proposes rules from repeated hand assignments (docs/PROJECTS.md): the same matcher
 * put into the same project in at least three periods, with no rule already sending
 * it there. Suggestions never apply themselves.
 */
export function suggestRules(input: {
  days: { date: string; spans: AttributableSpan[] }[]
  periods: ManualPeriod[]; projects: Project[]; rules: ProjectRule[]; dismissed: string[]; today: string
}): RuleSuggestion[] {
  const open = new Map(input.projects.filter((p) => !p.archivedOn).map((p) => [projectKey(p.tag), p.tag]));
  const groups = new Map<string, RuleSuggestion & { ids: Set<string> }>();
  for (const day of input.days) {
    const active = input.rules.filter((r) => open.has(projectKey(r.project)) && ruleActive(r, input.today));
    for (const period of input.periods) {
      if (!period.project || !open.has(projectKey(period.project))) continue;
      const project = open.get(projectKey(period.project))!;
      for (const span of day.spans) {
        const seconds = Math.min(span.end, period.end) - Math.max(span.start, period.start);
        if (seconds < 60 || span.idle) continue;
        // Already sent there by a rule: the assignment was not what made it count.
        if (projectKey(bestRule(span, active, input.today)?.project ?? '') === projectKey(project)) continue;
        const { kind, pattern } = proposedRule(span);
        const key = `${kind}|${pattern.toLowerCase()}|${projectKey(project)}`;
        const group = groups.get(key) ?? { kind, pattern, project, periods: 0, seconds: 0, from: day.date, ids: new Set<string>() };
        group.ids.add(period.id); group.periods = group.ids.size; group.seconds += seconds;
        if (day.date < group.from) group.from = day.date;
        groups.set(key, group);
      }
    }
  }
  const dismissed = new Set(input.dismissed.map((d) => d.toLowerCase()));
  return [...groups.entries()]
    .filter(([key, g]) => g.periods >= SUGGESTION_MINIMUM && !dismissed.has(key)
      && !input.rules.some((r) => r.kind === g.kind && r.pattern.toLowerCase() === g.pattern.toLowerCase() && projectKey(r.project) === projectKey(g.project) && ruleActive(r, input.today)))
    .map(([, { ids: _ids, ...g }]) => g)
    .sort((a, b) => b.periods - a.periods || b.seconds - a.seconds || (a.pattern < b.pattern ? -1 : 1))
    .slice(0, 5);
}

/** The key a dismissed suggestion is stored under. */
export const suggestionKey = (s: Pick<RuleSuggestion, 'kind' | 'pattern' | 'project'>) => `${s.kind}|${s.pattern.toLowerCase()}|${projectKey(s.project)}`;
