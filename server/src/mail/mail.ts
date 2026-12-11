import { defaultRules, folderSlug, rulesSchema, sortThread, type MailRules } from '../../../shared/lib/mailRules';
// btd's copy of Gmail: store, incremental sync and the inbox. Ported from pigeon's store, sync and loop, from pigeon, same owner.
// Card 19: with gmail.modify btd archives (done), marks read, stars, labels, trashes, snoozes, drafts and sends; pinned senders stay btd's own.
// bodyText is plain text. Card 24: the HTML part is kept sanitized in mail_html, apart from the message json, and its remote images
// load only through btd's signed proxy (imageProxy.ts). Card 26: attachments both ways (attachments.ts), rich MIME (mime.ts), signature and
// contact suggestions (contacts.ts). Card 28: triage (triage.ts) and bulk with undo. Nothing here deletes mail for good.
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { z } from 'zod';
import { classify } from '../../../shared/lib/classify';
import { BULK_ACTIONS, MAIL_FOLDERS, type Address, type Attachment, type Draft, type InboxResponse, type InboxRow, type Label, type MailKind, type Message, type OutboxItem, type Thread, type ThreadResponse } from '../../../shared/lib/mail';
import { HttpError } from '../contract';
import type { GoogleCalendar } from '../google';
import type { TaskDatabase } from '../store';
import type { FakeGmail } from './fakeGmail';
import { GmailApiError, GmailProvider, HistoryExpiredError, htmlToText } from './gmailProvider';
import { ATTACH_MAX, attachmentError, attachmentResponse, OVER_LIMIT, Uploads } from './attachments';
import { suggest } from './contacts';
import { buildMime, type OutFile } from './mime';
import { imagePath, proxyImage } from './imageProxy';
import { PROXIED, sanitizeHtml, withoutImages } from './sanitize';
import { loadSecretKey } from '../secretBox';
import { DueInput, SenderInput, SendersQuery, StepsInput, TriageStore } from './triage';

/** The first sync pulls this many days of INBOX threads; later syncs follow Gmail's history. */
export const MAIL_WINDOW_DAYS = 30;
/** The timer: every connected mailbox syncs this often (index.ts), and on POST /api/v1/mail/sync. */
export const MAIL_SYNC_MS = 5 * 60 * 1000;
const MAIL_SORT_VERSION = '2';
/** The mail tables; Export leaves them out (exportData.ts), since they are a cache of Gmail. */
export const MAIL_TABLES = ['mail_accounts', 'mail_threads', 'mail_messages', 'mail_sync', 'mail_state', 'mail_pinned', 'mail_changes', 'mail_snooze', 'mail_drafts', 'mail_outbox', 'mail_html', 'mail_uploads', 'mail_meta', 'mail_senders', 'mail_block_archived', 'mail_undo', 'mail_sorted', 'mail_rules', 'mail_backfill'] as const;
/** Sanitized HTML over this many bytes is not kept; the client shows the plain text. */
export const MAIL_HTML_MAX = 1_000_000;
/** Undo send: a message without sendAt waits this long in the outbox. */
/** The default undo send hold; card 49 makes it the mail setting undoSendSeconds. */
export const SEND_UNDO_MS = 10_000;
/** The outbox timer (index.ts); snoozes are checked every minute. */
export const MAIL_OUTBOX_MS = 5_000;
export const MAIL_SNOOZE_MS = 60_000;
/** A Gmail error answer is retried this often, then the item stays failed with its error. */
export const SEND_TRIES = 3;
/** Card 39: the first retry waits this long, then twice as long. */
export const SEND_BACKOFF_MS = 30_000;
const RECONNECT = 'Reconnect Gmail to allow changes';
const CUT_OFF = 'btd stopped while sending. Check Sent in Gmail before sending again.';

/** Gmail's category labels; other providers map nothing here and rely on senders. */
const CATEGORY_LABELS: Record<string, MailKind> = { CATEGORY_PERSONAL: 'people', CATEGORY_PROMOTIONS: 'newsletter', CATEGORY_SOCIAL: 'notification', CATEGORY_UPDATES: 'notification', CATEGORY_FORUMS: 'newsletter' };
export const MAIL_SECTIONS = ['pinned', 'people', 'newsletters', 'notifications'] as const;

/** list_mail_threads (MCP) also takes these folders. */
export const MAIL_LIST_FOLDERS = ['archive', 'starred', 'snoozed', 'drafts', 'waiting', 'aside', 'due', 'new_senders', 'blocked'] as const;
/** Card 28: a bulk undo token lasts this long (card 39: kept in SQLite). */
export const BULK_UNDO_MS = 10 * 60_000;
/** Card 40 (audit 9): how long a signed attachment link works. */
export const FILE_URL_MS = 15 * 60_000;
/** Card 39 (audit 5): what a bulk action changed on each message (labels it really added or removed), and the thread's aside and snooze before. */
type Snapshot = { id: string; changes: { id: string; added: string[]; removed: string[] }[]; aside: string | null; snooze: string | null };

/** Where a btd account's mail comes from, or null when Gmail is not connected. canModify: gmail.modify was granted. */
/** demoOrigin: the fake Gmail's origin, whose loopback images the proxy allows with BTD_LOCAL_DEMO=1 only. */
export type MailSource = ((account: number) => { provider: GmailProvider; canModify: boolean; metered?: boolean } | null) & { demoOrigin?: string };

/** Gmail through btd's Google connection, once the owner granted gmail.modify (or run 7's gmail.readonly, which only reads). */
export const googleMailSource = (google: GoogleCalendar, options: { baseUrl?: string } = {}): MailSource => (account) => google.gmailGranted(account)
  ? { provider: new GmailProvider({ accountId: 'gmail', baseUrl: options.baseUrl, fetcher: google.fetcher, getToken: () => google.accessToken(account) }),
    canModify: google.gmailCanModify(account), metered: !options.baseUrl } : null;
/** Card 23: Gmail allows 6,000 units per user a minute; btd spends at most 80% of it, in a rolling 60 s window. */
export const GMAIL_UNITS_PER_MINUTE = 4800;
/** A rate limit pauses the sync this long, doubling each time in a row, up to the cap. */
export const RATE_PAUSE_MS = 60_000;
export const RATE_PAUSE_MAX_MS = 15 * 60_000;
/** One account's Gmail units. Sync calls wait for room; calls the owner or an agent makes are charged and never wait. */
export class GmailBudget {
  /** Units spent in the last hour, oldest first. */
  readonly spent: { at: number; units: number }[] = [];
  /** Half the budget after a rate limit, until a sync completes cleanly. */
  half = false;
  constructor(private readonly perMinute: number, private readonly now: () => number, private readonly sleep: (ms: number) => Promise<void>) {}
  get cap() { return this.half ? this.perMinute / 2 : this.perMinute; }
  private window(t: number) {
    while (this.spent.length && this.spent[0]!.at <= t - 3_600_000) this.spent.shift();
    return this.spent.filter((e) => e.at > t - 60_000);
  }
  charge(units: number) { this.spent.push({ at: this.now(), units }); this.window(this.now()); }
  async take(units: number) {
    for (;;) {
      const t = this.now(), recent = this.window(t);
      let over = recent.reduce((n, e) => n + e.units, 0) + units - this.cap;
      if (over <= 0 || !recent.length) return this.charge(units);
      // Wait until enough of the window's oldest units leave it.
      let wait = 0;
      for (const e of recent) { over -= e.units; wait = e.at + 60_000 - t; if (over <= 0) break; }
      await this.sleep(Math.max(1, wait));
    }
  }
}
/** BTD_LOCAL_DEMO: pigeon's fake Gmail and its synthetic fixtures. */
export const fakeGmailSource = (fake: FakeGmail, mailbox: 'home' | 'work' = 'home'): MailSource => Object.assign(() =>
  ({ provider: new GmailProvider({ accountId: 'gmail', baseUrl: fake.url, getToken: async () => fake.tokenFor(mailbox) }), canModify: true }), { demoOrigin: fake.url });

type Row = { id: string; subject: string; kind: MailKind; latest_at: string; labels: string };
const lower = (s: string) => s.toLowerCase();
const threadId = z.string().min(1).max(200);
const iso = z.string().refine((v) => /^\d{4}-\d{2}-\d{2}T/.test(v) && !Number.isNaN(Date.parse(v)), 'expected an ISO date time').transform((v) => new Date(v).toISOString());
const oneLine = /^[^\r\n]*$/;
const address = z.union([z.string().trim().email().max(320).transform((email): Address => ({ email })),
  z.object({ name: z.string().trim().max(200).regex(oneLine).optional(), email: z.string().trim().email().max(320) }).strict()]);
const addresses = z.array(address).max(100).default([]);
const fileRef = z.object({ messageId: threadId, attId: z.string().min(1).max(200) }).strict();
/** Card 26: html is sanitized again here (card 24's sanitizer, remote images left as they are); attachments are upload ids; forwardAttachments
 * are files of a message btd holds (a forward, or a draft's kept files). */
const MessageInput = z.object({ threadId: threadId.optional(), replyTo: threadId.optional(), to: addresses, cc: addresses, bcc: addresses,
  subject: z.string().max(900).regex(oneLine).default(''), body: z.string().max(500_000).default(''), html: z.string().max(1_000_000).optional(),
  attachments: z.array(z.string().min(1).max(100)).max(50).default([]), forwardAttachments: z.array(fileRef).max(100).default([]), remindAt: iso.optional() }).strict();
type MessageFields = { to: Address[]; cc: Address[]; bcc: Address[]; subject: string; body: string; html?: string | null; remindAt?: string | null };
type MessageIn = Omit<MessageFields, 'remindAt'> & { remindAt?: string | null; threadId?: string; replyTo?: string; attachments?: string[]; forwardAttachments?: { messageId: string; attId: string }[] };
/** Card 26: the signature, kept in settings (so Export carries it), sanitized, at most this many bytes. */
export const SIGNATURE_MAX = 10 * 1024;
export const GMAIL_API_CONSOLE = 'https://console.cloud.google.com/apis/library/gmail.googleapis.com';
export type GmailHintKind = 'disabled' | 'permission' | 'rateLimit' | 'other';
/** What a failed sync stores in mail_sync.error (JSON) and status shows as lastError. */
export type MailSyncError = { status: number; reason: string; message: string; hint: string; kind: GmailHintKind; at: string | null };
/** Google's reason as a plain next step (card 22). */
export function gmailHint(e: { status: number; reason: string; message: string }): { kind: GmailHintKind; hint: string } {
  if (['accessNotConfigured', 'SERVICE_DISABLED'].includes(e.reason) || e.message.includes('has not been used in project'))
    return { kind: 'disabled', hint: "Turn on the Gmail API in btd's Google Cloud project, wait a few minutes, then press Sync." };
  if (['insufficientPermissions', 'ACCESS_TOKEN_SCOPE_INSUFFICIENT'].includes(e.reason)) return { kind: 'permission', hint: "Reconnect Gmail and leave the Gmail box ticked on Google's page." };
  if (e.status === 429 || ['rateLimitExceeded', 'userRateLimitExceeded'].includes(e.reason)) return { kind: 'rateLimit', hint: 'Google asked btd to slow down. btd retries on its own.' };
  return { kind: 'other', hint: e.status ? `Gmail returned ${e.status}${e.message ? `: ${e.message}` : ''}` : e.message };
}
/** A stored error: card 22's JSON, or an older plain text row. */
function readSyncError(raw: string | null | undefined): MailSyncError | null {
  if (!raw) return null;
  let e: { status: number; reason: string; message: string; at: string | null };
  try { e = JSON.parse(raw); if (typeof e?.message !== 'string') throw 0; } catch { e = { status: 0, reason: '', message: raw, at: null }; }
  return { status: e.status, reason: e.reason, message: e.message, at: e.at, ...gmailHint(e) };
}
/** Gmail errors as btd answers them. */
const gmailError = (e: unknown) => e instanceof GmailApiError ? new HttpError(502, gmailHint(e).hint) : e;

