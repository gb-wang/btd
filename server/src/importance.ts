import { z } from 'zod';
import type { InboxRow } from '../../shared/lib/mail';
import type { ImportanceBy, Urgency } from '@btd/shared/goals';
import type { TaskDatabase } from './store';

const DAY = 86_400_000;
const daysUntil = (due: string, today: string) => Math.round((Date.parse(due + 'T12:00:00Z') - Date.parse(today + 'T12:00:00Z')) / DAY);

/** Rule fallback for a mail thread: the reason it is important, or null. */
export function mailRule(row: Pick<InboxRow, 'kind' | 'unread' | 'labelIds' | 'newSender' | 'blocked'>): string | null {
  if (row.kind === 'people' && row.unread) return 'Unread mail from a person';
  if (row.labelIds.includes('IMPORTANT') && !row.newSender && !row.blocked) return 'Gmail marked it important';
  return null;
}

/** Rule fallback for an open work item: urgent or high priority, or due within 3 days (late included). */
export function taskRule(item: { priority: string; target_date: string | null }, today: string): string | null {
  if (item.priority === 'urgent') return 'Urgent priority';
  if (item.priority === 'high') return 'High priority';
  if (!item.target_date) return null;
  const n = daysUntil(item.target_date, today);
  return n < 0 ? 'Overdue' : n === 0 ? 'Due today' : n === 1 ? 'Due tomorrow' : n <= 3 ? `Due in ${n} days` : null;
}

export type Mark = { important: boolean; reason: string };
/** An agent's mark wins over the rules, both ways. */
export const decide = (mark: Mark | undefined, rule: string | null): { important: boolean; reason: string | null; by: ImportanceBy } =>
  mark ? { ...mark, by: 'agent' } : { important: rule !== null, reason: rule, by: 'rules' };

/** Color only: late or today, soon = within 3 days, later, none = no date. */
export function urgency(due: string | null, today: string): Urgency {
  if (!due) return 'none';
  const n = daysUntil(due, today);
  return n < 0 ? 'late' : n === 0 ? 'today' : n <= 3 ? 'soon' : 'later';
}

/** Bars: urgent 3, high 2, medium or agent marked 1 (and 1 for anything else shown as important). */
export const level = (priority: string | null, _by: ImportanceBy | null): 1 | 2 | 3 => priority === 'urgent' ? 3 : priority === 'high' ? 2 : 1;

export const markInput = z.object({ kind: z.enum(['mail', 'task']), id: z.string().trim().min(1).max(200),
  important: z.boolean().nullable().describe('true or false overrides the rules; null removes the mark'),
  reason: z.string().trim().min(1).max(200).regex(/^[^\r\n]*$/, 'One line').optional().describe('One line: why') }).strict()
  .refine((v) => v.important === null || v.reason !== undefined, { message: 'A reason is required', path: ['reason'] });

/**
 * Card 34: agents' importance marks (btd's own table; the Plane mirror shapes stay as they are),
 * and which Gmail drafts an agent wrote, for "to review".
 */
export class ImportanceMarks {
  constructor(private readonly store: TaskDatabase) {
    store.db.exec(`CREATE TABLE IF NOT EXISTS importance_marks(account INTEGER NOT NULL,kind TEXT NOT NULL,ref TEXT NOT NULL,important INTEGER NOT NULL,reason TEXT NOT NULL,
      at TEXT NOT NULL,PRIMARY KEY(account,kind,ref));
      CREATE TABLE IF NOT EXISTS agent_drafts(account INTEGER NOT NULL,id TEXT NOT NULL,at TEXT NOT NULL,PRIMARY KEY(account,id));`);
  }
  /** `id` must already be resolved (thread id, work item id). */
  set(account: number, value: unknown) {
    const input = markInput.parse(value);
    if (input.important === null) this.store.db.query('DELETE FROM importance_marks WHERE account=? AND kind=? AND ref=?').run(account, input.kind, input.id);
    else this.store.db.query('INSERT OR REPLACE INTO importance_marks VALUES (?,?,?,?,?,?)')
      .run(account, input.kind, input.id, input.important ? 1 : 0, input.reason!, this.store.now().toISOString());
    this.store.publishChange(account);
    return input;
  }
  get(account: number, kind: 'mail' | 'task', ref: string): Mark | undefined { return this.all(account, kind).get(ref); }
  all(account: number, kind: 'mail' | 'task') {
    const rows = this.store.db.query('SELECT ref,important,reason FROM importance_marks WHERE account=? AND kind=?').all(account, kind) as { ref: string; important: number; reason: string }[];
    return new Map(rows.map((r) => [r.ref, { important: r.important === 1, reason: r.reason }]));
  }
  agentDraft(account: number, id: string) { this.store.db.query('INSERT OR IGNORE INTO agent_drafts VALUES (?,?,?)').run(account, id, this.store.now().toISOString()); }
  agentDrafts(account: number) { return new Set((this.store.db.query('SELECT id FROM agent_drafts WHERE account=?').all(account) as { id: string }[]).map((r) => r.id)); }
}
