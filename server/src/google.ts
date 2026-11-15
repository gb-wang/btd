import { z } from 'zod';
import { HttpError } from './contract';
import type { TaskDatabase } from './store';
import type { Fetch } from './brief/sources';

/**
 * Read-only Google Calendar. The server holds the OAuth client (server.env) and
 * the owner's refresh token (settings), keeps one month back and three months
 * ahead of events from the calendars switched on in Settings, and refreshes the
 * window every 15 minutes or when a client asks and the copy is older.
 */
export type GoogleConfig = { clientId: string; clientSecret: string; redirectUri: string } | null;
export function googleConfig(publicUrl: string, env: Record<string, string | undefined> = process.env): GoogleConfig {
  return env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET
    ? { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET, redirectUri: publicUrl.replace(/\/$/, '') + '/api/google/callback' } : null;
}
export const GOOGLE_SCOPE = 'https://www.googleapis.com/auth/calendar.readonly';
const STALE = 15 * 60 * 1000;
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

type Account = { refreshToken: string; email: string | null; connectedAt: string; syncedAt: string | null; error: string | null }
/** `color` is what btd shows: the owner's own colour when `custom`, else Google's (`googleColor`). Google is read-only, so a colour never goes back to Google. */
type Calendar = { id: string; name: string; color: string; googleColor?: string; custom?: boolean; primary: boolean; enabled: boolean };
const hex = /^#[0-9a-fA-F]{6}$/;
export type CalendarEvent = { id: string; calendarId: string; title: string; start: string; end: string; allDay: boolean; location: string | null; link: string | null
  /** Plain text: Google descriptions can hold HTML, which is reduced to text here. */
  description?: string | null; meeting?: string | null };
const plain = (html: string) => html.replace(/<br\s*\/?>|<\/p>|<\/li>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\n{3,}/g, '\n\n').trim();

const shift = (date: string, days: number) => new Date(Date.parse(date + 'T00:00:00Z') + days * 86400000).toISOString().slice(0, 10);

export class GoogleCalendar {
  private states = new Map<string, { account: number; expires: number }>();
  private access = new Map<number, { token: string; expires: number }>();
  private syncing = new Map<number, Promise<void>>();
  /** `config` may be a function, so a client saved in Settings applies without a restart. */
  constructor(readonly store: TaskDatabase, private readonly configSource: GoogleConfig | (() => GoogleConfig), readonly fetcher: Fetch = fetch,
    readonly redirectUri: string | null = null) {
    store.db.exec(`CREATE TABLE IF NOT EXISTS googleEvents(account INTEGER NOT NULL,calendar TEXT NOT NULL,id TEXT NOT NULL,startDay TEXT NOT NULL,endDay TEXT NOT NULL,payload TEXT NOT NULL,
      PRIMARY KEY(account,calendar,id));
      CREATE INDEX IF NOT EXISTS googleEvents_days ON googleEvents(account,startDay)`);
  }
  get config(): GoogleConfig { return typeof this.configSource === 'function' ? this.configSource() : this.configSource; }
  private now() { return this.store.now(); }
  private setting<T>(account: number, key: string): T | null {
    const row = this.store.db.query('SELECT value FROM settings WHERE account=? AND key=?').get(account, key) as { value: string } | null;
    return row ? JSON.parse(row.value) : null;
  }
  private put(account: number, key: string, value: unknown) {
    this.store.db.query('INSERT INTO settings VALUES (?,?,?) ON CONFLICT(account,key) DO UPDATE SET value=excluded.value').run(account, key, JSON.stringify(value));
  }
  private linked(account: number) { return this.setting<Account>(account, 'google'); }
  calendars(account: number) { return this.setting<Calendar[]>(account, 'google-calendars') ?? []; }

  /** The refresh token is never returned. */
  status(account: number) {
    const linked = this.linked(account);
    return { configured: !!this.config, redirectUri: this.config?.redirectUri ?? this.redirectUri, connected: !!linked, email: linked?.email ?? null, syncedAt: linked?.syncedAt ?? null,
      error: linked?.error ?? null, calendars: this.calendars(account) };
  }

  /** The consent URL; its state is good for ten minutes and one use. */
  connect(account: number) {
    if (!this.config) throw new HttpError(409, 'Add the Google client ID and secret in Settings › Calendar first');
    const state = Buffer.from(crypto.getRandomValues(new Uint8Array(24))).toString('hex');
    for (const [key, value] of this.states) if (value.expires < Date.now()) this.states.delete(key);
    this.states.set(state, { account, expires: Date.now() + 10 * 60 * 1000 });
    const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    for (const [key, value] of Object.entries({ client_id: this.config.clientId, redirect_uri: this.config.redirectUri, response_type: 'code',
      scope: GOOGLE_SCOPE, access_type: 'offline', prompt: 'consent', include_granted_scopes: 'true', state })) url.searchParams.set(key, value);
    return { url: url.toString() };
  }