export class MailService {
  private readonly running = new Map<number, Promise<{ mode: 'full' | 'incremental' | 'paused'; threads: string[] }>>();
  private readonly source: MailSource;
  private readonly budgets = new Map<number, GmailBudget>();
  private readonly progressOf = new Map<number, { done: number; total: number }>();
  private readonly wakers = new Map<number, ReturnType<typeof setTimeout>>();
  private readonly lazy = new Map<string, Promise<void>>();
  /** Signs image proxy URLs: derived from the secretBox key (BTD_SECRET_KEY, else secret.key beside the database). */
  private readonly imageKey: Buffer;
  /** Signs attachment URLs (card 26): img tags, the PDF frame and download links carry no token, so the signature is the gate. */
  private readonly fileKey: Buffer;
  private readonly demoOrigin: string | null;
  /** unitsPerMinute: a budget for every source (tests); by default only real Gmail (metered) has one. wake: a timer resumes a paused sync at retry_at. */
  /** Card 26: files waiting to be sent, in the data directory's uploads folder (uploadsDir in tests). */
  readonly uploads: Uploads;
  /** Card 28: set aside, senders, reminders, due dates and steps. timeZone: the owner's, for due dates (the calendar's setting). */
  readonly triage: TriageStore;
  private remindRun: Promise<void> | null = null;
  constructor(private readonly store: TaskDatabase, source: MailSource, private readonly options: { unitsPerMinute?: number; sleep?: (ms: number) => Promise<void>; wake?: boolean; secretKey?: Buffer; uploadsDir?: string; timeZone?: () => string } = {}) {
    const secret = options.secretKey ?? loadSecretKey(store.db.filename || ':memory:', process.env, () => {});
    this.imageKey = createHmac('sha256', secret).update('btd mail image proxy v1').digest();
    this.fileKey = createHmac('sha256', secret).update('btd mail attachment v1').digest();
    this.demoOrigin = source.demoOrigin ?? null;
    this.source = (account) => {
      const s = source(account), budget = s && this.budget(account, s.metered);
      if (s && budget) s.provider.meter = async (units) => budget.charge(units);
      return s;
    };
    store.db.exec(`CREATE TABLE IF NOT EXISTS mail_accounts(account INTEGER PRIMARY KEY,email TEXT NOT NULL,labels TEXT NOT NULL DEFAULT '[]');
      CREATE TABLE IF NOT EXISTS mail_threads(account INTEGER NOT NULL,id TEXT NOT NULL,subject TEXT NOT NULL,kind TEXT NOT NULL,latest_at TEXT NOT NULL,labels TEXT NOT NULL,PRIMARY KEY(account,id));
      CREATE TABLE IF NOT EXISTS mail_messages(account INTEGER NOT NULL,id TEXT NOT NULL,thread_id TEXT NOT NULL,date TEXT NOT NULL,unread INTEGER NOT NULL,json TEXT NOT NULL,PRIMARY KEY(account,id));
      CREATE INDEX IF NOT EXISTS mail_messages_thread ON mail_messages(account,thread_id,date);
      CREATE INDEX IF NOT EXISTS mail_messages_id ON mail_messages(id);
      CREATE TABLE IF NOT EXISTS mail_sync(account INTEGER PRIMARY KEY,cursor TEXT,synced_at TEXT,error TEXT);
      CREATE TABLE IF NOT EXISTS mail_state(account INTEGER NOT NULL,thread_id TEXT NOT NULL,done_at TEXT NOT NULL,PRIMARY KEY(account,thread_id));
      CREATE TABLE IF NOT EXISTS mail_pinned(account INTEGER NOT NULL,email TEXT NOT NULL COLLATE NOCASE,PRIMARY KEY(account,email));
      CREATE TABLE IF NOT EXISTS mail_changes(seq INTEGER PRIMARY KEY AUTOINCREMENT,account INTEGER NOT NULL,thread_id TEXT NOT NULL,removed INTEGER NOT NULL,UNIQUE(account,thread_id));
      CREATE TABLE IF NOT EXISTS mail_snooze(account INTEGER NOT NULL,thread_id TEXT NOT NULL,until TEXT NOT NULL,PRIMARY KEY(account,thread_id));
      CREATE TABLE IF NOT EXISTS mail_drafts(account INTEGER NOT NULL,id TEXT NOT NULL,thread_id TEXT,reply_to TEXT,fields TEXT NOT NULL,updated_at TEXT NOT NULL,PRIMARY KEY(account,id));
      CREATE TABLE IF NOT EXISTS mail_outbox(id TEXT PRIMARY KEY,account INTEGER NOT NULL,status TEXT NOT NULL,send_at TEXT NOT NULL,thread_id TEXT,reply_to TEXT,draft_id TEXT,
        fields TEXT NOT NULL,raw TEXT NOT NULL,attempts INTEGER NOT NULL DEFAULT 0,error TEXT,sent_at TEXT);
      CREATE TABLE IF NOT EXISTS mail_html(account INTEGER NOT NULL,message_id TEXT NOT NULL,html TEXT,too_big INTEGER NOT NULL DEFAULT 0,checked_at TEXT NOT NULL,PRIMARY KEY(account,message_id));`);
    // A send cut off by a stop may have reached Gmail: it is never sent again, and shows as failed.
    // Card 22: each thread's Gmail historyId, so a full sync skips what it already holds unchanged.
    if (!(store.db.query('PRAGMA table_info(mail_threads)').all() as { name: string }[]).some((c) => c.name === 'history_id')) store.db.exec('ALTER TABLE mail_threads ADD COLUMN history_id TEXT');
    // Card 23: a rate limit pauses the sync until retry_at; pauses counts them in a row.
    const syncColumns = (store.db.query('PRAGMA table_info(mail_sync)').all() as { name: string }[]).map((c) => c.name);
    if (!syncColumns.includes('retry_at')) store.db.exec('ALTER TABLE mail_sync ADD COLUMN retry_at TEXT; ALTER TABLE mail_sync ADD COLUMN pauses INTEGER NOT NULL DEFAULT 0');
    store.db.query("UPDATE mail_outbox SET status='failed',error=? WHERE status='sending'").run(CUT_OFF);
    // Card 26: the Gmail message holding a draft (its files), and the uploads a send deletes once it went.
    if (!(store.db.query('PRAGMA table_info(mail_drafts)').all() as { name: string }[]).some((c) => c.name === 'message_id')) store.db.exec('ALTER TABLE mail_drafts ADD COLUMN message_id TEXT');
    const outboxColumns = (store.db.query('PRAGMA table_info(mail_outbox)').all() as { name: string }[]).map((c) => c.name);
    if (!outboxColumns.includes('uploads')) store.db.exec("ALTER TABLE mail_outbox ADD COLUMN uploads TEXT NOT NULL DEFAULT '[]'");
    // Card 39 (audit 4): btd's Message-ID for each send, so a retry first looks for it in Sent.
    if (!outboxColumns.includes('message_id')) store.db.exec('ALTER TABLE mail_outbox ADD COLUMN message_id TEXT');
    // Card 39 (audit 5): bulk undo, kept in SQLite so a restart does not lose it.
    store.db.exec('CREATE TABLE IF NOT EXISTS mail_undo(token TEXT PRIMARY KEY,account INTEGER NOT NULL,at INTEGER NOT NULL,data TEXT NOT NULL)');
    const file = store.db.filename && store.db.filename !== ':memory:' ? store.db.filename : null;
    this.uploads = new Uploads(store.db, options.uploadsDir ?? (file ? join(dirname(file), 'uploads') : join(tmpdir(), `btd-uploads-${randomUUID()}`)), () => store.now().valueOf());
    this.triage = new TriageStore(store.db, () => store.now(), options.timeZone ?? (() => 'America/New_York'));
    this.db.exec('CREATE TABLE IF NOT EXISTS mail_backfill(account INTEGER PRIMARY KEY,token TEXT,total INTEGER DEFAULT 0,done INTEGER DEFAULT 0,error TEXT,last_charge INTEGER)');
    this.db.exec(`CREATE TABLE IF NOT EXISTS mail_rules(account INTEGER PRIMARY KEY,json TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS mail_sorted(account INTEGER,id TEXT,folder TEXT,hidden INTEGER,important INTEGER,unread INTEGER,expires INTEGER,json TEXT,PRIMARY KEY(account,id));
      CREATE TRIGGER IF NOT EXISTS mail_sort_change AFTER INSERT ON mail_changes BEGIN DELETE FROM mail_sorted WHERE account=new.account AND id=new.thread_id; END;`);
    this.db.transaction(() => {
      const version = this.db.query("SELECT value FROM settings WHERE account=0 AND key='mail_sort_version'").get() as {value:string} | null;
      if (version?.value === MAIL_SORT_VERSION) return;
      this.db.exec('DELETE FROM mail_sorted');
      this.db.query("INSERT OR REPLACE INTO settings(account,key,value) VALUES (0,'mail_sort_version',?)").run(MAIL_SORT_VERSION);
    }).immediate();
    for (const [table, key] of [['mail_meta','thread_id'], ['mail_pinned',null], ['mail_senders',null], ['mail_state','thread_id'], ['mail_snooze','thread_id']] as const) {
      for (const op of ['INSERT','UPDATE','DELETE']) {
        const ref = op === 'DELETE' ? 'old' : 'new';
        this.db.exec(`CREATE TRIGGER IF NOT EXISTS sort_${table}_${op} AFTER ${op} ON ${table} BEGIN DELETE FROM mail_sorted WHERE account=${ref}.account ${key ? 'AND id=' + ref + '.' + key : ''}; END;`);
      }
    }
  }
  private sendRun: Promise<void> | null = null;
  private wakeRun: Promise<void> | null = null;
  private get db() { return this.store.db; }
  connected(account: number) { return this.source(account) !== null; }
  private email(account: number) { return (this.db.query('SELECT email FROM mail_accounts WHERE account=?').get(account) as { email: string } | null)?.email ?? null; }
  private syncRow(account: number) {
    return this.db.query('SELECT cursor,synced_at,error,retry_at,pauses FROM mail_sync WHERE account=?').get(account) as { cursor: string | null; synced_at: string | null; error: string | null; retry_at: string | null; pauses: number } | null;
  }
  /** The account's Gmail budget, or null when unmetered (the loopback fake, unless a test sets one). */
  budget(account: number, metered = false) {
    const perMinute = this.options.unitsPerMinute ?? (metered ? GMAIL_UNITS_PER_MINUTE : null);
    if (!perMinute) return null;
    let b = this.budgets.get(account);
    if (!b) this.budgets.set(account, b = new GmailBudget(perMinute, () => this.store.now().valueOf(), this.options.sleep ?? Bun.sleep));
    return b;
  }
  private progress(account: number) { const p = this.progressOf.get(account); return p ? { ...p } : null; }
  /** retry_at while it is still ahead. */
  private pausedUntil(account: number) {
    const at = this.syncRow(account)?.retry_at;
    return at && Date.parse(at) > this.store.now().valueOf() ? at : null;
  }
  private count(account: number) { return (this.db.query('SELECT COUNT(*) n FROM mail_threads WHERE account=?').get(account) as { n: number }).n; }
  private changed(account: number, threadId: string, removed = false) {
    this.db.query('DELETE FROM mail_changes WHERE account=? AND thread_id=?').run(account, threadId);
    this.db.query('INSERT INTO mail_changes(account,thread_id,removed) VALUES (?,?,?)').run(account, threadId, removed ? 1 : 0);
  }

  private backfills = new Map<number,Promise<void>>();
  private backfillState(account: number) {
    const row = this.db.query('SELECT done,total,error FROM mail_backfill WHERE account=?').get(account) as {done:number;total:number;error:string|null}|null;
    return {done:!!row?.done,total:row?.total ?? 0,threads:this.count(account),error:row?.error ?? null};
  }
  backfill(account: number): Promise<void> {
    const running = this.backfills.get(account);
    if (running) return running;
    if (this.backfillState(account).done || this.pausedUntil(account)) return Promise.resolve();
    const run = this.fillPages(account).finally(() => this.backfills.delete(account));
    this.backfills.set(account,run);
    return run;
  }
  private async fillPages(account: number) {
    const source = this.source(account);
    if (!source) throw new HttpError(409,'Connect Gmail first');
    this.db.query('INSERT OR IGNORE INTO mail_backfill(account) VALUES (?)').run(account);
    const budget = this.budget(account,source.metered);
    if (budget) {
      const saved = this.db.query('SELECT last_charge FROM mail_backfill WHERE account=?').get(account) as {last_charge:number|null};
      if (saved.last_charge && !budget.spent.length && saved.last_charge + 60000 > +this.store.now())
        await (this.options.sleep ?? Bun.sleep)(saved.last_charge + 60000 - +this.store.now());
      source.provider.meter = async units => {
        await budget.take(units);
        this.db.query('UPDATE mail_backfill SET last_charge=? WHERE account=?').run(+this.store.now(),account);
      };
    }
    try {
      if (!this.email(account)) await this.sync(account);
      let { token } = this.db.query('SELECT token FROM mail_backfill WHERE account=?').get(account) as {token:string|null};
      do {
        const page = await source.provider.listThreadIds({pageToken:token ?? undefined,pageSize:100,includeSpamTrash:true});
        this.db.query('UPDATE mail_backfill SET total=max(total,?),error=NULL WHERE account=?').run(page.total ?? 0,account);
        for (const id of page.ids) {
          if (this.db.query('SELECT 1 FROM mail_threads WHERE account=? AND id=?').get(account,id)) continue;
          await this.refresh(account,source.provider,id);
        }
        token = page.nextPageToken ?? null;
        this.db.query('UPDATE mail_backfill SET token=?,done=?,total=max(total,?) WHERE account=?').run(token,Number(!token),this.count(account),account);
        this.store.publishChange(account);
      } while (token);
    } catch (error) {
      if (error instanceof GmailApiError && error.rateLimited) this.pause(account,error);
      if (error instanceof GmailApiError && error.status === 400 && error.reason === 'invalidArgument')
        this.db.query('UPDATE mail_backfill SET token=NULL WHERE account=?').run(account);
      this.db.query('UPDATE mail_backfill SET error=? WHERE account=?').run('Backfill interrupted. Start again to resume.',account);
      throw error;
    }
  }

