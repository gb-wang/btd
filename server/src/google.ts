import { z } from 'zod';
import { HttpError } from './contract';
import type { TaskDatabase } from './store';

export type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

/**
 * Google Calendar. The server holds the OAuth client (server.env) and
 * the owner's refresh token (settings), keeps one month back and three months
 * ahead of events from the calendars switched on in Settings, and refreshes the
 * window every 15 minutes or when a client asks and the copy is older.
 *
 * Since November 15, 2026 btd also writes: it creates calendars, and creates, edits, moves and
 * deletes events (docs/CALENDAR.md, Editing). That needs Google's `calendar` scope. An account
 * connected under the earlier read-only scope keeps reading and is asked to connect again
 * before it can write. A write goes to Google first and then into the local copy, so the
 * calendar shows it at once.
 */
export type GoogleConfig = { clientId: string; clientSecret: string; redirectUri: string } | null;
export function googleConfig(publicUrl: string, env: Record<string, string | undefined> = process.env): GoogleConfig {
  return env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET
    ? { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET, redirectUri: publicUrl.replace(/\/$/, '') + '/api/google/callback' } : null;
}
export const GOOGLE_SCOPE = 'https://www.googleapis.com/auth/calendar';
const READ_ONLY_SCOPE = 'https://www.googleapis.com/auth/calendar.readonly';
const STALE = 15 * 60 * 1000;
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** `scopes` is what Google granted, space-separated; missing on accounts connected read-only. */
type Account = { refreshToken: string; email: string | null; connectedAt: string; syncedAt: string | null; error: string | null; scopes?: string }
/**
 * `color` is what btd shows: the owner's own colour when `custom`, else Google's (`googleColor`).
 * A btd colour never goes back to Google. `writable` is Google's access role: owner or writer.
 */
type Calendar = { id: string; name: string; color: string; googleColor?: string; custom?: boolean; primary: boolean; enabled: boolean; writable?: boolean };
const hex = /^#[0-9a-fA-F]{6}$/;
export type CalendarEvent = { id: string; calendarId: string; title: string; start: string; end: string; allDay: boolean; location: string | null; link: string | null
  /** Plain text: Google descriptions can hold HTML, which is reduced to text here. */
  description?: string | null; meeting?: string | null;
  /** One occurrence of a repeating event; an edit changes this occurrence only. */
  recurring?: boolean };
const instant = z.string().max(40).refine((v) => !Number.isNaN(Date.parse(v)), 'Not a time');
const eventFields = { title: z.string().trim().min(1).max(500), allDay: z.boolean(), start: z.string(), end: z.string(),
  location: z.string().max(500).nullable().optional(), description: z.string().max(8000).nullable().optional() };
/** start and end are days for an all-day event (end is the day after the last), else instants. */
const checkTimes = (v: { allDay?: boolean; start?: string; end?: string }, ctx: z.RefinementCtx) => {
  if (v.start === undefined && v.end === undefined && v.allDay === undefined) return;
  if (v.start === undefined || v.end === undefined || v.allDay === undefined) { ctx.addIssue({ code: 'custom', message: 'Send allDay, start and end together' }); return; }
  const kind = v.allDay ? day : instant;
  if (!kind.safeParse(v.start).success || !kind.safeParse(v.end).success) { ctx.addIssue({ code: 'custom', message: v.allDay ? 'An all-day event takes days, YYYY-MM-DD' : 'A timed event takes ISO times' }); return; }
  if (Date.parse(v.end) <= Date.parse(v.start)) ctx.addIssue({ code: 'custom', message: 'The end must come after the start' });
};
const NewEvent = z.object({ calendarId: z.string().min(1).max(500), ...eventFields }).strict().superRefine(checkTimes);
const EventPatch = z.object({ calendarId: z.string().min(1).max(500).optional(), title: eventFields.title.optional(), allDay: z.boolean().optional(),
  start: z.string().optional(), end: z.string().optional(), location: eventFields.location, description: eventFields.description }).strict().superRefine(checkTimes);
const NewCalendar = z.object({ name: z.string().trim().min(1).max(200), timeZone: z.string().min(1).max(100).optional(), color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional() }).strict();
const API = 'https://www.googleapis.com/calendar/v3';
const plain = (html: string) => html.replace(/<br\s*\/?>|<\/p>|<\/li>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\n{3,}/g, '\n\n').trim();

