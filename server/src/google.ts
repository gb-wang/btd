import { z } from 'zod';
import { HttpError } from './contract';
import { randomBytes } from 'node:crypto';
import type { TaskDatabase } from './store';
import { isSealed, open, seal } from './secretBox';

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
/** Google Tasks, asked with the calendar since November 20, 2026; older grants connect again for it. */
export const TASKS_SCOPE = 'https://www.googleapis.com/auth/tasks';
/** A Workspace's meeting rooms. Asked only when the owner turns rooms on, since personal accounts have none. */
export const ROOMS_SCOPE = 'https://www.googleapis.com/auth/admin.directory.resource.calendar.readonly';
/** Gmail: asked when the owner presses Connect Gmail (incremental consent on the same account). gmail.modify reads, changes labels,
 * archives, trashes, drafts and sends, but cannot delete for good. btd never asks for https://mail.google.com/. */
export const GMAIL_SCOPE = 'https://www.googleapis.com/auth/gmail.modify';
/** What run 7 asked for: such a connection still reads, and needs a reconnect for changes. */
export const GMAIL_READONLY_SCOPE = 'https://www.googleapis.com/auth/gmail.readonly';
export type GmailStatus = { granted: boolean; syncedAt: string | null; error: string | null; threads: number; canModify: boolean; needsReconnect: boolean };
const READ_ONLY_SCOPE = 'https://www.googleapis.com/auth/calendar.readonly';
const STALE = 15 * 60 * 1000;
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** `scopes` is what Google granted, space-separated; missing on accounts connected read-only. `refreshToken` is sealed (secretBox.ts); a plain one from before is sealed on start. */
type Account = { refreshToken: string; email: string | null; connectedAt: string; syncedAt: string | null; error: string | null; scopes?: string }
/**
 * `color` is what btd shows: the owner's own colour when `custom`, else Google's (`googleColor`).
 * A btd colour never goes back to Google. `writable` is Google's access role: owner or writer.
 */
type Calendar = { id: string; name: string; color: string; googleColor?: string; custom?: boolean; primary: boolean; enabled: boolean; writable?: boolean
  /** Minutes before an event that Google reminds by default on this calendar. */
  reminders?: number[] };
const hex = /^#[0-9a-fA-F]{6}$/;
/**
 * Google's special events: focus time and out of office (timed, on the primary calendar, which
 * Google declines meetings for) and working location (where the owner works that day). Google
 * offers them to Workspace accounts; a personal account's refusal is shown as Google words it.
 */
export type EventKind = 'event' | 'focusTime' | 'outOfOffice' | 'workingLocation';
export type Attendee = { email: string; name: string | null; response: 'accepted' | 'declined' | 'tentative' | 'needsAction'; organizer?: boolean; self?: boolean; resource?: boolean; optional?: boolean };
/** Which invitations Google declines during focus time or out of office: all that conflict, only new ones, or none. */
export type AutoDecline = { mode: 'all' | 'new' | 'none'; message: string | null };
export type WorkingLocation = { type: 'home' | 'office' | 'custom'; label: string | null };
export type MeetingProvider = 'meet' | 'zoom' | 'teams' | 'webex' | 'other';
export type CalendarEvent = { id: string; calendarId: string; title: string; start: string; end: string; allDay: boolean; location: string | null; link: string | null
  /** Plain text: Google descriptions can hold HTML, which is reduced to text here. */
  description?: string | null;
  /** The link to join: Google Meet, or a Zoom, Teams or Webex link found in the event. */
  meeting?: string | null; meetingProvider?: MeetingProvider;
  /** One occurrence of a repeating event; an edit changes this occurrence only. */
  recurring?: boolean;
  /** Absent for an ordinary event. */
  kind?: Exclude<EventKind, 'event'>; autoDecline?: AutoDecline; workingLocation?: WorkingLocation;
  attendees?: Attendee[]; organizer?: string | null;
  /** The zone the event was made in, when Google names one other than the calendar's. */
  timeZone?: string | null;
  /** Minutes before it that Google reminds, when the event sets its own; absent means the calendar's (`defaultReminders`, filled in when read). */
  reminders?: number[]; defaultReminders?: boolean;
  /** The btd work item this event is a block of time for (Google's private extended property `btdItem`). */
  item?: string };
const instant = z.string().max(40).refine((v) => !Number.isNaN(Date.parse(v)), 'Not a time');
const zone = z.string().min(1).max(100).refine((v) => { try { new Intl.DateTimeFormat('en-US', { timeZone: v }); return true; } catch { return false; } }, 'Unknown time zone');
const guest = z.object({ email: z.string().trim().toLowerCase().email().max(320), optional: z.boolean().optional(), resource: z.boolean().optional() }).strict();
const extraFields = {
  /** Guests and rooms; the whole list, replacing the event's. */
  attendees: z.array(guest).max(100).optional(),
  /** Adds a Google Meet link. */
  addMeet: z.boolean().optional(),
  autoDecline: z.object({ mode: z.enum(['all', 'new', 'none']), message: z.string().max(2000).nullable().optional() }).strict().optional(),
  workingLocation: z.object({ type: z.enum(['home', 'office', 'custom']), label: z.string().trim().max(200).nullable().optional() }).strict().optional(),
  timeZone: zone.optional(),
  /** Whether Google emails the guests about it. On when there are guests. */
  notify: z.boolean().optional(),
  /** Minutes before the event to remind, up to Google's five; null goes back to the calendar's. */
  reminders: z.array(z.number().int().min(0).max(40320)).max(5).nullable().optional(),
  /** The work item the event blocks time for. */
  item: z.string().min(1).max(100).optional(),
};
const eventFields = { title: z.string().trim().max(500), allDay: z.boolean(), start: z.string(), end: z.string(),
  location: z.string().max(500).nullable().optional(), description: z.string().max(8000).nullable().optional() };