  status(account: number) {
    const sync = this.syncRow(account);
    // Card 39 (audit 17): one query, the same rule as the inbox rows: in INBOX, not in Trash, not hidden by a run 7 done mark, an unread message.
    const unread = (this.db.query(`SELECT COUNT(*) n FROM mail_threads t WHERE t.account=?1
      AND EXISTS(SELECT 1 FROM json_each(t.labels) WHERE value='INBOX') AND NOT EXISTS(SELECT 1 FROM json_each(t.labels) WHERE value='TRASH')
      AND EXISTS(SELECT 1 FROM mail_messages m WHERE m.account=?1 AND m.thread_id=t.id AND m.unread=1 AND NOT EXISTS(SELECT 1 FROM json_each(m.json,'$.labelIds') WHERE value='DRAFT'))
      AND NOT EXISTS(SELECT 1 FROM mail_state s WHERE s.account=?1 AND s.thread_id=t.id AND NOT EXISTS(SELECT 1 FROM mail_messages m WHERE m.account=?1 AND m.thread_id=t.id
        AND m.date>s.done_at AND lower(json_extract(m.json,'$.from.email'))<>lower(?2) AND NOT EXISTS(SELECT 1 FROM json_each(m.json,'$.labelIds') WHERE value='DRAFT')))`)
      .get(account, this.email(account) ?? '') as { n: number }).n;
    return { backfill:this.backfillState(account), connected: this.connected(account), email: this.email(account), syncedAt: sync?.synced_at ?? null, ...this.errors(account, sync?.error), threads: this.count(account), unread, ...this.can(account) };
  }
  /** `error` stays a string for older clients; `lastError` says why, and `syncing` whether a run is under way. */
  private errors(account: number, raw: string | null | undefined) {
    const lastError = readSyncError(raw);
    return { error: lastError?.hint ?? null, lastError, syncing: this.running.has(account), progress: this.progress(account), retryAt: this.pausedUntil(account) };
  }
  /** canModify: gmail.modify granted; needsReconnect: connected with run 7's read only access. */
  private can(account: number) {
    const source = this.source(account);
    return { canModify: !!source?.canModify, needsReconnect: !!source && !source.canModify };
  }
  /** What GoogleStatus shows under `gmail`. */
  gmailStatus(account: number) {
    const sync = this.syncRow(account);
    return { granted: this.connected(account), syncedAt: sync?.synced_at ?? null, ...this.errors(account, sync?.error), threads: this.count(account), ...this.can(account) };
  }

  /** Concurrent calls for one account share a run. */
  sync(account: number) {
    const source = this.source(account);
    if (!source) return Promise.reject(new HttpError(409, 'Gmail is not connected. Connect it in Settings › Connections › Google.'));
    let run = this.running.get(account);
    // Paused by Google's rate limit: no Gmail call until retry_at.
    if (!run && this.pausedUntil(account)) return Promise.resolve({ mode: 'paused' as const, threads: [] });
    if (!run) {
      const budget = this.budget(account, source.metered);
      if (budget) { budget.half = (this.syncRow(account)?.pauses ?? 0) > 0; source.provider.meter = (units) => budget.take(units); }
      run = this.pull(account, source.provider).finally(() => this.running.delete(account));
      this.running.set(account, run);
    }
    return run;
  }
  /** The timer's run: every account with Gmail; one failure is logged by name and does not stop the others. */
  async tick() {
    for (const { id } of this.db.query('SELECT id FROM accounts').all() as { id: number }[]) {
      if (!this.connected(id)) continue;
      await this.sync(id).catch((e) => console.error(`btd mail sync failed: ${e instanceof Error ? e.name : 'error'}`));
      void this.backfill(id).catch(() => {});
    }
  }

  private async pull(account: number, provider: GmailProvider) {
    try {
      const profile = await provider.profile();
      const email = profile.email || this.email(account) || 'gmail';
      const labels = await provider.listLabels();
      this.db.query('INSERT INTO mail_accounts VALUES (?,?,?) ON CONFLICT(account) DO UPDATE SET email=excluded.email,labels=excluded.labels').run(account, email, JSON.stringify(labels));
      const cursor = this.syncRow(account)?.cursor;
      let result: { mode: 'full' | 'incremental'; threads: string[]; next: string };
      try {
        if (!cursor) throw new HistoryExpiredError('first sync');
        const changes = await provider.changesSince({ value: cursor });
        for (const id of changes.threadIds) await this.refresh(account, provider, id, email);
        result = { mode: 'incremental', threads: changes.threadIds, next: changes.cursor.value };
      } catch (e) {
        if (!(e instanceof HistoryExpiredError)) throw e;
        result = { mode: 'full', threads: await this.full(account, email, provider), next: profile.cursor.value };
      }
      // Card 28: senders written to since are allowed; a blocked sender's new mail leaves the Inbox.
      this.triage.settle(account);
      await this.enforceBlocks(account, provider, result.threads);
      this.db.query('INSERT INTO mail_sync(account,cursor,synced_at) VALUES (?,?,?) ON CONFLICT(account) DO UPDATE SET cursor=excluded.cursor,synced_at=excluded.synced_at,error=NULL,retry_at=NULL,pauses=0')
        .run(account, result.next, this.store.now().toISOString());
      const budget = this.budgets.get(account);
      if (budget) budget.half = false;
      if (result.threads.length) this.store.publishChange(account);
      return { mode: result.mode, threads: result.threads };
    } catch (error) {
      const e = error instanceof GmailApiError ? { status: error.status, reason: error.reason, message: error.message }
        : error instanceof HttpError ? { status: error.status, reason: '', message: error.message } : { status: 0, reason: '', message: 'Could not reach Gmail' };
      this.db.query('INSERT INTO mail_sync(account,error) VALUES (?,?) ON CONFLICT(account) DO UPDATE SET error=excluded.error').run(account, JSON.stringify({ ...e, at: this.store.now().toISOString() }));
      if (error instanceof GmailApiError && error.rateLimited) { this.pause(account, error); return { mode: 'paused' as const, threads: [] }; }
      throw error;
    }
  }
  /** Sets retry_at: the longest of Retry-After, a "Retry after <time>" in Google's message, and a pause doubling from 60 s to 15 min. */
  private pause(account: number, e: GmailApiError) {
    const t = this.store.now().valueOf(), pauses = (this.syncRow(account)?.pauses ?? 0) + 1;
    const said = Date.parse(e.message.match(/retry after (\d{4}-\d{2}-\d{2}T[\d:.]+Z)/i)?.[1] ?? '');
    const until = Math.max(t + Math.min(RATE_PAUSE_MS * 2 ** (pauses - 1), RATE_PAUSE_MAX_MS), t + (e.retryAfter ?? 0) * 1000, Number.isNaN(said) ? 0 : said);
    this.db.query('UPDATE mail_sync SET retry_at=?,pauses=? WHERE account=?').run(new Date(until).toISOString(), pauses, account);
    if (this.options.wake === false) return;
    clearTimeout(this.wakers.get(account));
    const timer = setTimeout(() => { this.wakers.delete(account); void this.sync(account).catch(() => {}); }, until - t + 1000);
    timer.unref?.();
    this.wakers.set(account, timer);
  }
  /** The last MAIL_WINDOW_DAYS of INBOX; threads no longer listed leave the copy. */
  private async full(account: number, email: string, provider: GmailProvider) {
    const since = this.store.now().valueOf() - MAIL_WINDOW_DAYS * 86400000, ids: string[] = [], history: Record<string, string> = {};
    // Card 28: Sent too, so btd sees what waits on a reply and whom the owner wrote to.
    const seen = new Set<string>();
    for (const label of ['INBOX', 'SENT']) {
      let pageToken: string | undefined;
      do {
        const page = await provider.listThreadIds({ pageToken, pageSize: 100, labelIds: [label], query: `newer_than:${MAIL_WINDOW_DAYS}d` });
        ids.push(...page.ids.filter((id) => !seen.has(id) && seen.add(id)));
        Object.assign(history, page.historyIds);
        pageToken = page.nextPageToken;
      } while (pageToken);
    }
    // Card 39 (audit 3): threads btd holds state for (set aside, due, steps, a reminder or a snooze) are fetched by id, whatever their labels and age.
    const stateful = (this.db.query(`SELECT id FROM mail_threads t WHERE account=?1 AND (EXISTS(SELECT 1 FROM mail_snooze s WHERE s.account=?1 AND s.thread_id=t.id)
      OR EXISTS(SELECT 1 FROM mail_meta m WHERE m.account=?1 AND m.thread_id=t.id AND (aside_at IS NOT NULL OR due_date IS NOT NULL OR steps<>'[]' OR remind_at IS NOT NULL)))`)
      .all(account) as { id: string }[]).map((r) => r.id).filter((id) => !seen.has(id));
    ids.push(...stateful);
    const extra = new Set(stateful);
    const kept: string[] = [], progress = { done: 0, total: ids.length };
    this.progressOf.set(account, progress);
    const held = new Map((this.db.query('SELECT id,history_id FROM mail_threads WHERE account=?').all(account) as { id: string; history_id: string | null }[]).map((r) => [r.id, r.history_id]));
    for (const id of ids) {
      // Resume: a thread btd holds at Gmail's current historyId is not fetched again.
      if (history[id] && held.get(id) === history[id]) { kept.push(id); progress.done++; continue; }
      const got = await provider.getThreadWithHtml(id).catch((e) => { if (extra.has(id) && e instanceof GmailApiError && e.status === 404) return null; throw e; });
      progress.done++;
      if (!got) { this.remove(account,id); continue; }
      const { thread, html } = got;
      if (!extra.has(id) && Math.max(...thread.messages.map((m) => Date.parse(m.date))) < since) continue;
      this.save(account, email, thread, history[id] ?? null, html);
      kept.push(id);
    }
    // A missing inbox entry can still be archived, spam or trash. Confirm its state
    // directly after a history gap; only a provider 404 removes a cached thread.
    for (const id of held.keys()) {
      if (!seen.has(id) && !extra.has(id)) await this.refresh(account,provider,id,email);
    }
    return kept;
  }
  private remove(account: number, id: string) {
    this.db.query('DELETE FROM mail_html WHERE account=? AND message_id IN (SELECT id FROM mail_messages WHERE account=? AND thread_id=?)').run(account, account, id);
    // Card 39 (audit 3): btd's own state for the thread goes with it.
    for (const table of ['mail_threads WHERE account=? AND id=?', ...['mail_messages', 'mail_state', 'mail_meta', 'mail_snooze', 'mail_block_archived'].map((t) => `${t} WHERE account=? AND thread_id=?`)]) {
      this.db.query(`DELETE FROM ${table}`).run(account, id);
    }
    this.changed(account, id, true);
  }
  /** The thread as Gmail has it now; one Gmail no longer has (deleted, or a discarded draft) leaves the copy. */
  private async refresh(account: number, provider: GmailProvider, id: string, email = this.email(account) ?? 'gmail') {
    try { const { thread, html } = await provider.getThreadWithHtml(id); this.save(account, email, thread, null, html); }
    catch (e) { if (e instanceof GmailApiError && e.status === 404) this.remove(account, id); else throw e; }
  }
  /** Writes only what changed, so a repeat sync writes nothing and records no change. */
  private save(account: number, email: string, t: Thread, historyId: string | null = null, html?: Record<string, string | null>) {
    const kind = classify(t, { categoryLabels: CATEGORY_LABELS, listUnsubscribe: t.kind === 'newsletter', selfEmails: [email] });
    const latest = t.messages.map((m) => m.date).sort().at(-1)!;
    this.db.transaction(() => {
      let writes = this.db.query(`INSERT INTO mail_threads(account,id,subject,kind,latest_at,labels) VALUES (?,?,?,?,?,?) ON CONFLICT(account,id) DO UPDATE SET subject=excluded.subject,kind=excluded.kind,latest_at=excluded.latest_at,labels=excluded.labels
        WHERE (subject,kind,latest_at,labels) IS NOT (excluded.subject,excluded.kind,excluded.latest_at,excluded.labels)`).run(account, t.id, t.subject, kind, latest, JSON.stringify(t.labelIds)).changes;
      for (const { hasHtml: _, ...m } of t.messages) {
        writes += this.db.query(`INSERT INTO mail_messages VALUES (?,?,?,?,?,?) ON CONFLICT(account,id) DO UPDATE SET date=excluded.date,unread=excluded.unread,json=excluded.json WHERE json IS NOT excluded.json`)
          .run(account, m.id, t.id, m.date, m.unread ? 1 : 0, JSON.stringify(m)).changes;
        if (html && m.id in html) this.keepHtml(account, m.id, html[m.id]!, m.attachments);
      }
      // Messages Gmail no longer has in the thread (a replaced draft, a deleted message) leave too.
      const keep = new Set(t.messages.map((m) => m.id));
      for (const { id } of this.db.query('SELECT id FROM mail_messages WHERE account=? AND thread_id=?').all(account, t.id) as { id: string }[]) {
        if (keep.has(id)) continue;
        writes += this.db.query('DELETE FROM mail_messages WHERE account=? AND id=?').run(account, id).changes;
        this.db.query('DELETE FROM mail_html WHERE account=? AND message_id=?').run(account, id);
      }
      if (writes) this.changed(account, t.id);
      // Not a change for clients; an incremental refresh clears it, so a later full sync fetches the thread again.
      this.db.query('UPDATE mail_threads SET history_id=? WHERE account=? AND id=?').run(historyId, account, t.id);
      // Card 28: new senders, and back in the Inbox (a reply, or moved there) ends set aside, as done.
      this.triage.noteSenders(account, email, t.messages);
      if (t.labelIds.includes('INBOX')) this.db.query('UPDATE mail_meta SET aside_at=NULL WHERE account=? AND thread_id=? AND aside_at IS NOT NULL').run(account, t.id);
      if (writes) this.indexRow(account, { id:t.id,subject:t.subject,kind,latest_at:latest,labels:JSON.stringify(t.labelIds) }, this.rules(account), this.context(account));
    })();
  }

