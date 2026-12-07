/**
 * What btd's apps notify about, besides event reminders (Settings › Calendar › Reminders):
 * work items close to their due date. The page schedules the due
 * reminders with the system itself (web/src/ui/calendar/reminders.ts); the server only keeps
 * the choice, so every device follows it.
 */
import { z } from 'zod';
import type { TaskDatabase } from './store';

export type DueReminder = { /** Days before the due date, 0 being the day itself. */ days: number[]; /** Local hour, 0 to 23. */ hour: number };
export type NotificationSettings = { due: DueReminder | null };

/** Until the owner chooses: 9:00 on the due day. */
export const DEFAULT_NOTIFICATIONS: NotificationSettings = { due: { days: [0], hour: 9 } };
const KEY = 'notifications';

const input = z.object({
  due: z.object({ days: z.array(z.number().int().min(0).max(7)).min(1).max(3), hour: z.number().int().min(0).max(23) }).strict().nullable().optional(),
}).strict();

export class Notifications {
  constructor(private readonly store: TaskDatabase) {}

  get(account: number): NotificationSettings {
    const row = this.store.db.query('SELECT value FROM settings WHERE account=? AND key=?').get(account, KEY) as { value: string } | null;
    // A stored `rakazo` switch from before ADR 0006 is dropped.
    const { rakazo: _, ...stored } = row ? JSON.parse(row.value) as Partial<NotificationSettings> & { rakazo?: unknown } : {};
    return { ...DEFAULT_NOTIFICATIONS, ...stored };
  }

  /** Changes only the fields given; null turns due reminders off. */
  set(account: number, value: unknown): NotificationSettings {
    const patch = input.parse(value);
    const next = { ...this.get(account), ...patch };
    if (next.due) next.due = { days: [...new Set(next.due.days)].sort((a, b) => b - a), hour: next.due.hour };
    this.store.db.query('INSERT INTO settings VALUES (?,?,?) ON CONFLICT(account,key) DO UPDATE SET value=excluded.value').run(account, KEY, JSON.stringify(next));
    this.store.publishChange(account);
    return next;
  }
}
