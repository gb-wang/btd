import { z } from 'zod';
import { projectKey } from '@btd/shared/projects';
import { planeOpen, type PlaneFeed, type PlaneItem, type PlaneProject } from '@btd/shared/plane';
import {
  DEFAULT_STATES, FIRST_SORT_ORDER, PRIORITIES, SORT_ORDER_GAP, STATE_GROUPS, isClosedGroup,
  type Label, type State, type StateGroup, type WorkItem, type WorkItemActivity, type WorkItemFeed, type WorkItemProject,
} from '@btd/shared/work-items';
import { HttpError } from './contract';
import type { TaskDatabase } from './store';

/**
 * btd's tasks, shaped like Plane's work items (docs/adr/0003-plane-shaped-tasks.md).
 * The rules are rewritten from Plane's Django models (apps/api/plane/db/models/issue.py
 * and state.py at makeplane/plane 618d0eb):
 *
 * - a new project gets Plane's default states; a new item without a state gets the
 *   project's default state, else its first;
 * - sequence ids count up per project and are never reused, even after a delete;
 * - a new item sorts after the last one in its state (largest + 10,000, else 65,535);
 * - entering a completed state sets completed_at, any other state clears it, and
 *   nothing else touches it;
 * - only completed or cancelled items can be archived, and archived items are read only.
 *
 * btd's own choices: a sub-item's parent is in the same project and no item is its own
 * ancestor; deleting an item is soft and detaches its sub-items. An item in a backlog state
 * that gets a due date moves to the project's Todo (its unstarted state), unless the same
 * write names a state. Moving an item to another project gives it a new key, the state of
 * the same group there, the labels of the same names, no parent, and detaches its sub-items.
 *
 * Projects are the existing btd projects (store.ts, projects.ts), so screen-time rules,
 * periods and timer sessions keep naming them by tag. Each project gets a stable id here.
 */
