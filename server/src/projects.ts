import { z } from 'zod';
import { attributeDay, mergeAttributionTotals, projectKey, suggestRules, suggestionKey, type ManualPeriod, type Project, type ProjectRule, type RuleSuggestion, type TimerWork } from '@btd/shared/projects';
import type { ScreenTimeSpan } from '@btd/shared/screen-time';
import { HttpError } from './contract';
import type { TaskDatabase } from './store';
import { dayBounds, type ScreenTimeDatabase } from './screenTime';

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((s) => {
  const value = new Date(s + 'T12:00:00Z');
  return !Number.isNaN(value.valueOf()) && value.toISOString().slice(0, 10) === s;
}, 'Invalid date');
/** The same characters capture accepts after `#`. */
const tag = z.string().trim().transform((s) => s.replace(/^#/, '')).pipe(z.string().min(1).max(100).regex(/^[\p{L}\p{N}_/-]*\p{L}[\p{L}\p{N}_/-]*$/u, 'Not a tag'));
const color = z.string().regex(/^#[0-9A-Fa-f]{6}$/);
const id = z.string().uuid();
const seconds = z.number().finite();
const kind = z.enum(['app', 'title', 'site', 'repo', 'path']);
const pattern = z.string().trim().min(1).max(500);
const displayName = z.string().trim().min(1).max(200);
const promoteInput = z.object({ tag, color: color.optional(), name: displayName.optional() }).strict();
const updateInput = z.object({ tag, color: color.optional(), name: displayName.nullable().optional(), archived: z.boolean().optional(), date: date.optional() }).strict()
  .refine((v) => v.archived !== true || !!v.date, 'Archiving needs the local date');
const ruleInput = z.object({ id: id.optional(), kind, pattern, project: tag, from: date, to: date.nullable().optional(), countsWhileIdle: z.boolean().optional() }).strict();
const ruleUpdate = z.object({ id, kind: kind.optional(), pattern: pattern.optional(), project: tag.optional(), from: date.optional(), to: date.nullable().optional(), countsWhileIdle: z.boolean().optional() }).strict();
const copyInput = z.object({ from: tag, to: tag, start: date }).strict();
const periodInput = z.object({ id: id.optional(), start: seconds, end: seconds, project: tag.nullable() }).strict();
const removeInput = z.object({ id }).strict();
const renameInput = z.object({ tag, to: tag }).strict();
const dismissInput = z.object({ kind, pattern, project: tag }).strict();
/** How far back hand assignments are read for suggestions. */
const SUGGESTION_DAYS = 60;
const zone = z.string().min(1).max(100);

/** Quiet defaults in promotion order; the owner can change any of them. */
const COLORS = ['#4F6BED', '#E0803A', '#2E9E6B', '#B4529E', '#C9A227', '#3A9BB8', '#D0564B', '#7A6FD0'];
const MAX_RANGE_DAYS = 92;

type Row = { snapshot: string };
/** A rule that ends the day before it starts is off and never applies; turning off a rule created today does this. */
const dayBefore = (day: string) => new Date(Date.parse(day + 'T12:00:00Z') - 86400000).toISOString().slice(0, 10);

/**
 * Projects, their date-ranged rules, periods assigned by hand, and the attribution
 * of screen time and timer work that follows from them (docs/PROJECTS.md). A project
 * is a short tag with a colour, and the tag prefixes its work items' keys (workItems.ts).
 * Matching lives in @btd/shared/projects.
 */
export class ProjectsDatabase {
  constructor(private readonly store: TaskDatabase, private readonly screen: ScreenTimeDatabase) {
    store.db.exec(`CREATE TABLE IF NOT EXISTS projectRules(account INTEGER NOT NULL,id TEXT NOT NULL,project TEXT NOT NULL,snapshot TEXT NOT NULL,PRIMARY KEY(account,id));
      CREATE TABLE IF NOT EXISTS projectPeriods(account INTEGER NOT NULL,id TEXT NOT NULL,start REAL NOT NULL,end REAL NOT NULL,snapshot TEXT NOT NULL,PRIMARY KEY(account,id));
      CREATE INDEX IF NOT EXISTS projectPeriodsByStart ON projectPeriods(account,start);`);
  }

  private projects(account: number): Project[] {
    return (this.store.db.query('SELECT tag,color,archivedOn,name,planeId FROM projects WHERE account=? ORDER BY key').all(account) as Project[]);
  }
  private project(account: number, name: string) {
    return this.store.db.query('SELECT tag,color,archivedOn,name,planeId FROM projects WHERE account=? AND key=?').get(account, projectKey(name)) as Project | null;
  }
  private known(account: number, name: string, open = false): Project {
    const project = this.project(account, name);
    if (!project) throw new HttpError(404, 'Unknown project');
    if (open && project.archivedOn) throw new HttpError(409, 'This project is archived');
    return project;
  }
  private rules(account: number): ProjectRule[] {
    return (this.store.db.query('SELECT snapshot FROM projectRules WHERE account=?').all(account) as Row[]).map((r) => JSON.parse(r.snapshot) as ProjectRule)
      .sort((a, b) => projectKey(a.project) < projectKey(b.project) ? -1 : projectKey(a.project) > projectKey(b.project) ? 1 : a.createdAt < b.createdAt ? -1 : 1);
  }
  private rule(account: number, ruleId: string): ProjectRule {
    const row = this.store.db.query('SELECT snapshot FROM projectRules WHERE account=? AND id=?').get(account, ruleId) as Row | null;
    if (!row) throw new HttpError(404, 'Rule not found');
    return JSON.parse(row.snapshot);
  }
  private saveRule(account: number, rule: ProjectRule) {
    this.store.db.query('INSERT INTO projectRules VALUES (?,?,?,?) ON CONFLICT(account,id) DO UPDATE SET project=excluded.project,snapshot=excluded.snapshot')
      .run(account, rule.id, projectKey(rule.project), JSON.stringify(rule));
  }
  /** Every project and rule; write routes return this too. */
  list(account: number) {
    return { projects: this.projects(account), rules: this.rules(account) };
  }
  private insert(account: number, name: string, fields: { color?: string; name?: string | null; planeId?: string | null }) {
    const count = (this.store.db.query('SELECT COUNT(*) AS n FROM projects WHERE account=?').get(account) as { n: number }).n;
    this.store.db.query('INSERT INTO projects(account,key,tag,color,archivedOn,name,planeId) VALUES (?,?,?,?,NULL,?,?)')
      .run(account, projectKey(name), name, fields.color ?? COLORS[count % COLORS.length]!, fields.name ?? null, fields.planeId ?? null);
  }

  promote(account: number, value: unknown) {
    const input = promoteInput.parse(value);
    if (!this.project(account, input.tag)) this.insert(account, input.tag, { color: input.color, name: input.name });
    return this.list(account);
  }

  /** Archiving ends every rule on the archive day; history stays attributed. */
  update(account: number, value: unknown) {
    const input = updateInput.parse(value);
    const project = this.known(account, input.tag);
    this.store.db.transaction(() => {
      if (input.color) this.store.db.query('UPDATE projects SET color=? WHERE account=? AND key=?').run(input.color, account, projectKey(project.tag));
      if (input.name !== undefined) this.store.db.query('UPDATE projects SET name=? WHERE account=? AND key=?').run(input.name, account, projectKey(project.tag));
      if (input.archived === true && !project.archivedOn) {
        this.store.db.query('UPDATE projects SET archivedOn=? WHERE account=? AND key=?').run(input.date!, account, projectKey(project.tag));
        for (const rule of this.rules(account).filter((r) => projectKey(r.project) === projectKey(project.tag))) {
          if (rule.from > input.date!) this.store.db.query('DELETE FROM projectRules WHERE account=? AND id=?').run(account, rule.id);
          else if (rule.to === null || rule.to > input.date!) this.saveRule(account, { ...rule, to: input.date! });
        }
      }
      if (input.archived === false) this.store.db.query('UPDATE projects SET archivedOn=NULL WHERE account=? AND key=?').run(account, projectKey(project.tag));
    })();
    return this.list(account);
  }

  /** Renames the project's tag everywhere it is stored: its rules, hand-assigned periods and timer sessions. */
  rename(account: number, value: unknown) {
    const input = renameInput.parse(value), project = this.known(account, input.tag);
    const from = projectKey(project.tag), to = projectKey(input.to);
    if (from !== to && this.project(account, input.to)) throw new HttpError(409, 'Another project already has that tag');
    this.store.db.transaction(() => {
      this.store.db.query('UPDATE projects SET key=?,tag=? WHERE account=? AND key=?').run(to, input.to, account, from);
      for (const rule of this.rules(account).filter((r) => projectKey(r.project) === from)) this.saveRule(account, { ...rule, project: input.to });
      for (const row of this.store.db.query('SELECT id,snapshot FROM projectPeriods WHERE account=?').all(account) as { id: string; snapshot: string }[]) {
        const period = JSON.parse(row.snapshot) as ManualPeriod;
        if (period.project && projectKey(period.project) === from) {
          this.store.db.query('UPDATE projectPeriods SET snapshot=? WHERE account=? AND id=?').run(JSON.stringify({ ...period, project: input.to }), account, row.id);
        }
      }
      for (const row of this.store.db.query('SELECT id,snapshot FROM task_timer_sessions WHERE account=?').all(account) as { id: string; snapshot: string }[]) {
        const session = JSON.parse(row.snapshot) as { project: string | null };
        if (session.project && projectKey(session.project) === from) {
          this.store.db.query('UPDATE task_timer_sessions SET snapshot=? WHERE account=? AND id=?').run(JSON.stringify({ ...session, project: input.to }), account, row.id);
        }
      }
    })();
    return this.list(account);
  }

  /** Rules proposed from repeated hand assignments in the last 60 days. */
  suggestions(account: number, today: string): { suggestions: RuleSuggestion[] } {
    date.parse(today);
    const since = new Date(Date.parse(today + 'T12:00:00Z') - SUGGESTION_DAYS * 86400000).toISOString().slice(0, 10);
    const days: { date: string; spans: ScreenTimeSpan[] }[] = [];
    const rows = this.store.db.query('SELECT DISTINCT date FROM screenDays WHERE account=? AND date>=? AND date<=? ORDER BY date').all(account, since, today) as { date: string }[];
    let start = Infinity, end = -Infinity;
    for (const row of rows) {
      const day = this.screen.spans(account, row.date);
      if (!day) continue;
      days.push({ date: row.date, spans: day.spans });
      start = Math.min(start, day.dayStart); end = Math.max(end, day.dayEnd);
    }
    if (!days.length) return { suggestions: [] };
    const periods = (this.store.db.query('SELECT snapshot FROM projectPeriods WHERE account=? AND start<? AND end>?').all(account, end, start) as Row[]).map((r) => JSON.parse(r.snapshot) as ManualPeriod);
    return { suggestions: suggestRules({ days, periods, projects: this.projects(account), rules: this.rules(account), dismissed: this.dismissed(account), today }) };
  }
  private dismissed(account: number): string[] {
    const row = this.store.db.query("SELECT value FROM settings WHERE account=? AND key='project-suggestions-dismissed'").get(account) as { value: string } | null;
    return row ? JSON.parse(row.value) as string[] : [];
  }
  /** "Not now": the same matcher and project is not proposed again. */
  dismissSuggestion(account: number, value: unknown) {
    const input = dismissInput.parse(value);
    const next = [...new Set([...this.dismissed(account), suggestionKey(input)])].slice(-500);
    this.store.db.query("INSERT INTO settings VALUES (?,?,?) ON CONFLICT(account,key) DO UPDATE SET value=excluded.value").run(account, 'project-suggestions-dismissed', JSON.stringify(next));
    return { ok: true };
  }

  /** Project minutes for one recorded day, for the AI day report. */
  reportTotals(account: number, day: string): { project: string; minutes: number; tasks: { title: string; minutes: number }[] }[] {
    if (!this.screen.spans(account, day)) return [];
    const result = this.attribute(account, day, null);
    const title = (id: string) => result.titles.get(id) || 'A work item';
    return result.projects.filter((p) => p.seconds >= 60).map((p) => ({ project: p.project, minutes: Math.round(p.seconds / 60),
      tasks: result.tasks.filter((t) => t.project === p.project && t.seconds >= 60).slice(0, 3).map((t) => ({ title: title(t.taskId).slice(0, 120), minutes: Math.round(t.seconds / 60) })) }));
  }

  /** Removes the project and its rules; recorded time stays, unattributed. */
  demote(account: number, value: unknown) {
    const input = z.object({ tag }).strict().parse(value), key = projectKey(this.known(account, input.tag).tag);
    if (this.store.workItems.projectHasItems(account, key)) throw new HttpError(409, 'This project still has work items');
    this.store.db.transaction(() => {
      this.store.db.query('DELETE FROM projects WHERE account=? AND key=?').run(account, key);
      this.store.db.query('DELETE FROM projectRules WHERE account=? AND project=?').run(account, key);
    })();
    return this.list(account);
  }

  /** A client may pass its own id so a retried create is not duplicated. */
  createRule(account: number, value: unknown) {
    const input = ruleInput.parse(value), project = this.known(account, input.project, true);
    const to = input.to ?? null;
    if (to !== null && to < dayBefore(input.from)) throw new HttpError(400, 'A rule must end at most one day before its first day');
    const rule: ProjectRule = { id: input.id ?? crypto.randomUUID(), kind: input.kind, pattern: input.pattern, project: project.tag, from: input.from, to,
      countsWhileIdle: input.countsWhileIdle ?? false, createdAt: this.store.now().toISOString() };
    const existing = this.store.db.query('SELECT snapshot FROM projectRules WHERE account=? AND id=?').get(account, rule.id) as Row | null;
    if (existing) {
      const { createdAt: _c, ...old } = JSON.parse(existing.snapshot) as ProjectRule, { createdAt: _n, ...next } = rule;
      if (JSON.stringify(old) !== JSON.stringify(next)) throw new HttpError(409, 'Rule id reused for another rule');
    } else this.saveRule(account, rule);
    return this.list(account);
  }

  /** Turning a rule off sets `to`; past days keep their attribution. */
  updateRule(account: number, value: unknown) {
    const input = ruleUpdate.parse(value), rule = this.rule(account, input.id);
    const next: ProjectRule = { ...rule, ...(input.kind ? { kind: input.kind } : {}), ...(input.pattern ? { pattern: input.pattern } : {}),
      ...(input.from ? { from: input.from } : {}), ...(input.to !== undefined ? { to: input.to } : {}),
      ...(input.countsWhileIdle !== undefined ? { countsWhileIdle: input.countsWhileIdle } : {}) };
    if (input.project) next.project = this.known(account, input.project, true).tag;
    if (next.to !== null && next.to < dayBefore(next.from)) throw new HttpError(400, 'A rule must end at most one day before its first day');
    this.saveRule(account, next);
    return this.list(account);
  }

  deleteRule(account: number, value: unknown) {
    const input = removeInput.parse(value);
    this.rule(account, input.id);
    this.store.db.query('DELETE FROM projectRules WHERE account=? AND id=?').run(account, input.id);
    return this.list(account);
  }

  /** Reuses another project's matchers (for example last term's course) from a start day. */
  copyRules(account: number, value: unknown) {
    const input = copyInput.parse(value), source = this.known(account, input.from), target = this.known(account, input.to, true);
    const rules = this.rules(account), have = new Set(rules.filter((r) => projectKey(r.project) === projectKey(target.tag) && (r.to === null || r.to >= input.start)).map((r) => r.kind + '\u0000' + r.pattern.toLowerCase()));
    const now = this.store.now().toISOString();
    this.store.db.transaction(() => {
      for (const rule of rules.filter((r) => projectKey(r.project) === projectKey(source.tag))) {
        const matcher = rule.kind + '\u0000' + rule.pattern.toLowerCase();
        if (have.has(matcher)) continue;
        have.add(matcher);
        this.saveRule(account, { ...rule, id: crypto.randomUUID(), project: target.tag, from: input.start, to: null, createdAt: now });
      }
    })();
    return this.list(account);
  }

  createPeriod(account: number, value: unknown) {
    const input = periodInput.parse(value);
    if (input.end <= input.start || input.end - input.start > 2 * 86400) throw new HttpError(400, 'A period must be positive and at most two days long');
    if (input.end > this.store.now().valueOf() / 1000 + 60) throw new HttpError(400, 'A period cannot end in the future');
    const project = input.project === null ? null : this.known(account, input.project).tag;
    const period: ManualPeriod = { id: input.id ?? crypto.randomUUID(), start: input.start, end: input.end, project, createdAt: this.store.now().toISOString() };
    const existing = this.store.db.query('SELECT snapshot FROM projectPeriods WHERE account=? AND id=?').get(account, period.id) as Row | null;
    if (existing) {
      const old = JSON.parse(existing.snapshot) as ManualPeriod;
      if (old.start !== period.start || old.end !== period.end || old.project !== period.project) throw new HttpError(409, 'Period id reused for another period');
      return { period: old };
    }
    this.store.db.query('INSERT INTO projectPeriods VALUES (?,?,?,?,?)').run(account, period.id, period.start, period.end, JSON.stringify(period));
    return { period };
  }

  deletePeriod(account: number, value: unknown) {
    const input = removeInput.parse(value);
    if (!this.store.db.query('DELETE FROM projectPeriods WHERE account=? AND id=?').run(account, input.id).changes) throw new HttpError(404, 'Period not found');
    return { ok: true };
  }

  /** Periods overlapping a range of Unix seconds, at most 92 days. */
  listPeriods(account: number, query: URLSearchParams) {
    const from = seconds.parse(Number(query.get('from') ?? NaN)), to = seconds.parse(Number(query.get('to') ?? NaN));
    if (to <= from || to - from > MAX_RANGE_DAYS * 86400) throw new HttpError(400, `A range is positive and at most ${MAX_RANGE_DAYS} days`);
    return { periods: this.periods(account, from, to) };
  }

  private periods(account: number, from: number, to: number): ManualPeriod[] {
    // Periods are at most two days long, so a bounded look-back finds every overlap.
    return (this.store.db.query('SELECT snapshot FROM projectPeriods WHERE account=? AND start<? AND start>=? AND end>? ORDER BY start')
      .all(account, to, from - 2 * 86400, from) as Row[]).map((r) => JSON.parse(r.snapshot));
  }

  /** Timer work in a range, and the title of each work item it names. */
  private timers(account: number, from: number, to: number): { work: TimerWork[]; titles: Map<string, string> } {
    const now = this.store.now().valueOf() / 1000, titles = new Map<string, string>();
    const work = this.store.timer.work(account, from * 1000, to * 1000).map((session) => {
      const titled = this.store.timer.session(account, session.id);
      if (titled.itemId) titles.set(titled.itemId, titled.title);
      return { sessionId: session.id, taskId: session.itemId ?? null, project: session.project,
        segments: session.segments.map((s) => ({ start: Date.parse(s.start) / 1000, end: s.end ? Date.parse(s.end) / 1000 : now })).filter((s) => s.end > s.start) };
    });
    return { work, titles };
  }

  private attribute(account: number, day: string, timeZone: string | null) {
    const recorded = this.screen.spans(account, day);
    if (!recorded && !timeZone) throw new HttpError(400, 'Nothing was recorded that day; pass timeZone');
    const bounds = recorded ?? { ...dayBounds(day, timeZone!), timeZone: timeZone!, spans: [] };
    const projects = this.projects(account), rules = this.rules(account);
    const periods = this.periods(account, bounds.dayStart, bounds.dayEnd);
    const timers = this.timers(account, bounds.dayStart, bounds.dayEnd);
    const attribution = attributeDay({ date: day, dayStart: bounds.dayStart, dayEnd: bounds.dayEnd, spans: bounds.spans, projects, rules, periods, timers: timers.work });
    return { titles: timers.titles, date: day, dayStart: bounds.dayStart, dayEnd: bounds.dayEnd, timeZone: bounds.timeZone, spans: bounds.spans, periods, ...attribution };
  }

  /** One day's spans with each moment's project, task, source and reason, plus totals. */
  day(account: number, query: URLSearchParams) {
    const day = date.parse(query.get('date') ?? ''), timeZone = query.get('timeZone');
    const { titles, ...result } = this.attribute(account, day, timeZone === null ? null : zone.parse(timeZone));
    return { ...result, itemTitles: Object.fromEntries(titles) };
  }

  /** Union totals per project and task for each day of a range, and for the whole range. */
  totals(account: number, query: URLSearchParams) {
    const from = date.parse(query.get('from') ?? ''), to = date.parse(query.get('to') ?? ''), timeZone = zone.parse(query.get('timeZone') ?? '');
    dayBounds(from, timeZone);
    const days: string[] = [];
    for (let cursor = from; cursor <= to; cursor = new Date(Date.parse(cursor + 'T12:00:00Z') + 86400000).toISOString().slice(0, 10)) {
      if (days.length === MAX_RANGE_DAYS) throw new HttpError(400, `A range is at most ${MAX_RANGE_DAYS} days`);
      days.push(cursor);
    }
    const rows = days.map((day) => {
      const { pieces: _p, spans: _s, periods: _r, dayStart: _a, dayEnd: _b, timeZone: _z, date: _d, titles: _t, ...totals } = this.attribute(account, day, timeZone);
      return { date: day, ...totals };
    });
    return { from, to, days: rows, ...mergeAttributionTotals(rows) };
  }
}
