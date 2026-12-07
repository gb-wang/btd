// btd's copy of Gmail: store, incremental sync and the inbox. Ported from pigeon's store, sync and loop, from pigeon, same owner.
// Read only toward Gmail: done and pinned senders are btd's own state. Bodies are plain text; nothing remote is fetched or kept.
import { z } from 'zod';
import { classify } from '../../../shared/lib/classify';
import type { InboxResponse, InboxRow, MailKind, Message, Thread, ThreadResponse } from '../../../shared/lib/mail';
import { HttpError } from '../contract';
import type { GoogleCalendar } from '../google';
import type { TaskDatabase } from '../store';
import type { FakeGmail } from './fakeGmail';
import { GmailApiError, GmailProvider, HistoryExpiredError } from './gmailProvider';

/** The first sync pulls this many days of INBOX threads; later syncs follow Gmail's history. */
export const MAIL_WINDOW_DAYS = 30;
/** The timer: every connected mailbox syncs this often (index.ts), and on POST /api/v1/mail/sync. */
export const MAIL_SYNC_MS = 5 * 60 * 1000;
/** The mail tables; Export leaves them out (exportData.ts), since they are a cache of Gmail. */
export const MAIL_TABLES = ['mail_accounts', 'mail_threads', 'mail_messages', 'mail_sync', 'mail_state', 'mail_pinned', 'mail_changes'] as const;

/** Gmail's category labels; other providers map nothing here and rely on senders. */
const CATEGORY_LABELS: Record<string, MailKind> = { CATEGORY_PERSONAL: 'people', CATEGORY_PROMOTIONS: 'newsletter', CATEGORY_SOCIAL: 'notification', CATEGORY_UPDATES: 'notification', CATEGORY_FORUMS: 'newsletter' };
export const MAIL_SECTIONS = ['pinned', 'people', 'newsletters', 'notifications'] as const;

/** Where a btd account's mail comes from, or null when Gmail is not connected. */
export type MailSource = (account: number) => { provider: GmailProvider } | null;

/** Gmail through btd's Google connection, once the owner granted gmail.readonly. */
export const googleMailSource = (google: GoogleCalendar, options: { baseUrl?: string } = {}): MailSource => (account) => google.gmailGranted(account)
  ? { provider: new GmailProvider({ accountId: 'gmail', baseUrl: options.baseUrl, fetcher: google.fetcher, getToken: () => google.accessToken(account) }) } : null;
/** BTD_LOCAL_DEMO: pigeon's fake Gmail and its synthetic fixtures. */
export const fakeGmailSource = (fake: FakeGmail, mailbox: 'home' | 'work' = 'home'): MailSource => () =>
  ({ provider: new GmailProvider({ accountId: 'gmail', baseUrl: fake.url, getToken: async () => fake.tokenFor(mailbox) }) });

type Row = { id: string; subject: string; kind: MailKind; latest_at: string; labels: string };
const lower = (s: string) => s.toLowerCase();

