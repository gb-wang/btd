import { z } from 'zod';
import { attributeDay, mergeAttributionTotals, projectKey, suggestRules, suggestionKey, taskProject, type ManualPeriod, type Project, type ProjectRule, type RuleSuggestion, type TimerWork } from '@btd/shared/projects';
import type { BtdTask } from '@btd/shared/task';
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
const promoteInput = z.object({ tag, color: color.optional() }).strict();
const updateInput = z.object({ tag, color: color.optional(), archived: z.boolean().optional(), date: date.optional() }).strict()
  .refine((v) => v.archived !== true || !!v.date, 'Archiving needs the local date');
const ruleInput = z.object({ id: id.optional(), kind, pattern, project: tag, from: date, to: date.nullable().optional(), countsWhileIdle: z.boolean().optional() }).strict();
const ruleUpdate = z.object({ id, kind: kind.optional(), pattern: pattern.optional(), project: tag.optional(), from: date.optional(), to: date.nullable().optional(), countsWhileIdle: z.boolean().optional() }).strict();
const copyInput = z.object({ from: tag, to: tag, start: date }).strict();
const choiceInput = z.object({ taskId: id, project: tag.nullable() }).strict();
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
 * Projects (promoted tags), their date-ranged rules, periods assigned by hand,
 * and the attribution of screen time and timer work that follows from them
 * (docs/PROJECTS.md). Matching lives in @btd/shared/projects.
 */
export class ProjectsDatabase {
  constructor(private readonly store: TaskDatabase, private readonly screen: ScreenTimeDatabase) {
    store.db.exec(`CREATE TABLE IF NOT EXISTS projects(account INTEGER NOT NULL,key TEXT NOT NULL,tag TEXT NOT NULL,color TEXT NOT NULL,archivedOn TEXT,PRIMARY KEY(account,key));
      CREATE TABLE IF NOT EXISTS projectRules(account INTEGER NOT NULL,id TEXT NOT NULL,project TEXT NOT NULL,snapshot TEXT NOT NULL,PRIMARY KEY(account,id));
      CREATE TABLE IF NOT EXISTS projectPeriods(account INTEGER NOT NULL,id TEXT NOT NULL,start REAL NOT NULL,end REAL NOT NULL,snapshot TEXT NOT NULL,PRIMARY KEY(account,id));
      CREATE INDEX IF NOT EXISTS projectPeriodsByStart ON projectPeriods(account,start);
      CREATE TABLE IF NOT EXISTS projectTaskChoices(account INTEGER NOT NULL,task TEXT NOT NULL,project TEXT NOT NULL,PRIMARY KEY(account,task));`);
  }