  /** The OAuth redirect: a small page the owner closes afterwards. */
  async callback(url: URL): Promise<Response> {
    const page = (title: string, detail: string, status = 200) => new Response(
      `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>btd</title>` +
      `<body style="font:15px -apple-system,system-ui,sans-serif;background:#08090a;color:#f7f8f8;display:grid;place-items:center;min-height:90vh">` +
      `<main style="max-width:420px"><h1 style="font-size:18px;font-weight:600">${title}</h1><p style="color:#d0d6e0">${detail}</p></main>`,
      { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'" } });
    const state = url.searchParams.get('state') ?? '', pending = this.states.get(state);
    this.states.delete(state);
    if (!this.config || !pending || pending.expires < Date.now()) return page('Link expired', 'Start again from Settings › Calendar in btd.', 400);
    if (url.searchParams.get('error')) return page('Not connected', 'Google Calendar was not connected. You can try again from btd.', 400);
    const code = url.searchParams.get('code');
    if (!code) return page('Not connected', 'Google did not return a code.', 400);
    const tokens = await this.token({ code, grant_type: 'authorization_code', redirect_uri: this.config.redirectUri }).catch(() => null);
    if (!tokens?.refresh_token) return page('Not connected', 'Google did not grant offline access. Try again from btd.', 502);
    this.access.set(pending.account, { token: tokens.access_token, expires: Date.now() + (tokens.expires_in - 60) * 1000 });
    this.put(pending.account, 'google', { refreshToken: tokens.refresh_token, email: null, connectedAt: this.now().toISOString(), syncedAt: null, error: null } satisfies Account);
    try { await this.sync(pending.account, true); } catch {}
    return page('Google Calendar connected', 'Your events will appear in the btd calendar. You can close this tab.');
  }

  private async token(body: Record<string, string>) {
    if (!this.config) return null;
    const response = await this.fetcher('https://oauth2.googleapis.com/token', { method: 'POST', signal: AbortSignal.timeout(20_000),
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ ...body, client_id: this.config.clientId, client_secret: this.config.clientSecret }) });
    if (!response.ok) {
      const error = await response.json().catch(() => null) as { error?: string } | null;
      if (error?.error === 'invalid_grant') throw new HttpError(401, 'invalid_grant');
      return null;
    }
    return await response.json() as { access_token: string; expires_in: number; refresh_token?: string };
  }
  private async bearer(account: number) {
    const cached = this.access.get(account);
    if (cached && cached.expires > Date.now()) return cached.token;
    const linked = this.linked(account);
    if (!linked) throw new HttpError(409, 'Google Calendar is not connected');
    const tokens = await this.token({ refresh_token: linked.refreshToken, grant_type: 'refresh_token' });
    if (!tokens) throw new Error('Google token refresh failed');
    this.access.set(account, { token: tokens.access_token, expires: Date.now() + (tokens.expires_in - 60) * 1000 });
    return tokens.access_token;
  }
  private async get(account: number, url: string) {
    const response = await this.fetcher(url, { headers: { Authorization: `Bearer ${await this.bearer(account)}` }, signal: AbortSignal.timeout(20_000) });
    if (!response.ok) throw new Error(`Google returned ${response.status}`);
    return await response.json() as any;
  }

