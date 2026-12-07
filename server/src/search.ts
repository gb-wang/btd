import { z } from 'zod';
import { HttpError } from './contract';
import type { TaskDatabase } from './store';
import type { CalendarEvent, GoogleCalendar } from './google';
import type { WorkItems } from './workItems';
import type { MailService } from './mail/mail';

/**
 * One search over btd's data: work items (tasks:read), cached calendar events (calendar:read) and the mail copy (mail:read).
 * Reads btd's own tables only, never Google. `kind` is the extension point: notes and links
 * join as new members of SearchResult and SEARCH_KINDS, each behind its own scope.
 */
export const SEARCH_KINDS = ['work_item', 'event', 'mail'] as const;
export type SearchKind = typeof SEARCH_KINDS[number];
type Base = { ref: string; title: string; snippet: string; day: string | null };
export type SearchResult = (Base & { kind: 'work_item' }) | (Base & { kind: 'event' }) | (Base & { kind: 'mail' });
const KIND_SCOPE: Record<SearchKind, string> = { work_item: 'tasks:read', event: 'calendar:read', mail: 'mail:read' };

export const searchInput = z.object({
  q: z.string().trim().min(1, 'q must not be empty').max(200),
  kinds: z.array(z.enum(SEARCH_KINDS)).min(1).optional(),
  limit: z.number().int().min(1).max(100).optional(),
});
export type SearchInput = z.output<typeof searchInput>;

/** The query string form: q, kinds as a comma list, limit. */
export function searchQuery(query: URLSearchParams): SearchInput {
  const parsed = searchInput.safeParse({
    q: query.get('q') ?? '', ...(query.get('kinds') ? { kinds: query.get('kinds')!.split(',').map((k) => k.trim()) } : {}),
    ...(query.has('limit') ? { limit: Number(query.get('limit')) } : {}),
  });
  if (!parsed.success) throw new HttpError(400, parsed.error.issues.map((i) => `${i.path.join('.') || 'input'}: ${i.message}`).join('; '));
  return parsed.data;
}

const snippet = (text: string, at: number, length: number) => {
  const start = Math.max(0, at - 40), end = Math.min(text.length, at + length + 80);
  return (start > 0 ? '…' : '') + text.slice(start, end).replace(/\s+/g, ' ').trim() + (end < text.length ? '…' : '');
};

export function search(parts: { store: TaskDatabase; work: WorkItems; google: GoogleCalendar; mail?: MailService }, account: number, scopes: string[], input: SearchInput) {
  const q = input.q.toLowerCase(), kinds = (input.kinds ?? SEARCH_KINDS).filter((k) => scopes.includes(KIND_SCOPE[k]));
  const found: (SearchResult & { rank: number })[] = [];
  const match = (title: string, bodies: (string | null | undefined)[]) => {
    if (title.toLowerCase().includes(q)) return { rank: 0, snippet: title };
    for (const body of bodies) {
      const at = body ? body.toLowerCase().indexOf(q) : -1;
      if (at >= 0) return { rank: 1, snippet: snippet(body!, at, q.length) };
    }
    return null;
  };
  if (kinds.includes('work_item')) {
    const items = [...parts.work.feed(account, new URLSearchParams()).items, ...parts.work.feed(account, new URLSearchParams({ archived: '1' })).items];
    for (const item of items) {
      const hit = match(item.name, [item.description]);
      if (hit) found.push({ kind: 'work_item', ref: item.key, title: item.name, snippet: hit.snippet, day: item.target_date, rank: hit.rank });
    }
  }
  if (kinds.includes('event')) {
    const enabled = new Set(parts.google.calendars(account).filter((c) => c.enabled).map((c) => c.id));
    const rows = parts.store.db.query('SELECT payload FROM googleEvents WHERE account=?').all(account) as { payload: string }[];
    for (const row of rows) {
      const e = JSON.parse(row.payload) as CalendarEvent;
      if (!enabled.has(e.calendarId)) continue;
      const hit = match(e.title, [e.location, e.description]);
      if (hit) found.push({ kind: 'event', ref: `${e.calendarId}/${e.id}`, title: e.title, snippet: hit.snippet, day: e.start.slice(0, 10), rank: hit.rank });
    }
  }
  // Mail: btd's copy of Gmail (subject, sender and text); ref is the thread id.
  if (kinds.includes('mail') && parts.mail) {
    for (const row of parts.mail.search(account, input.q, 100)) {
      const hit = match(row.subject, [row.from.name, row.from.email, row.snippet]) ?? { rank: 1, snippet: row.snippet };
      found.push({ kind: 'mail', ref: row.id, title: row.subject, snippet: hit.snippet, day: row.time.slice(0, 10), rank: hit.rank });
    }
  }
  const today = Date.parse(parts.store.now().toISOString().slice(0, 10));
  const distance = (day: string | null) => day ? Math.abs(Date.parse(day) - today) : Infinity;
  found.sort((a, b) => a.rank - b.rank || distance(a.day) - distance(b.day) || a.ref.localeCompare(b.ref, undefined, { numeric: true }));
  return { q: input.q, kinds, results: found.slice(0, input.limit ?? 20).map(({ rank: _, ...r }) => r as SearchResult) };
}