  /** Sanitized, with remote images through the proxy and cid: images at the message's inline part (card 26); over MAIL_HTML_MAX it is not kept (tooBig). */
  private keepHtml(account: number, id: string, raw: string | null, files: Attachment[] = []) {
    const cids = new Map(files.filter((a) => a.cid).map((a) => [a.cid!.toLowerCase(), `${this.fileUrl(account, id, a.id)}&inline=1`]));
    const html = raw === null ? null : sanitizeHtml(raw, (url) => imagePath(this.imageKey, url), (cid) => cids.get(cid.toLowerCase()) ?? null);
    const big = html !== null && Buffer.byteLength(html) > MAIL_HTML_MAX;
    this.db.query('INSERT INTO mail_html VALUES (?,?,?,?,?) ON CONFLICT(account,message_id) DO UPDATE SET html=excluded.html,too_big=excluded.too_big,checked_at=excluded.checked_at')
      .run(account, id, big ? null : html, big ? 1 : 0, this.store.now().toISOString());
  }
  /** hasHtml: from mail_html; a message synced before card 24 has no row yet and counts as having HTML until it is asked for. */
  private messages(account: number, threadId: string) {
    return (this.db.query(`SELECT m.json, h.message_id IS NULL AS unknown, (h.html IS NOT NULL OR h.too_big=1) AS has FROM mail_messages m
      LEFT JOIN mail_html h ON h.account=m.account AND h.message_id=m.id WHERE m.account=? AND m.thread_id=? ORDER BY m.date`).all(account, threadId) as { json: string; unknown: number; has: number }[])
      .map((r) => { const m = JSON.parse(r.json) as Message; return { ...m, hasHtml: !!(r.unknown || r.has), attachments: this.withUrls(account, m.id, m.attachments ?? []) }; });
  }
  /** GET /api/v1/mail/messages/:id/html. A message without a mail_html row (synced before card 24) refreshes its one thread from Gmail first,
   * as an owner call: charged to the budget, never waiting. There is no bulk backfill. images=false blanks the proxied images. */
  async html(account: number, id: string, images = true) {
    const msg = this.db.query('SELECT thread_id FROM mail_messages WHERE account=? AND id=?').get(account, id) as { thread_id: string } | null;
    if (!msg) throw new HttpError(404, 'No such mail message');
    const row = () => this.db.query('SELECT html,too_big FROM mail_html WHERE account=? AND message_id=?').get(account, id) as { html: string | null; too_big: number } | null;
    const source = row() ? null : this.source(account);
    if (source) {
      const key = `${account}:${msg.thread_id}`;
      let run = this.lazy.get(key);
      if (!run) this.lazy.set(key, run = this.refresh(account, source.provider, msg.thread_id).finally(() => this.lazy.delete(key)));
      await run.catch((e) => { throw gmailError(e); });
    }
    const r = row(), html = r?.html == null ? null : this.freshCids(account, id, r.html);
    return { html: html !== null && !images ? withoutImages(html) : html, tooBig: !!r?.too_big, images: html?.match(PROXIED)?.length ?? 0 };
  }
  /** The thread route (and MCP's get_mail_thread): a thread with a message synced before card 26 (no attachments field) refreshes once,
   * charged and never waiting, as card 24's lazy rule. A Gmail failure answers what btd holds (attachments []). */
  async openThread(account: number, id: string): Promise<ThreadResponse> {
    const old = this.db.query("SELECT 1 FROM mail_messages WHERE account=? AND thread_id=? AND json_extract(json,'$.attachments') IS NULL").get(account, id);
    const source = old ? this.source(account) : null;
    if (source) {
      const key = `${account}:${id}`;
      let run = this.lazy.get(key);
      if (!run) this.lazy.set(key, run = this.refresh(account, source.provider, id).finally(() => this.lazy.delete(key)));
      await run.catch(() => console.error('btd mail thread refresh failed'));
    }
    return this.thread(account, id);
  }
  /** A file's metadata on a message the account holds; 404 otherwise. */
  private fileOf(account: number, messageId: string, attId: string) {
    const row = this.db.query('SELECT json FROM mail_messages WHERE account=? AND id=?').get(account, messageId) as { json: string } | null;
    const file = row && (JSON.parse(row.json) as Message).attachments?.find((a) => a.id === attId);
    if (!file) throw new HttpError(404, 'No such attachment');
    return file;
  }
  private async fileBytes(provider: GmailProvider, messageId: string, file: Attachment) {
    try { return await provider.attachment(messageId, file.id.slice(1)); }
    catch (e) { throw e instanceof GmailApiError && e.status === 404 ? new HttpError(404, 'No such attachment') : gmailError(e); }
  }
  /** Card 40 (audit 9): the expiry e (unix seconds) is signed with the file. */
  private fileSig(account: number, messageId: string, attId: string, e: number) {
    return createHmac('sha256', this.fileKey).update(`${account}\n${messageId}\n${attId}\n${e}`).digest('base64url');
  }
  /** The attachment route with ?s=&e=, which works without Authorization until e (FILE_URL_MS from now); the web adds &inline=1 (not signed). */
  private fileUrl(account: number, messageId: string, attId: string) {
    const e = Math.floor((this.store.now().valueOf() + FILE_URL_MS) / 1000);
    return `/api/v1/mail/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(attId)}?s=${this.fileSig(account, messageId, attId, e)}&e=${e}`;
  }
  /** Kept HTML holds cid links signed when it was kept: each read signs them again, so they last FILE_URL_MS from the read. */
  private freshCids(account: number, messageId: string, html: string) {
    const at = `/api/v1/mail/messages/${encodeURIComponent(messageId)}/attachments/`;
    return html.replace(new RegExp(at.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '([^/?"]{1,200})\\?s=[\\w-]{43}(?:&(?:amp;)?e=\\d+)?', 'g'),
      (_, att: string) => this.fileUrl(account, messageId, decodeURIComponent(att)));
  }
  private withUrls(account: number, messageId: string, files: Attachment[]): Attachment[] {
    return files.map((a) => ({ ...a, url: this.fileUrl(account, messageId, a.id) }));
  }
  /** The signed form of the attachment route, before any token check: the account is the one whose signature matches; 403 otherwise. */
  async signedAttachment(messageId: string, attId: string, sig: string, e: string, inline: boolean) {
    const until = /^\d{1,12}$/.test(e) ? Number(e) : 0;
    if (until * 1000 <= this.store.now().valueOf()) return attachmentError(new HttpError(403, 'This attachment link has expired: open the message again'));
    const accounts = this.db.query('SELECT account FROM mail_messages WHERE id=?').all(messageId) as { account: number }[];
    const got = Buffer.from(sig), owner = accounts.find(({ account }) => {
      const want = Buffer.from(this.fileSig(account, messageId, attId, until));
      return want.length === got.length && timingSafeEqual(want, got);
    });
    if (!owner) return attachmentError(new HttpError(403, 'Bad attachment signature'));
    return this.attachment(owner.account, messageId, attId, inline);
  }
  /** GET /api/v1/mail/messages/:id/attachments/:attId[?inline=1]: the bytes from Gmail, an owner call (charged, never waiting). */
  async attachment(account: number, messageId: string, attId: string, inline: boolean) {
    try {
      const file = this.fileOf(account, messageId, attId), source = this.source(account);
      if (!source) throw new HttpError(409, 'Gmail is not connected');
      return attachmentResponse(await this.fileBytes(source.provider, messageId, file), file, inline);
    } catch (e) { if (e instanceof HttpError) return attachmentError(e); throw e; }
  }
  /** POST /api/v1/mail/uploads: one multipart file per call. */
  async upload(account: number, request: Request) {
    if (Number(request.headers.get('content-length') ?? 0) > ATTACH_MAX + 64 * 1024) throw new HttpError(413, OVER_LIMIT);
    const file = (await request.formData().catch(() => null))?.get('file');
    if (!(file instanceof File)) throw new HttpError(400, 'Send one file in the form field "file"');
    return this.uploads.add(account, file);
  }
  deleteUpload(account: number, value: unknown) {
    const { id } = z.object({ id: z.string().min(1).max(100) }).strict().parse(value);
    this.uploads.remove(account, id);
    return { ok: true as const, id };
  }
  /** index.ts runs this hourly: uploads older than 24 h go. */
  sweepUploads() { this.uploads.sweep(); }
  signature(account: number) {
    const row = this.db.query("SELECT value FROM settings WHERE account=? AND key='mail-signature'").get(account) as { value: string } | null;
    return { html: row ? (JSON.parse(row.value) as { html: string }).html : '' };
  }
  setSignature(account: number, value: unknown) {
    const { html } = z.object({ html: z.string() }).strict().parse(value);
    if (Buffer.byteLength(html) > SIGNATURE_MAX) throw new HttpError(400, 'The signature is over 10 KB');
    this.db.query("INSERT INTO settings VALUES (?,'mail-signature',?) ON CONFLICT(account,key) DO UPDATE SET value=excluded.value").run(account, JSON.stringify({ html: sanitizeHtml(html, (u) => u) }));
    return this.signature(account);
  }
  /** GET /api/v1/mail/contacts?q=: from the addresses in the account's own mail. */
  contacts(account: number, q: string) {
    const mail = (this.db.query('SELECT json FROM mail_messages WHERE account=?').all(account) as { json: string }[]).map((r) => JSON.parse(r.json) as Message);
    return suggest(mail, [this.email(account) ?? ''], q.slice(0, 200));
  }
  /** GET /api/v1/mail/image: only URLs btd signed; the demo's fake Gmail host only with BTD_LOCAL_DEMO=1. */
  image(params: URLSearchParams) { return proxyImage(params, { key: this.imageKey, demoOrigin: this.demoOrigin, env: process.env }); }
  /** Every Gmail label (system ones too), with colours, as of the last sync. */
  private allLabels(account: number) {
    return JSON.parse((this.db.query('SELECT labels FROM mail_accounts WHERE account=?').get(account) as { labels: string } | null)?.labels ?? '[]') as Label[];
  }
  /** User label names; system labels show as flags (unread, starred) instead. */
  private labelNames(account: number, ids: string) {
    const names = new Map(this.allLabels(account).filter((l) => !l.system).map((l) => [l.id, l.name]));
    return (JSON.parse(ids) as string[]).flatMap((id) => names.get(id) ?? []).sort();
  }
  private snoozedUntil(account: number, id: string) {
    return (this.db.query('SELECT until FROM mail_snooze WHERE account=? AND thread_id=?').get(account, id) as { until: string } | null)?.until ?? null;
  }
  /** Drafts are left out of a thread's messages unless the thread holds nothing else. */
  private visible(account: number, id: string) {
    const all = this.messages(account, id), real = all.filter((m) => !m.labelIds.includes('DRAFT'));
    return { all, shown: real.length ? real : all };
  }
  /** What every row needs once per request. */
  private context(account: number) {
    return { self: this.email(account) ?? '', pinned: new Set((this.db.query('SELECT email FROM mail_pinned WHERE account=?').all(account) as { email: string }[]).map((r) => lower(r.email))),
      statuses: this.triage.statuses(account), settings: this.triage.settings(account) };
  }
  private row(account: number, t: Row, c: ReturnType<MailService['context']>) {
    const { all, shown: msgs } = this.visible(account, t.id), self = c.self;
    const theirs = msgs.filter((m) => lower(m.from.email) !== lower(self));
    const shown = (theirs.length ? theirs : msgs).at(-1)!;
    const done = (this.db.query('SELECT done_at FROM mail_state WHERE account=? AND thread_id=?').get(account, t.id) as { done_at: string } | null)?.done_at ?? null;
    // Run 7's done marks (before gmail.modify): only mail from someone else brings such a thread back, not the owner's own reply.
    const hidden = done !== null && !theirs.some((m) => m.date > done);
    const labelIds = JSON.parse(t.labels) as string[], snoozedUntil = this.snoozedUntil(account, t.id);
    // Done is "not in Gmail's Inbox" (archived). Trash leaves every folder but Trash.
    const trash = labelIds.includes('TRASH'), open = labelIds.includes('INBOX') && !trash && !hidden;
    const { stepList, replied: _, ...tri } = this.triage.of(account, t.id, msgs, { ...c, trash, done: !open && msgs.some((m) => !m.labelIds.includes('SENT')) });
    const row: InboxRow = { id: t.id, accountId: self, from: shown.from, subject: t.subject, snippet: msgs.at(-1)!.snippet, time: t.latest_at, count: msgs.length,
      labels: this.labelNames(account, t.labels), unread: msgs.some((m) => m.unread), pinned: theirs.some((m) => c.pinned.has(lower(m.from.email))), kind: t.kind,
      starred: labelIds.includes('STARRED'), snoozedUntil, labelIds, ...tri };
    const text = [t.subject, ...msgs.flatMap((m) => [m.from.name ?? '', m.from.email, m.bodyText])].join('\n').toLowerCase();
    const folders = { trash, starred: !trash && row.starred, sent: !trash && msgs.some((m) => m.labelIds.includes('SENT')), drafts: all.some((m) => m.labelIds.includes('DRAFT')),
      snoozed: snoozedUntil !== null, archive: !trash && !open && snoozedUntil === null && msgs.some((m) => !m.labelIds.includes('SENT') && !m.labelIds.includes('DRAFT')),
      aside: !trash && !!tri.aside, blocked: !trash && tri.blocked, waiting: tri.waiting, due: !trash && !!tri.due, new_senders: open && tri.newSender };
    return { row, text, open, folders, stepList };
  }
  private rows(account: number, q?: string) {
    const c = this.context(account);
    const threads = this.db.query('SELECT id,subject,kind,latest_at,labels FROM mail_threads WHERE account=? ORDER BY latest_at DESC').all(account) as Row[];
    const needle = q?.trim().toLowerCase();
    return threads.map((t) => this.row(account, t, c)).filter((r) => !needle || r.text.includes(needle));
  }
  private sections(rows: ReturnType<MailService['rows']>) {
    const open = rows.filter((r) => r.open).map((r) => r.row);
    return [{ name: 'pinned', rows: open.filter((r) => r.pinned) }, { name: 'people', rows: open.filter((r) => !r.pinned && r.kind === 'people') },
      { name: 'newsletters', rows: open.filter((r) => !r.pinned && r.kind === 'newsletter') }, { name: 'notifications', rows: open.filter((r) => !r.pinned && r.kind === 'notification') }] as const;
  }
  /** pigeon's inbox: done threads left out; q filters by subject, sender and body text. Card 28: plus the summary counts. */
  inbox(account: number, q?: string): InboxResponse {
    const rows = this.rows(account, q), open = rows.filter((r) => r.open).map((r) => r.row), live = rows.filter((r) => !r.folders.trash).map((r) => r.row);
    // Card 30: people is the web's People section: not pinned, and not placed under due, no reply yet, new senders or waiting.
    const summary = { people: open.filter((r) => !r.pinned && r.kind === 'people' && !r.due && !r.noReply && !r.newSender && !r.waiting).length, newSenders: open.filter((r) => r.newSender).length,
      dueToday: live.filter((r) => r.due && !r.due.overdue && this.triage.isToday(r.due.date)).length, overdue: live.filter((r) => r.due?.overdue).length,
      waiting: rows.filter((r) => r.folders.waiting).length, noReply: open.filter((r) => r.noReply).length };
    return { ...Object.fromEntries(this.sections(rows).map((s) => [s.name, s.rows])), summary } as InboxResponse;
  }
  /** One folder's rows; due is ordered by date and time, soonest first. */
  private folderRows(account: number, name: Exclude<(typeof MAIL_FOLDERS)[number], 'scheduled'>, q?: string) {
    const rows = this.rows(account, q).filter((r) => r.folders[name]).map((r) => r.row);
    return name === 'due' ? rows.sort((a, b) => `${a.due!.date} ${a.due!.time ?? '99'}`.localeCompare(`${b.due!.date} ${b.due!.time ?? '99'}`)) : rows;
  }
  /** Open threads in section order, for MCP. */
  list(account: number, input: { section?: string; q?: string; limit?: number }) {
    const section = input.section;
    if (section?.startsWith('folder:')) {
      const hits = input.q ? new Set(this.rows(account,input.q).map(r => r.row.id)) : null;
      return this.sortedRows(account,section.slice(7)).filter(r => !hits || hits.has(r.id)).slice(0,input.limit ?? 25).map(r => ({ ...r,section }));
    }
    const visible = new Map(this.sortedRows(account,'all').filter(r => !r.hidden).map(r => [r.id,r]));

    if (section && (MAIL_LIST_FOLDERS as readonly string[]).includes(section)) {
      return this.folderRows(account, section as (typeof MAIL_LIST_FOLDERS)[number], input.q).filter(r => visible.has(r.id)).map((r) => ({ section, ...r, folder:visible.get(r.id)!.folder, hidden:false })).slice(0, input.limit ?? 25);
    }
    return this.sections(this.rows(account, input.q)).filter((s) => !input.section || s.name === input.section)
      .flatMap((s) => s.rows.filter(r => visible.has(r.id)).map((r) => ({ section: s.name, ...r, folder:visible.get(r.id)!.folder, hidden:false }))).slice(0, input.limit ?? 25);
  }
  /** Every thread, done ones too, newest first. */
  search(account: number, q: string, limit = 20) { return this.rows(account, q).slice(0, limit).map((r) => r.row); }
  /** Archived threads (done), newest first. */
  doneList(account: number) { return this.rows(account).filter((r) => r.folders.archive).map((r) => r.row); }
  rules(account: number): MailRules {
    const stored = this.db.query('SELECT json FROM mail_rules WHERE account=?').get(account) as {json: string} | null;
    return stored ? rulesSchema.parse(JSON.parse(stored.json)) : defaultRules();
  }
  setRules(account: number, input: unknown) {
    const rules = rulesSchema.parse(input);
    const taken = new Set<string>(['important', 'all', 'inbox', 'draft', ...MAIL_FOLDERS]);
    for (const f of rules.folders) {
      f.slug ??= folderSlug(f.name);
      if (!f.slug || taken.has(f.slug)) throw new HttpError(400, 'Folder names need unique, available slugs');
      taken.add(f.slug);
    }
    if (!taken.has('other')) throw new HttpError(400, 'Keep the fallback folder Other');
    this.db.transaction(() => {
      this.db.query('INSERT INTO mail_rules VALUES (?,?) ON CONFLICT(account) DO UPDATE SET json=excluded.json').run(account, JSON.stringify(rules));
      this.db.query('DELETE FROM mail_sorted WHERE account=?').run(account);
      this.ensureSorted(account);
    })();
    this.store.publishChange(account);
    return rules;
  }
  importRules(account: number, input: unknown) {
    const incoming = rulesSchema.parse(input), rules = this.rules(account);
    const added: string[] = [], skipped: string[] = [];
    const merge = (target: string[], additions: string[]) => {
      for (const entry of additions) {
        if (/^TODO/i.test(entry)) skipped.push(entry);
        else if (!target.some(x => lower(x) === lower(entry))) { target.push(entry); added.push(entry); }
      }
    };
    merge(rules.mute, incoming.mute);
    merge(rules.codeWords, incoming.codeWords);
    for (const f of incoming.folders) {
      const slug = f.slug ?? folderSlug(f.name);
      let target = rules.folders.find(x => x.slug === slug);
      if (!target) {
        target = { slug, name: f.name, addresses: [], senders: [], words: [] };
        rules.folders.push(target); added.push(f.name);
      }
      for (const field of ['addresses','senders','words'] as const) merge(target[field], f[field]);
    }
    return { rules: this.setRules(account, rules), added, skipped };
  }
  private indexRow(account: number, t: Row, rules: MailRules, ctx: ReturnType<MailService['context']>) {
    const { row } = this.row(account, t, ctx), messages = this.visible(account, t.id).shown;
    const now = this.store.now();
    const sorting = sortThread({ id: t.id, accountId: ctx.self, subject: t.subject, kind: t.kind, messages,
      labelIds: row.labelIds, pinned: row.pinned, dueNow: !!row.due && (row.due.overdue || this.triage.isToday(row.due.date)), noReply: row.noReply }, rules, [ctx.self], now);
    const expires = messages.flatMap(m => [1,14].map(days => Date.parse(m.date) + days * 86400000)).filter(n => n > +now);
    // Triage fields depend on the owner's clock. Refresh dated rows at the next minute boundary.
    if (row.due || row.remindAt) expires.push((Math.floor(+now / 60000) + 1) * 60000);
    this.db.query('INSERT OR REPLACE INTO mail_sorted VALUES (?,?,?,?,?,?,?,?)')
      .run(account,t.id,sorting.folder,Number(sorting.hidden),Number(sorting.important),Number(row.unread),
        Math.min(Number.MAX_SAFE_INTEGER,...expires),JSON.stringify({ ...row, ...sorting, archived: !row.labelIds.some(l => ['INBOX','SPAM','TRASH','DRAFT','SENT'].includes(l)) }));
  }
  private ensureSorted(account: number) {
    const stale = this.db.query('SELECT t.* FROM mail_threads t LEFT JOIN mail_sorted s ON t.account=s.account AND t.id=s.id WHERE t.account=? AND (s.id IS NULL OR s.expires<=?)').all(account,+this.store.now()) as Row[];
    if (!stale.length) return;
    const rules = this.rules(account), ctx = this.context(account);
    for (const t of stale) this.indexRow(account,t,rules,ctx);
  }
  sortedRows(account: number, slug: string) {
    this.ensureSorted(account);
    if (!['all','important'].includes(slug) && !this.rules(account).folders.some(f => f.slug === slug)) throw new HttpError(400,'Unknown folder');
    const rows = this.db.query("SELECT json FROM mail_sorted WHERE account=?1 AND (?2='all' OR (?2='important' AND important=1) OR folder=?2) ORDER BY json_extract(json,'$.time') DESC,id").all(account,slug) as {json:string}[];
    return rows.map(r => JSON.parse(r.json) as InboxRow & {folder:string|null;hidden:boolean;archived:boolean});
  }
  folders(account: number) {
    this.ensureSorted(account);
    const groups = this.db.query('SELECT folder,important,count(*) total,sum(unread) unread FROM mail_sorted WHERE account=? GROUP BY folder,important').all(account) as {folder:string|null;important:number;total:number;unread:number}[];
    return [{slug:'important',name:'Important'},...this.rules(account).folders,{slug:'all',name:'All mail'}].map(({slug,name}) => {
      const matches = groups.filter(g => slug === 'all' || g.folder === slug || (slug === 'important' && g.important));
      return { slug,name,total:matches.reduce((n,g) => n+g.total,0),unread:matches.reduce((n,g) => n+g.unread,0) };
    });
  }
  /** GET folder: rows, or the outbox items for scheduled. */
  folder(account: number, name: string | null): InboxRow[] | OutboxItem[] {
    if (name && !(MAIL_FOLDERS as readonly string[]).includes(name)) return this.sortedRows(account,name);
    const folder = z.enum(MAIL_FOLDERS).parse(name);
    if (folder === 'scheduled') return this.outbox(account);
    return this.folderRows(account, folder);
  }
  labels(account: number) { return { labels: this.allLabels(account).map((l) => ({ id: l.id, name: l.name, system: l.system, color: l.color ?? null })) }; }
  private threadRow(account: number, id: string) {
    const t = this.db.query('SELECT id,subject,kind,latest_at,labels FROM mail_threads WHERE account=? AND id=?').get(account, id) as Row | null;
    if (!t) throw new HttpError(404, 'No such mail thread');
    return { t, r: this.row(account, t, this.context(account)) };
  }
  thread(account: number, id: string): ThreadResponse {
    const { t, r } = this.threadRow(account, id);
    const { id: _, accountId: __, from: ___, snippet: ____, time: _____, count: ______, unread: _______, pinned: ________, ...meta } = r.row;
    return { ...meta, id: t.id, accountId: this.email(account) ?? '', subject: t.subject, kind: t.kind, labels: this.labelNames(account, t.labels), messages: this.visible(account, id).shown.map(({ deliveredTo, listUnsubscribe, ...message }) => message),
      stepList: r.stepList };
  }
  private inboxRow(account: number, id: string) { return this.threadRow(account, id).r.row; }