/** start and end are days for an all-day event (end is the day after the last), else instants. */
const checkTimes = (v: { allDay?: boolean; start?: string; end?: string }, ctx: z.RefinementCtx) => {
  if (v.start === undefined && v.end === undefined && v.allDay === undefined) return;
  if (v.start === undefined || v.end === undefined || v.allDay === undefined) { ctx.addIssue({ code: 'custom', message: 'Send allDay, start and end together' }); return; }
  const kind = v.allDay ? day : instant;
  if (!kind.safeParse(v.start).success || !kind.safeParse(v.end).success) { ctx.addIssue({ code: 'custom', message: v.allDay ? 'An all-day event takes days, YYYY-MM-DD' : 'A timed event takes ISO times' }); return; }
  if (Date.parse(v.end) <= Date.parse(v.start)) ctx.addIssue({ code: 'custom', message: 'The end must come after the start' });
};
/** Only an ordinary event needs a title; the others are named for their kind. Focus time and out of office are timed. */
const checkKind = (v: { kind?: EventKind; title?: string; allDay?: boolean; workingLocation?: unknown }, ctx: z.RefinementCtx) => {
  const kind = v.kind ?? 'event';
  if (kind === 'event' && v.title !== undefined && !v.title) ctx.addIssue({ code: 'custom', message: 'Add a title' });
  if ((kind === 'focusTime' || kind === 'outOfOffice') && v.allDay) ctx.addIssue({ code: 'custom', message: 'Focus time and out of office take times, not whole days' });
  if (kind === 'workingLocation' && !v.workingLocation) ctx.addIssue({ code: 'custom', message: 'Say where you will work' });
};
const NewEvent = z.object({ calendarId: z.string().min(1).max(500), kind: z.enum(['event', 'focusTime', 'outOfOffice', 'workingLocation']).optional(), ...eventFields, ...extraFields })
  .strict().superRefine(checkTimes).superRefine(checkKind);
const EventPatch = z.object({ calendarId: z.string().min(1).max(500).optional(), title: eventFields.title.optional(), allDay: z.boolean().optional(),
  start: z.string().optional(), end: z.string().optional(), location: eventFields.location, description: eventFields.description, ...extraFields }).strict().superRefine(checkTimes)
  .superRefine((v, ctx) => { if (v.title !== undefined && !v.title) ctx.addIssue({ code: 'custom', message: 'Add a title' }); });
type EventExtras = { kind?: EventKind; attendees?: z.infer<typeof guest>[]; addMeet?: boolean; autoDecline?: { mode: AutoDecline['mode']; message?: string | null };
  workingLocation?: { type: WorkingLocation['type']; label?: string | null }; timeZone?: string; notify?: boolean; reminders?: number[] | null; item?: string };
const DECLINE = { all: 'declineAllConflictingInvitations', new: 'declineOnlyNewConflictingInvitations', none: 'declineNone' } as const;
const declineMode = (mode: unknown): AutoDecline['mode'] => mode === DECLINE.all ? 'all' : mode === DECLINE.new ? 'new' : 'none';
const RESPONSES = new Set(['accepted', 'declined', 'tentative', 'needsAction']);