/** Google's event as btd keeps it, or null for a cancelled or undated one. */
function toEvent(item: any, calendarId: string): CalendarEvent | null {
  if (!item || item.status === 'cancelled' || !item.start || !item.end) return null;
  const allDay = !!item.start.date;
  return { id: String(item.id), calendarId, title: String(item.summary ?? '(No title)').slice(0, 500), allDay,
    start: allDay ? item.start.date : new Date(item.start.dateTime).toISOString(), end: allDay ? item.end.date : new Date(item.end.dateTime).toISOString(),
    location: item.location ? String(item.location).slice(0, 500) : null, link: typeof item.htmlLink === 'string' ? item.htmlLink : null,
    description: typeof item.description === 'string' && item.description.trim() ? plain(item.description).slice(0, 4000) : null,
    meeting: typeof item.hangoutLink === 'string' && item.hangoutLink.startsWith('https://') ? item.hangoutLink : null,
    ...(item.recurringEventId ? { recurring: true } : {}) };
}

/** How much of a repeating event a delete takes: this occurrence, it and the later ones, or the series. */
export type SeriesScope = 'one' | 'following' | 'all';
type GoogleTime = { date?: string; dateTime?: string };
/** Whether an occurrence starting at `cut` is the series' first, so "this and following" is the whole series. */
const startsSeries = (start: GoogleTime | undefined, cut: GoogleTime) =>
  !start || (cut.dateTime && start.dateTime ? Date.parse(cut.dateTime) <= Date.parse(start.dateTime) : (cut.date ?? cut.dateTime ?? '') <= (start.date ?? start.dateTime ?? ''));
/**
 * A series' recurrence lines with each RRULE ending just before the occurrence at `cut`:
 * UNTIL the second before for timed events, the day before for all-day ones. COUNT goes,
 * since a rule holds one or the other.
 */
