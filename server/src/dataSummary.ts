/**
 * What btd holds, per kind of data (GET /api/v1/data/summary): counts, the newest change and
 * whether the REST API and MCP reach that kind today. Counts only, never content.
 * `api` and `mcp` come from the served routes (openapi.ts ROUTES) and the MCP catalog, so they
 * follow the code instead of a hand kept list.
 */
import type { TaskDatabase } from './store';

type Kind = {
  kind: string; label: string; table: string; where?: string; newest?: string
  /** Any of these documented paths serves this kind over REST. */
  routes: string[]
  /** Any of these MCP tools reads or writes this kind. */
  tools: string[]
};

const KINDS: Kind[] = [
  { kind: 'work_items', label: 'Work items', table: 'workItems', where: 'deletedAt IS NULL', newest: 'updatedAt', routes: ['/api/v1/work-items'], tools: ['list_work_items'] },
  { kind: 'projects', label: 'Projects', table: 'projects', routes: ['/api/v1/btd/projects'], tools: ['list_projects'] },
  { kind: 'labels', label: 'Labels', table: 'workLabels', routes: ['/api/v1/work-items/labels/create'], tools: ['create_label'] },
  { kind: 'states', label: 'States', table: 'workStates', routes: ['/api/v1/work-items/states/create'], tools: ['list_projects'] },
  { kind: 'timer_sessions', label: 'Timer sessions', table: 'task_timer_sessions', newest: 'started', routes: ['/api/v1/btd/timer/history'], tools: [] },
  { kind: 'screen_time_days', label: 'Screen time days', table: 'screenDays', newest: 'date', routes: ['/api/v1/screen-time/day'], tools: ['screen_time_day'] },
  { kind: 'booking_links', label: 'Booking links', table: 'bookingLinks', routes: ['/api/v1/calendar/booking-links'], tools: [] },
  { kind: 'bookings', label: 'Bookings', table: 'bookings', routes: ['/api/v1/calendar/booking-links'], tools: [] },
  // Counted from the Google status btd keeps, not a table.
  { kind: 'google_calendars', label: 'Google calendars shown', table: '', routes: ['/api/v1/google/status'], tools: ['list_calendars'] },
  { kind: 'tokens', label: 'Active tokens and sessions', table: 'sessions', where: 'expires>?', newest: 'created', routes: ['/api/v1/btd/tokens'], tools: [] },
  { kind: 'legacy_briefs', label: 'Old daily briefs (kept, unused)', table: 'briefs', newest: 'builtAt', routes: [], tools: [] },
  { kind: 'legacy_pages', label: 'Old published pages (kept, unused)', table: 'pages', newest: 'at', routes: [], tools: [] },
];

export type DataKindSummary = { kind: string; label: string; count: number; newest: string | null; api: boolean; mcp: boolean };

export function dataSummary(store: TaskDatabase, account: number, reach: { routes: Set<string>; tools: Set<string>; google: { shown: number; syncedAt: string | null };
  /** Mail kinds, listed once Gmail is connected (mail.ts summary). */
  mail?: { kind: string; label: string; count: number; newest: string | null }[] }) {
  const db = store.db, now = store.now().toISOString();
  const present = new Set((db.query("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]).map((r) => r.name));
  const kinds: DataKindSummary[] = [];
  for (const k of KINDS) {
    const reachable = { api: k.routes.some((r) => reach.routes.has(r)), mcp: k.tools.some((t) => reach.tools.has(t)) };
    if (k.kind === 'google_calendars') { kinds.push({ kind: k.kind, label: k.label, count: reach.google.shown, newest: reach.google.syncedAt, ...reachable }); continue; }
    if (!present.has(k.table)) continue;
    const owned = (db.query(`PRAGMA table_info(${k.table})`).all() as { name: string }[]).some((c) => c.name === 'account');
    const where = [owned ? 'account=?' : '', k.where ?? ''].filter(Boolean);
    const args = [...(owned ? [account] : []), ...(k.where?.includes('?') ? [now] : [])];
    const row = db.query(`SELECT COUNT(*) count${k.newest ? `, MAX(${k.newest}) newest` : ''} FROM ${k.table}${where.length ? ' WHERE ' + where.join(' AND ') : ''}`)
      .get(...args) as { count: number; newest?: string | null };
    kinds.push({ kind: k.kind, label: k.label, count: row.count, newest: row.newest ?? null, ...reachable });
  }
  for (const m of reach.mail ?? []) kinds.push({ ...m, api: reach.routes.has('/api/v1/mail/inbox'), mcp: reach.tools.has(m.kind === 'mail_threads' ? 'list_mail_threads' : 'get_mail_thread') });
  const pages = db.query('PRAGMA page_count').get() as { page_count: number }, size = db.query('PRAGMA page_size').get() as { page_size: number };
  return { generatedAt: now, databaseBytes: pages.page_count * size.page_size, kinds };
}