/** Meeting links btd can join, by provider. */
const MEETING_LINK = /https:\/\/(?:[\w-]+\.)*(?:meet\.google\.com\/[a-z]{3}-[a-z]{4}-[a-z]{3}|zoom\.us\/(?:j|my|w|s)\/[^\s"'<>)]+|teams\.microsoft\.com\/l\/meetup-join\/[^\s"'<>)]+|teams\.live\.com\/meet\/[^\s"'<>)]+|webex\.com\/(?:meet|join|[\w.-]+\/j\.php)[^\s"'<>)]*)/i;
export function meetingProvider(url: string): MeetingProvider {
  const host = (() => { try { return new URL(url).hostname; } catch { return ''; } })();
  return host.endsWith('meet.google.com') ? 'meet' : /(^|\.)zoom\.us$/.test(host) ? 'zoom' : /teams\.(microsoft|live)\.com$/.test(host) ? 'teams' : host.endsWith('webex.com') ? 'webex' : 'other';
}
/** The link to join an event: its conference, Meet link, or a known meeting link in its location or description. */
export function meetingOf(item: any): { url: string; provider: MeetingProvider } | null {
  const points = Array.isArray(item?.conferenceData?.entryPoints) ? item.conferenceData.entryPoints as any[] : [];
  const video = points.find((p) => p?.entryPointType === 'video' && typeof p.uri === 'string' && p.uri.startsWith('https://'))?.uri as string | undefined;
  const url = video ?? (typeof item?.hangoutLink === 'string' && item.hangoutLink.startsWith('https://') ? item.hangoutLink as string : undefined)
    ?? [item?.location, item?.description].map((text) => typeof text === 'string' ? text.replace(/&amp;/g, '&').match(MEETING_LINK)?.[0] : undefined).find(Boolean);
  return url ? { url: url.slice(0, 2000), provider: meetingProvider(url) } : null;
}
const NewCalendar = z.object({ name: z.string().trim().min(1).max(200), timeZone: z.string().min(1).max(100).optional(), color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional() }).strict();
const API = 'https://www.googleapis.com/calendar/v3';
const plain = (html: string) => html.replace(/<br\s*\/?>|<\/p>|<\/li>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\n{3,}/g, '\n\n').trim();

/** Google's event as btd keeps it, or null for a cancelled or undated one. */
function toEvent(item: any, calendarId: string): CalendarEvent | null {
  if (!item || item.status === 'cancelled' || !item.start || !item.end) return null;
  const allDay = !!item.start.date;
  const meeting = meetingOf(item);
  const kind = ['focusTime', 'outOfOffice', 'workingLocation'].includes(item.eventType) ? item.eventType as Exclude<EventKind, 'event'> : null;
  const properties = kind === 'focusTime' ? item.focusTimeProperties : kind === 'outOfOffice' ? item.outOfOfficeProperties : null;
  const place = kind === 'workingLocation' ? item.workingLocationProperties ?? {} : null;
  const where: WorkingLocation | null = !place ? null : place.type === 'homeOffice' ? { type: 'home', label: null }
    : place.type === 'officeLocation' ? { type: 'office', label: place.officeLocation?.label ? String(place.officeLocation.label).slice(0, 200) : null }
    : { type: 'custom', label: place.customLocation?.label ? String(place.customLocation.label).slice(0, 200) : null };
  const attendees: Attendee[] = (Array.isArray(item.attendees) ? item.attendees as any[] : []).filter((a) => typeof a?.email === 'string').slice(0, 100).map((a) => ({
    email: String(a.email).toLowerCase(), name: typeof a.displayName === 'string' ? a.displayName.slice(0, 200) : null,
    response: RESPONSES.has(a.responseStatus) ? a.responseStatus : 'needsAction',
    ...(a.organizer ? { organizer: true } : {}), ...(a.self ? { self: true } : {}), ...(a.resource ? { resource: true } : {}), ...(a.optional ? { optional: true } : {}) }));
  const fallback = kind === 'workingLocation' ? (where!.type === 'home' ? 'Home' : where!.label || (where!.type === 'office' ? 'Office' : 'Working elsewhere'))
    : kind === 'focusTime' ? 'Focus time' : kind === 'outOfOffice' ? 'Out of office' : '(No title)';
  return { id: String(item.id), calendarId, title: String(item.summary || fallback).slice(0, 500), allDay,
    start: allDay ? item.start.date : new Date(item.start.dateTime).toISOString(), end: allDay ? item.end.date : new Date(item.end.dateTime).toISOString(),
    location: item.location ? String(item.location).slice(0, 500) : null, link: typeof item.htmlLink === 'string' ? item.htmlLink : null,
    description: typeof item.description === 'string' && item.description.trim() ? plain(item.description).slice(0, 4000) : null,
    meeting: meeting?.url ?? null, ...(meeting ? { meetingProvider: meeting.provider } : {}),
    ...(item.recurringEventId ? { recurring: true } : {}),
    ...(kind ? { kind } : {}), ...(properties ? { autoDecline: { mode: declineMode(properties.autoDeclineMode), message: typeof properties.declineMessage === 'string' && properties.declineMessage ? properties.declineMessage.slice(0, 2000) : null } } : {}),
    ...(where ? { workingLocation: where } : {}), ...(attendees.length ? { attendees } : {}),
    ...(typeof item.organizer?.email === 'string' ? { organizer: String(item.organizer.email).toLowerCase() } : {}),
    ...(typeof item.start.timeZone === 'string' ? { timeZone: item.start.timeZone } : {}),
    ...(item.reminders && item.reminders.useDefault === false ? { reminders: minutesOf(item.reminders.overrides) } : {}),
    ...(typeof item.extendedProperties?.private?.btdItem === 'string' ? { item: item.extendedProperties.private.btdItem.slice(0, 100) } : {}) };
}
/** Google's reminders as minutes before, soonest last, without repeats. */
const minutesOf = (list: unknown) => [...new Set((Array.isArray(list) ? list : []).map((r: any) => Number(r?.minutes)).filter((m) => Number.isInteger(m) && m >= 0 && m <= 40320))].sort((a, b) => b - a).slice(0, 5);

/** Google Tasks: `due` is a day; Google keeps no time for it. */
export type GoogleTask = { id: string; listId: string; title: string; notes: string | null; due: string | null; done: boolean; completedAt: string | null; link: string | null; parent: string | null; position: string };
function toTask(item: any, listId: string): GoogleTask | null {
  if (!item?.id || item.deleted) return null;
  return { id: String(item.id), listId, title: String(item.title ?? '').slice(0, 1024), notes: typeof item.notes === 'string' && item.notes ? item.notes.slice(0, 8000) : null,
    due: typeof item.due === 'string' ? item.due.slice(0, 10) : null, done: item.status === 'completed', completedAt: typeof item.completed === 'string' ? item.completed : null,
    link: typeof item.webViewLink === 'string' ? item.webViewLink : null, parent: typeof item.parent === 'string' ? item.parent : null, position: String(item.position ?? '') };
}
const NewTask = z.object({ listId: z.string().min(1).max(500).optional(), title: z.string().trim().min(1).max(1024), notes: z.string().max(8000).nullable().optional(), due: day.nullable().optional() }).strict();
const TaskPatch = z.object({ listId: z.string().min(1).max(500).optional(), title: z.string().trim().min(1).max(1024).optional(), notes: z.string().max(8000).nullable().optional(),
  due: day.nullable().optional(), done: z.boolean().optional() }).strict();
const TASKS = 'https://tasks.googleapis.com/tasks/v1';
export type Room = { email: string; name: string; building: string | null; floor: string | null; capacity: number | null; features: string[] };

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
  private states = new Map<string, { account: number; expires: number; asked: { calendar: boolean; gmail: boolean; rooms: boolean } }>();
  private access = new Map<number, { token: string; expires: number }>();
  private syncing = new Map<number, Promise<void>>();
  /** `config` may be a function, so a client saved in Settings applies without a restart. */
  /** GoogleStatus.gmail; app.ts sets it from the mail store. */
  gmailStatus: ((account: number) => GmailStatus) | null = null;
  /** Card 23: app.ts starts the first mail sync in the background after Gmail is granted. */
  gmailConnected: ((account: number) => void) | null = null;
  /** `secretKey` seals the refresh token at rest (index.ts loads it); without one, a key for this process only. */
  constructor(readonly store: TaskDatabase, private readonly configSource: GoogleConfig | (() => GoogleConfig), readonly fetcher: Fetch = fetch,
    readonly redirectUri: string | null = null, private readonly secretKey: Buffer = randomBytes(32)) {
    store.db.exec(`CREATE TABLE IF NOT EXISTS googleEvents(account INTEGER NOT NULL,calendar TEXT NOT NULL,id TEXT NOT NULL,startDay TEXT NOT NULL,endDay TEXT NOT NULL,payload TEXT NOT NULL,
      PRIMARY KEY(account,calendar,id));
      CREATE INDEX IF NOT EXISTS googleEvents_days ON googleEvents(account,startDay);
      CREATE TABLE IF NOT EXISTS googleTasks(account INTEGER NOT NULL,list TEXT NOT NULL,id TEXT NOT NULL,payload TEXT NOT NULL,PRIMARY KEY(account,list,id))`);
    this.sealStoredTokens();
  }
  /** Seals refresh tokens stored in plain text before tokens were encrypted. Sealed ones stay as they are. */
  private sealStoredTokens() {
    for (const row of this.store.db.query("SELECT account,value FROM settings WHERE key='google'").all() as { account: number; value: string }[]) {
      const linked = JSON.parse(row.value) as Account;
      if (typeof linked.refreshToken === 'string' && !isSealed(linked.refreshToken)) this.put(row.account, 'google', { ...linked, refreshToken: seal(this.secretKey, linked.refreshToken) });
    }
  }
  /** The refresh token in clear, for Google only. Fails closed: a token the key cannot open marks the connection broken. */
  private refreshToken(account: number, linked: Account) {
    if (!isSealed(linked.refreshToken)) return linked.refreshToken;
    try { return open(this.secretKey, linked.refreshToken); }
    catch {
      this.put(account, 'google', { ...linked, error: 'btd could not read the stored Google key. Connect again.' });
      throw new HttpError(409, 'btd could not read the stored Google key. Connect again.');
    }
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
  /** `google`: each event's own Google reminders, as many as it has. `btd`: one, `reminderMinutes` before every event. */
  reminderSource(account: number): 'google' | 'btd' {
    return this.setting<{ google?: boolean }>(account, 'calendar-reminder')?.google ? 'google' : 'btd';
  }
  setReminder(account: number, value: unknown) {
    const input = z.object({ minutes: z.number().int().min(0).max(1440).nullable().optional(), google: z.boolean().optional() }).strict()
      .refine((v) => v.minutes !== undefined || v.google !== undefined, 'Send minutes or google').parse(value);
    const minutes = input.minutes === undefined ? this.reminderMinutes(account) : input.minutes;
    const google = input.google ?? (input.minutes !== undefined ? false : this.reminderSource(account) === 'google');
    this.put(account, 'calendar-reminder', { minutes, google });
    this.store.publishChange(account);
    return this.status(account);
  }

  /** The refresh token is never returned. */
  status(account: number) {
    const linked = this.linked(account);
    // `connected`: a Google account is linked (kept for older clients); calendar.granted: the calendar permission too.
    return { configured: !!this.config, redirectUri: this.config?.redirectUri ?? this.redirectUri, connected: !!linked, calendar: { granted: this.calendarGranted(account) }, email: linked?.email ?? null, syncedAt: linked?.syncedAt ?? null,
      error: linked?.error ?? null, canWrite: this.canWrite(account), canTasks: this.granted(account, TASKS_SCOPE), canRooms: this.granted(account, ROOMS_SCOPE),
      calendars: this.calendars(account), reminderMinutes: this.reminderMinutes(account), reminderSource: this.reminderSource(account),
      gmail: this.gmailStatus?.(account) ?? { granted: this.gmailGranted(account), syncedAt: null, error: null, threads: 0,
        canModify: this.gmailCanModify(account), needsReconnect: this.gmailGranted(account) && !this.gmailCanModify(account) } };
  }
  /** Whether Google granted Gmail on this connection: gmail.modify, or run 7's gmail.readonly. */
  /** Card 23: calendar or calendar.readonly; an old row without scopes counts as granted, as before. */
  calendarGranted(account: number) {
    const linked = this.linked(account);
    return !!linked && (linked.scopes === undefined || this.granted(account, GOOGLE_SCOPE) || this.granted(account, READ_ONLY_SCOPE));
  }
  gmailGranted(account: number) { return this.granted(account, GMAIL_SCOPE) || this.granted(account, GMAIL_READONLY_SCOPE); }
  /** Whether btd may change Gmail (gmail.modify). */
  gmailCanModify(account: number) { return this.granted(account, GMAIL_SCOPE); }
  /** A current access token for Google's APIs (Gmail reads use it); never returned by a route. */
  accessToken(account: number) { return this.bearer(account); }
  private granted(account: number, scope: string) { return (this.linked(account)?.scopes?.split(/\s+/) ?? []).includes(scope); }
  /** Whether Google granted the write scope. Accounts connected read-only must connect again. */
  canWrite(account: number) { return this.granted(account, GOOGLE_SCOPE); }

  /** The consent URL; its state is good for ten minutes and one use. */
  connect(account: number, value: unknown = {}) {
    const { rooms, gmail } = z.object({ rooms: z.boolean().optional(), gmail: z.boolean().optional() }).strip().parse(value ?? {});
    if (!this.config) throw new HttpError(409, 'Add the Google client ID and secret in Settings › Calendar first');
    const state = Buffer.from(crypto.getRandomValues(new Uint8Array(24))).toString('hex');
    for (const [key, value] of this.states) if (value.expires < Date.now()) this.states.delete(key);
    this.states.set(state, { account, expires: Date.now() + 10 * 60 * 1000, asked: { calendar: !gmail, gmail: !!gmail, rooms: !!rooms } });
    const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    for (const [key, value] of Object.entries({ client_id: this.config.clientId, redirect_uri: this.config.redirectUri, response_type: 'code',
      scope: [GOOGLE_SCOPE, TASKS_SCOPE, ...(rooms || this.granted(account, ROOMS_SCOPE) ? [ROOMS_SCOPE] : []), ...(gmail || this.gmailGranted(account) ? [GMAIL_SCOPE] : [])].join(' '), access_type: 'offline', prompt: 'consent', include_granted_scopes: 'true', state })) url.searchParams.set(key, value);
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
    if (url.searchParams.get('error')) return page('Not connected', 'Google was not connected. You can try again from btd.', 400);
    const code = url.searchParams.get('code');
    if (!code) return page('Not connected', 'Google did not return a code.', 400);
    const tokens = await this.token({ code, grant_type: 'authorization_code', redirect_uri: this.config.redirectUri }).catch(() => null);
    if (!tokens?.refresh_token) return page('Not connected', 'Google did not grant offline access. Try again from btd.', 502);
    const before = { calendar: this.calendarGranted(pending.account), gmail: this.gmailGranted(pending.account) };
    this.access.set(pending.account, { token: tokens.access_token, expires: Date.now() + (tokens.expires_in - 60) * 1000 });
    this.put(pending.account, 'google', { refreshToken: seal(this.secretKey, tokens.refresh_token), email: null, connectedAt: this.now().toISOString(), syncedAt: null, error: null,
      scopes: tokens.scope ?? READ_ONLY_SCOPE } satisfies Account);
    // Card 23: the page says what Google granted (tokens.scope), not what btd asked for.
    const calendar = this.calendarGranted(pending.account), gmail = this.gmailGranted(pending.account);
    try { await this.sync(pending.account, true); } catch {}
    if (gmail && pending.asked.gmail) this.gmailConnected?.(pending.account);
    const close = ' You can close this tab.';
    if (pending.asked.gmail && !gmail) return page('Gmail not connected', `Gmail was not allowed. Press Connect Gmail again and tick the Gmail box on Google's page.${close}`, 403);
    if (pending.asked.gmail) return calendar && !before.calendar ? page('Google Calendar and Gmail connected', `Your events will appear in the btd calendar, and your mail in Mail.${close}`)
      : page('Gmail connected', `Your mail will appear in Mail in btd.${close}`);
    if (!calendar) return page('Google Calendar not connected', `Google Calendar was not allowed. Press Connect Google Calendar again and tick the calendar box on Google's page.${close}`, 403);
    return page('Google Calendar connected', `Your events will appear in the btd calendar.${close}`);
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
    const tokens = await this.token({ refresh_token: this.refreshToken(account, linked), grant_type: 'refresh_token' });
    if (!tokens) throw new HttpError(502, 'Could not reach Google. Try again in a moment');
    this.access.set(account, { token: tokens.access_token, expires: Date.now() + (tokens.expires_in - 60) * 1000 });
    return tokens.access_token;
  }
  private async get(account: number, url: string) {
    const response = await this.fetcher(url, { headers: { Authorization: `Bearer ${await this.bearer(account)}` }, signal: AbortSignal.timeout(20_000) });
    if (!response.ok) throw new Error(`Google returned ${response.status}`);
    return await response.json() as any;
  }
  /** A write to Google. Its refusals become messages the owner can act on. */
  private async send(account: number, method: string, url: string, body?: unknown, check: () => void = () => this.writer(account)) {
    check();
    const response = await this.fetcher(url, { method, signal: AbortSignal.timeout(20_000),
      headers: { Authorization: `Bearer ${await this.bearer(account)}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body) });
    if (response.ok) return response.status === 204 ? null : await response.json().catch(() => null) as any;
    const detail = await response.json().catch(() => null) as { error?: { message?: string } } | null;
    if (response.status === 403) throw new HttpError(403, `Google refused the change${detail?.error?.message ? `: ${detail.error.message}` : ''}`);
    if (response.status === 404 || response.status === 410) throw new HttpError(404, 'Google no longer has that event, task or calendar');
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

  /**
   * What an event's extras add to Google's body, and the query they need: its kind and that kind's
   * properties, guests and rooms (keeping the answers Google has for guests already invited), a
   * Meet link, and the zone its times were chosen in.
   */
  private static extras(input: EventExtras & { allDay?: boolean }, known: CalendarEvent | null) {
    const body: Record<string, unknown> = {}, query = new URLSearchParams();
    const decline = (a: NonNullable<EventExtras['autoDecline']>) => ({ autoDeclineMode: DECLINE[a.mode], ...(a.message ? { declineMessage: a.message } : {}) });
    const kind = input.kind ?? known?.kind;
    if (input.kind && input.kind !== 'event') body.eventType = input.kind;
    if (kind === 'focusTime' && (input.kind || input.autoDecline)) {
      body.focusTimeProperties = { ...decline(input.autoDecline ?? known?.autoDecline ?? { mode: 'new' }), chatStatus: 'doNotDisturb' };
      if (input.kind) body.transparency = 'opaque';
    }
    if (kind === 'outOfOffice' && (input.kind || input.autoDecline)) body.outOfOfficeProperties = decline(input.autoDecline ?? known?.autoDecline ?? { mode: 'all' });
    if (kind === 'workingLocation' && input.workingLocation) {
      const { type, label } = input.workingLocation;
      body.workingLocationProperties = type === 'home' ? { type: 'homeOffice', homeOffice: {} }
        : type === 'office' ? { type: 'officeLocation', officeLocation: { label: label || 'Office' } } : { type: 'customLocation', customLocation: { label: label || 'Elsewhere' } };
      if (input.kind) Object.assign(body, { visibility: 'public', transparency: 'transparent' });
    }
    if (input.attendees) {
      const before = new Map((known?.attendees ?? []).map((a) => [a.email, a]));
      body.attendees = input.attendees.map((a) => ({ email: a.email, ...(a.optional ? { optional: true } : {}), ...(a.resource ? { resource: true } : {}),
        ...(before.get(a.email)?.response ? { responseStatus: before.get(a.email)!.response } : {}) }));
    }
    if (input.addMeet) {
      body.conferenceData = { createRequest: { requestId: crypto.randomUUID(), conferenceSolutionKey: { type: 'hangoutsMeet' } } };
      query.set('conferenceDataVersion', '1');
    }
    const guests = input.attendees?.some((a) => !a.resource) ?? false;
    if (input.notify ?? guests) query.set('sendUpdates', 'all');
    if (input.reminders !== undefined) body.reminders = input.reminders === null ? { useDefault: true }
      : { useDefault: false, overrides: [...new Set(input.reminders)].map((minutes) => ({ method: 'popup', minutes })) };
    if (input.item) body.extendedProperties = { private: { btdItem: input.item } };
    return { body, query, zone: input.timeZone };
  }
  private static withZone(body: Record<string, unknown>, timeZone: string | undefined) {
    for (const key of ['start', 'end'] as const) {
      const time = body[key] as { dateTime?: string | null } | undefined;
      if (timeZone && time?.dateTime) body[key] = { ...time, timeZone };
    }
    return body;
  }

  /** Creates an event and returns it as the calendar shows it. */
  async createEvent(account: number, value: unknown) {
    const input = NewEvent.parse(value);
    this.writableCalendar(account, input.calendarId);
    const extra = GoogleCalendar.extras(input, null);
    const named = input.title || (input.kind === 'focusTime' ? 'Focus time' : input.kind === 'outOfOffice' ? 'Out of office' : '');
    const body = GoogleCalendar.withZone({ ...(named ? { summary: named } : {}), location: input.location || undefined, description: input.description || undefined,
      ...GoogleCalendar.times(input.allDay, input.start, input.end), ...extra.body }, extra.zone);
    const query = extra.query.toString();
    const item = await this.send(account, 'POST', `${API}/calendars/${encodeURIComponent(input.calendarId)}/events${query ? `?${query}` : ''}`, body);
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
    const extra = GoogleCalendar.extras(input, this.cached(account, calendarId, id));
    Object.assign(body, extra.body);
    GoogleCalendar.withZone(body, extra.zone);
    const query = extra.query.toString();
    if (Object.keys(body).length) item = await this.send(account, 'PATCH', `${API}/calendars/${encodeURIComponent(at)}/events/${encodeURIComponent(id)}${query ? `?${query}` : ''}`, body);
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
  async deleteEvent(account: number, calendarId: string, id: string, scope: SeriesScope = 'one', notify = false) {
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
    // `notify`: Google emails the guests that it is cancelled (a booking the guest cancels).
    try { await this.send(account, 'DELETE', `${API}/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(id)}${notify ? '?sendUpdates=all' : ''}`); }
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

  /**
   * Searches Google itself, beyond the window btd keeps: titles, descriptions, places, guests'
   * names and addresses, across the enabled calendars, two years either side of today. A
   * calendar Google cannot search is skipped and named in `failed`.
   */
  async search(account: number, query: string) {
    const q = z.string().trim().min(1).max(200).parse(query);
    if (!this.linked(account)) return { connected: false, events: [] as CalendarEvent[], failed: [] as string[] };
    const now = this.now().valueOf(), span = 730 * 86_400_000;
    const calendars = this.calendars(account).filter((c) => c.enabled);
    const failed: string[] = [];
    const found = await Promise.all(calendars.map(async (calendar) => {
      const url = new URL(`${API}/calendars/${encodeURIComponent(calendar.id)}/events`);
      for (const [key, value] of Object.entries({ q, singleEvents: 'true', orderBy: 'startTime', maxResults: '100',
        timeMin: new Date(now - span).toISOString(), timeMax: new Date(now + span).toISOString() })) url.searchParams.set(key, value);
      try { return ((await this.get(account, url.toString())).items ?? [] as any[]).map((item: any) => toEvent(item, calendar.id)).filter(Boolean) as CalendarEvent[]; }
      catch { failed.push(calendar.name); return []; }
    }));
    const events = found.flat().sort((a, b) => Math.abs(Date.parse(a.start) - now) - Math.abs(Date.parse(b.start) - now)).slice(0, 200);
    return { connected: true, events, failed };
  }

  /**
   * When guests and rooms are busy between two instants, from Google's free/busy. Google says
   * so per address when it may not tell (outside the owner's organisation, say).
   */
  async freeBusy(account: number, query: URLSearchParams) {
    const from = instant.parse(query.get('from') ?? ''), to = instant.parse(query.get('to') ?? '');
    if (Date.parse(to) <= Date.parse(from) || Date.parse(to) - Date.parse(from) > 62 * 86_400_000) throw new HttpError(400, 'Ask for up to 62 days, from before to');
    const emails = [...new Set((query.get('emails') ?? '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean))];
    if (!emails.length || emails.length > 50 || emails.some((e) => !z.string().email().safeParse(e).success)) throw new HttpError(400, 'Send 1 to 50 addresses in emails');
    if (!this.linked(account)) throw new HttpError(409, 'Google Calendar is not connected');
    const response = await this.fetcher(`${API}/freeBusy`, { method: 'POST', signal: AbortSignal.timeout(20_000),
      headers: { Authorization: `Bearer ${await this.bearer(account)}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ timeMin: new Date(from).toISOString(), timeMax: new Date(to).toISOString(), items: emails.map((id) => ({ id })) }) })
      .catch(() => { throw new HttpError(502, 'Could not reach Google. Try again in a moment'); });
    if (!response.ok) throw new HttpError(502, `Google free/busy returned ${response.status}`);
    const value = await response.json() as { calendars?: Record<string, { busy?: { start: string; end: string }[]; errors?: { reason?: string }[] }> };
    return { from, to, people: emails.map((email) => {
      const entry = value.calendars?.[email];
      const reason = entry?.errors?.[0]?.reason;
      return { email, busy: (entry?.busy ?? []).map(({ start, end }) => ({ start: new Date(start).toISOString(), end: new Date(end).toISOString() })),
        ...(reason || !entry ? { unknown: reason === 'notFound' ? 'Google does not know this address' : 'Google may not share this calendar' } : {}) };
    }) };
  }

  private roomCache = new Map<number, { at: number; rooms: Room[] }>();
  /**
   * The Workspace's bookable rooms, from Google's directory, kept ten minutes. Needs the rooms
   * permission (Settings › Calendar › Rooms) and a Workspace account; otherwise `available` is false.
   */
  async rooms(account: number) {
    if (!this.linked(account)) return { available: false, reason: 'Google Calendar is not connected', rooms: [] as Room[] };
    if (!this.granted(account, ROOMS_SCOPE)) return { available: false, reason: 'Allow rooms in Settings › Calendar to book your organisation\'s rooms', rooms: [] as Room[] };
    const cached = this.roomCache.get(account);
    if (cached && Date.now() - cached.at < 10 * 60_000) return { available: true, reason: null, rooms: cached.rooms };
    const rooms: Room[] = [];
    let page: string | undefined;
    try {
      do {
        const url = new URL('https://admin.googleapis.com/admin/directory/v1/customer/my_customer/resources/calendars');
        url.searchParams.set('maxResults', '500');
        if (page) url.searchParams.set('pageToken', page);
        const value = await this.get(account, url.toString());
        for (const r of (value.items ?? []) as any[]) {
          if (typeof r.resourceEmail !== 'string') continue;
          rooms.push({ email: r.resourceEmail.toLowerCase(), name: String(r.generatedResourceName ?? r.resourceName ?? r.resourceEmail).slice(0, 300),
            building: r.buildingId ? String(r.buildingId) : null, floor: r.floorName ? String(r.floorName) : null,
            capacity: typeof r.capacity === 'number' ? r.capacity : null,
            features: (Array.isArray(r.featureInstances) ? r.featureInstances : []).map((f: any) => String(f?.feature?.name ?? '')).filter(Boolean).slice(0, 20) });
        }
        page = value.nextPageToken;
      } while (page && rooms.length < 5000);
    } catch { return { available: false, reason: 'Google did not list rooms. Rooms need a Google Workspace account whose admin allows it', rooms: [] as Room[] }; }
    rooms.sort((a, b) => a.name.localeCompare(b.name));
    this.roomCache.set(account, { at: Date.now(), rooms });
    return { available: true, reason: null, rooms };
  }

  // Google Tasks, kept beside the events and refreshed with them.
  taskLists(account: number) { return this.setting<{ id: string; title: string }[]>(account, 'google-task-lists') ?? []; }
  private keepTask(account: number, task: GoogleTask) {
    this.store.db.query('INSERT OR REPLACE INTO googleTasks VALUES (?,?,?,?)').run(account, task.listId, task.id, JSON.stringify(task));
  }
  private cachedTask(account: number, listId: string, id: string) {
    const row = this.store.db.query('SELECT payload FROM googleTasks WHERE account=? AND list=? AND id=?').get(account, listId, id) as { payload: string } | null;
    return row ? JSON.parse(row.payload) as GoogleTask : null;
  }
  private taskWriter(account: number) {
    if (!this.linked(account)) throw new HttpError(409, 'Google Calendar is not connected');
    if (!this.granted(account, TASKS_SCOPE)) throw new HttpError(409, 'Connect Google again in Settings › Calendar to allow Google Tasks');
  }
  /** Every kept task, open and done, with its list. `available` is false until Google grants Tasks. */
  tasks(account: number) {
    const available = !!this.linked(account) && this.granted(account, TASKS_SCOPE);
    if (available) void this.sync(account).catch(() => {});
    const tasks = available ? (this.store.db.query('SELECT payload FROM googleTasks WHERE account=?').all(account) as { payload: string }[]).map((r) => JSON.parse(r.payload) as GoogleTask) : [];
    return { available, lists: available ? this.taskLists(account) : [], tasks: tasks.sort((a, b) => (a.due ?? '9999').localeCompare(b.due ?? '9999') || a.position.localeCompare(b.position)) };
  }
  private async pullTasks(account: number) {
    const lists = ((await this.get(account, `${TASKS}/users/@me/lists?maxResults=100`)).items ?? [] as any[]).map((l: any) => ({ id: String(l.id), title: String(l.title ?? 'Tasks') }));
    const pulled: GoogleTask[] = [];
    for (const list of lists) {
      let page: string | undefined;
      do {
        const url = new URL(`${TASKS}/lists/${encodeURIComponent(list.id)}/tasks`);
        for (const [key, value] of Object.entries({ showCompleted: 'true', showHidden: 'true', maxResults: '100', ...(page ? { pageToken: page } : {}) })) url.searchParams.set(key, value);
        const value = await this.get(account, url.toString());
        for (const item of (value.items ?? []) as any[]) { const task = toTask(item, list.id); if (task) pulled.push(task); }
        page = value.nextPageToken;
      } while (page && pulled.length < 5000);
    }
    this.store.db.transaction(() => {
      this.store.db.query('DELETE FROM googleTasks WHERE account=?').run(account);
      for (const task of pulled) this.keepTask(account, task);
    })();
    this.put(account, 'google-task-lists', lists);
  }
  /** Adds a task to a list (the first when none is named), due on a day or undated. */
  async createTask(account: number, value: unknown) {
    const input = NewTask.parse(value);
    this.taskWriter(account);
    const listId = input.listId ?? this.taskLists(account)[0]?.id ?? '@default';
    const item = await this.send(account, 'POST', `${TASKS}/lists/${encodeURIComponent(listId)}/tasks`,
      { title: input.title, ...(input.notes ? { notes: input.notes } : {}), ...(input.due ? { due: `${input.due}T00:00:00.000Z` } : {}) }, () => this.taskWriter(account));
    const task = toTask(item, listId);
    if (!task) throw new HttpError(502, 'Google returned a task btd could not read');
    this.keepTask(account, task);
    this.store.publishChange(account);
    return task;
  }
  /** Changes only what is sent; `done` completes or reopens it, a new `listId` moves it there. */
  async updateTask(account: number, listId: string, id: string, value: unknown) {
    const input = TaskPatch.parse(value);
    this.taskWriter(account);
    let at = listId, item: any = null;
    if (input.listId && input.listId !== listId) {
      item = await this.send(account, 'POST', `${TASKS}/lists/${encodeURIComponent(listId)}/tasks/${encodeURIComponent(id)}/move?destinationTasklist=${encodeURIComponent(input.listId)}`, undefined, () => this.taskWriter(account));
      at = input.listId;
    }
    const body: Record<string, unknown> = {};
    if (input.title !== undefined) body.title = input.title;
    if (input.notes !== undefined) body.notes = input.notes ?? '';
    if (input.due !== undefined) body.due = input.due ? `${input.due}T00:00:00.000Z` : null;
    if (input.done !== undefined) Object.assign(body, input.done ? { status: 'completed' } : { status: 'needsAction', completed: null });
    if (Object.keys(body).length) item = await this.send(account, 'PATCH', `${TASKS}/lists/${encodeURIComponent(at)}/tasks/${encodeURIComponent(id)}`, body, () => this.taskWriter(account));
    const task = item ? toTask(item, at) : this.cachedTask(account, listId, id);
    if (!task) throw new HttpError(400, 'Nothing to change');
    this.store.db.query('DELETE FROM googleTasks WHERE account=? AND list=? AND id=?').run(account, listId, id);
    this.keepTask(account, task);
    this.store.publishChange(account);
    return task;
  }
  async deleteTask(account: number, listId: string, id: string) {
    this.taskWriter(account);
    try { await this.send(account, 'DELETE', `${TASKS}/lists/${encodeURIComponent(listId)}/tasks/${encodeURIComponent(id)}`, undefined, () => this.taskWriter(account)); }
    catch (error) { if (!(error instanceof HttpError && error.status === 404)) throw error; }
    this.store.db.query('DELETE FROM googleTasks WHERE account=? AND list=? AND id=?').run(account, listId, id);
    this.store.publishChange(account);
    return { deleted: true };
  }

  /** Refreshes the calendar list and every enabled calendar's window. Concurrent calls share one run. */
  sync(account: number, force = false): Promise<void> {
    const linked = this.linked(account);
    if (!this.config || !linked || !this.calendarGranted(account)) return Promise.resolve();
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
          primary: !!c.primary, enabled: before?.enabled ?? true, writable: c.accessRole === 'owner' || c.accessRole === 'writer', reminders: minutesOf(c.defaultReminders) };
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
      // Tasks are refreshed with the events; a failure there leaves the last copy and the events stand.
      if (this.granted(account, TASKS_SCOPE)) await this.pullTasks(account).catch(() => console.error('btd Google Tasks sync failed'));
      const email = calendars.find((c) => c.primary)?.id ?? null;
      this.put(account, 'google', { ...this.linked(account)!, email, syncedAt: this.now().toISOString(), error: null } satisfies Account);
    } catch (error) {
      const linked = this.linked(account);
      const detail = error instanceof HttpError && error.message === 'invalid_grant' ? 'Google access was revoked. Connect again.'
        : error instanceof HttpError && error.message.startsWith('btd could not read') ? error.message : 'Could not reach Google Calendar';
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
    // An event without reminders of its own has its calendar's.
    const defaults = new Map(this.calendars(account).map((c) => [c.id, c.reminders ?? []]));
    for (const e of events) if (!e.reminders && !e.allDay) Object.assign(e, { reminders: defaults.get(e.calendarId) ?? [], defaultReminders: true });
    const status = this.status(account);
    return { connected: status.connected, syncedAt: status.syncedAt, error: status.error, canWrite: status.canWrite, reminderMinutes: status.reminderMinutes, reminderSource: status.reminderSource,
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
      try { await this.fetcher(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(this.refreshToken(account, linked))}`, { method: 'POST', signal: AbortSignal.timeout(10_000) }); } catch {}
    }
    this.store.db.query("DELETE FROM settings WHERE account=? AND key IN ('google','google-calendars','google-task-lists')").run(account);
    this.store.db.query('DELETE FROM googleEvents WHERE account=?').run(account);
    this.store.db.query('DELETE FROM googleTasks WHERE account=?').run(account);
    this.roomCache.delete(account);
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