  private projects(account: number): Project[] {
    return (this.store.db.query('SELECT tag,color,archivedOn FROM projects WHERE account=? ORDER BY key').all(account) as Project[]);
  }
  private project(account: number, name: string) {
    return this.store.db.query('SELECT tag,color,archivedOn FROM projects WHERE account=? AND key=?').get(account, projectKey(name)) as Project | null;
  }
  private known(account: number, name: string, open = false): Project {
    const project = this.project(account, name);
    if (!project) throw new HttpError(404, 'Promote this tag to a project first');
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
  private choices(account: number) {
    return (this.store.db.query('SELECT task,project FROM projectTaskChoices WHERE account=? ORDER BY task').all(account) as { task: string; project: string }[])
      .map((r) => ({ taskId: r.task, project: this.project(account, r.project)?.tag ?? r.project }));
  }

  /** Every project, rule and per-task choice; write routes return this too. */
  list(account: number) {
    return { projects: this.projects(account), rules: this.rules(account), taskProjects: this.choices(account) };
  }

  promote(account: number, value: unknown) {
    const input = promoteInput.parse(value);
    if (!this.project(account, input.tag)) {
      const count = (this.store.db.query('SELECT COUNT(*) AS n FROM projects WHERE account=?').get(account) as { n: number }).n;
      this.store.db.query('INSERT INTO projects VALUES (?,?,?,?,NULL)').run(account, projectKey(input.tag), input.tag, input.color ?? COLORS[count % COLORS.length]!);
    }
    return this.list(account);
  }

  /** Archiving ends every rule on the archive day; history stays attributed. */
  update(account: number, value: unknown) {
    const input = updateInput.parse(value);
    const project = this.known(account, input.tag);
    this.store.db.transaction(() => {
      if (input.color) this.store.db.query('UPDATE projects SET color=? WHERE account=? AND key=?').run(input.color, account, projectKey(project.tag));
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

  /**
   * Renames the project and its tag everywhere: every task carrying the tag (each a
   * normal task update, so devices sync it), its rules, task choices and periods.
   * Renaming onto an existing plain tag merges the two.
   */
  rename(account: number, value: unknown) {
    const input = renameInput.parse(value), project = this.known(account, input.tag);
    const from = projectKey(project.tag), to = projectKey(input.to);
    if (from !== to && this.project(account, input.to)) throw new HttpError(409, 'Another project already has that tag');
    this.store.db.transaction(() => {
      this.store.db.query('UPDATE projects SET key=?,tag=? WHERE account=? AND key=?').run(to, input.to, account, from);
      for (const rule of this.rules(account).filter((r) => projectKey(r.project) === from)) this.saveRule(account, { ...rule, project: input.to });
      this.store.db.query('UPDATE projectTaskChoices SET project=? WHERE account=? AND project=?').run(to, account, from);
      for (const row of this.store.db.query('SELECT id,snapshot FROM projectPeriods WHERE account=?').all(account) as { id: string; snapshot: string }[]) {
        const period = JSON.parse(row.snapshot) as ManualPeriod;
        if (period.project && projectKey(period.project) === from) {
          this.store.db.query('UPDATE projectPeriods SET snapshot=? WHERE account=? AND id=?').run(JSON.stringify({ ...period, project: input.to }), account, row.id);
        }
      }
      for (const row of this.store.db.query('SELECT snapshot FROM tasks WHERE account=?').all(account) as Row[]) {
        const task = JSON.parse(row.snapshot) as BtdTask;
        if (!task.tags.some((t) => projectKey(t) === from)) continue;
        const tags = [...new Set(task.tags.map((t) => projectKey(t) === from ? input.to : t))];
        const result = this.store.update(account, { operationId: crypto.randomUUID(), portableId: task.portableId, expectedRevision: task.revision, patch: { tags } });
        if (!result.ok) throw new HttpError(409, 'A task changed during the rename; try again');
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
    const title = (id: string) => {
      const row = this.store.db.query('SELECT snapshot FROM tasks WHERE account=? AND portable=?').get(account, id) as Row | null;
      return row ? (JSON.parse(row.snapshot) as BtdTask).title : 'A task';
    };
    return result.projects.filter((p) => p.seconds >= 60).map((p) => ({ project: p.project, minutes: Math.round(p.seconds / 60),
      tasks: result.tasks.filter((t) => t.project === p.project && t.seconds >= 60).slice(0, 3).map((t) => ({ title: title(t.taskId).slice(0, 120), minutes: Math.round(t.seconds / 60) })) }));
  }

  /** The tag stays on its tasks as a plain label; its rules and task choices go. */
  demote(account: number, value: unknown) {
    const input = z.object({ tag }).strict().parse(value), key = projectKey(this.known(account, input.tag).tag);
    this.store.db.transaction(() => {
      this.store.db.query('DELETE FROM projects WHERE account=? AND key=?').run(account, key);
      this.store.db.query('DELETE FROM projectRules WHERE account=? AND project=?').run(account, key);
      this.store.db.query('DELETE FROM projectTaskChoices WHERE account=? AND project=?').run(account, key);
    })();
    return this.list(account);
  }

  chooseTaskProject(account: number, value: unknown) {
    const input = choiceInput.parse(value);
    this.store.task(account, input.taskId);
    if (input.project === null) this.store.db.query('DELETE FROM projectTaskChoices WHERE account=? AND task=?').run(account, input.taskId);
    else {
      const project = this.known(account, input.project);
      this.store.db.query('INSERT INTO projectTaskChoices VALUES (?,?,?) ON CONFLICT(account,task) DO UPDATE SET project=excluded.project')
        .run(account, input.taskId, projectKey(project.tag));
    }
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

  private timers(account: number, from: number, to: number, projects: Project[]): TimerWork[] {
    const choices = new Map(this.choices(account).map((c) => [c.taskId, c.project]));
    const now = this.store.now().valueOf() / 1000;
    return this.store.timer.work(account, from * 1000, to * 1000).map((session) => {
      const row = this.store.db.query('SELECT snapshot FROM tasks WHERE account=? AND portable=?').get(account, session.taskId) as Row | null;
      const tags = row ? (JSON.parse(row.snapshot) as BtdTask).tags : [];
      return { sessionId: session.id, taskId: session.taskId, project: taskProject(tags, projects, choices.get(session.taskId)),
        segments: session.segments.map((s) => ({ start: Date.parse(s.start) / 1000, end: s.end ? Date.parse(s.end) / 1000 : now })).filter((s) => s.end > s.start) };
    });
  }

  private attribute(account: number, day: string, timeZone: string | null) {
    const recorded = this.screen.spans(account, day);
    if (!recorded && !timeZone) throw new HttpError(400, 'Nothing was recorded that day; pass timeZone');
    const bounds = recorded ?? { ...dayBounds(day, timeZone!), timeZone: timeZone!, spans: [] };
    const projects = this.projects(account), rules = this.rules(account);
    const periods = this.periods(account, bounds.dayStart, bounds.dayEnd);
    const attribution = attributeDay({ date: day, dayStart: bounds.dayStart, dayEnd: bounds.dayEnd, spans: bounds.spans, projects, rules, periods,
      timers: this.timers(account, bounds.dayStart, bounds.dayEnd, projects) });
    return { date: day, dayStart: bounds.dayStart, dayEnd: bounds.dayEnd, timeZone: bounds.timeZone, spans: bounds.spans, periods, ...attribution };
  }

  /** One day's spans with each moment's project, task, source and reason, plus totals. */
  day(account: number, query: URLSearchParams) {
    const day = date.parse(query.get('date') ?? ''), timeZone = query.get('timeZone');
    return this.attribute(account, day, timeZone === null ? null : zone.parse(timeZone));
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
      const { pieces: _p, spans: _s, periods: _r, dayStart: _a, dayEnd: _b, timeZone: _z, date: _d, ...totals } = this.attribute(account, day, timeZone);
      return { date: day, ...totals };
    });
    return { from, to, days: rows, ...mergeAttributionTotals(rows) };
  }
}