  /** The provider when btd may change Gmail; 409 otherwise. */
  private writable(account: number) {
    const source = this.source(account);
    if (!source) throw new HttpError(409, 'Gmail is not connected. Connect it in Settings › Calendar › Google Calendar.');
    if (!source.canModify) throw new HttpError(409, RECONNECT);
    return source.provider;
  }
  /** One change on a thread in Gmail, then the thread as Gmail has it; returns the updated row. */
  private async act<T extends { id: string }>(account: number, value: unknown, schema: z.ZodType<T>, change: (p: GmailProvider, input: T) => Promise<void>) {
    const input = schema.parse(value);
    const provider = this.writable(account);
    if (!this.db.query('SELECT 1 FROM mail_threads WHERE account=? AND id=?').get(account, input.id)) throw new HttpError(404, 'No such mail thread');
    try {
      await change(provider, input);
      await this.refresh(account, provider, input.id);
    } catch (e) { throw gmailError(e); }
    this.changed(account, input.id);
    this.store.publishChange(account);
    return this.inboxRow(account, input.id);
  }
  private newest(account: number, id: string) { return this.visible(account, id).shown.at(-1)!.id; }
  private clearDone(account: number, id: string) { this.db.query('DELETE FROM mail_state WHERE account=? AND thread_id=?').run(account, id); }
  /** Card 39 (audit 1, 2): done, set aside and trash end a snooze; trash also ends a follow up reminder. */
  private endSnooze(account: number, id: string, trashed = false) {
    this.db.query('DELETE FROM mail_snooze WHERE account=? AND thread_id=?').run(account, id);
    if (trashed && this.triage.meta(account, id)?.remind_at) this.triage.set(account, id, { remind_at: null });
  }

