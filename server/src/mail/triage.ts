// Card 28: triage, btd's own (Gmail only sees the archive and label changes it causes): set aside, the gatekeeper's sender statuses,
// waiting on reply and follow up reminders, due dates and steps. Dates are days in the owner's time zone, as the calendar uses.
import type { Database } from 'bun:sqlite';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { MailSettings, MailStep, Message, Triage } from '../../../shared/lib/mail';
import { dayIn } from '../booking';

/** Card 49: the undo send hold, in seconds, is a mail setting too; old bodies without it keep the saved one. */
export type MailSettingsFull = MailSettings & { undoSendSeconds: number };
export const MAIL_SETTINGS_DEFAULT: MailSettingsFull = { gatekeeper: true, waitingDays: 3, undoSendSeconds: 10 };
export const STEPS_MAX = 20;
export const STEP_TEXT_MAX = 200;
/** The reminder timer (index.ts) checks every minute. */
export const MAIL_REMIND_MS = 60_000;
export const SettingsInput = z.object({ gatekeeper: z.boolean(), waitingDays: z.number().int().min(1).max(60),
  undoSendSeconds: z.union([z.literal(5), z.literal(10), z.literal(20), z.literal(30)]).optional() }).strict();
export const SendersQuery = z.enum(['allowed', 'blocked', 'new']);
export const DueInput = z.object({ id: z.string().min(1).max(200), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((d) => !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().startsWith(d), 'not a date').nullable(),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable().optional() }).strict();
export const StepsInput = z.object({ id: z.string().min(1).max(200),
  steps: z.array(z.object({ id: z.string().min(1).max(64).optional(), text: z.string().trim().min(1).max(STEP_TEXT_MAX), done: z.boolean() }).strict()).max(STEPS_MAX) }).strict();
export const SenderInput = z.object({ email: z.string().trim().toLowerCase().email().max(320), status: z.enum(['allowed', 'blocked', 'new']) }).strict();

export type Meta = { aside_at: string | null; due_date: string | null; due_time: string | null; steps: string; remind_at: string | null; remind_from_message: string | null; reminded_at: string | null };
const lower = (s: string) => s.toLowerCase();
const inbound = (m: Message, self: string) => !m.labelIds.includes('SENT') && !m.labelIds.includes('DRAFT') && lower(m.from.email) !== lower(self);