const uuid = z.string().uuid();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((s) => {
  const value = new Date(s + 'T12:00:00Z');
  return !Number.isNaN(value.valueOf()) && value.toISOString().slice(0, 10) === s;
}, 'Invalid date');
const name = z.string().trim().min(1).max(255).refine((s) => !/[\r\n]/.test(s), 'One line');
const description = z.string().max(100_000);
const color = z.string().regex(/^#[0-9A-Fa-f]{6}$/);
const priority = z.enum(PRIORITIES);
const sortOrder = z.number().finite();
const labelIds = z.array(uuid).max(100);

export const createInput = z.object({
  /** A client may choose the id so a retried create is not duplicated. */
  id: uuid.optional(), project_id: uuid, name, description: description.optional(), state_id: uuid.optional(), priority: priority.optional(),
  label_ids: labelIds.optional(), parent_id: uuid.nullable().optional(), start_date: day.nullable().optional(), target_date: day.nullable().optional(),
  sort_order: sortOrder.optional(),
}).strict();
export const updateInput = z.object({
  id: uuid, project_id: uuid.optional(), name: name.optional(), description: description.optional(), state_id: uuid.optional(), priority: priority.optional(),
  label_ids: labelIds.optional(), parent_id: uuid.nullable().optional(), start_date: day.nullable().optional(), target_date: day.nullable().optional(),
  sort_order: sortOrder.optional(),
}).strict();
export const idInput = z.object({ id: uuid }).strict();
export const stateCreate = z.object({ project_id: uuid, name: z.string().trim().min(1).max(100), color, group: z.enum(STATE_GROUPS), sequence: z.number().finite().optional(), default: z.boolean().optional() }).strict();
export const stateUpdate = z.object({ id: uuid, name: z.string().trim().min(1).max(100).optional(), color: color.optional(), group: z.enum(STATE_GROUPS).optional(), sequence: z.number().finite().optional(), default: z.literal(true).optional() }).strict();
export const labelCreate = z.object({ project_id: uuid, name: z.string().trim().min(1).max(255), color: color.optional(), parent: uuid.nullable().optional(), sort_order: sortOrder.optional() }).strict();
export const labelUpdate = z.object({ id: uuid, name: z.string().trim().min(1).max(255).optional(), color: color.optional(), parent: uuid.nullable().optional(), sort_order: sortOrder.optional() }).strict();

/** The old Plane-mirror routes, kept until the SwiftUI apps and the old web client are retired. */
export const legacyCreate = z.object({ projectId: uuid, title: name, due: day.nullable().optional(), start: day.nullable().optional(), priority: priority.optional(), stateId: uuid.optional() }).strict();
export const legacyUpdate = z.object({ id: uuid, title: name.optional(), due: day.nullable().optional(), start: day.nullable().optional(), priority: priority.optional(),
  stateId: uuid.optional(), done: z.boolean().optional() }).strict().refine((v) => !(v.stateId && v.done !== undefined), 'Pass stateId or done, not both');

type ProjectRow = { id: string; tag: string; name: string | null; color: string; archivedOn: string | null };
type ItemRow = {
  id: string; project: string; sequence: number; name: string; description: string; state: string; priority: WorkItem['priority'];
  parent: string | null; startDate: string | null; targetDate: string | null; sortOrder: number; completedAt: string | null;
  archivedAt: string | null; createdAt: string; updatedAt: string;
};
type StateRow = { id: string; project: string; name: string; color: string; grp: StateGroup; sequence: number; isDefault: number };
type LabelRow = { id: string; project: string; name: string; color: string; sortOrder: number; parent: string | null };
const shift = (date: string, days: number) => new Date(Date.parse(date + 'T12:00:00Z') + days * 86400000).toISOString().slice(0, 10);
const LABEL_COLOR = '#8A8F98';

export class WorkItems {
  constructor(private readonly store: TaskDatabase) {
    const db = store.db;
    const projectColumns = db.query('PRAGMA table_info(projects)').all() as { name: string }[];
    if (!projectColumns.some((c) => c.name === 'id')) db.exec('ALTER TABLE projects ADD COLUMN id TEXT');
    if (!projectColumns.some((c) => c.name === 'lastSequence')) db.exec('ALTER TABLE projects ADD COLUMN lastSequence INTEGER NOT NULL DEFAULT 0');
    db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS projects_id ON projects(account,id);
      CREATE TABLE IF NOT EXISTS workStates(account INTEGER NOT NULL,id TEXT NOT NULL,project TEXT NOT NULL,name TEXT NOT NULL,color TEXT NOT NULL,
        grp TEXT NOT NULL,sequence REAL NOT NULL,isDefault INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(account,id));
      CREATE UNIQUE INDEX IF NOT EXISTS workStates_name ON workStates(account,project,name);
      CREATE TABLE IF NOT EXISTS workLabels(account INTEGER NOT NULL,id TEXT NOT NULL,project TEXT NOT NULL,name TEXT NOT NULL,color TEXT NOT NULL,
        sortOrder REAL NOT NULL,parent TEXT,PRIMARY KEY(account,id));
      CREATE UNIQUE INDEX IF NOT EXISTS workLabels_name ON workLabels(account,project,name);
      CREATE TABLE IF NOT EXISTS workItems(account INTEGER NOT NULL,id TEXT NOT NULL,project TEXT NOT NULL,sequence INTEGER NOT NULL,name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',state TEXT NOT NULL,priority TEXT NOT NULL,parent TEXT,startDate TEXT,targetDate TEXT,sortOrder REAL NOT NULL,
        completedAt TEXT,archivedAt TEXT,deletedAt TEXT,createdAt TEXT NOT NULL,updatedAt TEXT NOT NULL,PRIMARY KEY(account,id));
      CREATE UNIQUE INDEX IF NOT EXISTS workItems_sequence ON workItems(account,project,sequence);
      CREATE INDEX IF NOT EXISTS workItems_target ON workItems(account,targetDate);
      CREATE INDEX IF NOT EXISTS workItems_completed ON workItems(account,completedAt);
      CREATE INDEX IF NOT EXISTS workItems_parent ON workItems(account,parent);
      CREATE TABLE IF NOT EXISTS workItemLabels(account INTEGER NOT NULL,item TEXT NOT NULL,label TEXT NOT NULL,PRIMARY KEY(account,item,label));
      CREATE TABLE IF NOT EXISTS workActivity(account INTEGER NOT NULL,id TEXT NOT NULL,item TEXT NOT NULL,verb TEXT NOT NULL,field TEXT,
        old TEXT,new TEXT,at TEXT NOT NULL,PRIMARY KEY(account,id));
      CREATE INDEX IF NOT EXISTS workActivity_item ON workActivity(account,item,at);`);
    this.revisions();
    this.dueToTodo();
  }
  /**
   * A revision per account, and on each item the revision of its last change, so a client
   * can ask for only what changed since its copy (`feed` with `since`). Triggers keep them,
   * so no write path can forget to: an item's own row, its labels, its parent's sub-item count
   * (a child added, moved or deleted) and its key (the project's tag renamed) all count as a
   * change to it. Items are only ever deleted softly, so a deletion is a change too.
   */
  private revisions() {
    const db = this.db;
    if (!(db.query('PRAGMA table_info(workItems)').all() as { name: string }[]).some((c) => c.name === 'rev')) {
      db.exec('ALTER TABLE workItems ADD COLUMN rev INTEGER NOT NULL DEFAULT 0');
    }
    // Each trigger bumps the account's revision, then stamps the rows it touched with it.
    // The stamping updates do not fire the item trigger again: it runs only when rev is untouched.
    const bump = (account: string) => `INSERT OR IGNORE INTO workRevisions VALUES (${account},0);
        UPDATE workRevisions SET rev=rev+1 WHERE account=${account};`;
    const rev = (account: string) => `(SELECT rev FROM workRevisions WHERE account=${account})`;
    db.exec(`CREATE TABLE IF NOT EXISTS workRevisions(account INTEGER PRIMARY KEY,rev INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS workItems_rev ON workItems(account,rev);
      CREATE TRIGGER IF NOT EXISTS workItems_rev_insert AFTER INSERT ON workItems BEGIN ${bump('NEW.account')}
        UPDATE workItems SET rev=${rev('NEW.account')} WHERE account=NEW.account AND (id=NEW.id OR id=NEW.parent);
      END;
      CREATE TRIGGER IF NOT EXISTS workItems_rev_update AFTER UPDATE ON workItems WHEN NEW.rev IS OLD.rev BEGIN ${bump('NEW.account')}
        UPDATE workItems SET rev=${rev('NEW.account')} WHERE account=NEW.account AND (id=NEW.id
          OR ((OLD.parent IS NOT NEW.parent OR OLD.deletedAt IS NOT NEW.deletedAt) AND (id=OLD.parent OR id=NEW.parent)));
      END;
      CREATE TRIGGER IF NOT EXISTS workItemLabels_rev_insert AFTER INSERT ON workItemLabels BEGIN ${bump('NEW.account')}
        UPDATE workItems SET rev=${rev('NEW.account')} WHERE account=NEW.account AND id=NEW.item;
      END;
      CREATE TRIGGER IF NOT EXISTS workItemLabels_rev_delete AFTER DELETE ON workItemLabels BEGIN ${bump('OLD.account')}
        UPDATE workItems SET rev=${rev('OLD.account')} WHERE account=OLD.account AND id=OLD.item;
      END;
      CREATE TRIGGER IF NOT EXISTS projects_rev_tag AFTER UPDATE OF tag ON projects WHEN NEW.tag IS NOT OLD.tag AND NEW.id IS NOT NULL BEGIN ${bump('NEW.account')}
        UPDATE workItems SET rev=${rev('NEW.account')} WHERE account=NEW.account AND project=NEW.id;
      END;`);
  }
  /** The account's revision, as a cursor that also names this database and the account. */
  private revision(account: number): number {
    return (this.db.query('SELECT rev FROM workRevisions WHERE account=?').get(account) as { rev: number } | null)?.rev ?? 0;
  }
  /** Once per database: open backlog items that already have a due date move to Todo. */
  private dueToTodo() {
    const done = 'workItems.dueToTodo';
    if (this.db.query('SELECT 1 FROM meta WHERE key=?').get(done)) return;
    this.db.transaction(() => {
      const rows = this.db.query(`SELECT i.account,i.id,i.project,i.state FROM workItems i JOIN workStates s ON s.account=i.account AND s.id=i.state
        WHERE i.targetDate IS NOT NULL AND i.deletedAt IS NULL AND i.archivedAt IS NULL AND s.grp='backlog'`).all() as { account: number; id: string; project: string; state: string }[];
      for (const r of rows) {
        const todo = this.todoState(r.account, r.project);
        if (!todo) continue;
        this.db.query('UPDATE workItems SET state=?,updatedAt=? WHERE account=? AND id=?').run(todo.id, this.now(), r.account, r.id);
        this.record(r.account, r.id, 'updated', 'state', r.state, todo.id);
      }
      this.db.query('INSERT INTO meta VALUES (?,?)').run(done, this.now());
    })();
  }
  private get db() { return this.store.db; }
  private now() { return this.store.now().toISOString(); }

  // MARK: Projects and their states

  /** Every project has an id and states before anything reads or writes work items. */
  private prepare(account: number) {
    for (const row of this.db.query('SELECT key FROM projects WHERE account=? AND id IS NULL').all(account) as { key: string }[]) {
      this.db.query('UPDATE projects SET id=? WHERE account=? AND key=?').run(crypto.randomUUID(), account, row.key);
    }
    const bare = this.db.query('SELECT p.id FROM projects p WHERE p.account=? AND NOT EXISTS (SELECT 1 FROM workStates s WHERE s.account=p.account AND s.project=p.id)').all(account) as { id: string }[];
    for (const { id } of bare) {
      for (const state of DEFAULT_STATES) {
        this.db.query('INSERT INTO workStates VALUES (?,?,?,?,?,?,?,?)').run(account, crypto.randomUUID(), id, state.name, state.color, state.group, state.sequence, state.default ? 1 : 0);
      }
    }
  }
  private projectRows(account: number) {
    return this.db.query('SELECT id,tag,name,color,archivedOn FROM projects WHERE account=? ORDER BY key').all(account) as ProjectRow[];
  }
  private project(account: number, id: string, writable = false): ProjectRow {
    const row = this.db.query('SELECT id,tag,name,color,archivedOn FROM projects WHERE account=? AND id=?').get(account, id) as ProjectRow | null;
    if (!row) throw new HttpError(404, 'Unknown project');
    if (writable && row.archivedOn) throw new HttpError(409, 'This project is archived');
    return row;
  }
  private projectOut(row: ProjectRow): WorkItemProject {
    return { id: row.id, identifier: row.tag, name: row.name ?? row.tag, color: row.color, archived_on: row.archivedOn };
  }
  private stateOut(row: StateRow): State {
    return { id: row.id, project_id: row.project, name: row.name, color: row.color, group: row.grp, sequence: row.sequence, default: !!row.isDefault };
  }
  private states(account: number, project?: string): State[] {
    const rows = project
      ? this.db.query('SELECT * FROM workStates WHERE account=? AND project=? ORDER BY sequence,name').all(account, project)
      : this.db.query('SELECT * FROM workStates WHERE account=? ORDER BY project,sequence,name').all(account);
    return (rows as StateRow[]).map((r) => this.stateOut(r));
  }
  private state(account: number, id: string): State {
    const row = this.db.query('SELECT * FROM workStates WHERE account=? AND id=?').get(account, id) as StateRow | null;
    if (!row) throw new HttpError(404, 'Unknown state');
    return this.stateOut(row);
  }
  /** Plane's `_ensure_default_state`: the default state, else the first. */
  private defaultState(account: number, project: string): State {
    const states = this.states(account, project);
    const state = states.find((s) => s.default) ?? states[0];
    if (!state) throw new HttpError(409, 'This project has no states');
    return state;
  }
  /** Where a dated backlog item goes: the default unstarted state, else the first. */
  private todoState(account: number, project: string): State | null {
    const open = this.states(account, project).filter((s) => s.group === 'unstarted');
    return open.find((s) => s.default) ?? open[0] ?? null;
  }
  /** A moved item's state: the same group's default there, else its first, else the default. */
  private sameGroupState(account: number, project: string, group: StateGroup): State {
    const like = this.states(account, project).filter((s) => s.group === group);
    return like.find((s) => s.default) ?? like[0] ?? this.defaultState(account, project);
  }
  private labelOut(row: LabelRow): Label {
    return { id: row.id, project_id: row.project, name: row.name, color: row.color, sort_order: row.sortOrder, parent: row.parent };
  }
  private labels(account: number): Label[] {
    return (this.db.query('SELECT * FROM workLabels WHERE account=? ORDER BY project,sortOrder,name').all(account) as LabelRow[]).map((r) => this.labelOut(r));
  }
  private label(account: number, id: string): Label {
    const row = this.db.query('SELECT * FROM workLabels WHERE account=? AND id=?').get(account, id) as LabelRow | null;
    if (!row) throw new HttpError(404, 'Unknown label');
    return this.labelOut(row);
  }

  // MARK: Reading

  private row(account: number, id: string): ItemRow {
    const row = this.db.query('SELECT * FROM workItems WHERE account=? AND id=? AND deletedAt IS NULL').get(account, id) as ItemRow | null;
    if (!row) throw new HttpError(404, 'Work item not found');
    return row;
  }
  private out(account: number, rows: ItemRow[]): WorkItem[] {
    if (!rows.length) return [];
    const tags = new Map(this.projectRows(account).map((p) => [p.id, p.tag]));
    const labels = new Map<string, string[]>();
    for (const r of this.db.query('SELECT item,label FROM workItemLabels WHERE account=? ORDER BY label').all(account) as { item: string; label: string }[]) {
      labels.set(r.item, [...labels.get(r.item) ?? [], r.label]);
    }
    const children = new Map((this.db.query('SELECT parent,COUNT(*) n FROM workItems WHERE account=? AND parent IS NOT NULL AND deletedAt IS NULL GROUP BY parent').all(account) as { parent: string; n: number }[])
      .map((r) => [r.parent, r.n]));
    return rows.map((r) => ({
      id: r.id, project_id: r.project, sequence_id: r.sequence, key: `${tags.get(r.project) ?? 'ITEM'}-${r.sequence}`, name: r.name, description: r.description,
      state_id: r.state, priority: r.priority, label_ids: labels.get(r.id) ?? [], parent_id: r.parent, sub_issues_count: children.get(r.id) ?? 0,
      start_date: r.startDate, target_date: r.targetDate, sort_order: r.sortOrder, completed_at: r.completedAt, archived_at: r.archivedAt,
      created_at: r.createdAt, updated_at: r.updatedAt,
    }));
  }
  private one(account: number, id: string): WorkItem { return this.out(account, [this.row(account, id)])[0]!; }

  /**
   * Every item that is not archived, with the projects, states and labels needed to draw them.
   * `project_id` narrows to one project; `archived=1` lists archived items instead; `from` and
   * `to` keep items due, starting or completed in those local days (a day of slack each side,
   * since clients place completed_at in their own time zone).
   */
  feed(account: number, query: URLSearchParams): WorkItemFeed & { cursor: string; full: boolean; removed: string[] } {
    this.prepare(account);
    const now = this.revision(account);
    const cursor = `${this.store.epoch}.${account}.${now}`;
    // `since`, a cursor from an earlier answer of this whole feed: only the items changed after it,
    // with `removed` the ones archived or deleted since. A cursor from another database or account,
    // or from ahead of this one (a restored backup), gets the whole feed with `full: true`.
    const since = query.get('since');
    if (since !== null && !['project_id', 'archived', 'from', 'to'].some((key) => query.has(key))) {
      const [epoch, owner, rev, extra] = since.split('.');
      const from = Number(rev);
      if (extra === undefined && epoch === this.store.epoch && owner === String(account) && Number.isSafeInteger(from) && from >= 0 && from <= now) {
        const changed = this.db.query('SELECT * FROM workItems WHERE account=? AND rev>? ORDER BY project,sortOrder,sequence').all(account, from) as (ItemRow & { deletedAt: string | null })[];
        const live = changed.filter((r) => r.deletedAt === null && r.archivedAt === null);
        return { projects: this.projectRows(account).map((p) => this.projectOut(p)), states: this.states(account), labels: this.labels(account),
          items: this.out(account, live), cursor, full: false, removed: changed.filter((r) => !live.includes(r)).map((r) => r.id) };
      }
    }
    const where = ['account=?', 'deletedAt IS NULL', query.get('archived') === '1' ? 'archivedAt IS NOT NULL' : 'archivedAt IS NULL'];
    const args: (string | number)[] = [account];
    const project = query.get('project_id');
    if (project) { where.push('project=?'); args.push(uuid.parse(project)); }
    const from = query.get('from'), to = query.get('to');
    if (from !== null || to !== null) {
      const a = day.parse(from), b = day.parse(to);
      where.push('((targetDate>=? AND targetDate<=?) OR (startDate>=? AND startDate<=?) OR (completedAt>=? AND completedAt<?))');
      args.push(a, b, a, b, shift(a, -1) + 'T00:00:00.000Z', shift(b, 2) + 'T00:00:00.000Z');
    }
    const rows = this.db.query(`SELECT * FROM workItems WHERE ${where.join(' AND ')} ORDER BY project,sortOrder,sequence`).all(...args) as ItemRow[];
    return { projects: this.projectRows(account).map((p) => this.projectOut(p)), states: this.states(account), labels: this.labels(account), items: this.out(account, rows), cursor, full: true, removed: [] };
  }
  /** One item with its sub-items and history. */
  detail(account: number, id: unknown) {
    this.prepare(account);
    const item = this.one(account, uuid.parse(id));
    const subs = this.db.query('SELECT * FROM workItems WHERE account=? AND parent=? AND deletedAt IS NULL ORDER BY sortOrder,sequence').all(account, item.id) as ItemRow[];
    const activity = (this.db.query('SELECT * FROM workActivity WHERE account=? AND item=? ORDER BY at,rowid').all(account, item.id) as
      { id: string; item: string; verb: WorkItemActivity['verb']; field: string | null; old: string | null; new: string | null; at: string }[])
      .map((r): WorkItemActivity => ({ id: r.id, issue_id: r.item, verb: r.verb, field: r.field, old_value: r.old, new_value: r.new, created_at: r.at }));
    return { item, sub_items: this.out(account, subs), activity };
  }
  /** An item's id from its id or its key (`BTD-12`, any case), archived items included; for the MCP tools. */
  resolve(account: number, ref: string): string {
    this.prepare(account);
    const text = ref.trim();
    if (uuid.safeParse(text).success) return this.row(account, text).id;
    const match = /^(.+)-(\d+)$/.exec(text);
    if (!match) throw new HttpError(400, 'Name a work item by its key, like BTD-12, or by its id');
    const row = this.db.query(`SELECT i.id FROM workItems i JOIN projects p ON p.account=i.account AND p.id=i.project
      WHERE i.account=? AND lower(p.tag)=lower(?) AND i.sequence=? AND i.deletedAt IS NULL`).get(account, match[1]!, Number(match[2])) as { id: string } | null;
    if (!row) throw new HttpError(404, `No work item ${text}`);
    return row.id;
  }
  /** How many items entered a completed state between two Unix seconds and are still there. */
  finishedBetween(account: number, from: number, to: number): number {
    return (this.db.query(`SELECT COUNT(*) AS n FROM workItems i JOIN workStates s ON s.account=i.account AND s.id=i.state
      WHERE i.account=? AND i.deletedAt IS NULL AND s.grp='completed' AND i.completedAt>=? AND i.completedAt<?`)
      .get(account, new Date(from * 1000).toISOString(), new Date(to * 1000).toISOString()) as { n: number }).n;
  }
  /** The title of a work item, for timer sessions; null when it is gone. */
  title(account: number, id: string): string | null {
    return (this.db.query('SELECT name FROM workItems WHERE account=? AND id=? AND deletedAt IS NULL').get(account, id) as { name: string } | null)?.name ?? null;
  }
  /** Projects that still hold work items cannot become plain tags. */
  projectHasItems(account: number, key: string): boolean {
    return !!this.db.query('SELECT 1 FROM workItems i JOIN projects p ON p.account=i.account AND p.id=i.project WHERE i.account=? AND p.key=? AND i.deletedAt IS NULL LIMIT 1').get(account, key);
  }

  // MARK: Writing items

  private record(account: number, item: string, verb: WorkItemActivity['verb'], field: string | null = null, old: unknown = null, next: unknown = null) {
    const text = (v: unknown) => v === null || v === undefined ? null : (typeof v === 'string' ? v : JSON.stringify(v)).slice(0, 2000);
    this.db.query('INSERT INTO workActivity VALUES (?,?,?,?,?,?,?,?)').run(account, crypto.randomUUID(), item, verb, field, text(old), text(next), this.now());
  }
  private checkLabels(account: number, project: string, ids: string[]) {
    for (const id of ids) if (this.label(account, id).project_id !== project) throw new HttpError(400, 'That label is in another project');
  }
  /** Same project, not deleted, and no item may become its own ancestor. */
  private checkParent(account: number, project: string, item: string | null, parent: string) {
    const target = this.row(account, parent);
    if (target.project !== project) throw new HttpError(400, 'A sub-item must be in its parent\'s project');
    for (let at: string | null = parent, hops = 0; at; hops++) {
      if (at === item || hops > 1000) throw new HttpError(400, 'An item cannot be its own ancestor');
      at = (this.db.query('SELECT parent FROM workItems WHERE account=? AND id=?').get(account, at) as { parent: string | null } | null)?.parent ?? null;
    }
  }
  private checkDates(start: string | null, target: string | null) {
    if (start && target && start > target) throw new HttpError(400, 'The start date is after the target date');
  }
  private setLabels(account: number, item: string, ids: string[]) {
    this.db.query('DELETE FROM workItemLabels WHERE account=? AND item=?').run(account, item);
    for (const id of new Set(ids)) this.db.query('INSERT INTO workItemLabels VALUES (?,?,?)').run(account, item, id);
  }

  create(account: number, value: unknown): { item: WorkItem } {
    const input = createInput.parse(value);
    this.prepare(account);
    if (input.id) {
      const existing = this.db.query('SELECT * FROM workItems WHERE account=? AND id=?').get(account, input.id) as (ItemRow & { deletedAt: string | null }) | null;
      if (existing) {
        if (existing.project !== input.project_id || existing.name !== input.name) throw new HttpError(409, 'Work item id reused for another item');
        if (existing.deletedAt) throw new HttpError(409, 'This work item was deleted');
        return { item: this.one(account, input.id) };
      }
    }
    const project = this.project(account, input.project_id, true);
    const start = input.start_date ?? null, target = input.target_date ?? null;
    let state = input.state_id ? this.state(account, input.state_id) : this.defaultState(account, project.id);
    if (state.project_id !== project.id) throw new HttpError(400, 'That state is in another project');
    if (!input.state_id && target && state.group === 'backlog') state = this.todoState(account, project.id) ?? state;
    this.checkDates(start, target);
    if (input.label_ids) this.checkLabels(account, project.id, input.label_ids);
    const id = input.id ?? crypto.randomUUID(), now = this.now();
    if (input.parent_id) this.checkParent(account, project.id, id, input.parent_id);
    this.db.transaction(() => {
      const { lastSequence } = this.db.query('UPDATE projects SET lastSequence=lastSequence+1 WHERE account=? AND id=? RETURNING lastSequence').get(account, project.id) as { lastSequence: number };
      const largest = (this.db.query('SELECT MAX(sortOrder) m FROM workItems WHERE account=? AND project=? AND state=?').get(account, project.id, state.id) as { m: number | null }).m;
      const order = input.sort_order ?? (largest === null ? FIRST_SORT_ORDER : largest + SORT_ORDER_GAP);
      this.db.query(`INSERT INTO workItems(account,id,project,sequence,name,description,state,priority,parent,startDate,targetDate,sortOrder,completedAt,archivedAt,deletedAt,createdAt,updatedAt)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,NULL,NULL,?,?)`).run(account, id, project.id, lastSequence, input.name, input.description ?? '', state.id, input.priority ?? 'none',
        input.parent_id ?? null, start, target, order, state.group === 'completed' ? now : null, now, now);
      if (input.label_ids) this.setLabels(account, id, input.label_ids);
      this.record(account, id, 'created');
    })();
    this.store.publishChange(account);
    return { item: this.one(account, id) };
  }

  update(account: number, value: unknown): { item: WorkItem } {
    const input = updateInput.parse(value);
    this.prepare(account);
    const before = this.row(account, input.id);
    if (before.archivedAt) throw new HttpError(409, 'Restore this work item before changing it');
    const moving = input.project_id !== undefined && input.project_id !== before.project;
    const project = moving ? input.project_id! : before.project;
    this.project(account, before.project, true);
    if (moving) this.project(account, project, true);
    const target = input.target_date !== undefined ? input.target_date : before.targetDate;
    const start = input.start_date !== undefined ? input.start_date : before.startDate;
    this.checkDates(start, target);

    let stateId = input.state_id;
    if (moving && stateId === undefined) stateId = this.sameGroupState(account, project, this.state(account, before.state).group).id;
    // A due date takes an item out of the backlog, unless this write also names a state.
    if (input.state_id === undefined && input.target_date && input.target_date !== before.targetDate
      && this.state(account, stateId ?? before.state).group === 'backlog') stateId = this.todoState(account, project)?.id ?? stateId;
    const state = stateId !== undefined ? this.state(account, stateId) : null;
    if (state && state.project_id !== project) throw new HttpError(400, 'That state is in another project');

    let labelIds = input.label_ids;
    if (moving && !labelIds) {
      const names = new Map(this.labels(account).filter((l) => l.project_id === project).map((l) => [l.name.toLowerCase(), l.id]));
      const old = this.db.query('SELECT l.name FROM workItemLabels i JOIN workLabels l ON l.account=i.account AND l.id=i.label WHERE i.account=? AND i.item=?').all(account, before.id) as { name: string }[];
      labelIds = old.map((l) => names.get(l.name.toLowerCase())).filter((id): id is string => !!id);
    }
    if (labelIds) this.checkLabels(account, project, labelIds);
    let parentId = input.parent_id;
    if (moving && parentId === undefined && before.parent) parentId = null;
    if (parentId) this.checkParent(account, project, before.id, parentId);
    let sortOrder = input.sort_order;
    if (moving && sortOrder === undefined) {
      const largest = (this.db.query('SELECT MAX(sortOrder) m FROM workItems WHERE account=? AND project=? AND state=?').get(account, project, stateId!) as { m: number | null }).m;
      sortOrder = largest === null ? FIRST_SORT_ORDER : largest + SORT_ORDER_GAP;
    }

    const changes: [column: string, field: string, old: unknown, next: unknown][] = [];
    const change = (column: string, field: string, next: unknown, old: unknown) => { if (next !== undefined && next !== old) changes.push([column, field, old, next]); };
    change('project', 'project', moving ? project : undefined, before.project);
    change('name', 'name', input.name, before.name);
    change('description', 'description', input.description, before.description);
    change('state', 'state', stateId, before.state);
    change('priority', 'priority', input.priority, before.priority);
    change('parent', 'parent', parentId, before.parent);
    change('startDate', 'start_date', input.start_date, before.startDate);
    change('targetDate', 'target_date', input.target_date, before.targetDate);
    change('sortOrder', 'sort_order', sortOrder, before.sortOrder);
    const oldLabels = (this.db.query('SELECT label FROM workItemLabels WHERE account=? AND item=? ORDER BY label').all(account, before.id) as { label: string }[]).map((r) => r.label);
    const newLabels = labelIds ? [...new Set(labelIds)].sort() : null;
    const labelsChanged = !!newLabels && JSON.stringify(newLabels) !== JSON.stringify(oldLabels);
    if (!changes.length && !labelsChanged) return { item: this.one(account, before.id) };

    const now = this.now();
    this.db.transaction(() => {
      // A new key in the new project; the old sequence stays used, as after a delete. It is set
      // with the project in one statement, so the old sequence never meets one already used there.
      const sequence = moving ? (this.db.query('UPDATE projects SET lastSequence=lastSequence+1 WHERE account=? AND id=? RETURNING lastSequence').get(account, project) as { lastSequence: number }).lastSequence : null;
      for (const [column, , , next] of changes) {
        if (column === 'project' && sequence !== null) this.db.query('UPDATE workItems SET project=?,sequence=? WHERE account=? AND id=?').run(next as string, sequence, account, before.id);
        else this.db.query(`UPDATE workItems SET ${column}=? WHERE account=? AND id=?`).run(next as string | number | null, account, before.id);
      }
      if (moving) {
        for (const child of this.db.query('SELECT id FROM workItems WHERE account=? AND parent=? AND deletedAt IS NULL').all(account, before.id) as { id: string }[]) {
          this.db.query('UPDATE workItems SET parent=NULL,updatedAt=? WHERE account=? AND id=?').run(now, account, child.id);
          this.record(account, child.id, 'updated', 'parent', before.id, null);
        }
      }
      // Plane's _sync_completed_at: only a change of state moves completed_at.
      if (state && state.id !== before.state) {
        this.db.query('UPDATE workItems SET completedAt=? WHERE account=? AND id=?').run(state.group === 'completed' ? now : null, account, before.id);
      }
      if (labelsChanged) this.setLabels(account, before.id, newLabels!);
      this.db.query('UPDATE workItems SET updatedAt=? WHERE account=? AND id=?').run(now, account, before.id);
      for (const [, field, old, next] of changes) if (field !== 'sort_order') this.record(account, before.id, 'updated', field, old, next);
      if (labelsChanged) this.record(account, before.id, 'updated', 'labels', oldLabels, newLabels);
    })();
    this.store.publishChange(account);
    return { item: this.one(account, before.id) };
  }

  /** Plane archives only completed or cancelled items. */
  archive(account: number, value: unknown): { item: WorkItem } {
    const { id } = idInput.parse(value), row = this.row(account, id);
    if (row.archivedAt) return { item: this.one(account, id) };
    if (!isClosedGroup(this.state(account, row.state).group)) throw new HttpError(409, 'Only completed or cancelled work items can be archived');
    this.db.transaction(() => {
      this.db.query('UPDATE workItems SET archivedAt=?,updatedAt=? WHERE account=? AND id=?').run(this.now(), this.now(), account, id);
      this.record(account, id, 'archived');
    })();
    this.store.publishChange(account);
    return { item: this.one(account, id) };
  }
  restore(account: number, value: unknown): { item: WorkItem } {
    const { id } = idInput.parse(value), row = this.row(account, id);
    if (!row.archivedAt) return { item: this.one(account, id) };
    this.project(account, row.project, true);
    this.db.transaction(() => {
      this.db.query('UPDATE workItems SET archivedAt=NULL,updatedAt=? WHERE account=? AND id=?').run(this.now(), account, id);
      this.record(account, id, 'restored');
    })();
    this.store.publishChange(account);
    return { item: this.one(account, id) };
  }
  /** Soft delete. The sequence id stays used; sub-items lose their parent. */
  delete(account: number, value: unknown) {
    const { id } = idInput.parse(value), row = this.row(account, id);
    this.project(account, row.project, true);
    this.db.transaction(() => {
      const now = this.now();
      for (const child of this.db.query('SELECT id FROM workItems WHERE account=? AND parent=? AND deletedAt IS NULL').all(account, id) as { id: string }[]) {
        this.db.query('UPDATE workItems SET parent=NULL,updatedAt=? WHERE account=? AND id=?').run(now, account, child.id);
        this.record(account, child.id, 'updated', 'parent', id, null);
      }
      this.db.query('UPDATE workItems SET deletedAt=?,updatedAt=? WHERE account=? AND id=?').run(now, now, account, id);
      this.record(account, id, 'deleted');
    })();
    this.store.publishChange(account);
    return { ok: true };
  }

  // MARK: States and labels

  createState(account: number, value: unknown): { state: State } {
    const input = stateCreate.parse(value);
    this.prepare(account);
    this.project(account, input.project_id, true);
    if (this.states(account, input.project_id).some((s) => s.name.toLowerCase() === input.name.toLowerCase())) throw new HttpError(409, 'A state with that name exists');
    const id = crypto.randomUUID();
    const sequence = input.sequence ?? Math.max(0, ...this.states(account, input.project_id).map((s) => s.sequence)) + SORT_ORDER_GAP;
    this.db.transaction(() => {
      if (input.default) this.db.query('UPDATE workStates SET isDefault=0 WHERE account=? AND project=?').run(account, input.project_id);
      this.db.query('INSERT INTO workStates VALUES (?,?,?,?,?,?,?,?)').run(account, id, input.project_id, input.name, input.color, input.group, sequence, input.default ? 1 : 0);
    })();
    this.store.publishChange(account);
    return { state: this.state(account, id) };
  }
  /**
   * Moving a state to another group does not touch completed_at on its items; Plane only
   * moves completed_at when an item changes state.
   */
  updateState(account: number, value: unknown): { state: State } {
    const input = stateUpdate.parse(value), before = this.state(account, input.id);
    this.project(account, before.project_id, true);
    if (input.name && input.name.toLowerCase() !== before.name.toLowerCase()
      && this.states(account, before.project_id).some((s) => s.name.toLowerCase() === input.name!.toLowerCase())) throw new HttpError(409, 'A state with that name exists');
    this.db.transaction(() => {
      if (input.default) this.db.query('UPDATE workStates SET isDefault=0 WHERE account=? AND project=?').run(account, before.project_id);
      this.db.query('UPDATE workStates SET name=?,color=?,grp=?,sequence=?,isDefault=? WHERE account=? AND id=?').run(input.name ?? before.name, input.color ?? before.color,
        input.group ?? before.group, input.sequence ?? before.sequence, input.default || before.default ? 1 : 0, account, before.id);
    })();
    this.store.publishChange(account);
    return { state: this.state(account, before.id) };
  }
  /** Like Plane: the default state and a state that still holds items cannot be deleted. */
  deleteState(account: number, value: unknown) {
    const { id } = idInput.parse(value), state = this.state(account, id);
    this.project(account, state.project_id, true);
    if (state.default) throw new HttpError(409, 'Make another state the default first');
    if (this.db.query('SELECT 1 FROM workItems WHERE account=? AND state=? AND deletedAt IS NULL LIMIT 1').get(account, id)) throw new HttpError(409, 'Move this state\'s work items first');
    this.db.query('DELETE FROM workStates WHERE account=? AND id=?').run(account, id);
    this.store.publishChange(account);
    return { ok: true };
  }

  createLabel(account: number, value: unknown): { label: Label } {
    const input = labelCreate.parse(value);
    this.prepare(account);
    this.project(account, input.project_id, true);
    if (input.parent && this.label(account, input.parent).project_id !== input.project_id) throw new HttpError(400, 'The parent label is in another project');
    if (this.db.query('SELECT 1 FROM workLabels WHERE account=? AND project=? AND lower(name)=lower(?)').get(account, input.project_id, input.name)) throw new HttpError(409, 'A label with that name exists');
    const largest = (this.db.query('SELECT MAX(sortOrder) m FROM workLabels WHERE account=? AND project=?').get(account, input.project_id) as { m: number | null }).m;
    const id = crypto.randomUUID();
    this.db.query('INSERT INTO workLabels VALUES (?,?,?,?,?,?,?)').run(account, id, input.project_id, input.name, input.color ?? LABEL_COLOR,
      input.sort_order ?? (largest === null ? FIRST_SORT_ORDER : largest + SORT_ORDER_GAP), input.parent ?? null);
    this.store.publishChange(account);
    return { label: this.label(account, id) };
  }
  updateLabel(account: number, value: unknown): { label: Label } {
    const input = labelUpdate.parse(value), before = this.label(account, input.id);
    if (input.parent) {
      if (input.parent === before.id) throw new HttpError(400, 'A label cannot be its own parent');
      if (this.label(account, input.parent).project_id !== before.project_id) throw new HttpError(400, 'The parent label is in another project');
    }
    if (input.name && input.name.toLowerCase() !== before.name.toLowerCase()
      && this.db.query('SELECT 1 FROM workLabels WHERE account=? AND project=? AND lower(name)=lower(?)').get(account, before.project_id, input.name)) throw new HttpError(409, 'A label with that name exists');
    this.db.query('UPDATE workLabels SET name=?,color=?,sortOrder=?,parent=? WHERE account=? AND id=?').run(input.name ?? before.name, input.color ?? before.color,
      input.sort_order ?? before.sort_order, input.parent !== undefined ? input.parent : before.parent, account, before.id);
    this.store.publishChange(account);
    return { label: this.label(account, before.id) };
  }
  /** Removes the label from every item; its child labels move up to its parent. */
  deleteLabel(account: number, value: unknown) {
    const { id } = idInput.parse(value), label = this.label(account, id);
    this.db.transaction(() => {
      this.db.query('UPDATE workLabels SET parent=? WHERE account=? AND parent=?').run(label.parent, account, id);
      this.db.query('DELETE FROM workItemLabels WHERE account=? AND label=?').run(account, id);
      this.db.query('DELETE FROM workLabels WHERE account=? AND id=?').run(account, id);
    })();
    this.store.publishChange(account);
    return { ok: true };
  }

  // MARK: The old Plane-mirror shape

  private legacyProjects(account: number): PlaneProject[] {
    const states = this.states(account);
    return this.projectRows(account).filter((p) => !p.archivedOn).map((p) => ({ id: p.id, identifier: p.tag, name: p.name ?? p.tag, enabled: true,
      states: states.filter((s) => s.project_id === p.id).map((s) => ({ id: s.id, name: s.name, group: s.group, color: s.color, isDefault: s.default, sequence: s.sequence })) }));
  }
  private legacyItems(account: number, items: WorkItem[]): PlaneItem[] {
    const states = new Map(this.states(account).map((s) => [s.id, s]));
    return items.map((item) => {
      const state = states.get(item.state_id);
      return { id: item.id, projectId: item.project_id, identifier: item.key, title: item.name,
        state: state ? { id: state.id, name: state.name, group: state.group, color: state.color } : null, priority: item.priority,
        start: item.start_date, due: item.target_date, completedAt: item.completed_at, updatedAt: item.updated_at,
        assigneeIds: [], parentId: item.parent_id, link: '' };
    });
  }
  /** `GET /api/v1/plane/items`: every open item, or with from and to the items around those days. */
  legacyFeed(account: number, query: URLSearchParams): PlaneFeed {
    const ranged = query.has('from') || query.has('to');
    const feed = this.feed(account, ranged ? new URLSearchParams({ from: query.get('from') ?? '', to: query.get('to') ?? '' }) : new URLSearchParams());
    const items = this.legacyItems(account, feed.items).filter((item) => ranged || planeOpen(item))
      .sort((a, b) => (a.due ?? '￿').localeCompare(b.due ?? '￿') || a.id.localeCompare(b.id));
    return { connected: true, syncedAt: this.now(), error: null, user: null, projects: this.legacyProjects(account), items };
  }
  range(account: number, from: string, to: string): PlaneItem[] {
    return this.legacyFeed(account, new URLSearchParams({ from, to })).items;
  }
  legacyCreate(account: number, value: unknown): { item: PlaneItem } {
    const input = legacyCreate.parse(value);
    const { item } = this.create(account, { project_id: input.projectId, name: input.title, target_date: input.due ?? null, start_date: input.start ?? null,
      ...(input.priority ? { priority: input.priority } : {}), ...(input.stateId ? { state_id: input.stateId } : {}) });
    return { item: this.legacyItems(account, [item])[0]! };
  }
  /** `done: true` moves to the first completed state; `false` to the default open state, else the first unstarted, else the first open. */
  legacyUpdate(account: number, value: unknown): { item: PlaneItem } {
    const input = legacyUpdate.parse(value);
    this.prepare(account);
    let stateId = input.stateId;
    if (input.done !== undefined) {
      const states = this.states(account, this.row(account, input.id).project);
      const open = (s: State) => !isClosedGroup(s.group);
      stateId = (input.done ? states.find((s) => s.group === 'completed')
        : states.find((s) => s.default && open(s)) ?? states.find((s) => s.group === 'unstarted') ?? states.find(open))?.id;
      if (!stateId) throw new HttpError(409, 'This project has no state for that');
    }
    const { item } = this.update(account, { id: input.id, ...(input.title !== undefined ? { name: input.title } : {}),
      ...(input.due !== undefined ? { target_date: input.due } : {}), ...(input.start !== undefined ? { start_date: input.start } : {}),
      ...(input.priority ? { priority: input.priority } : {}), ...(stateId ? { state_id: stateId } : {}) });
    return { item: this.legacyItems(account, [item])[0]! };
  }
}