  archive(account: number, value: unknown) {
    return this.act(account, value, z.object({ id: threadId }).strict(), async (p, { id }) => { await p.modifyThread(id, [], ['INBOX']); this.clearDone(account, id); this.triage.unblockForget(account, id); this.endSnooze(account, id); });
  }
  unarchive(account: number, value: unknown) {
    return this.act(account, value, z.object({ id: threadId }).strict(), async (p, { id }) => {
      await p.modifyThread(id, ['INBOX'], []);
      this.clearDone(account, id);
      this.triage.unblockForget(account, id);
      this.db.query('DELETE FROM mail_snooze WHERE account=? AND thread_id=?').run(account, id);
    });
  }
  /** Run 7's done and undone, kept for old clients: now archive and unarchive in Gmail, with run 7's answer. */
  async markDone(account: number, value: unknown) { const { id } = await this.archive(account, value); return { ok: true as const, id }; }
  async markUndone(account: number, value: unknown) { const { id } = await this.unarchive(account, value); return { ok: true as const, id }; }
  read(account: number, value: unknown) {
    return this.act(account, value, z.object({ id: threadId, read: z.boolean() }).strict(), (p, { id, read }) => p.modifyThread(id, read ? [] : ['UNREAD'], read ? ['UNREAD'] : []));
  }
  /** A star goes on the newest message, as Gmail does; unstarring clears every message. */
  star(account: number, value: unknown) {
    return this.act(account, value, z.object({ id: threadId, starred: z.boolean() }).strict(),
      (p, { id, starred }) => starred ? p.modifyMessage(this.newest(account, id), ['STARRED'], []) : p.modifyThread(id, [], ['STARRED']));
  }
  /** Labels by id (a user label's name works too); Gmail sets SENT and DRAFT itself. */
  setLabels(account: number, value: unknown) {
    const ref = z.array(z.string().min(1).max(200)).max(50).default([]);
    return this.act(account, value, z.object({ id: threadId, add: ref, remove: ref }).strict(), (p, { id, add, remove }) => p.modifyThread(id, this.labelIds(account, add), this.labelIds(account, remove)));
  }
  private labelIds(account: number, names: string[]) {
    const known = this.allLabels(account).filter((l) => l.id !== 'SENT' && l.id !== 'DRAFT');
    return names.map((name) => {
      const hit = known.find((l) => l.id === name) ?? known.find((l) => !l.system && lower(l.name) === lower(name));
      if (!hit) throw new HttpError(400, `No label ${name}. Labels: ${known.filter((l) => !l.system).map((l) => l.name).join(', ') || 'none'}`);
      return hit.id;
    });
  }
  /** Trash keeps mail 30 days in Gmail; untrash brings it back. Nothing deletes for good. */
  trash(account: number, value: unknown, trash: boolean) {
    return this.act(account, value, z.object({ id: threadId }).strict(), async (p, { id }) => { await p.trashThread(id, trash); this.triage.unblockForget(account, id); if (trash) this.endSnooze(account, id, true); });
  }
  /** Archives now; the snooze timer brings it back to the Inbox, unread, at `until`. Stored, so it survives a restart. */
  snooze(account: number, value: unknown) {
    return this.act(account, value, z.object({ id: threadId, until: iso }).strict(), async (p, { id, until }) => {
      if (Date.parse(until) <= this.store.now().valueOf()) throw new HttpError(400, 'until must be in the future');
      await p.modifyThread(id, [], ['INBOX']);
      this.triage.unblockForget(account, id);
      this.db.query('INSERT INTO mail_snooze VALUES (?,?,?) ON CONFLICT(account,thread_id) DO UPDATE SET until=excluded.until').run(account, id, until);
    });
  }
  unsnooze(account: number, value: unknown) { return this.unarchive(account, value); }
  /** The snooze timer: due threads go back to the Inbox with the newest message unread. A Gmail error keeps the snooze for the next minute. */
  wakeSnoozed() {
    return this.wakeRun ??= (async () => {
      const due = this.db.query('SELECT account,thread_id FROM mail_snooze WHERE until<=? ORDER BY until').all(this.store.now().toISOString()) as { account: number; thread_id: string }[];
      for (const { account, thread_id } of due) {
        const source = this.source(account);
        if (!source?.canModify) continue;
        const drop = () => this.db.query('DELETE FROM mail_snooze WHERE account=? AND thread_id=?').run(account, thread_id);
        try {
          // Card 39 (audit 2, 6): a thread in Trash is never put back in the Inbox; one Gmail no longer has leaves btd.
          const thread = await source.provider.getThread(thread_id);
          if (thread.messages.some((m) => m.labelIds.includes('TRASH'))) { drop(); continue; }
          await source.provider.modifyThread(thread_id, ['INBOX'], []);
          const newest = thread.messages.filter((m) => !m.labelIds.includes('DRAFT')).at(-1);
          if (newest) await source.provider.modifyMessage(newest.id, ['UNREAD'], []);
          drop();
          await this.refresh(account, source.provider, thread_id);
          this.changed(account, thread_id);
          this.store.publishChange(account);
        } catch (e) {
          if (e instanceof GmailApiError && e.status === 404) { this.remove(account, thread_id); this.store.publishChange(account); continue; }
          console.error(`btd mail snooze failed: ${e instanceof Error ? e.name : 'error'}`);
        }
      }
    })().finally(() => { this.wakeRun = null; });
  }

  // Card 28: triage. Set aside, senders, reminders, due dates and steps are btd's own; Gmail sees only the archive and label changes.
  aside(account: number, value: unknown) {
    return this.act(account, value, z.object({ id: threadId, aside: z.boolean() }).strict(), async (p, { id, aside }) => {
      this.triage.unblockForget(account, id);
      if (!aside) { this.triage.set(account, id, { aside_at: null }); this.clearDone(account, id); }
      await p.modifyThread(id, aside ? [] : ['INBOX'], aside ? ['INBOX'] : []);
      if (aside) { this.triage.set(account, id, { aside_at: this.store.now().toISOString() }); this.endSnooze(account, id); }
    });
  }
  settings(account: number) { return this.triage.settings(account); }
  setSettings(account: number, value: unknown) { const s = this.triage.setSettings(account, value); this.store.publishChange(account); return s; }
  /** Card 49: GET /api/v1/mail/senders?status=blocked, so Settings can unblock a sender with no mail left. */
  senders(account: number, status: string | null) { return { senders: this.triage.senders(account, SendersQuery.parse(status)) }; }
  /** Allow, block or reset a sender. Blocking archives their Inbox threads now (and on every later sync); unblocking (card 30) returns the
   * threads a block archived to the Inbox in one batchModify, unless the owner moved, trashed or marked them done since. The owner's address is refused. */
  async setSender(account: number, value: unknown) {
    const { email, status } = SenderInput.parse(value);
    if (status === 'blocked' && email === lower(this.email(account) ?? '')) throw new HttpError(400, 'You cannot block your own address');
    const was = this.triage.statuses(account).get(email), provider = status === 'blocked' || was === 'blocked' ? this.writable(account) : null;
    const back = status !== 'blocked' && was === 'blocked' ? this.triage.blockArchived(account, email) : [];
    this.triage.setSender(account, email, status);
    let restored: string[] = [];
    if (provider && status === 'blocked') await this.enforceBlocks(account, provider, this.triage.blockedThreads(account, email)).catch((e) => { throw gmailError(e); });
    if (provider && back.length) {
      const still = new Set(this.triage.blockedThreads(account)), ids = back.filter((id) => {
        const t = this.db.query('SELECT labels FROM mail_threads WHERE account=? AND id=?').get(account, id) as { labels: string } | null;
        return t && !still.has(id) && !(JSON.parse(t.labels) as string[]).some((l) => l === 'INBOX' || l === 'TRASH');
      });
      const changes = ids.flatMap((id) => this.visible(account, id).all.filter((m) => !m.labelIds.includes('DRAFT')).map((m) => ({ id: m.id, add: ['INBOX'], remove: [] })));
      const failed = await this.batch(account, provider, changes);
      restored = ids.filter((id) => !this.visible(account, id).all.some((m) => failed.has(m.id)));
      for (const id of restored) this.triage.unblockForget(account, id);
    }
    for (const { thread_id } of this.db.query("SELECT DISTINCT thread_id FROM mail_messages WHERE account=? AND lower(json_extract(json,'$.from.email'))=?").all(account, email) as { thread_id: string }[]) this.changed(account, thread_id);
    this.store.publishChange(account);
    return { ok: true as const, email, status, restored };
  }
  /** A blocked sender's threads among ids leave the Inbox. */
  private async enforceBlocks(account: number, provider: GmailProvider, ids: string[]) {
    const blocked = new Set(this.triage.blockedThreads(account));
    for (const id of ids) {
      const t = this.db.query('SELECT labels FROM mail_threads WHERE account=? AND id=?').get(account, id) as { labels: string } | null;
      if (!blocked.has(id) || !t || !(JSON.parse(t.labels) as string[]).includes('INBOX')) continue;
      await provider.modifyThread(id, [], ['INBOX']);
      this.relabel(account, this.visible(account, id).all.map((m) => ({ id: m.id, add: [], remove: ['INBOX'] })));
      this.triage.blockNote(account, id);
    }
  }
  /** Label changes Gmail confirmed, written to btd's copy without fetching the threads again (a later full sync does). */
  private relabel(account: number, changes: { id: string; add: string[]; remove: string[] }[]) {
    const threads = new Set<string>();
    for (const c of changes) {
      const r = this.db.query('SELECT thread_id,json FROM mail_messages WHERE account=? AND id=?').get(account, c.id) as { thread_id: string; json: string } | null;
      if (!r) continue;
      const m = JSON.parse(r.json) as Message;
      m.labelIds = [...m.labelIds.filter((l) => !c.remove.includes(l)), ...c.add.filter((l) => !m.labelIds.includes(l))];
      m.unread = m.labelIds.includes('UNREAD');
      this.db.query('UPDATE mail_messages SET json=?,unread=? WHERE account=? AND id=?').run(JSON.stringify(m), m.unread ? 1 : 0, account, c.id);
      threads.add(r.thread_id);
    }
    for (const t of threads) {
      const labels = [...new Set(this.visible(account, t).all.flatMap((m) => m.labelIds))];
      this.db.query('UPDATE mail_threads SET labels=?,history_id=NULL WHERE account=? AND id=?').run(JSON.stringify(labels), account, t);
      if (labels.includes('INBOX')) this.db.query('UPDATE mail_meta SET aside_at=NULL WHERE account=? AND thread_id=?').run(account, t);
      this.changed(account, t);
    }
  }
  private mustThread(account: number, id: string) {
    if (!this.db.query('SELECT 1 FROM mail_threads WHERE account=? AND id=?').get(account, id)) throw new HttpError(404, 'No such mail thread');
  }
  /** btd only: no Gmail call. */
  private setMeta(account: number, id: string, values: Parameters<TriageStore['set']>[2]) {
    this.mustThread(account, id);
    this.triage.set(account, id, values);
    this.changed(account, id);
    this.store.publishChange(account);
    return this.inboxRow(account, id);
  }
  setDue(account: number, value: unknown) {
    const { id, date, time } = DueInput.parse(value);
    return this.setMeta(account, id, { due_date: date, due_time: date ? time ?? null : null });
  }
  /** set_mail_deadline (MCP): every input is checked before anything is written (card 30). */
  deadline(account: number, value: unknown) {
    const { steps, ...rest } = (value ?? {}) as { steps?: unknown };
    const due = DueInput.parse(rest), list = steps === undefined ? null : StepsInput.parse({ id: due.id, steps: (steps as string[]).map((text) => ({ text, done: false })) }).steps;
    this.mustThread(account, due.id);
    if (list) this.triage.set(account, due.id, { steps: JSON.stringify(this.triage.steps(list)) });
    return this.setMeta(account, due.id, { due_date: due.date, due_time: due.date ? due.time ?? null : null });
  }
  setSteps(account: number, value: unknown) {
    const { id, steps } = StepsInput.parse(value);
    return this.setMeta(account, id, { steps: JSON.stringify(this.triage.steps(steps)) });
  }
  /** A follow up: at `at`, unless someone else replied after the thread's newest message now, it returns to the Inbox unread as no reply yet. */
  remind(account: number, value: unknown) {
    const { id, at } = z.object({ id: threadId, at: iso.nullable() }).strict().parse(value);
    this.mustThread(account, id);
    return this.setMeta(account, id, { remind_at: at, remind_from_message: at ? this.newest(account, id) : null, reminded_at: null });
  }
  /** The reminder timer (every minute, index.ts): stored, so a restart only delays it. A Gmail error keeps it for the next minute. */
  checkReminders() {
    return this.remindRun ??= (async () => {
      for (const { account, thread_id: id } of this.triage.due(this.store.now().toISOString())) {
        const source = this.source(account);
        if (!source?.canModify) continue;
        try {
          await this.refresh(account, source.provider, id);
          const t = this.db.query('SELECT labels FROM mail_threads WHERE account=? AND id=?').get(account, id) as { labels: string } | null;
          // Card 30: a thread gone or in Trash is not brought back; its reminder just clears.
          if (!t || (JSON.parse(t.labels) as string[]).includes('TRASH')) { this.triage.set(account, id, { remind_at: null }); continue; }
          const { all, shown } = this.visible(account, id), c = this.context(account);
          if (this.triage.of(account, id, shown, { ...c, trash: false, done: false }).replied) { this.triage.set(account, id, { remind_at: null }); continue; }
          await source.provider.modifyThread(id, ['INBOX'], []);
          await source.provider.modifyMessage(shown.at(-1)!.id, ['UNREAD'], []);
          this.relabel(account, all.map((m) => ({ id: m.id, add: m.id === shown.at(-1)!.id ? ['INBOX', 'UNREAD'] : ['INBOX'], remove: [] })));
          this.triage.set(account, id, { remind_at: null, reminded_at: this.store.now().toISOString() });
          this.store.publishChange(account);
        } catch (e) { console.error(`btd mail reminder failed: ${e instanceof Error ? e.name : 'error'}`); }
      }
    })().finally(() => { this.remindRun = null; });
  }

