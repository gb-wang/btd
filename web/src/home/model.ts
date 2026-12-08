/**
 * The home's pure parts (Studio's A3, Shared/artifacts/btd-home-a3/app.js): urgency tones, labels, row order,
 * review groups, the grammar marks behind the bar's text and what can be typed where the caret is.
 */
import type { Home, HomeRow, Urgency } from '@btd/shared/goals';
import { resolveDate, type CaptureToken } from '../ui/items/capture';

export type Tone = 'now' | 'soon' | 'later';
/** Color says urgency only: red due today or late, amber within 3 days, gray later or no date. */
export const tone = (u: Urgency): Tone => (u === 'late' || u === 'today' ? 'now' : u === 'soon' ? 'soon' : 'later');
const RANK: Record<Tone, number> = { now: 0, soon: 1, later: 2 };
export const sortRows = (rows: HomeRow[]) => [...rows].sort((a, b) => RANK[tone(a.urgency)] - RANK[tone(b.urgency)] || b.level - a.level);
export const IMPORTANCE = { 1: 'Low', 2: 'Medium', 3: 'High' } as const;

const utc = (s: string) => new Date(s + 'T12:00:00Z');
const days = (a: string, b: string) => Math.round((+utc(a) - +utc(b)) / 864e5);
const fmt = (d: Date, o: Intl.DateTimeFormatOptions) => d.toLocaleDateString('en-US', { timeZone: 'UTC', ...o });

export function dueLabel(due: string | null, today: string): string {
  if (!due) return 'No date';
  const n = days(due, today);
  return n === -1 ? 'Yesterday' : n === 0 ? 'Today' : n === 1 ? 'Tomorrow' : n > 1 && n < 7 ? fmt(utc(due), { weekday: 'short' }) : fmt(utc(due), { month: 'short', day: 'numeric' });
}
/** A mail's time: the clock today, the day before that. */
export function timeLabel(iso: string | null, today: string): string {
  if (!iso) return '';
  const d = new Date(iso), local = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return local === today ? `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}` : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}
export function dateText(v: string, today: string): string {
  const n = days(v, today), t = fmt(utc(v), { weekday: 'short', month: 'short', day: 'numeric' });
  return n === 0 ? `Today, ${t}` : n === 1 ? `Tomorrow, ${t}` : t;
}
export const greeting = (hour: number) => (hour < 5 ? 'Good night' : hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening');
export function initials(name: string | null, email: string | null): string {
  const words = (name ?? '').replace(/[^\p{L}\s]/gu, ' ').trim().split(/\s+/).filter(Boolean);
  if (words.length > 1) return (words[0]![0]! + words[1]![0]!).toUpperCase();
  return ((words[0] ?? email ?? '')[0] ?? '').toUpperCase();
}
const PALETTE = ['#52a8ff', '#62c073', '#ffb224', '#bf7af0', '#0ac7b4', '#f75f8f', '#ff6166'];
export const avatarColor = (r: HomeRow) => r.avatar.color ?? PALETTE[[...(r.avatar.email ?? r.avatar.name ?? r.id)].reduce((h, c) => h + c.charCodeAt(0), 0) % PALETTE.length]!;

export function reviewGroups(home: Home): { label: string; rows: HomeRow[] }[] {
  const r = home.toReview;
  return [{ label: 'No due date', rows: sortRows(r.undatedTasks) }, { label: 'From your agents', rows: sortRows(r.agentDrafts) }, { label: 'Waiting on a reply', rows: sortRows(r.waitingOnReply) }]
    .filter((g) => g.rows.length);
}

export type Segment = { text: string; kind?: CaptureToken['kind']; ok?: boolean };
/** The line split around each token btd read; a bad token still under the caret is not marked yet. */
export function markSegments(text: string, tokens: CaptureToken[], caret?: number): Segment[] {
  const out: Segment[] = [];
  let at = 0;
  for (const t of tokens) {
    if (!t.ok && caret === t.end) continue;
    if (t.start > at) out.push({ text: text.slice(at, t.start) });
    out.push({ text: text.slice(t.start, t.end), kind: t.kind, ok: t.ok });
    at = t.end;
  }
  if (at < text.length) out.push({ text: text.slice(at) });
  return out.reduce<Segment[]>((acc, s) => { const last = acc[acc.length - 1]; if (last && !last.kind && !s.kind) last.text += s.text; else acc.push({ ...s }); return acc; }, []);
}

export type Suggestion = { label: string; note: string; ins: string; from: number };
const DATES = ['today', 'tomorrow', 'fri', 'mon', 'next wednesday', 'next week', 'in 2 weeks', 'dec 20'];
const norm = (s: string) => s.toLowerCase().replace(/[\s_-]+/g, '');
/** What can be typed at the caret: dates after due: @ ^, projects after # +, priorities after ! */
export function suggestFor(before: string, projects: { identifier: string; name: string }[], today: string): Suggestion[] {
  const c = before.length, note = (d: string) => { const v = resolveDate(d, today); return v ? dateText(v, today) : ''; };
  let m = /(?:^|\s)(due|start):(\s*)((?:\S+\s?){0,2}\S*)$/i.exec(before);
  if (m) { const frag = m[3]!.toLowerCase().trim(); return DATES.filter((d) => d.startsWith(frag) && d !== frag).slice(0, 5).map((d) => ({ label: d, note: note(d), ins: d, from: c - m![3]!.length })); }
  m = /(?:^|\s)([@^])(\S*)$/.exec(before);
  if (m) { const frag = m[2]!.toLowerCase(); return DATES.map((d) => d.replace(' ', '-').replace('wednesday', 'wed')).filter((d) => d.startsWith(frag) && d !== frag).slice(0, 5).map((d) => ({ label: m![1] + d, note: note(d), ins: d, from: c - m![2]!.length })); }
  m = /(?:^|\s)([#+])(\S*)$/.exec(before);
  if (m) { const frag = norm(m[2]!); return projects.filter((p) => (norm(p.identifier).startsWith(frag) || norm(p.name).startsWith(frag)) && norm(p.identifier) !== frag).slice(0, 5).map((p) => ({ label: m![1] + p.identifier.toLowerCase(), note: p.name, ins: p.identifier.toLowerCase(), from: c - m![2]!.length })); }
  m = /(?:^|\s)(!{1,3})$/.exec(before);
  if (m) return [['!!!', 'Urgent'], ['!!', 'High'], ['!low', 'Low']].filter(([b]) => b !== m![1]).map(([b, n]) => ({ label: b!, note: n!, ins: b!, from: c - m![1]!.length }));
  return [];
}

/** True while a key goes into a field: inputs, textareas, selects and contenteditable editors (MailReader's reply). */
export const typingIn = (t: EventTarget | null) => t instanceof HTMLElement && (/^(TEXTAREA|INPUT|SELECT)$/.test(t.tagName) || t.isContentEditable);