export class TriageStore {
  constructor(private readonly db: Database, private readonly now: () => Date, private readonly timeZone: () => string) {
    db.exec(`CREATE TABLE IF NOT EXISTS mail_meta(account INTEGER NOT NULL,thread_id TEXT NOT NULL,aside_at TEXT,due_date TEXT,due_time TEXT,steps TEXT NOT NULL DEFAULT '[]',
        remind_at TEXT,remind_from_message TEXT,reminded_at TEXT,PRIMARY KEY(account,thread_id));
      CREATE TABLE IF NOT EXISTS mail_block_archived(account INTEGER NOT NULL,thread_id TEXT NOT NULL,PRIMARY KEY(account,thread_id));
      CREATE TABLE IF NOT EXISTS mail_senders(account INTEGER NOT NULL,email TEXT NOT NULL,status TEXT NOT NULL,first_seen TEXT NOT NULL,decided_at TEXT,PRIMARY KEY(account,email));`);
    // Senders btd already held before the gatekeeper existed are known, not new.
    if (!db.query('SELECT 1 FROM mail_senders LIMIT 1').get()) {
      db.exec(`INSERT OR IGNORE INTO mail_senders SELECT m.account, lower(json_extract(m.json,'$.from.email')), 'allowed', MIN(m.date), NULL FROM mail_messages m
        WHERE NOT EXISTS (SELECT 1 FROM json_each(m.json,'$.labelIds') WHERE value IN ('SENT','DRAFT')) GROUP BY m.account, lower(json_extract(m.json,'$.from.email'))`);
    }
  }
  settings(account: number): MailSettingsFull {
    const row = this.db.query("SELECT value FROM settings WHERE account=? AND key='mail-triage'").get(account) as { value: string } | null;
    return { ...MAIL_SETTINGS_DEFAULT, ...(row ? JSON.parse(row.value) as Partial<MailSettingsFull> : {}) };
  }
  setSettings(account: number, value: unknown) {
    const s = { ...this.settings(account), ...SettingsInput.parse(value) };
    this.db.query("INSERT INTO settings VALUES (?,'mail-triage',?) ON CONFLICT(account,key) DO UPDATE SET value=excluded.value").run(account, JSON.stringify(s));
    return this.settings(account);
  }
  meta(account: number, id: string): Meta | null {
    return this.db.query('SELECT aside_at,due_date,due_time,steps,remind_at,remind_from_message,reminded_at FROM mail_meta WHERE account=? AND thread_id=?').get(account, id) as Meta | null;
  }
  set(account: number, id: string, values: Partial<Meta>) {
    this.db.query('INSERT OR IGNORE INTO mail_meta(account,thread_id) VALUES (?,?)').run(account, id);
    for (const [k, v] of Object.entries(values)) this.db.query(`UPDATE mail_meta SET ${k}=? WHERE account=? AND thread_id=?`).run(v, account, id);
  }
  steps(value: z.infer<typeof StepsInput>['steps']): MailStep[] { return value.map((s) => ({ id: s.id ?? randomUUID().slice(0, 8), text: s.text, done: s.done })); }
  /** Addresses the owner wrote to (synced Sent mail). */
  private wroteTo(account: number) {
    return new Set((this.db.query(`SELECT DISTINCT lower(json_extract(r.value,'$.email')) e FROM mail_messages m, json_each(m.json,'$.to') r
      WHERE m.account=? AND EXISTS (SELECT 1 FROM json_each(m.json,'$.labelIds') WHERE value='SENT')
      UNION SELECT DISTINCT lower(json_extract(r.value,'$.email')) FROM mail_messages m, json_each(m.json,'$.cc') r
      WHERE m.account=? AND EXISTS (SELECT 1 FROM json_each(m.json,'$.labelIds') WHERE value='SENT')`).all(account, account) as { e: string }[]).map((r) => r.e));
  }
  /** On sync: a sender seen for the first time is new when the gatekeeper is on and the owner never wrote to them. */
  noteSenders(account: number, self: string, messages: Message[]) {
    const fresh = messages.filter((m) => inbound(m, self) && !this.db.query('SELECT 1 FROM mail_senders WHERE account=? AND email=?').get(account, lower(m.from.email)));
    if (!fresh.length) return;
    const on = this.settings(account).gatekeeper, wrote = this.wroteTo(account);
    for (const m of fresh) this.db.query('INSERT OR IGNORE INTO mail_senders VALUES (?,?,?,?,NULL)').run(account, lower(m.from.email), on && !wrote.has(lower(m.from.email)) ? 'new' : 'allowed', m.date);
  }
  /** After a sync: an undecided new sender the owner has since written to is allowed. */
  settle(account: number) {
    const wrote = this.wroteTo(account);
    for (const { email } of this.db.query("SELECT email FROM mail_senders WHERE account=? AND status='new' AND decided_at IS NULL").all(account) as { email: string }[])
      if (wrote.has(email)) this.db.query("UPDATE mail_senders SET status='allowed' WHERE account=? AND email=?").run(account, email);
  }
  setSender(account: number, email: string, status: string) {
    this.db.query('INSERT INTO mail_senders VALUES (?,?,?,?,?) ON CONFLICT(account,email) DO UPDATE SET status=excluded.status,decided_at=excluded.decided_at')
      .run(account, email, status, this.now().toISOString(), this.now().toISOString());
  }
  /** Card 49: senders with one status, newest decision first, named from their latest synced mail (null with no mail left). */
  senders(account: number, status: string) {
    return this.db.query(`SELECT s.email, (SELECT json_extract(m.json,'$.from.name') FROM mail_messages m WHERE m.account=s.account AND lower(json_extract(m.json,'$.from.email'))=s.email
        AND coalesce(json_extract(m.json,'$.from.name'),'')<>'' ORDER BY m.date DESC LIMIT 1) name, coalesce(s.decided_at,s.first_seen) blockedAt
      FROM mail_senders s WHERE s.account=? AND s.status=? ORDER BY coalesce(s.decided_at,s.first_seen) DESC, s.email`).all(account, status) as { email: string; name: string | null; blockedAt: string }[];
  }
  statuses(account: number) {
    return new Map((this.db.query('SELECT email,status FROM mail_senders WHERE account=?').all(account) as { email: string; status: string }[]).map((r) => [r.email, r.status]));
  }
  /** Threads with mail from a blocked sender. */
  blockedThreads(account: number, email?: string) {
    return (this.db.query(`SELECT DISTINCT m.thread_id FROM mail_messages m JOIN mail_senders s ON s.account=m.account AND s.email=lower(json_extract(m.json,'$.from.email'))
      WHERE m.account=? AND s.status='blocked' ${email ? 'AND s.email=?' : ''}`).all(...(email ? [account, email] : [account])) as { thread_id: string }[]).map((r) => r.thread_id);
  }
  /** Card 30: threads a block took out of the Inbox, so unblock can return them; the owner's own move of one forgets it. */
  blockNote(account: number, id: string) { this.db.query('INSERT OR IGNORE INTO mail_block_archived VALUES (?,?)').run(account, id); }
  unblockForget(account: number, id: string) { this.db.query('DELETE FROM mail_block_archived WHERE account=? AND thread_id=?').run(account, id); }
  blockArchived(account: number, email: string) {
    return (this.db.query(`SELECT DISTINCT b.thread_id FROM mail_block_archived b JOIN mail_messages m ON m.account=b.account AND m.thread_id=b.thread_id
      WHERE b.account=? AND lower(json_extract(m.json,'$.from.email'))=?`).all(account, email) as { thread_id: string }[]).map((r) => r.thread_id);
  }
  /** The day and HH:MM in the owner's time zone now. */
  private readonly clocks = new Map<string, Intl.DateTimeFormat>();
  private clock() {
    const t = this.now().valueOf(), zone = this.timeZone();
    if (!this.clocks.has(zone)) this.clocks.set(zone, new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }));
    return { today: dayIn(t, zone), time: this.clocks.get(zone)!.format(t) };
  }
  /** The triage fields of one thread. msgs: its visible messages, oldest first; open: in the Inbox; done: archived after mail came in. */
  of(account: number, threadId: string, msgs: Message[], ctx: { self: string; statuses: Map<string, string>; settings: MailSettings; trash: boolean; done: boolean }):
    Triage & { stepList: MailStep[]; replied: boolean } {
    const m = this.meta(account, threadId), self = ctx.self;
    const theirs = msgs.filter((x) => inbound(x, self)), newest = msgs.at(-1)!;
    const sender = theirs.at(-1)?.from.email;
    const groupKey = lower(sender ?? newest.to[0]?.email ?? newest.from.email);
    const stepList = JSON.parse(m?.steps ?? '[]') as MailStep[];
    const from = m?.remind_from_message ? msgs.find((x) => x.id === m.remind_from_message)?.date ?? null : null;
    const replied = from !== null && theirs.some((x) => x.date > from);
    const age = this.now().valueOf() - Date.parse(newest.date);
    const { today, time } = this.clock();
    const overdue = !!m?.due_date && (m.due_date < today || (m.due_date === today && !!m.due_time && m.due_time <= time));
    return {
      newSender: ctx.settings.gatekeeper && !!sender && ctx.statuses.get(lower(sender)) === 'new',
      blocked: theirs.some((x) => ctx.statuses.get(lower(x.from.email)) === 'blocked'),
      waiting: newest.labelIds.includes('SENT') && age > ctx.settings.waitingDays * 86_400_000 && !ctx.trash && !ctx.done,
      noReply: !!m?.reminded_at && !replied,
      aside: m?.aside_at ?? null,
      due: m?.due_date ? { date: m.due_date, time: m.due_time, overdue } : null,
      steps: stepList.length ? { done: stepList.filter((s) => s.done).length, total: stepList.length } : null,
      remindAt: m?.remind_at ?? null,
      groupKey, stepList, replied,
    };
  }
  /** Card 28 D: reminders whose time has come. */
  due(nowIso: string) {
    return this.db.query('SELECT account,thread_id FROM mail_meta WHERE remind_at IS NOT NULL AND remind_at<=? ORDER BY remind_at').all(nowIso) as { account: number; thread_id: string }[];
  }
  isToday(date: string) { return date === this.clock().today; }
}
