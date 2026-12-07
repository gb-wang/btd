/**
 * Mail page model, ported from pigeon (same owner) web/src/inbox at 52ae6a6: sections,
 * the keyboard map, times, links in plain text and the task a thread becomes. Pure, so tested.
 * Shapes match cards/17.md E (pigeon's InboxResponse and ThreadResponse).
 */
export type Address = { name?: string; email: string };
export type MailKind = 'people' | 'newsletter' | 'notification';
export type InboxRow = { id: string; accountId: string; from: Address; subject: string; snippet: string; time: string; count: number
  labels: string[]; unread: boolean; pinned: boolean; kind: MailKind };
export type InboxResponse = { pinned: InboxRow[]; people: InboxRow[]; newsletters: InboxRow[]; notifications: InboxRow[] };
export type MailMessage = { id: string; threadId: string; from: Address; to: Address[]; cc: Address[]; subject: string; snippet: string
  bodyText: string; date: string; labelIds: string[]; unread: boolean };
export type ThreadResponse = { id: string; accountId: string; subject: string; kind: MailKind; labels: string[]; messages: MailMessage[] };
export type MailStatus = { connected: boolean; email: string | null; syncedAt: string | null; error: string | null; threads: number; unread: number };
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
  ({ pinned: inbox.pinned.filter((r) => r.id !== id), people: inbox.people.filter((r) => r.id !== id),
    newsletters: inbox.newsletters.filter((r) => r.id !== id), notifications: inbox.notifications.filter((r) => r.id !== id) });

export type MailAction = 'next' | 'previous' | 'open' | 'close' | 'done' | 'pin' | 'search' | 'task';
/** pigeon's single keys (useKeys) plus btd's p, / and t. Arrow keys move like j and k. */
export const MAIL_KEYS: Record<string, MailAction> = { j: 'next', ArrowDown: 'next', k: 'previous', ArrowUp: 'previous', Enter: 'open', o: 'open',
  Escape: 'close', e: 'done', p: 'pin', '/': 'search', t: 'task' };
export const MAIL_KEY_HELP: [string, string][] = [['j / k', 'Next or previous thread'], ['Enter', 'Open the thread'], ['Escape', 'Close the thread'],
  ['e', 'Mark done'], ['p', 'Pin or unpin the sender'], ['/', 'Search mail'], ['t', 'Make a task from the thread']];
export function mailAction(e: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'altKey'>): MailAction | null {
  if (e.metaKey || e.ctrlKey || e.altKey) return null;
  return MAIL_KEYS[e.key.length === 1 ? e.key.toLowerCase() : e.key] ?? null;
}

const DAY = 86_400_000;
/** pigeon's lib/time: today HH:MM, this week the weekday, older a short date. */
export function formatTime(iso: string, now = new Date()): string {
  const d = new Date(iso);
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (d.getTime() >= start) return d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  if (d.getTime() >= start - 6 * DAY) return d.toLocaleDateString('en-GB', { weekday: 'short' });
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

export const sender = (a: Address) => a.name ? `${a.name} <${a.email}>` : a.email;
/** cards/17.md H: the description a work item made from mail carries. */
export function taskDescription(t: { id: string; subject: string; from: Address; time: string }) {
  return `From mail: ${t.subject || '(no subject)'}, ${sender(t.from)}, ${t.time.slice(0, 10)} (mail:${t.id})`;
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
