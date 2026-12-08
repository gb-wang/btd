import { z } from 'zod';
import type { Goal } from '@btd/shared/goals';
import { HttpError } from './contract';
import type { TaskDatabase } from './store';

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((v) => !Number.isNaN(Date.parse(v + 'T00:00:00Z')) && new Date(v + 'T00:00:00Z').toISOString().startsWith(v), 'expected a real day');
const title = z.string().trim().min(1).max(200);
const why = z.string().trim().max(2000);
const progress = z.number().int().min(0).max(100);
const id = z.string().min(1).max(100);
export const goalCreate = z.object({ title, why: why.nullable().optional(), targetDate: day.nullable().optional(), progress: progress.optional() }).strict();
export const goalUpdate = z.object({ id, title: title.optional(), why: why.nullable().optional(), targetDate: day.nullable().optional(), progress: progress.optional() }).strict();
export const goalPin = z.object({ id, pinned: z.boolean() }).strict();
export const goalReorder = z.object({ ids: z.array(id).max(200) }).strict();
export const goalArchive = z.object({ id, archived: z.boolean().default(true) }).strict();

type Row = { id: string; title: string; why: string | null; targetDate: string | null; progress: number; pinOrder: number | null; archivedAt: string | null; createdAt: string; updatedAt: string };
const view = (r: Row): Goal => ({ id: r.id, title: r.title, why: r.why, targetDate: r.targetDate, progress: r.progress, pinned: r.pinOrder !== null,
  pinOrder: r.pinOrder, archivedAt: r.archivedAt, createdAt: r.createdAt, updatedAt: r.updatedAt });

/**
 * Card 33: the owner's long term goals. Pinned goals lead the list in the owner's order (pinOrder
 * 0, 1, 2…), then the rest oldest first. Goals are archived, never deleted.
 */
export class Goals {
  constructor(private readonly store: TaskDatabase) {
    store.db.exec(`CREATE TABLE IF NOT EXISTS goals(account INTEGER NOT NULL,id TEXT NOT NULL,title TEXT NOT NULL,why TEXT,targetDate TEXT,
      progress INTEGER NOT NULL DEFAULT 0,pinOrder INTEGER,archivedAt TEXT,createdAt TEXT NOT NULL,updatedAt TEXT NOT NULL,PRIMARY KEY(account,id))`);
  }
  private get db() { return this.store.db; }
  private row(account: number, goal: string) {
    const r = this.db.query('SELECT * FROM goals WHERE account=? AND id=?').get(account, goal) as Row | null;
    if (!r) throw new HttpError(404, 'No such goal');
    return r;
  }
  private changed(account: number, goal: string) { this.store.publishChange(account); return { goal: view(this.row(account, goal)) }; }
  list(account: number, archived = false): { goals: Goal[] } {
    const rows = this.db.query(`SELECT * FROM goals WHERE account=? ${archived ? '' : 'AND archivedAt IS NULL'}
      ORDER BY pinOrder IS NULL, pinOrder, createdAt, rowid`).all(account) as Row[];
    return { goals: rows.map(view) };
  }
  create(account: number, value: unknown) {
    const input = goalCreate.parse(value), goal = crypto.randomUUID(), now = this.store.now().toISOString();
    this.db.query('INSERT INTO goals(account,id,title,why,targetDate,progress,createdAt,updatedAt) VALUES (?,?,?,?,?,?,?,?)')
      .run(account, goal, input.title, input.why || null, input.targetDate ?? null, input.progress ?? 0, now, now);
    return this.changed(account, goal);
  }
  update(account: number, value: unknown) {
    const input = goalUpdate.parse(value), before = this.row(account, input.id);
    this.db.query('UPDATE goals SET title=?,why=?,targetDate=?,progress=?,updatedAt=? WHERE account=? AND id=?').run(input.title ?? before.title,
      input.why === undefined ? before.why : input.why || null, input.targetDate === undefined ? before.targetDate : input.targetDate,
      input.progress ?? before.progress, this.store.now().toISOString(), account, input.id);
    return this.changed(account, input.id);
  }
  /** Pinning puts the goal last among the pinned; unpinning closes the gap it leaves. */
  pin(account: number, value: unknown) {
    const input = goalPin.parse(value), before = this.row(account, input.id);
    if (input.pinned === (before.pinOrder !== null)) return { goal: view(before) };
    this.db.transaction(() => {
      if (input.pinned) {
        const { next } = this.db.query('SELECT COALESCE(MAX(pinOrder)+1,0) next FROM goals WHERE account=?').get(account) as { next: number };
        this.db.query('UPDATE goals SET pinOrder=?,updatedAt=? WHERE account=? AND id=?').run(next, this.store.now().toISOString(), account, input.id);
      } else {
        this.db.query('UPDATE goals SET pinOrder=NULL,updatedAt=? WHERE account=? AND id=?').run(this.store.now().toISOString(), account, input.id);
        this.db.query('UPDATE goals SET pinOrder=pinOrder-1 WHERE account=? AND pinOrder>?').run(account, before.pinOrder);
      }
    })();
    return this.changed(account, input.id);
  }
  /** `ids` is the new order of the pinned goals: every pinned goal once, and nothing else. */
  reorder(account: number, value: unknown) {
    const { ids } = goalReorder.parse(value);
    const pinned = (this.db.query('SELECT id FROM goals WHERE account=? AND pinOrder IS NOT NULL').all(account) as { id: string }[]).map((r) => r.id);
    if (new Set(ids).size !== ids.length || ids.length !== pinned.length || ids.some((g) => !pinned.includes(g))) {
      throw new HttpError(400, 'ids must list every pinned goal once, and only pinned goals');
    }
    this.db.transaction(() => { ids.forEach((g, i) => this.db.query('UPDATE goals SET pinOrder=? WHERE account=? AND id=?').run(i, account, g)); })();
    this.store.publishChange(account);
    return this.list(account);
  }
  archive(account: number, value: unknown) {
    const input = goalArchive.parse(value);
    // An archived goal leaves the pinned order, so reorder never has to name a hidden goal.
    if (input.archived && this.row(account, input.id).pinOrder !== null) this.pin(account, { id: input.id, pinned: false });
    this.db.query('UPDATE goals SET archivedAt=?,updatedAt=? WHERE account=? AND id=?')
      .run(input.archived ? this.store.now().toISOString() : null, this.store.now().toISOString(), account, input.id);
    return this.changed(account, input.id);
  }
}