export class MailService {
  private readonly running = new Map<number, Promise<{ mode: 'full' | 'incremental'; threads: string[] }>>();
  constructor(private readonly store: TaskDatabase, private readonly source: MailSource) {
    store.db.exec(`CREATE TABLE IF NOT EXISTS mail_accounts(account INTEGER PRIMARY KEY,email TEXT NOT NULL,labels TEXT NOT NULL DEFAULT '[]');
      CREATE TABLE IF NOT EXISTS mail_threads(account INTEGER NOT NULL,id TEXT NOT NULL,subject TEXT NOT NULL,kind TEXT NOT NULL,latest_at TEXT NOT NULL,labels TEXT NOT NULL,PRIMARY KEY(account,id));
      CREATE TABLE IF NOT EXISTS mail_messages(account INTEGER NOT NULL,id TEXT NOT NULL,thread_id TEXT NOT NULL,date TEXT NOT NULL,unread INTEGER NOT NULL,json TEXT NOT NULL,PRIMARY KEY(account,id));
      CREATE INDEX IF NOT EXISTS mail_messages_thread ON mail_messages(account,thread_id,date);
      CREATE TABLE IF NOT EXISTS mail_sync(account INTEGER PRIMARY KEY,cursor TEXT,synced_at TEXT,error TEXT);
      CREATE TABLE IF NOT EXISTS mail_state(account INTEGER NOT NULL,thread_id TEXT NOT NULL,done_at TEXT NOT NULL,PRIMARY KEY(account,thread_id));
      CREATE TABLE IF NOT EXISTS mail_pinned(account INTEGER NOT NULL,email TEXT NOT NULL COLLATE NOCASE,PRIMARY KEY(account,email));
      CREATE TABLE IF NOT EXISTS mail_changes(seq INTEGER PRIMARY KEY AUTOINCREMENT,account INTEGER NOT NULL,thread_id TEXT NOT NULL,removed INTEGER NOT NULL,UNIQUE(account,thread_id));`);
  }
  private get db() { return this.store.db; }
  connected(account: number) { return this.source(account) !== null; }
  private email(account: number) { return (this.db.query('SELECT email FROM mail_accounts WHERE account=?').get(account) as { email: string } | null)?.email ?? null; }
  private syncRow(account: number) { return this.db.query('SELECT cursor,synced_at,error FROM mail_sync WHERE account=?').get(account) as { cursor: string | null; synced_at: string | null; error: string | null } | null; }
  private count(account: number) { return (this.db.query('SELECT COUNT(*) n FROM mail_threads WHERE account=?').get(account) as { n: number }).n; }
  private changed(account: number, threadId: string, removed = false) {
    this.db.query('DELETE FROM mail_changes WHERE account=? AND thread_id=?').run(account, threadId);
    this.db.query('INSERT INTO mail_changes(account,thread_id,removed) VALUES (?,?,?)').run(account, threadId, removed ? 1 : 0);
  }

  status(account: number) {
    const sync = this.syncRow(account);
    const unread = this.sections(account).flatMap((s) => s.rows).filter((r) => r.unread).length;
    return { connected: this.connected(account), email: this.email(account), syncedAt: sync?.synced_at ?? null, error: sync?.error ?? null, threads: this.count(account), unread };
  }
  /** What GoogleStatus shows under `gmail`. */
  gmailStatus(account: number) {
    const sync = this.syncRow(account);
    return { granted: this.connected(account), syncedAt: sync?.synced_at ?? null, error: sync?.error ?? null, threads: this.count(account) };
  }

  /** Concurrent calls for one account share a run. */
  sync(account: number) {
    const source = this.source(account);
    if (!source) return Promise.reject(new HttpError(409, 'Gmail is not connected. Connect it in Settings › Connections › Google.'));
    let run = this.running.get(account);
    if (!run) {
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
    }
  }