  private snapshot(account: number, id: string): Snapshot {
    return { id, changes: [], aside: this.triage.meta(account, id)?.aside_at ?? null, snooze: this.snoozedUntil(account, id) };
  }
  /** Label changes grouped into messages.batchModify calls of up to 1000 ids; answers the message ids that failed and why. */
  private async batch(account: number, provider: GmailProvider, changes: { id: string; add: string[]; remove: string[] }[]) {
    const groups = new Map<string, { add: string[]; remove: string[]; ids: string[] }>(), failed = new Map<string, string>();
    for (const c of changes) {
      if (!c.add.length && !c.remove.length) continue;
      const key = JSON.stringify([[...c.add].sort(), [...c.remove].sort()]);
      if (!groups.has(key)) groups.set(key, { add: c.add, remove: c.remove, ids: [] });
      groups.get(key)!.ids.push(c.id);
    }
    for (const g of groups.values()) for (let i = 0; i < g.ids.length; i += 1000) {
      const ids = g.ids.slice(i, i + 1000);
      try { await provider.batchModify(ids, g.add, g.remove); }
      catch (e) { const message = e instanceof GmailApiError ? gmailHint(e).hint : 'Could not reach Gmail'; for (const id of ids) failed.set(id, message); }
    }
    this.relabel(account, changes.filter((c) => !failed.has(c.id)));
    return failed;
  }
  /** POST bulk: one action on up to 500 threads, all through messages.batchModify (trash and untrash too, card 30). */
  async bulk(account: number, value: unknown) {
    const ref = z.array(z.string().min(1).max(200)).max(50).default([]);
    const { ids, action, params } = z.object({ ids: z.array(threadId).min(1).max(500), action: z.enum(BULK_ACTIONS),
      params: z.object({ add: ref, remove: ref, until: iso.optional() }).strict().optional() }).strict().parse(value);
    const provider = this.writable(account), now = this.store.now();
    if (action === 'snooze' && !(params?.until && Date.parse(params.until) > now.valueOf())) throw new HttpError(400, 'until must be in the future');
    const labels = action === 'label' ? { add: this.labelIds(account, params?.add ?? []), remove: this.labelIds(account, params?.remove ?? []) } : null;
    const errors = new Map<string, string>(), list = [...new Set(ids)].filter((id) => {
      const ok = !!this.db.query('SELECT 1 FROM mail_threads WHERE account=? AND id=?').get(account, id);
      if (!ok) errors.set(id, 'No such mail thread');
      return ok;
    });
    const snapshot = list.map((id) => this.snapshot(account, id));
    {
      const change = (msgs: Message[]): { id: string; add: string[]; remove: string[] }[] => {
        const all = (add: string[], remove: string[]) => msgs.map((m) => ({ id: m.id, add, remove }));
        switch (action) {
          case 'done': case 'snooze': case 'aside': return all([], ['INBOX']);
          case 'undone': case 'unaside': return all(['INBOX'], []);
          case 'read': return all([], ['UNREAD']);
          case 'unread': return all(['UNREAD'], []);
          case 'star': return [{ id: msgs.filter((m) => !m.labelIds.includes('DRAFT')).at(-1)?.id ?? msgs.at(-1)!.id, add: ['STARRED'], remove: [] }];
          case 'unstar': return all([], ['STARRED']);
          // Card 30: TRASH is a label Gmail lets clients add and remove (developers.google.com/workspace/gmail/api/guides/labels), so trash rides
          // the same batchModify as labels: 1 call of 50 units per 1000 message ids, no threads.get. Drafts take no labels.
          case 'trash': return msgs.filter((m) => !m.labelIds.includes('DRAFT')).map((m) => ({ id: m.id, add: ['TRASH'], remove: [] }));
          case 'untrash': return msgs.filter((m) => !m.labelIds.includes('DRAFT')).map((m) => ({ id: m.id, add: [], remove: ['TRASH'] }));
          default: return all(labels!.add, labels!.remove);
        }
      };
      const byThread = new Map(list.map((id) => [id, change(this.visible(account, id).all)]));
      for (const s of snapshot) {
        const had = new Map(this.visible(account, s.id).all.map((m) => [m.id, m.labelIds]));
        s.changes = byThread.get(s.id)!.map((c) => ({ id: c.id, added: c.add.filter((l) => !had.get(c.id)?.includes(l)), removed: c.remove.filter((l) => had.get(c.id)?.includes(l)) }))
          .filter((d) => d.added.length || d.removed.length);
      }
      const failed = await this.batch(account, provider, [...byThread.values()].flat());
      for (const [id, cs] of byThread) {
        const bad = cs.find((c) => failed.has(c.id));
        if (bad) { errors.set(id, failed.get(bad.id)!); continue; }
        if (action === 'done' || action === 'undone' || action === 'unaside') this.clearDone(account, id);
        if (['done', 'undone', 'snooze', 'aside', 'unaside', 'trash', 'untrash'].includes(action)) this.triage.unblockForget(account, id);
        if (action === 'undone' || action === 'unaside') { this.db.query('DELETE FROM mail_snooze WHERE account=? AND thread_id=?').run(account, id); this.triage.set(account, id, { aside_at: null }); }
        if (action === 'snooze') this.db.query('INSERT INTO mail_snooze VALUES (?,?,?) ON CONFLICT(account,thread_id) DO UPDATE SET until=excluded.until').run(account, id, params!.until!);
        if (action === 'aside') this.triage.set(account, id, { aside_at: now.toISOString() });
        if (action === 'done' || action === 'aside' || action === 'trash') this.endSnooze(account, id, action === 'trash');
        this.changed(account, id);
      }
    }
    this.db.query('DELETE FROM mail_undo WHERE at<?').run(now.valueOf() - BULK_UNDO_MS);
    const undo = randomUUID();
    this.db.query('INSERT INTO mail_undo VALUES (?,?,?,?)').run(undo, account, now.valueOf(), JSON.stringify(snapshot.filter((s) => !errors.has(s.id))));
    this.store.publishChange(account);
    return { results: ids.map((id) => errors.has(id) ? { id, ok: false, error: errors.get(id)! } : { id, ok: true }), undo };
  }
  /** POST bulk/undo: puts labels, trash, set aside and snoozes back as they were (batchModify only), within 10 minutes; once. */
  async bulkUndo(account: number, value: unknown) {
    const { token } = z.object({ token: z.string().min(1).max(100) }).strict().parse(value);
    const row = this.db.query('SELECT account,at,data FROM mail_undo WHERE token=?').get(token) as { account: number; at: number; data: string } | null;
    if (!row || row.account !== account || this.store.now().valueOf() - row.at > BULK_UNDO_MS) throw new HttpError(404, 'Nothing to undo: undo lasts 10 minutes');
    const provider = this.writable(account), errors = new Map<string, string>(), changes: { id: string; add: string[]; remove: string[] }[] = [];
    this.db.query('DELETE FROM mail_undo WHERE token=?').run(token);
    const u = { snapshot: JSON.parse(row.data) as Snapshot[] };
    // Only the action's own changes are reversed, so a star or label added since stays.
    for (const snap of u.snapshot) {
      const now = new Map(this.visible(account, snap.id).all.map((m) => [m.id, m.labelIds]));
      for (const d of snap.changes) {
        const cur = now.get(d.id);
        if (cur) changes.push({ id: d.id, add: d.removed.filter((l) => !cur.includes(l)), remove: d.added.filter((l) => cur.includes(l)) });
      }
    }
    const failed = await this.batch(account, provider, changes);
    for (const snap of u.snapshot) {
      const bad = snap.changes.find((d) => failed.has(d.id));
      if (bad) errors.set(snap.id, failed.get(bad.id)!);
      if (errors.has(snap.id)) continue;
      this.triage.set(account, snap.id, { aside_at: snap.aside });
      if (snap.snooze) this.db.query('INSERT INTO mail_snooze VALUES (?,?,?) ON CONFLICT(account,thread_id) DO UPDATE SET until=excluded.until').run(account, snap.id, snap.snooze);
      else this.db.query('DELETE FROM mail_snooze WHERE account=? AND thread_id=?').run(account, snap.id);
      this.changed(account, snap.id);
    }
    this.store.publishChange(account);
    return { results: u.snapshot.map((s) => errors.has(s.id) ? { id: s.id, ok: false, error: errors.get(s.id)! } : { id: s.id, ok: true }) };
  }

