/**
 * The compose model (cards/20.md): who a reply goes to, the subject prefix, the quoted original,
 * address checks, the snooze and send later times in a time zone, and the undo send countdown.
 * Pure, so tested.
 */
import { sender, type Address, type MailMessage } from './model';

export type ComposeMode = 'new' | 'reply' | 'replyAll' | 'forward';
export type DraftFields = { to: string[]; cc: string[]; bcc: string[]; subject: string; body: string; quote: string; threadId?: string; replyTo?: string };

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
function unique(list: Address[], skip: string[]): Address[] {
  const seen = [...skip]; const out: Address[] = [];
  for (const a of list) if (!seen.some((s) => same(s, a.email))) { seen.push(a.email); out.push(a); }
  return out;
}

/** Recipients, subject, quote and threading for a new message, reply, reply all or forward. */
export function draftFor(mode: ComposeMode, m: MailMessage | null, me: string, tz?: string): DraftFields {
  if (mode === 'new' || !m) return { to: [], cc: [], bcc: [], subject: '', body: '', quote: '' };
  const base = { bcc: [], subject: subjectFor(mode, m.subject), body: '', quote: quoted(mode, m, tz) };
  if (mode === 'forward') return { ...base, to: [], cc: [] };
  const mine = same(m.from.email, me);
  const to = mine ? unique(m.to, [me]) : [m.from];
  const toAll = mode === 'replyAll' ? unique([...to, ...(mine ? [] : m.to)], [me]) : to;
  const cc = mode === 'replyAll' ? unique(m.cc, [me, ...toAll.map((a) => a.email)]) : [];
  return { ...base, to: toAll.map(sender), cc: cc.map(sender), threadId: m.threadId, replyTo: m.id };
}

/** "Re: " or "Fwd: " once; an existing Re or Fwd of either case stays as it is. */
export function subjectFor(mode: ComposeMode, subject: string): string {
  const s = subject.trim() || '(no subject)';
  if (mode === 'reply' || mode === 'replyAll') return /^re:/i.test(s) ? s : `Re: ${s}`;
  if (mode === 'forward') return /^(fwd?|fw):/i.test(s) ? s : `Fwd: ${s}`;
  return subject;
}

const when = (iso: string, tz?: string) => new Date(iso).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short', timeZone: tz }).replace(/ /g, ' ');

/** The original under a reply (each line quoted) or a forward (header block, body as is). */
export function quoted(mode: ComposeMode, m: MailMessage, tz?: string): string {
  if (mode === 'forward') return ['---------- Forwarded message ---------', `From: ${sender(m.from)}`, `Date: ${when(m.date, tz)}`, `Subject: ${m.subject}`,
    `To: ${m.to.map(sender).join(', ')}`, ...(m.cc.length ? [`Cc: ${m.cc.map(sender).join(', ')}`] : []), '', m.bodyText].join('\n');
  return [`On ${when(m.date, tz)}, ${sender(m.from)} wrote:`, ...m.bodyText.split('\n').map((l) => `> ${l}`)].join('\n');
}

const EMAIL = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;
/** Comma or semicolon separated addresses, each "a@b.c" or "Name <a@b.c>", with a check. */
export function parseAddresses(text: string): { text: string; valid: boolean }[] {
  return text.split(/[,;]/).map((s) => s.trim()).filter(Boolean).map((t) => {
    const angle = /^(.*)<([^<>]+)>$/.exec(t);
    return { text: t, valid: EMAIL.test(angle ? angle[2]!.trim() : t) };
  });
}

/** A chip ("Name <a@b.c>" or "a@b.c") as the server's address object. */
export function toAddress(text: string): Address {
  const angle = /^(.*)<([^<>]+)>\s*$/.exec(text.trim());
  if (!angle) return { email: text.trim() };
  const name = angle[1]!.trim().replace(/^"(.*)"$/, '$1').trim();
  return name ? { name, email: angle[2]!.trim() } : { email: angle[2]!.trim() };
}

// ── Times in a zone ─────────────────────────────────────────────────────
type Wall = { y: number; m: number; d: number; h: number; min: number; weekday: number };
export function wall(t: number, tz?: string): Wall {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric',
    hour: 'numeric', minute: 'numeric', weekday: 'short' }).formatToParts(t).map((x) => [x.type, x.value]));
  return { y: +p.year!, m: +p.month!, d: +p.day!, h: +p.hour! % 24, min: +p.minute!, weekday: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday!) };
}
/** The instant a wall clock time (day may overflow) has in the zone. */
export function at(y: number, m: number, d: number, h: number, tz?: string): number {
  const guess = Date.UTC(y, m - 1, d, h);
  const offset = (t: number) => { const w = wall(t, tz); return Date.UTC(w.y, w.m - 1, w.d, w.h, w.min) - Math.floor(t / 60000) * 60000; };
  const first = guess - offset(guess);
  return guess - offset(first);
}
export type Preset = { id: string; label: string; at: string };
const LATER_HOUR = 18, MORNING = 8, WEEKEND_HOUR = 9;

/** Snooze: Later today (18:00, until 17:00), Tomorrow morning, This weekend (Saturday, on weekdays), Next week (Monday). */
export function snoozePresets(now: Date, tz?: string): Preset[] {
  const w = wall(now.getTime(), tz);
  const iso = (d: number, h: number) => new Date(at(w.y, w.m, w.d + d, h, tz)).toISOString();
  const out: Preset[] = [];
  if (w.h < LATER_HOUR - 1) out.push({ id: 'later', label: 'Later today', at: iso(0, LATER_HOUR) });
  out.push({ id: 'tomorrow', label: 'Tomorrow morning', at: iso(1, MORNING) });
  if (w.weekday >= 1 && w.weekday <= 5) out.push({ id: 'weekend', label: 'This weekend', at: iso(6 - w.weekday, WEEKEND_HOUR) });
  out.push({ id: 'nextWeek', label: 'Next week', at: iso(((8 - w.weekday) % 7) || 7, MORNING) });
  return out;
}

/** Send later: Tomorrow morning and Monday morning (next Monday when today is Monday). */
export function sendLaterPresets(now: Date, tz?: string): Preset[] {
  const w = wall(now.getTime(), tz);
  const iso = (d: number) => new Date(at(w.y, w.m, w.d + d, MORNING, tz)).toISOString();
  return [{ id: 'tomorrow', label: 'Tomorrow morning', at: iso(1) }, { id: 'monday', label: 'Monday morning', at: iso(((8 - w.weekday) % 7) || 7) }];
}

/** Whole seconds left before a held send leaves; at zero it has been handed to Gmail. */
export function countdown(sendAt: string, now = Date.now()) {
  const seconds = Math.max(0, Math.ceil((Date.parse(sendAt) - now) / 1000));
  return { seconds, sent: seconds === 0 };
}

export const MODE_TITLE: Record<ComposeMode, string> = { new: 'New message', reply: 'Reply', replyAll: 'Reply all', forward: 'Forward' };