  private async pull(account: number, provider: GmailProvider) {
    try {
      const profile = await provider.profile();
      const email = profile.email || this.email(account) || 'gmail';
      const labels = await provider.listLabels();
      this.db.query('INSERT INTO mail_accounts VALUES (?,?,?) ON CONFLICT(account) DO UPDATE SET email=excluded.email,labels=excluded.labels').run(account, email, JSON.stringify(labels.filter((l) => !l.system)));
      const cursor = this.syncRow(account)?.cursor;
      let result: { mode: 'full' | 'incremental'; threads: string[]; next: string };
      try {
        if (!cursor) throw new HistoryExpiredError('first sync');
        const changes = await provider.changesSince({ value: cursor });
        for (const id of changes.threadIds) this.save(account, email, await provider.getThread(id));
        result = { mode: 'incremental', threads: changes.threadIds, next: changes.cursor.value };
      } catch (e) {
        if (!(e instanceof HistoryExpiredError)) throw e;
        result = { mode: 'full', threads: await this.full(account, email, provider), next: profile.cursor.value };
      }
      this.db.query('INSERT INTO mail_sync VALUES (?,?,?,NULL) ON CONFLICT(account) DO UPDATE SET cursor=excluded.cursor,synced_at=excluded.synced_at,error=NULL')
        .run(account, result.next, this.store.now().toISOString());
      if (result.threads.length) this.store.publishChange(account);
      return { mode: result.mode, threads: result.threads };
    } catch (error) {
      const message = error instanceof HttpError ? error.message : error instanceof GmailApiError ? `Gmail returned ${error.status}` : 'Could not reach Gmail';
      this.db.query('INSERT INTO mail_sync(account,error) VALUES (?,?) ON CONFLICT(account) DO UPDATE SET error=excluded.error').run(account, message);
      throw error;
    }
  }
  /** The last MAIL_WINDOW_DAYS of INBOX; threads no longer listed leave the copy. */
  private async full(account: number, email: string, provider: GmailProvider) {
    const since = this.store.now().valueOf() - MAIL_WINDOW_DAYS * 86400000, ids: string[] = [];
    let pageToken: string | undefined;
    do {
      const page = await provider.listThreadIds({ pageToken, pageSize: 100, labelIds: ['INBOX'], query: `newer_than:${MAIL_WINDOW_DAYS}d` });
      ids.push(...page.ids);
      pageToken = page.nextPageToken;
    } while (pageToken);
    const kept: string[] = [];
    for (const id of ids) {
      const thread = await provider.getThread(id);
      if (Math.max(...thread.messages.map((m) => Date.parse(m.date))) < since) continue;
      this.save(account, email, thread);
      kept.push(id);
    }
    const keep = new Set(kept);
    this.db.transaction(() => {
      for (const { id } of this.db.query('SELECT id FROM mail_threads WHERE account=?').all(account) as { id: string }[]) {
        if (keep.has(id)) continue;
        for (const table of ['mail_threads WHERE account=? AND id=?', 'mail_messages WHERE account=? AND thread_id=?', 'mail_state WHERE account=? AND thread_id=?']) this.db.query(`DELETE FROM ${table}`).run(account, id);
        this.changed(account, id, true);
      }
    })();
    return kept;
  }
  /** Writes only what changed, so a repeat sync writes nothing and records no change. */
  private save(account: number, email: string, t: Thread) {
    const kind = classify(t, { categoryLabels: CATEGORY_LABELS, listUnsubscribe: t.kind === 'newsletter', selfEmails: [email] });
    const latest = t.messages.map((m) => m.date).sort().at(-1)!;
    this.db.transaction(() => {
      let writes = this.db.query(`INSERT INTO mail_threads VALUES (?,?,?,?,?,?) ON CONFLICT(account,id) DO UPDATE SET subject=excluded.subject,kind=excluded.kind,latest_at=excluded.latest_at,labels=excluded.labels
        WHERE (subject,kind,latest_at,labels) IS NOT (excluded.subject,excluded.kind,excluded.latest_at,excluded.labels)`).run(account, t.id, t.subject, kind, latest, JSON.stringify(t.labelIds)).changes;
      for (const m of t.messages) {
        writes += this.db.query(`INSERT INTO mail_messages VALUES (?,?,?,?,?,?) ON CONFLICT(account,id) DO UPDATE SET date=excluded.date,unread=excluded.unread,json=excluded.json WHERE json IS NOT excluded.json`)
          .run(account, m.id, t.id, m.date, m.unread ? 1 : 0, JSON.stringify(m)).changes;
      }
      if (writes) this.changed(account, t.id);
    })();
  }

