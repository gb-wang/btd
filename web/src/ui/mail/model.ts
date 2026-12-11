/**
 * Mail page model, ported from pigeon (same owner) web/src/inbox at 52ae6a6: sections,
 * the keyboard map, times, links in plain text and the task a thread becomes. Pure, so tested.
 * Shapes match cards/17.md E (pigeon's InboxResponse and ThreadResponse).
 */
export type Address = { name?: string; email: string };
export type MailKind = 'people' | 'newsletter' | 'notification';
export type InboxRow = { id: string; accountId: string; from: Address; subject: string; snippet: string; time: string; count: number
  labels: string[]; unread: boolean; pinned: boolean; kind: MailKind
  /** cards/19.md B; optional so rows from older servers still render. */
  hidden?: boolean; archived?: boolean; starred?: boolean; snoozedUntil?: string | null; labelIds?: string[] } & Partial<Triage>;
/** Card 28: btd's own triage on rows and threads (optional, so older servers still render). */
export type Triage = { newSender: boolean; blocked: boolean; waiting: boolean; noReply: boolean; aside: string | null
  due: { date: string; time: string | null; overdue: boolean } | null; steps: { done: number; total: number } | null; remindAt: string | null; groupKey: string };
export type MailSummary = { people: number; newSenders: number; dueToday: number; overdue: number; waiting: number; noReply: number };
export type MailStep = { id?: string; text: string; done: boolean };
export type MailSettings = { gatekeeper: boolean; waitingDays: number };
export type BulkAction = 'done' | 'undone' | 'read' | 'unread' | 'star' | 'unstar' | 'label' | 'snooze' | 'aside' | 'unaside' | 'trash' | 'untrash';
export type InboxResponse = { pinned: InboxRow[]; people: InboxRow[]; newsletters: InboxRow[]; notifications: InboxRow[]; summary?: MailSummary };
export type MailMessage = { id: string; threadId: string; from: Address; to: Address[]; cc: Address[]; subject: string; snippet: string
  bodyText: string; date: string; labelIds: string[]; unread: boolean
  /** Card 24: an HTML part is kept, sanitized, at /api/v1/mail/messages/:id/html. Optional for older servers. */
  hasHtml?: boolean
  /** Card 26: the message's files; url is the signed route (no token), &inline=1 shows it. */
  attachments?: MailAttachment[] };
export type MailAttachment = { id: string; name: string; type: string; size: number; inline: boolean; cid: string | null; url?: string };
export type ThreadResponse = { id: string; accountId: string; subject: string; kind: MailKind; labels: string[]; messages: MailMessage[]
  starred?: boolean; snoozedUntil?: string | null; labelIds?: string[]; stepList?: MailStep[] } & Partial<Triage>;
export type MailStatus = { connected: boolean; email: string | null; syncedAt: string | null; error: string | null; threads: number; unread: number
  /** cards/19.md A: changes need gmail.modify; a readonly grant asks to reconnect. */
  backfill?: { done:boolean; threads:number; total:number; error:string|null };
  canModify?: boolean; needsReconnect?: boolean
  /** Card 22: a sync is under way; lastError says why the last try failed (kept until a sync succeeds). */
  syncing?: boolean; lastError?: MailSyncError | null
  /** Card 23: the first sync's threads stored or skipped of the INBOX window; retryAt: paused by Google's rate limit until then. */
  progress?: { done: number; total: number } | null; retryAt?: string | null };
export type MailSyncError = { status: number; reason: string; message: string; hint: string; kind?: 'disabled' | 'permission' | 'rateLimit' | 'other'; at: string | null };
export const GMAIL_API_CONSOLE = 'https://console.cloud.google.com/apis/library/gmail.googleapis.com';
export type MailLabel = { id: string; name: string; system: boolean; color: string | null };
export type MailFolder = 'inbox' | 'starred' | 'snoozed' | 'scheduled' | 'drafts' | 'sent' | 'archive' | 'trash' | 'aside' | 'waiting' | 'blocked' | 'due' | 'new_senders';
export const FOLDERS: { id: MailFolder; label: string }[] = [{ id: 'inbox', label: 'Inbox' }, { id: 'starred', label: 'Starred' }, { id: 'snoozed', label: 'Snoozed' },
  { id: 'aside', label: 'Set aside' }, { id: 'waiting', label: 'Waiting' }, { id: 'scheduled', label: 'Scheduled' }, { id: 'drafts', label: 'Drafts' }, { id: 'sent', label: 'Sent' },
  { id: 'archive', label: 'Archive' }, { id: 'blocked', label: 'Blocked' }, { id: 'trash', label: 'Trash' }];