export function endSeriesBefore(recurrence: string[], cut: GoogleTime): string[] {
  const until = cut.dateTime
    ? new Date(Date.parse(cut.dateTime) - 1000).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')
    : shift(cut.date!, -1).replace(/-/g, '');
  return recurrence.map((line) => {
    if (!/^RRULE:/i.test(line)) return line;
    const parts = line.slice(6).split(';').filter((part) => part && !/^(UNTIL|COUNT)=/i.test(part));
    return `RRULE:${[...parts, `UNTIL=${until}`].join(';')}`;
  });
}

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
  /** Minutes before a timed event that btd's apps notify; null is off. 15 until the owner chooses. */
  reminderMinutes(account: number): number | null {
    const stored = this.setting<{ minutes: number | null }>(account, 'calendar-reminder');
    return stored ? stored.minutes : 15;
  }
  setReminder(account: number, value: unknown) {
    const { minutes } = z.object({ minutes: z.number().int().min(0).max(1440).nullable() }).strict().parse(value);
    this.put(account, 'calendar-reminder', { minutes });
    this.store.publishChange(account);
    return this.status(account);
  }

  /** The refresh token is never returned. */
  status(account: number) {
    const linked = this.linked(account);
    return { configured: !!this.config, redirectUri: this.config?.redirectUri ?? this.redirectUri, connected: !!linked, email: linked?.email ?? null, syncedAt: linked?.syncedAt ?? null,
      error: linked?.error ?? null, canWrite: this.canWrite(account), calendars: this.calendars(account), reminderMinutes: this.reminderMinutes(account) };
  }
  /** Whether Google granted the write scope. Accounts connected read-only must connect again. */
  canWrite(account: number) {
    const scopes = this.linked(account)?.scopes?.split(/\s+/) ?? [];
    return scopes.includes(GOOGLE_SCOPE);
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
    this.put(pending.account, 'google', { refreshToken: tokens.refresh_token, email: null, connectedAt: this.now().toISOString(), syncedAt: null, error: null,
      scopes: tokens.scope ?? READ_ONLY_SCOPE } satisfies Account);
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
    return await response.json() as { access_token: string; expires_in: number; refresh_token?: string; scope?: string };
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
  /** A write to Google. Its refusals become messages the owner can act on. */
  private async send(account: number, method: string, url: string, body?: unknown) {
    this.writer(account);
    const response = await this.fetcher(url, { method, signal: AbortSignal.timeout(20_000),
      headers: { Authorization: `Bearer ${await this.bearer(account)}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body) });
    if (response.ok) return response.status === 204 ? null : await response.json().catch(() => null) as any;
    const detail = await response.json().catch(() => null) as { error?: { message?: string } } | null;
    if (response.status === 403) throw new HttpError(403, `Google refused the change${detail?.error?.message ? `: ${detail.error.message}` : ''}`);
    if (response.status === 404 || response.status === 410) throw new HttpError(404, 'Google no longer has that event or calendar');
    if (response.status === 400) throw new HttpError(400, `Google did not accept the change${detail?.error?.message ? `: ${detail.error.message}` : ''}`);
    throw new HttpError(502, `Google Calendar returned ${response.status}`);
  }
  /** Refuses a write before anything else when Google is not connected, or connected read-only. */
  private writer(account: number) {
    if (!this.linked(account)) throw new HttpError(409, 'Google Calendar is not connected');
    if (!this.canWrite(account)) throw new HttpError(409, 'Connect Google Calendar again in Settings › Calendar to allow editing');
  }
  private writableCalendar(account: number, id: string) {
    this.writer(account);
    const calendar = this.calendars(account).find((c) => c.id === id);
    if (!calendar) throw new HttpError(404, 'Unknown calendar');
    if (calendar.writable === false) throw new HttpError(403, `${calendar.name} is read-only in Google`);
    return calendar;
  }
  private cached(account: number, calendarId: string, id: string) {
    const row = this.store.db.query('SELECT payload FROM googleEvents WHERE account=? AND calendar=? AND id=?').get(account, calendarId, id) as { payload: string } | null;
    return row ? JSON.parse(row.payload) as CalendarEvent : null;
  }
  private keep(account: number, event: CalendarEvent) {
    this.store.db.query('INSERT OR REPLACE INTO googleEvents VALUES (?,?,?,?,?,?)').run(account, event.calendarId, event.id, event.start.slice(0, 10), event.end.slice(0, 10), JSON.stringify(event));
  }
  private forget(account: number, calendarId: string, id: string) {
    this.store.db.query('DELETE FROM googleEvents WHERE account=? AND calendar=? AND id=?').run(account, calendarId, id);
  }
  /** Google's start and end for btd's: dates for all day, instants otherwise; the other field is cleared on a switch. */
  private static times(allDay: boolean, start: string, end: string) {
    return allDay ? { start: { date: start, dateTime: null }, end: { date: end, dateTime: null } }
      : { start: { dateTime: new Date(start).toISOString(), date: null }, end: { dateTime: new Date(end).toISOString(), date: null } };
  }

  /** Creates an event and returns it as the calendar shows it. */
  async createEvent(account: number, value: unknown) {
    const input = NewEvent.parse(value);
    this.writableCalendar(account, input.calendarId);
    const body = { summary: input.title, location: input.location || undefined, description: input.description || undefined, ...GoogleCalendar.times(input.allDay, input.start, input.end) };
    const item = await this.send(account, 'POST', `${API}/calendars/${encodeURIComponent(input.calendarId)}/events`, body);
    const event = toEvent(item, input.calendarId);
    if (!event) throw new HttpError(502, 'Google returned an event btd could not read');
    this.keep(account, event);
    return event;
  }

  /**
   * Changes an event: only the fields sent. A new `calendarId` moves it there first. An untouched
   * description keeps Google's own formatting, since btd holds it only as plain text.
   */
  async updateEvent(account: number, calendarId: string, id: string, value: unknown) {
    const input = EventPatch.parse(value);
    this.writableCalendar(account, calendarId);
    let at = calendarId;
    let item: any = null;
    if (input.calendarId && input.calendarId !== calendarId) {
      this.writableCalendar(account, input.calendarId);
      item = await this.send(account, 'POST', `${API}/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(id)}/move?destination=${encodeURIComponent(input.calendarId)}`);
      at = input.calendarId;
    }
    const body: Record<string, unknown> = {};
    if (input.title !== undefined) body.summary = input.title;
    if (input.location !== undefined) body.location = input.location ?? '';
    if (input.description !== undefined) body.description = input.description ?? '';
    if (input.allDay !== undefined) Object.assign(body, GoogleCalendar.times(input.allDay, input.start!, input.end!));
    if (Object.keys(body).length) item = await this.send(account, 'PATCH', `${API}/calendars/${encodeURIComponent(at)}/events/${encodeURIComponent(id)}`, body);
    if (!item) {
      const known = this.cached(account, calendarId, id);
      if (!known) throw new HttpError(400, 'Nothing to change');
      return known;
    }
    const event = toEvent(item, at);
    if (!event) throw new HttpError(502, 'Google returned an event btd could not read');
    this.forget(account, calendarId, id);
    this.keep(account, event);
    return event;
  }

  /**
   * Deletes an event. For one occurrence of a repeating event, `scope` says how much goes:
   * this occurrence (`one`), it and every later one (`following`, which ends the series' rule
   * the moment before it), or the whole series (`all`). The local copy drops what went.
   */
  async deleteEvent(account: number, calendarId: string, id: string, scope: SeriesScope = 'one') {
    this.writableCalendar(account, calendarId);
    if (scope !== 'one') {
      const at = (eventId: string) => `${API}/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`;
      const instance = await this.get(account, at(id)).catch(() => null);
      const seriesId = instance?.recurringEventId ? String(instance.recurringEventId) : null;
      if (seriesId) {
        const cut = instance.originalStartTime ?? instance.start;
        const series = scope === 'following' ? await this.get(account, at(seriesId)) : null;
        const recurrence = series && !startsSeries(series.start, cut) ? endSeriesBefore(series.recurrence ?? [], cut) : null;
        try {
          if (recurrence) await this.send(account, 'PATCH', at(seriesId), { recurrence });
          else await this.send(account, 'DELETE', at(seriesId));
        } catch (error) { if (!(error instanceof HttpError && error.status === 404)) throw error; }
        const from = recurrence ? Date.parse(cut.dateTime ?? cut.date) : -Infinity;
        const rows = this.store.db.query('SELECT id, payload FROM googleEvents WHERE account=? AND calendar=?').all(account, calendarId) as { id: string; payload: string }[];
        for (const row of rows) {
          if (row.id !== seriesId && !row.id.startsWith(seriesId + '_')) continue;
          if (Date.parse((JSON.parse(row.payload) as CalendarEvent).start) >= from) this.forget(account, calendarId, row.id);
        }
        this.forget(account, calendarId, id);
        return { deleted: true };
      }
    }
    try { await this.send(account, 'DELETE', `${API}/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(id)}`); }
    catch (error) { if (!(error instanceof HttpError && error.status === 404)) throw error; }
    this.forget(account, calendarId, id);
    return { deleted: true };
  }

  /** A new calendar the owner owns, shown in btd at once, optionally in a colour Google also uses. */
  async createCalendar(account: number, value: unknown) {
    const input = NewCalendar.parse(value);
    this.writer(account);
    const made = await this.send(account, 'POST', `${API}/calendars`, { summary: input.name, ...(input.timeZone ? { timeZone: input.timeZone } : {}) });
    const id = String(made?.id ?? '');
    if (!id) throw new HttpError(502, 'Google did not return the new calendar');
    if (input.color) {
      await this.send(account, 'PATCH', `${API}/users/me/calendarList/${encodeURIComponent(id)}?colorRgbFormat=true`,
        { backgroundColor: input.color.toLowerCase(), foregroundColor: '#ffffff' }).catch(() => null);
    }
    const color = input.color?.toLowerCase() ?? '#8a8f98';
    const calendars = this.calendars(account).filter((c) => c.id !== id);
    this.put(account, 'google-calendars', [...calendars, { id, name: input.name, color, googleColor: color, custom: false, primary: false, enabled: true, writable: true }]);
    void this.sync(account, true).catch(() => {});
    return { id, status: this.status(account) };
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
          primary: !!c.primary, enabled: before?.enabled ?? true, writable: c.accessRole === 'owner' || c.accessRole === 'writer' };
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
            const event = toEvent(item, calendar.id);
            if (event) events.push(event);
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
    return { connected: status.connected, syncedAt: status.syncedAt, error: status.error, canWrite: status.canWrite, reminderMinutes: status.reminderMinutes,
      calendars: status.calendars.filter((c) => c.enabled).map(({ id, name, color, writable }) => ({ id, name, color, writable: writable !== false })), events };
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