  private messages(account: number, threadId: string) {
    return (this.db.query('SELECT json FROM mail_messages WHERE account=? AND thread_id=? ORDER BY date').all(account, threadId) as { json: string }[]).map((r) => JSON.parse(r.json) as Message);
  }
  private labelNames(account: number, ids: string) {
    const names = new Map((JSON.parse((this.db.query('SELECT labels FROM mail_accounts WHERE account=?').get(account) as { labels: string } | null)?.labels ?? '[]') as { id: string; name: string }[]).map((l) => [l.id, l.name]));
    return (JSON.parse(ids) as string[]).flatMap((id) => names.get(id) ?? []).sort();
  }
  private row(account: number, t: Row, pinnedSenders: Set<string>, self: string): { row: InboxRow; text: string; done: string | null } {
    const msgs = this.messages(account, t.id);
    const theirs = msgs.filter((m) => lower(m.from.email) !== lower(self));
    const shown = (theirs.length ? theirs : msgs).at(-1)!;
    const done = (this.db.query('SELECT done_at FROM mail_state WHERE account=? AND thread_id=?').get(account, t.id) as { done_at: string } | null)?.done_at ?? null;
    // Only mail from someone else brings a done thread back, not the owner's own reply.
    const hidden = done !== null && !theirs.some((m) => m.date > done);
    const row: InboxRow = { id: t.id, accountId: self, from: shown.from, subject: t.subject, snippet: msgs.at(-1)!.snippet, time: t.latest_at, count: msgs.length,
      labels: this.labelNames(account, t.labels), unread: msgs.some((m) => m.unread), pinned: theirs.some((m) => pinnedSenders.has(lower(m.from.email))), kind: t.kind };
    const text = [t.subject, ...msgs.flatMap((m) => [m.from.name ?? '', m.from.email, m.bodyText])].join('\n').toLowerCase();
    return { row, text, done: hidden ? done : null };
  }
  private rows(account: number, q?: string) {
    const self = this.email(account) ?? '';
    const pinned = new Set((this.db.query('SELECT email FROM mail_pinned WHERE account=?').all(account) as { email: string }[]).map((r) => lower(r.email)));
    const threads = this.db.query('SELECT id,subject,kind,latest_at,labels FROM mail_threads WHERE account=? ORDER BY latest_at DESC').all(account) as Row[];
    const needle = q?.trim().toLowerCase();
    return threads.map((t) => this.row(account, t, pinned, self)).filter((r) => !needle || r.text.includes(needle));
  }
  private sections(account: number, q?: string) {
    const open = this.rows(account, q).filter((r) => r.done === null).map((r) => r.row);
    return [{ name: 'pinned', rows: open.filter((r) => r.pinned) }, { name: 'people', rows: open.filter((r) => !r.pinned && r.kind === 'people') },
      { name: 'newsletters', rows: open.filter((r) => !r.pinned && r.kind === 'newsletter') }, { name: 'notifications', rows: open.filter((r) => !r.pinned && r.kind === 'notification') }] as const;
  }
  /** pigeon's inbox: done threads left out; q filters by subject, sender and body text. */
  inbox(account: number, q?: string): InboxResponse {
    return Object.fromEntries(this.sections(account, q).map((s) => [s.name, s.rows])) as InboxResponse;
  }
  /** Open threads in section order, for MCP. */
  list(account: number, input: { section?: (typeof MAIL_SECTIONS)[number]; q?: string; limit?: number }) {
    return this.sections(account, input.q).filter((s) => !input.section || s.name === input.section)
      .flatMap((s) => s.rows.map((r) => ({ section: s.name, ...r }))).slice(0, input.limit ?? 25);
  }
  /** Every thread, done ones too, newest first. */
  search(account: number, q: string, limit = 20) { return this.rows(account, q).slice(0, limit).map((r) => r.row); }
  doneList(account: number) { return this.rows(account).filter((r) => r.done !== null).map((r) => r.row); }
  thread(account: number, id: string): ThreadResponse {
    const t = this.db.query('SELECT id,subject,kind,latest_at,labels FROM mail_threads WHERE account=? AND id=?').get(account, id) as Row | null;
    if (!t) throw new HttpError(404, 'No such mail thread');
    return { id: t.id, accountId: this.email(account) ?? '', subject: t.subject, kind: t.kind, labels: this.labelNames(account, t.labels), messages: this.messages(account, id) };
  }

  /** Done as of the thread's newest message: it stays hidden until someone writes again. */
  markDone(account: number, value: unknown) {
    const { id } = z.object({ id: z.string().min(1).max(200) }).strict().parse(value);
    const t = this.db.query('SELECT latest_at FROM mail_threads WHERE account=? AND id=?').get(account, id) as { latest_at: string } | null;
    if (!t) throw new HttpError(404, 'No such mail thread');
    this.db.query('INSERT INTO mail_state VALUES (?,?,?) ON CONFLICT(account,thread_id) DO UPDATE SET done_at=excluded.done_at').run(account, id, t.latest_at);
    this.changed(account, id);
    this.store.publishChange(account);
    return { ok: true as const, id };
  }
  markUndone(account: number, value: unknown) {
    const { id } = z.object({ id: z.string().min(1).max(200) }).strict().parse(value);
    if (!this.db.query('SELECT 1 FROM mail_threads WHERE account=? AND id=?').get(account, id)) throw new HttpError(404, 'No such mail thread');
    this.db.query('DELETE FROM mail_state WHERE account=? AND thread_id=?').run(account, id);
    this.changed(account, id);
    this.store.publishChange(account);
    return { ok: true as const, id };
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