/** What the client sends to save a draft or send (cards/19.md C and D). */
export type DraftInput = { id?: string; threadId?: string; replyTo?: string; to: Address[]; cc: Address[]; bcc: Address[]; subject: string; body: string
  /** Card 26 E: rich text (sanitized again by the server), upload ids and files of a message btd holds. */
  html?: string; attachments?: string[]; forwardAttachments?: { messageId: string; attId: string }[]
  /** Card 28 D: a follow up reminder when it is sent. */
  remindAt?: string };
export type MailDraft = Omit<DraftInput, 'html' | 'attachments'> & { id: string; updatedAt?: string; html?: string | null; messageId?: string | null; attachments?: MailAttachment[] };
export type MailUpload = { id: string; name: string; type: string; size: number };
export type MailContact = { name: string | null; email: string; count: number; lastAt: string };
export type OutboxItem = { id: string; sendAt: string; status: string; error?: string | null; to: Address[]; cc?: Address[]; bcc?: Address[]; subject: string
  body?: string; threadId?: string | null; replyTo?: string | null; draftId?: string | null };
export type MailChanges = { changed: string[]; removed: string[]; cursor: string };

export const SECTIONS = [['pinned', 'Pinned'], ['people', 'People'], ['newsletters', 'Newsletters'], ['notifications', 'Notifications']] as const;
export type SectionKey = typeof SECTIONS[number][0];

/** The non-empty sections in order, with counts. */
export function sections(inbox: InboxResponse) {
  return SECTIONS.map(([key, title]) => ({ key, title, rows: inbox[key], count: inbox[key].length })).filter((s) => s.count > 0);
}
/** Rows in screen order, skipping collapsed sections; j and k walk this. */
export const flatRows = (inbox: InboxResponse, collapsed: ReadonlySet<string> = new Set()) =>
  sections(inbox).filter((s) => !collapsed.has(s.key)).flatMap((s) => s.rows);
export const without = (inbox: InboxResponse, id: string): InboxResponse =>
  ({ ...inbox, pinned: inbox.pinned.filter((r) => r.id !== id), people: inbox.people.filter((r) => r.id !== id),
    newsletters: inbox.newsletters.filter((r) => r.id !== id), notifications: inbox.notifications.filter((r) => r.id !== id) });

export type MailAction = 'next' | 'previous' | 'open' | 'close' | 'pin' | 'search' | 'task' | 'archive' | 'unread' | 'star' | 'labels' | 'trash' | 'snooze'
  | 'reply' | 'replyAll' | 'forward' | 'compose' | 'send' | 'aside' | 'select' | 'allDone' | 'undo';
/** pigeon's single keys (useKeys), btd's p, / and t, and Gmail's action keys. Arrow keys move like j and k. */
export const MAIL_KEYS: Record<string, MailAction> = { j: 'next', ArrowDown: 'next', k: 'previous', ArrowUp: 'previous', Enter: 'open', o: 'open',
  Escape: 'close', e: 'archive', p: 'pin', '/': 'search', t: 'task', u: 'unread', s: 'star', l: 'labels', '#': 'trash', h: 'snooze',
  r: 'reply', a: 'replyAll', f: 'forward', c: 'compose', x: 'select', z: 'undo' };
export const MAIL_KEY_HELP: [string, string][] = [['j / k', 'Next or previous thread'], ['Enter', 'Open the thread'], ['Escape', 'Close the thread or editor'],
  ['e', 'Archive'], ['u', 'Mark read or unread'], ['s', 'Star'], ['l', 'Labels'], ['#', 'Trash'], ['h', 'Snooze'],
  ['r', 'Reply'], ['a', 'Reply all'], ['f', 'Forward'], ['c', 'Compose'], ['⌘ Enter', 'Send from the editor'],
  ['p', 'Pin or unpin the sender'], ['/', 'Search mail'], ['t', 'Make a task from the thread'],
  ['Shift A', 'Set aside'], ['x', 'Select the thread (Shift click for a range)'], ['Shift E', 'Mark all done in the section'], ['z', 'Undo the last action'],
  ['g then i p w d s h', 'Go to Inbox, Pinned, Waiting, Done, Set aside or Snoozed'], ['1 to 9', 'Pick an item in an open menu']];