  /** Refreshes the calendar list and every enabled calendar's window. Concurrent calls share one run. */
  sync(account: number, force = false): Promise<void> {
    const linked = this.linked(account);
    if (!this.config || !linked) return Promise.resolve();
    if (!force && linked.syncedAt && this.now().valueOf() - Date.parse(linked.syncedAt) < STALE) return Promise.resolve();
    let running = this.syncing.get(account);
    if (!running) {
      running = this.pull(account).finally(() => this.syncing.delete(account));
      this.syncing.set(account, running);
    }
    return running;
  }
  private async pull(account: number) {
    try {
      const list = await this.get(account, 'https://www.googleapis.com/calendar/v3/users/me/calendarList?maxResults=250');
      const known = new Map(this.calendars(account).map((c) => [c.id, c]));
      const calendars: Calendar[] = ((list.items ?? []) as any[]).filter((c) => !c.deleted).map((c) => {
        const before = known.get(String(c.id));
        const googleColor = hex.test(c.backgroundColor ?? '') ? String(c.backgroundColor).toLowerCase() : '#8a8f98';
        const custom = !!before?.custom && hex.test(before.color);
        return { id: String(c.id), name: String(c.summaryOverride ?? c.summary ?? c.id), color: custom ? before!.color : googleColor, googleColor, custom,
          primary: !!c.primary, enabled: before?.enabled ?? true };
      }).sort((a, b) => Number(b.primary) - Number(a.primary) || a.name.localeCompare(b.name));
      this.put(account, 'google-calendars', calendars);
      const today = this.now().toISOString().slice(0, 10);
      const timeMin = new Date(Date.parse(shift(today, -31) + 'T00:00:00Z')).toISOString(), timeMax = new Date(Date.parse(shift(today, 93) + 'T00:00:00Z')).toISOString();
      const pulled = new Map<string, CalendarEvent[]>();
      for (const calendar of calendars.filter((c) => c.enabled)) {
        const events: CalendarEvent[] = [];
        let page: string | undefined;
        do {
          const url = new URL(`https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendar.id)}/events`);
          for (const [key, value] of Object.entries({ timeMin, timeMax, singleEvents: 'true', orderBy: 'startTime', maxResults: '2500', ...(page ? { pageToken: page } : {}) })) url.searchParams.set(key, value);
          const value = await this.get(account, url.toString());
          for (const item of (value.items ?? []) as any[]) {
            if (item.status === 'cancelled' || !item.start || !item.end) continue;
            const allDay = !!item.start.date;
            events.push({ id: String(item.id), calendarId: calendar.id, title: String(item.summary ?? '(No title)').slice(0, 500), allDay,
              start: allDay ? item.start.date : new Date(item.start.dateTime).toISOString(), end: allDay ? item.end.date : new Date(item.end.dateTime).toISOString(),
              location: item.location ? String(item.location).slice(0, 500) : null, link: typeof item.htmlLink === 'string' ? item.htmlLink : null,
              description: typeof item.description === 'string' && item.description.trim() ? plain(item.description).slice(0, 4000) : null,
              meeting: typeof item.hangoutLink === 'string' && item.hangoutLink.startsWith('https://') ? item.hangoutLink : null });
          }
          page = value.nextPageToken;
        } while (page);
        pulled.set(calendar.id, events);
      }
      this.store.db.transaction(() => {
        this.store.db.query('DELETE FROM googleEvents WHERE account=?').run(account);
        const insert = this.store.db.query('INSERT OR REPLACE INTO googleEvents VALUES (?,?,?,?,?,?)');
        for (const [calendar, events] of pulled) for (const event of events) insert.run(account, calendar, event.id, event.start.slice(0, 10), event.end.slice(0, 10), JSON.stringify(event));
      })();
      const email = calendars.find((c) => c.primary)?.id ?? null;
      this.put(account, 'google', { ...this.linked(account)!, email, syncedAt: this.now().toISOString(), error: null } satisfies Account);
    } catch (error) {
      const linked = this.linked(account);
      const detail = error instanceof HttpError && error.message === 'invalid_grant' ? 'Google access was revoked. Connect again.' : 'Could not reach Google Calendar';
      if (linked) this.put(account, 'google', { ...linked, error: detail });
      throw error;
    }
  }

  /** Events overlapping the local days from…to. Times are UTC, so the window has a day of slack; clients place them. */
  events(account: number, fromDay: string, toDay: string) {
    day.parse(fromDay); day.parse(toDay);
    void this.sync(account).catch(() => {});
    const enabled = new Set(this.calendars(account).filter((c) => c.enabled).map((c) => c.id));
    const events = (this.store.db.query('SELECT payload FROM googleEvents WHERE account=? AND startDay<=? AND endDay>=? ORDER BY startDay')
      .all(account, shift(toDay, 1), shift(fromDay, -1)) as { payload: string }[]).map((r) => JSON.parse(r.payload) as CalendarEvent).filter((e) => enabled.has(e.calendarId));
    const status = this.status(account);
    return { connected: status.connected, syncedAt: status.syncedAt, error: status.error,
      calendars: status.calendars.filter((c) => c.enabled).map(({ id, name, color }) => ({ id, name, color })), events };
  }

  setCalendar(account: number, value: unknown) {
    // `color` is the owner's colour for the calendar; null goes back to Google's.
    const input = z.object({ id: z.string().min(1).max(500), enabled: z.boolean().optional(), color: z.string().regex(hex).nullable().optional() }).strict()
      .refine((v) => v.enabled !== undefined || v.color !== undefined, 'Send enabled or color').parse(value);
    const calendars = this.calendars(account);
    if (!calendars.some((c) => c.id === input.id)) throw new HttpError(404, 'Unknown calendar');
    this.put(account, 'google-calendars', calendars.map((c) => {
      if (c.id !== input.id) return c;
      const googleColor = c.googleColor ?? (c.custom ? '#8a8f98' : c.color);
      const colour = input.color === undefined ? {} : input.color === null ? { color: googleColor, googleColor, custom: false } : { color: input.color.toLowerCase(), googleColor, custom: true };
      return { ...c, ...(input.enabled === undefined ? {} : { enabled: input.enabled }), ...colour };
    }));
    // Showing or hiding a calendar changes which events to fetch; a colour does not.
    if (input.enabled !== undefined) void this.sync(account, true).catch(() => {});
    return this.status(account);
  }

  async disconnect(account: number) {
    const linked = this.linked(account);
    if (linked) {
      try { await this.fetcher(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(linked.refreshToken)}`, { method: 'POST', signal: AbortSignal.timeout(10_000) }); } catch {}
    }
    this.store.db.query("DELETE FROM settings WHERE account=? AND key IN ('google','google-calendars')").run(account);
    this.store.db.query('DELETE FROM googleEvents WHERE account=?').run(account);
    this.access.delete(account);
    return this.status(account);
  }

  /** Background refresh for every linked account. */
  async tick() {
    for (const { account } of this.store.db.query("SELECT account FROM settings WHERE key='google'").all() as { account: number }[]) {
      await this.sync(account).catch(() => console.error('btd calendar sync failed'));
    }
  }
}