  /** Message-ID and References of the message replied to, its thread, and the subject with "Re: " once. */
  private async replyHeaders(account: number, provider: GmailProvider, replyTo: string | undefined, subject: string) {
    if (!replyTo) return { subject };
    const local = this.db.query('SELECT thread_id,json FROM mail_messages WHERE account=? AND id=?').get(account, replyTo) as { thread_id: string; json: string } | null;
    if (!local) throw new HttpError(404, 'No such mail message');
    const h = await provider.headers(replyTo);
    const base = subject.trim() || (JSON.parse(local.json) as Message).subject;
    // Only well formed msg-id tokens from the incoming headers: a CR, LF or other control character there must not add headers to the reply.
    const ids = (v: string | undefined) => (v ?? '').match(/<[^<>\s\x00-\x1f\x7f]+>/g) ?? [];
    const own = ids(h['message-id'])[0];
    const references = [...ids(h['references'] ?? h['in-reply-to']), ...(own ? [own] : [])].slice(-50);
    return { threadId: local.thread_id, subject: /^re:/i.test(base) ? base : `Re: ${base}`, inReplyTo: own, references: references.join(' ') || undefined };
  }
  /** Uploads and kept files: 413 over 25 MB in total (checked before any is read), then their bytes. */
  private async files(account: number, provider: GmailProvider, uploads: string[], kept: { messageId: string; attId: string }[]): Promise<OutFile[]> {
    const ups = uploads.map((id) => this.uploads.get(account, id)), old = kept.map((k) => ({ messageId: k.messageId, file: this.fileOf(account, k.messageId, k.attId) }));
    if ([...ups, ...old.map((o) => o.file)].reduce((n, f) => n + f.size, 0) > ATTACH_MAX) throw new HttpError(413, OVER_LIMIT);
    const out: OutFile[] = ups.map((u) => ({ name: u.name, type: u.type, data: this.uploads.read(u) }));
    for (const o of old) out.push({ name: o.file.name, type: o.file.type, data: await this.fileBytes(provider, o.messageId, o.file) });
    return out;
  }
  private async compose(account: number, provider: GmailProvider, input: MessageIn, messageId?: string) {
    const files = await this.files(account, provider, input.attachments ?? [], input.forwardAttachments ?? []);
    const reply = await this.replyHeaders(account, provider, input.replyTo, input.subject);
    const html = input.html ? sanitizeHtml(input.html, (u) => u) : null;
    const fields: MessageFields = { to: input.to, cc: input.cc, bcc: input.bcc, subject: reply.subject, body: html !== null ? htmlToText(html) : input.body, html, remindAt: input.remindAt ?? null };
    return { fields, threadId: reply.threadId ?? input.threadId ?? null,
      raw: buildMime({ ...fields, text: fields.body, files, from: this.email(account), inReplyTo: reply.inReplyTo, references: reply.references, messageId }) };
  }
  private draftRows(account: number, id?: string): Draft[] {
    const rows = this.db.query(`SELECT id,thread_id,reply_to,message_id,fields,updated_at FROM mail_drafts WHERE account=? ${id ? 'AND id=?' : ''} ORDER BY updated_at DESC`)
      .all(...(id ? [account, id] : [account])) as { id: string; thread_id: string | null; reply_to: string | null; message_id: string | null; fields: string; updated_at: string }[];
    const files = (messageId: string | null) => {
      const row = messageId ? this.db.query('SELECT json FROM mail_messages WHERE account=? AND id=?').get(account, messageId) as { json: string } | null : null;
      return row ? this.withUrls(account, messageId!, (JSON.parse(row.json) as Message).attachments ?? []) : [];
    };
    return rows.map((r) => ({ id: r.id, threadId: r.thread_id, replyTo: r.reply_to, html: null, remindAt: null, ...(JSON.parse(r.fields) as MessageFields), messageId: r.message_id,
      attachments: files(r.message_id), updatedAt: r.updated_at }) as Draft);
  }
  private storedDraft(account: number, id: string) {
    const [draft] = this.draftRows(account, id);
    if (!draft) throw new HttpError(404, 'No such draft');
    return draft;
  }
  /** Drafts btd saved, newest first. */
  drafts(account: number) { return this.draftRows(account); }
  /** Creates or (with id) updates a Gmail draft; a reply joins the thread of the message it answers. */
  async saveDraft(account: number, value: unknown) {
    const input = MessageInput.extend({ id: z.string().min(1).max(200).optional() }).strict().parse(value);
    const provider = this.writable(account);
    const before = input.id ? this.storedDraft(account, input.id) : null;
    const merged = { ...input, replyTo: input.replyTo ?? before?.replyTo ?? undefined, threadId: input.threadId ?? before?.threadId ?? undefined };
    try {
      const { fields, threadId, raw } = await this.compose(account, provider, merged);
      const saved = await provider.saveDraft(raw, threadId, input.id);
      this.db.query(`INSERT INTO mail_drafts(account,id,thread_id,reply_to,fields,updated_at,message_id) VALUES (?,?,?,?,?,?,?) ON CONFLICT(account,id)
        DO UPDATE SET thread_id=excluded.thread_id,reply_to=excluded.reply_to,fields=excluded.fields,updated_at=excluded.updated_at,message_id=excluded.message_id`)
        .run(account, saved.id, saved.threadId, merged.replyTo ?? null, JSON.stringify(fields), this.store.now().toISOString(), saved.messageId);
      await this.refresh(account, provider, saved.threadId);
      if (before?.threadId && before.threadId !== saved.threadId) await this.refresh(account, provider, before.threadId);
      this.store.publishChange(account);
      return this.storedDraft(account, saved.id);
    } catch (e) { throw gmailError(e); }
  }
  /** MCP create_mail_draft (card 28 fix): an update keeps the draft's text, html, files and reminder unless the call sets them; dropFiles removes the files. */
  async agentDraft(account: number, value: { id?: string; to?: string[]; cc?: string[]; bcc?: string[]; subject?: string; body?: string; html?: string; dropFiles?: boolean; replyTo?: string }) {
    const { dropFiles, ...v } = value;
    if (!v.id) return this.saveDraft(account, { ...v, to: v.to ?? [], cc: v.cc ?? [], bcc: v.bcc ?? [], body: v.body ?? '' });
    const before = this.storedDraft(account, v.id), keepText = v.body === undefined && v.html === undefined;
    return this.saveDraft(account, { id: v.id, ...(v.replyTo ? { replyTo: v.replyTo } : {}), to: v.to ?? before.to, cc: v.cc ?? before.cc, bcc: v.bcc ?? before.bcc,
      subject: v.subject ?? before.subject, body: keepText ? before.body : v.body ?? '', ...(keepText ? before.html ? { html: before.html } : {} : v.html ? { html: v.html } : {}),
      forwardAttachments: dropFiles || !before.messageId ? [] : before.attachments.map((a) => ({ messageId: before.messageId!, attId: a.id })), ...(before.remindAt ? { remindAt: before.remindAt } : {}) });
  }
  async deleteDraft(account: number, value: unknown) {
    const { id } = z.object({ id: z.string().min(1).max(200) }).strict().parse(value);
    const provider = this.writable(account);
    const draft = this.storedDraft(account, id);
    try {
      await provider.deleteDraft(id).catch((e) => { if (!(e instanceof GmailApiError && e.status === 404)) throw e; });
      this.db.query('DELETE FROM mail_drafts WHERE account=? AND id=?').run(account, id);
      if (draft.threadId) await this.refresh(account, provider, draft.threadId);
    } catch (e) { throw gmailError(e); }
    this.store.publishChange(account);
    return { ok: true as const, id };
  }

  /** Into the outbox: sent after 10 s (undo send) or at sendAt. The raw message is built now, so a restart sends exactly it. */
  async send(account: number, value: unknown) {
    const input = MessageInput.extend({ draftId: z.string().min(1).max(200).optional(), sendAt: iso.optional() }).strict().parse(value);
    const provider = this.writable(account);
    const now = this.store.now().valueOf();
    if (input.sendAt && Date.parse(input.sendAt) <= now) throw new HttpError(400, 'sendAt must be in the future');
    const draft = input.draftId ? this.storedDraft(account, input.draftId) : null;
    // A draft sends with the files it keeps in Gmail.
    const message: MessageIn = draft ? { to: draft.to, cc: draft.cc, bcc: draft.bcc, subject: draft.subject, body: draft.body, html: draft.html, remindAt: input.remindAt ?? draft.remindAt ?? null,
      replyTo: draft.replyTo ?? undefined, threadId: draft.threadId ?? undefined,
      forwardAttachments: draft.messageId ? draft.attachments.map((a) => ({ messageId: draft.messageId!, attId: a.id })) : [] } : input;
    if (!message.to.length && !message.cc.length && !message.bcc.length) throw new HttpError(400, 'Add a recipient');
    const messageId = `<btd.${randomUUID()}@${this.email(account)?.split('@')[1] || 'btd.invalid'}>`;
    const { fields, threadId, raw } = await this.compose(account, provider, message, messageId).catch((e) => { throw gmailError(e); });
    const id = randomUUID(), sendAt = input.sendAt ?? new Date(now + this.triage.settings(account).undoSendSeconds * 1000).toISOString();
    this.db.query("INSERT INTO mail_outbox(id,account,status,send_at,thread_id,reply_to,draft_id,fields,raw,uploads,message_id) VALUES (?,?,'scheduled',?,?,?,?,?,?,?,?)")
      .run(id, account, sendAt, threadId, message.replyTo ?? null, draft?.id ?? null, JSON.stringify(fields), raw, JSON.stringify(message.attachments ?? []), messageId);
    this.store.publishChange(account);
    return { outboxId: id, sendAt };
  }
  /** Undo send, or cancel a send later or a failed item, while it has not gone. */
  cancelSend(account: number, value: unknown) {
    const { outboxId } = z.object({ outboxId: z.string().min(1).max(100) }).strict().parse(value);
    const row = this.db.query('SELECT status FROM mail_outbox WHERE account=? AND id=?').get(account, outboxId) as { status: string } | null;
    if (!row) throw new HttpError(404, 'No such outbox item');
    if (row.status === 'sent' || row.status === 'sending') throw new HttpError(409, row.status === 'sent' ? 'Already sent' : 'Sending now');
    this.db.query("DELETE FROM mail_outbox WHERE id=? AND status IN ('scheduled','failed')").run(outboxId);
    this.store.publishChange(account);
    return { ok: true as const, outboxId };
  }
  /** Scheduled (undo window or send later), sending and failed items, soonest first. */
  outbox(account: number): OutboxItem[] {
    return (this.db.query("SELECT * FROM mail_outbox WHERE account=? AND status IN ('scheduled','sending','failed') ORDER BY send_at").all(account) as
      { id: string; status: OutboxItem['status']; send_at: string; thread_id: string | null; reply_to: string | null; draft_id: string | null; fields: string; attempts: number; error: string | null }[])
      .map((r) => ({ id: r.id, status: r.status, sendAt: r.send_at, threadId: r.thread_id, replyTo: r.reply_to, draftId: r.draft_id, ...(JSON.parse(r.fields) as MessageFields), attempts: r.attempts, error: r.error }));
  }
  /**
   * The outbox timer. Each due item is claimed (scheduled to sending) before the call and marked sent after, so it goes once.
   * A Gmail error answer leaves it scheduled with the error, up to SEND_TRIES; no answer at all (Gmail may have it) fails it at once.
   */
  sendDue() {
    return this.sendRun ??= (async () => {
      const due = this.db.query("SELECT id,account,thread_id,draft_id,raw,attempts,uploads,fields,message_id FROM mail_outbox WHERE status='scheduled' AND send_at<=? ORDER BY send_at")
        .all(this.store.now().toISOString()) as { id: string; account: number; thread_id: string | null; draft_id: string | null; raw: string; attempts: number; uploads: string; fields: string; message_id: string | null }[];
      for (const item of due) {
        const source = this.source(item.account);
        if (!source?.canModify) continue;
        if (!this.db.query("UPDATE mail_outbox SET status='sending' WHERE id=? AND status='scheduled'").run(item.id).changes) continue;
        let sent: { id: string; threadId: string };
        try {
          // Card 39 (audit 4): Gmail may have taken a message it answered 5xx for; a retry sends only when Sent does not hold it.
          const found = item.attempts > 0 && item.message_id ? await source.provider.findSent(item.message_id) : null;
          sent = found ?? await source.provider.send(item.raw, item.thread_id);
        } catch (e) {
          const tries = item.attempts + 1, answered = e instanceof GmailApiError;
          const retryAt = new Date(this.store.now().valueOf() + SEND_BACKOFF_MS * 2 ** (tries - 1)).toISOString();
          this.db.query('UPDATE mail_outbox SET status=?,attempts=?,error=?,send_at=? WHERE id=?')
            .run(answered && tries < SEND_TRIES ? 'scheduled' : 'failed', tries, answered ? `Gmail returned ${e.status}` : CUT_OFF, retryAt, item.id);
          this.store.publishChange(item.account);
          continue;
        }
        this.db.query("UPDATE mail_outbox SET status='sent',sent_at=?,error=NULL WHERE id=?").run(this.store.now().toISOString(), item.id);
        // Card 26: its uploads are in Gmail now.
        for (const up of JSON.parse(item.uploads) as string[]) { try { this.uploads.remove(item.account, up); } catch { /* already gone */ } }
        try {
          if (item.draft_id) {
            const draft = this.draftRows(item.account, item.draft_id)[0];
            await source.provider.deleteDraft(item.draft_id).catch(() => {});
            this.db.query('DELETE FROM mail_drafts WHERE account=? AND id=?').run(item.account, item.draft_id);
            if (draft?.threadId && draft.threadId !== sent.threadId) await this.refresh(item.account, source.provider, draft.threadId);
          }
          await this.refresh(item.account, source.provider, sent.threadId);
        } catch { console.error('btd mail refresh after send failed'); }
        // Card 28: a follow up set at send time watches for a reply after this message.
        const remindAt = (JSON.parse(item.fields) as MessageFields).remindAt;
        if (remindAt) this.triage.set(item.account, sent.threadId, { remind_at: remindAt, remind_from_message: sent.id, reminded_at: null });
        this.store.publishChange(item.account);
      }
    })().finally(() => { this.sendRun = null; });
  }
  /** Pinned senders' threads lead the inbox. btd only: Gmail is not changed. */
  pin(account: number, value: unknown) {
    const { email, pinned } = z.object({ email: z.string().trim().toLowerCase().email().max(320), pinned: z.boolean() }).strict().parse(value);
    if (pinned) this.db.query('INSERT OR IGNORE INTO mail_pinned VALUES (?,?)').run(account, email);
    else this.db.query('DELETE FROM mail_pinned WHERE account=? AND email=?').run(account, email);
    for (const { thread_id } of this.db.query("SELECT DISTINCT thread_id FROM mail_messages WHERE account=? AND lower(json_extract(json,'$.from.email'))=?").all(account, email) as { thread_id: string }[]) this.changed(account, thread_id);
    this.store.publishChange(account);
    return { ok: true as const, email, pinned };
  }
  /** Threads changed or removed after `since`; `cursor` is the value to send next time. */
  changes(account: number, since: string | null) {
    const from = z.coerce.number().int().min(0).parse(since ?? '0');
    const rows = this.db.query('SELECT seq,thread_id,removed FROM mail_changes WHERE account=? AND seq>? ORDER BY seq').all(account, from) as { seq: number; thread_id: string; removed: number }[];
    const last = (this.db.query('SELECT MAX(seq) n FROM mail_changes WHERE account=?').get(account) as { n: number | null }).n ?? from;
    return { changed: rows.filter((r) => !r.removed).map((r) => r.thread_id), removed: rows.filter((r) => r.removed).map((r) => r.thread_id), cursor: String(Math.max(last, from)) };
  }
  /** Data summary rows, once Gmail is connected: counts only. */
  summary(account: number) {
    if (!this.connected(account)) return [];
    const threads = this.db.query('SELECT COUNT(*) count, MAX(latest_at) newest FROM mail_threads WHERE account=?').get(account) as { count: number; newest: string | null };
    const messages = this.db.query('SELECT COUNT(*) count, MAX(date) newest FROM mail_messages WHERE account=?').get(account) as { count: number; newest: string | null };
    return [{ kind: 'mail_threads', label: 'Mail threads (copy of Gmail)', ...threads }, { kind: 'mail_messages', label: 'Mail messages (copy of Gmail)', ...messages }];
  }
}