/** The action a key asks for; in the editor only ⌘ or Ctrl Enter (send) and Escape count, so typing never fires one. */
export function mailAction(e: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'altKey'>, inEditor = false): MailAction | null {
  if (inEditor) return (e.metaKey || e.ctrlKey) && e.key === 'Enter' ? 'send' : e.key === 'Escape' ? 'close' : null;
  if (e.metaKey || e.ctrlKey || e.altKey) return null;
  if ((e as { shiftKey?: boolean }).shiftKey && /^[aAeE]$/.test(e.key)) return e.key.toLowerCase() === 'a' ? 'aside' : 'allDone';
  return MAIL_KEYS[e.key.length === 1 ? e.key.toLowerCase() : e.key] ?? null;
}
export const RECONNECT = 'Reconnect Gmail to archive, label and send';

const DAY = 86_400_000;
/** pigeon's lib/time: today HH:MM, this week the weekday, older a short date. */
export function formatTime(iso: string, now = new Date()): string {
  const d = new Date(iso);
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (d.getTime() >= start) return d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  if (d.getTime() >= start - 6 * DAY) return d.toLocaleDateString('en-GB', { weekday: 'short' });
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

/** Card 22 and 23: what the Mail page and Settings say about Gmail's sync. progress: the first sync's count (or syncing);
 * paused: Google's per minute limit, quiet; problem: the hint (quiet while syncing); detail: Google's own words. */
export function gmailNotice(s: Pick<MailStatus, 'syncing' | 'lastError' | 'error' | 'threads' | 'progress' | 'retryAt'> & { syncedAt?: string | null }, now = new Date()) {
  const e = s.lastError ?? (s.error ? { hint: s.error, kind: 'other' as const, at: null } : null);
  const p = !s.syncedAt ? s.progress : null;
  const progress = p ? `First sync: ${p.done} of ${p.total} threads${s.syncing ? ` · about ${Math.max(1, Math.ceil((p.total - p.done) / 40))} min left` : ''}`
    : s.syncing ? `Syncing, ${s.threads} threads so far` : null;
  const paused = s.retryAt && Date.parse(s.retryAt) > now.valueOf()
    ? `Paused by Google's per minute limit. btd continues at ${new Date(s.retryAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}.` : null;
  const l = s.lastError, detail = l?.status ? `Google: ${l.status}${l.reason ? ` ${l.reason}` : ''}${l.message ? ` · ${l.message}` : ''}` : null;
  if (!e || paused) return { progress, paused, problem: null, detail };
  const text = s.syncing ? `Last try failed${e.at ? ` at ${formatTime(e.at, now)}` : ''}: ${e.hint}` : e.hint;
  return { progress, paused, problem: { quiet: !!s.syncing, text, link: e.kind === 'disabled' ? GMAIL_API_CONSOLE : undefined, reconnect: e.kind === 'permission' }, detail };
}

export const sender = (a: Address) => a.name ? `${a.name} <${a.email}>` : a.email;
/** cards/17.md H: the description a work item made from mail carries. */
export function taskDescription(t: { id: string; subject: string; from: Address; time: string }) {
  return `From mail: ${t.subject || '(no subject)'}, ${sender(t.from)}, ${t.time.slice(0, 10)} (mail:${t.id})`;
}
/** Card 47: how many people other than me are on a message (from, to, cc); Reply all shows above 1. */
export function othersOn(m: { from: { email: string }; to: { email: string }[]; cc: { email: string }[] }, me: string): number {
  const mine = me.toLowerCase();
  return new Set([m.from, ...m.to, ...m.cc].map((a) => a.email.toLowerCase()).filter((e) => e && e !== mine)).size;
}
export const gmailUrl = (id: string) => `https://mail.google.com/mail/u/0/#all/${encodeURIComponent(id)}`;

/** Plain text split into text and http(s) links; nothing else becomes markup. */
export function linkParts(text: string): { text: string; href?: string }[] {
  const out: { text: string; href?: string }[] = [];
  let last = 0;
  for (const m of text.matchAll(/https?:\/\/[^\s<>"')\]]+[^\s<>"')\].,;:!?]/g)) {
    if (m.index! > last) out.push({ text: text.slice(last, m.index) });
    out.push({ text: m[0], href: m[0] });
    last = m.index! + m[0].length;
  }
  if (last < text.length) out.push({ text: text.slice(last) });
  return out;
}
