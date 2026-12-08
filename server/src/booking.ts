/**
 * Shared availability: booking links, as cal.com and Calendly have them (docs/CALENDAR.md,
 * Booking links). The owner makes a link with its lengths, weekly hours, buffer, notice and
 * how far ahead it reaches. Anyone with the link sees only the open times, never what fills
 * the rest, and picks one; btd then adds the event to the owner's Google Calendar with the
 * visitor as a guest, and Google emails the invitation.
 *
 * Open times come from the events btd keeps from Google (google.ts) and from bookings already
 * made, so a booking never needs a call to Google beyond writing the event.
 *
 * Since November 21, 2026 a link can ask the owner to approve each request: the time is held,
 * and the event is added only once the owner approves it in Settings. Every booking has a secret
 * address (`/book/<slug>?booking=<token>`), given on the confirmation and in the invitation, where
 * the guest moves or cancels it; Google emails the change.
 */
import { z } from 'zod';
import { HttpError } from './contract';
import type { CalendarEvent, GoogleCalendar } from './google';
import type { TaskDatabase } from './store';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const CLOCK = /^([01]\d|2[0-4]):([0-5]\d)$/;
const zone = z.string().min(1).max(100).refine((v) => { try { new Intl.DateTimeFormat('en-US', { timeZone: v }); return true; } catch { return false; } }, 'Unknown time zone');
const hoursWindow = z.tuple([z.string().regex(CLOCK), z.string().regex(CLOCK)]).refine(([a, b]) => minuteOf(a) < minuteOf(b), 'A window ends after it starts');
/** Seven lists of windows, Sunday first: [["09:00","12:00"],["13:00","17:00"]]. */
const hours = z.array(z.array(hoursWindow).max(4)).length(7);
const slug = z.string().trim().toLowerCase().regex(/^[a-z0-9](?:[a-z0-9-]{1,58}[a-z0-9])$/, 'Use 3 to 60 letters, numbers and dashes');

const LinkFields = {
  title: z.string().trim().min(1).max(200),
  description: z.string().trim().max(2000).nullable(),
  host: z.string().trim().max(100).nullable(),
  durations: z.array(z.number().int().min(5).max(480)).min(1).max(4),
  timeZone: zone,
  hours,
  buffer: z.number().int().min(0).max(240),
  notice: z.number().int().min(0).max(60 * 24 * 30),
  horizon: z.number().int().min(1).max(180),
  dailyLimit: z.number().int().min(1).max(50).nullable(),
  calendarId: z.string().min(1).max(500),
  addMeet: z.boolean(),
  enabled: z.boolean(),
  /** Requests wait for the owner's approval before they reach the calendar. */
  approve: z.boolean(),
};
const NewLink = z.object({ slug: slug.optional(), ...LinkFields, description: LinkFields.description.optional(), host: LinkFields.host.optional(),
  durations: LinkFields.durations.default([30]), hours: hours.optional(), buffer: LinkFields.buffer.default(0), notice: LinkFields.notice.default(240),
  horizon: LinkFields.horizon.default(30), dailyLimit: LinkFields.dailyLimit.default(null), addMeet: LinkFields.addMeet.default(true), enabled: LinkFields.enabled.default(true),
  approve: LinkFields.approve.default(false) }).strict();
const LinkPatch = z.object({ slug: slug.optional(), ...Object.fromEntries(Object.entries(LinkFields).map(([k, v]) => [k, v.optional()])) as { [K in keyof typeof LinkFields]: z.ZodOptional<(typeof LinkFields)[K]> } }).strict();
const Booking = z.object({ start: z.string().max(40).refine((v) => !Number.isNaN(Date.parse(v)), 'Not a time'), minutes: z.number().int().min(5).max(480),
  name: z.string().trim().min(1).max(100), email: z.string().trim().toLowerCase().email().max(320), note: z.string().trim().max(1000).nullable().optional(),
  timeZone: zone.optional() }).strict();
const Change = z.discriminatedUnion('action', [z.object({ action: z.literal('cancel'), reason: z.string().trim().max(500).nullable().optional() }).strict(),
  z.object({ action: z.literal('reschedule'), start: Booking.shape.start }).strict()]);
const TOKEN = /^[A-Za-z0-9_-]{24,64}$/;

export type BookingLink = z.infer<typeof NewLink> & { id: string; slug: string; hours: Hours; description: string | null; host: string | null; createdAt: string };
export type Hours = [string, string][][];
/**
 * A booking. `pending` waits for the owner; `declined` and `cancelled` free the time. `eventId` is
 * empty until the event is in the calendar. `token` is the guest's secret, for moving or cancelling.
 * Older bookings have no status or token: they are confirmed, and cannot be changed by the guest.
 */
export type BookingStatus = 'confirmed' | 'pending' | 'declined' | 'cancelled';
export type BookingRecord = { id: string; linkId: string; linkTitle: string; eventId: string; calendarId: string; start: string; end: string; name: string; email: string; note: string | null; createdAt: string
  status?: BookingStatus; token?: string; minutes?: number; timeZone?: string | null; changedAt?: string };
/** Only these hold their time. */
const HOLDS = "COALESCE(json_extract(payload,'$.status'),'confirmed') IN ('confirmed','pending')";
type Busy = { start: number; end: number };

/** Monday to Friday, nine to five. */
export const WORK_HOURS: Hours = [[], [['09:00', '17:00']], [['09:00', '17:00']], [['09:00', '17:00']], [['09:00', '17:00']], [['09:00', '17:00']], []];

export const minuteOf = (clock: string) => { const [h, m] = clock.split(':').map(Number); return h! * 60 + m!; };
const addDays = (day: string, n: number) => new Date(Date.parse(day + 'T00:00:00Z') + n * 86_400_000).toISOString().slice(0, 10);
/** How far `zone` is ahead of UTC at `at`, in milliseconds. */
/** Card 40: one formatter per zone and kind (building one was about 20% of the inbox's time; audit cause 2). A bad zone still throws. */
const formatters = new Map<string, Intl.DateTimeFormat>();
function formatter(kind: 'clock' | 'day', zone: string) {
  const key = kind + ' ' + zone;
  let f = formatters.get(key);
  if (!f) formatters.set(key, f = kind === 'clock'
    ? new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
    : new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }));
  return f;
}
function offset(at: number, zone: string) {
  const parts = Object.fromEntries(formatter('clock', zone).formatToParts(at).map((p) => [p.type, p.value]));
  return Date.UTC(+parts.year!, +parts.month! - 1, +parts.day!, +parts.hour! % 24, +parts.minute!, +parts.second!) - Math.floor(at / 1000) * 1000;
}
/** The instant a wall clock reads `minute` minutes into `day` in `zone`. */
export function wallClock(day: string, minute: number, zone: string) {
  const guess = Date.parse(day + 'T00:00:00Z') + minute * 60_000;
  const first = guess - offset(guess, zone);
  return guess - offset(first, zone);
}
/** The day `at` falls on in `zone`. */
export const dayIn = (at: number, zone: string) => formatter('day', zone).format(at);

export type OpeningsInput = { hours: Hours; timeZone: string; minutes: number; buffer: number; notice: number; horizon: number; dailyLimit: number | null;
  now: number; from: string; to: string; busy: Busy[]; bookedOn?: (day: string) => number };
/**
 * The times a booking of `minutes` could start, from the day `from` to `to` in the link's zone.
 * Starts fall every `minutes` up to half an hour, then on the half hour, from each window's
 * start. A start is open when the meeting and the buffer either side miss everything busy.
 */
export function openings(input: OpeningsInput): string[] {
  const step = Math.min(input.minutes, 30) * 60_000, length = input.minutes * 60_000, buffer = input.buffer * 60_000;
  const earliest = input.now + input.notice * 60_000;
  const last = addDays(dayIn(input.now, input.timeZone), input.horizon);
  const busy = [...input.busy].sort((a, b) => a.start - b.start);
  const out: string[] = [];
  for (let day = input.from; day <= input.to && day <= last; day = addDays(day, 1)) {
    if (input.dailyLimit !== null && (input.bookedOn?.(day) ?? 0) >= input.dailyLimit) continue;
    for (const [open, close] of input.hours[new Date(day + 'T00:00:00Z').getUTCDay()] ?? []) {
      const end = wallClock(day, minuteOf(close), input.timeZone);
      for (let start = wallClock(day, minuteOf(open), input.timeZone); start + length <= end; start += step) {
        if (start < earliest) continue;
        if (busy.some((b) => b.start < start + length + buffer && b.end > start - buffer)) continue;
        out.push(new Date(start).toISOString());
      }
    }
  }
  return [...new Set(out)].sort();
}

/** Whether an event of the owner's takes up its time: not all-day (unless out of office), not a working location, not declined. */
export function blocks(event: CalendarEvent) {
  if (event.kind === 'workingLocation') return false;
  if (event.allDay) return event.kind === 'outOfOffice';
  return !(event.attendees ?? []).some((a) => a.self && a.response === 'declined');
}

export class Bookings {
  private hits = new Map<string, number[]>();
  private lock = Promise.resolve() as Promise<unknown>;
  /** Where the guest's page is, from btd's public address (Google's redirect address) when known. */
  constructor(private readonly store: TaskDatabase, private readonly google: GoogleCalendar, private readonly origin: (account: number) => string | null = () => null) {
    store.db.exec(`CREATE TABLE IF NOT EXISTS bookingLinks(id TEXT PRIMARY KEY,account INTEGER NOT NULL,slug TEXT NOT NULL UNIQUE,payload TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS bookings(id TEXT PRIMARY KEY,account INTEGER NOT NULL,link TEXT NOT NULL,start TEXT NOT NULL,end TEXT NOT NULL,payload TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS bookings_start ON bookings(account,start)`);
  }
  private now() { return this.store.now().valueOf(); }

  links(account: number): BookingLink[] {
    return (this.store.db.query('SELECT payload FROM bookingLinks WHERE account=? ORDER BY rowid').all(account) as { payload: string }[]).map((r) => JSON.parse(r.payload));
  }
  private link(account: number, id: string) {
    const found = this.links(account).find((l) => l.id === id);
    if (!found) throw new HttpError(404, 'Unknown booking link');
    return found;
  }
  private bySlug(slug: string) {
    const row = this.store.db.query('SELECT account,payload FROM bookingLinks WHERE slug=?').get(slug.toLowerCase()) as { account: number; payload: string } | null;
    return row ? { account: row.account, link: JSON.parse(row.payload) as BookingLink } : null;
  }
  private checkCalendar(account: number, calendarId: string) {
    const calendar = this.google.calendars(account).find((c) => c.id === calendarId);
    if (!calendar || calendar.writable === false) throw new HttpError(400, 'Choose a Google calendar btd can add events to');
  }
  private save(account: number, link: BookingLink, insert: boolean) {
    const taken = this.bySlug(link.slug);
    if (taken && taken.link.id !== link.id) throw new HttpError(409, 'That address is taken; choose another');
    if (insert) this.store.db.query('INSERT INTO bookingLinks VALUES (?,?,?,?)').run(link.id, account, link.slug, JSON.stringify(link));
    else this.store.db.query('UPDATE bookingLinks SET slug=?,payload=? WHERE id=? AND account=?').run(link.slug, JSON.stringify(link), link.id, account);
    return link;
  }
  createLink(account: number, value: unknown) {
    const input = NewLink.parse(value);
    this.checkCalendar(account, input.calendarId);
    const link: BookingLink = { ...input, id: crypto.randomUUID(), slug: input.slug ?? crypto.randomUUID().replace(/-/g, '').slice(0, 10),
      hours: input.hours ?? WORK_HOURS, description: input.description ?? null, host: input.host ?? null, durations: [...new Set(input.durations)].sort((a, b) => a - b), createdAt: new Date(this.now()).toISOString() };
    if (this.links(account).length >= 20) throw new HttpError(400, 'Keep to 20 booking links');
    return this.save(account, link, true);
  }
  updateLink(account: number, id: string, value: unknown) {
    const patch = LinkPatch.parse(value);
    const link = { ...this.link(account, id), ...Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) } as BookingLink;
    if (patch.calendarId) this.checkCalendar(account, patch.calendarId);
    if (patch.durations) link.durations = [...new Set(patch.durations)].sort((a, b) => a - b);
    return this.save(account, link, false);
  }
  deleteLink(account: number, id: string) {
    this.link(account, id);
    this.store.db.query('DELETE FROM bookingLinks WHERE id=? AND account=?').run(id, account);
    return { ok: true };
  }
  /** Bookings from a week ago on, soonest first, without the guests' secrets. */
  bookings(account: number): BookingRecord[] {
    return (this.store.db.query('SELECT payload FROM bookings WHERE account=? AND end>=? ORDER BY start LIMIT 200').all(account, new Date(this.now() - 7 * 86_400_000).toISOString()) as { payload: string }[])
      .map((r) => { const { token: _, ...rest } = JSON.parse(r.payload) as BookingRecord; return { ...rest, status: rest.status ?? 'confirmed' }; });
  }
  private record(account: number, id: string) {
    const row = this.store.db.query('SELECT payload FROM bookings WHERE id=? AND account=?').get(id, account) as { payload: string } | null;
    if (!row) throw new HttpError(404, 'Unknown booking');
    return JSON.parse(row.payload) as BookingRecord;
  }
  private write(account: number, record: BookingRecord) {
    this.store.db.query('UPDATE bookings SET start=?,end=?,payload=? WHERE id=? AND account=?').run(record.start, record.end, JSON.stringify(record), record.id, account);
    this.store.publishChange(account);
  }
  private manageUrl(account: number, link: BookingLink, token: string) {
    const origin = this.origin(account);
    return origin ? `${origin}/book/${link.slug}?booking=${token}` : null;
  }
  /** The calendar event for a booking, with the guest invited and the address where they can change it. */
  private async addEvent(account: number, link: BookingLink, record: BookingRecord) {
    const manage = record.token ? this.manageUrl(account, link, record.token) : null;
    return this.google.createEvent(account, { calendarId: link.calendarId, title: `${link.title}: ${record.name}`, allDay: false, start: record.start, end: record.end,
      description: [record.note, `Booked by ${record.name} <${record.email}> through btd.`, manage && `To reschedule or cancel: ${manage}`].filter(Boolean).join('\n\n'),
      attendees: [{ email: record.email }], addMeet: link.addMeet, notify: true, timeZone: link.timeZone });
  }
  /** The owner approves a request: the event goes into the calendar and Google invites the guest. */
  async approve(account: number, id: string) {
    const record = this.record(account, id);
    if (record.status !== 'pending') throw new HttpError(409, 'Only a request waiting for approval can be approved');
    const link = this.link(account, record.linkId);
    const event = await this.addEvent(account, link, record);
    const next: BookingRecord = { ...record, status: 'confirmed', eventId: event.id, calendarId: link.calendarId, changedAt: new Date(this.now()).toISOString() };
    this.write(account, next);
    return { ...next, token: undefined };
  }
  /** The owner declines a request; the time is free again. btd sends no email for it. */
  decline(account: number, id: string) {
    const record = this.record(account, id);
    if (record.status !== 'pending') throw new HttpError(409, 'Only a request waiting for approval can be declined');
    const next: BookingRecord = { ...record, status: 'declined', changedAt: new Date(this.now()).toISOString() };
    this.write(account, next);
    return { ...next, token: undefined };
  }

  /** Everything that takes the owner's time between two instants: calendar events and bookings not yet in the calendar copy. */
  private busy(account: number, from: number, to: number, timeZone: string, except?: BookingRecord): Busy[] {
    const enabled = new Set(this.google.calendars(account).filter((c) => c.enabled).map((c) => c.id));
    const events = (this.store.db.query('SELECT payload FROM googleEvents WHERE account=? AND startDay<=? AND endDay>=?')
      .all(account, new Date(to + 86_400_000).toISOString().slice(0, 10), new Date(from - 86_400_000).toISOString().slice(0, 10)) as { payload: string }[])
      .map((r) => JSON.parse(r.payload) as CalendarEvent).filter((e) => enabled.has(e.calendarId) && blocks(e) && !(except?.eventId && e.id === except.eventId));
    const spans = events.map((e) => e.allDay ? { start: wallClock(e.start, 0, timeZone), end: wallClock(e.end, 0, timeZone) } : { start: Date.parse(e.start), end: Date.parse(e.end) });
    const booked = (this.store.db.query(`SELECT start,end FROM bookings WHERE account=? AND end>? AND start<? AND id<>? AND ${HOLDS}`).all(account, new Date(from).toISOString(), new Date(to).toISOString(), except?.id ?? '') as { start: string; end: string }[])
      .map((b) => ({ start: Date.parse(b.start), end: Date.parse(b.end) }));
    return [...spans, ...booked].filter((b) => b.end > from && b.start < to);
  }
  private bookedOn(account: number, link: BookingLink, except?: BookingRecord) {
    const rows = this.store.db.query(`SELECT start FROM bookings WHERE account=? AND link=? AND start>=? AND id<>? AND ${HOLDS}`).all(account, link.id, new Date(this.now() - 86_400_000).toISOString(), except?.id ?? '') as { start: string }[];
    const counts = new Map<string, number>();
    for (const r of rows) { const d = dayIn(Date.parse(r.start), link.timeZone); counts.set(d, (counts.get(d) ?? 0) + 1); }
    return (day: string) => counts.get(day) ?? 0;
  }
  private open(account: number, rules: Pick<BookingLink, 'hours' | 'timeZone' | 'buffer' | 'notice' | 'horizon' | 'dailyLimit'>, minutes: number, from: string, to: string, bookedOn?: (day: string) => number, except?: BookingRecord) {
    const span = { start: wallClock(from, -24 * 60, rules.timeZone), end: wallClock(to, 48 * 60, rules.timeZone) };
    return openings({ ...rules, minutes, now: this.now(), from, to, busy: this.busy(account, span.start, span.end, rules.timeZone, except), bookedOn });
  }
  private range(query: URLSearchParams, timeZone: string, horizon: number) {
    const today = dayIn(this.now(), timeZone);
    const from = query.get('from') ?? today, to = query.get('to') ?? addDays(from, 13);
    if (!DAY.test(from) || !DAY.test(to) || to < from || Date.parse(to) - Date.parse(from) > 62 * 86_400_000) throw new HttpError(400, 'Ask for up to 62 days, from and to as YYYY-MM-DD');
    return { from: from < today ? today : from, to: to > addDays(today, horizon) ? addDays(today, horizon) : to };
  }

  /**
   * The owner's open times, to copy into a message: a link's rules, or nine to five on weekdays
   * in `timeZone` when no link is named.
   */
  ownerOpenings(account: number, query: URLSearchParams) {
    const id = query.get('link');
    const link = id ? this.link(account, id) : null;
    const timeZone = link?.timeZone ?? zone.parse(query.get('timeZone') ?? 'UTC');
    const minutes = z.coerce.number().int().min(5).max(480).parse(query.get('minutes') ?? link?.durations[0] ?? 30);
    const rules = link ?? { hours: WORK_HOURS, timeZone, buffer: 0, notice: 60, horizon: 62, dailyLimit: null };
    const { from, to } = this.range(query, timeZone, rules.horizon);
    void this.google.sync(account).catch(() => {});
    return { timeZone, minutes, from, to, slots: from > to ? [] : this.open(account, rules, minutes, from, to, link ? this.bookedOn(account, link) : undefined) };
  }

  private live(slug: string) {
    const found = this.bySlug(slug);
    const status = found && this.google.status(found.account);
    if (!found || !found.link.enabled || !status?.connected || !status.canWrite) throw new HttpError(404, 'This booking link is not available');
    return found;
  }
  private limit(key: string, max: number, windowMs: number) {
    const now = this.now(), recent = (this.hits.get(key) ?? []).filter((t) => t > now - windowMs);
    if (recent.length >= max) throw new HttpError(429, 'Too many requests. Try again later');
    recent.push(now); this.hits.set(key, recent);
    if (this.hits.size > 5000) for (const [k, v] of this.hits) if (!v.some((t) => t > now - windowMs)) this.hits.delete(k);
  }
  /** What a visitor sees: the link's name and lengths, and open times. Nothing about the events around them. */
  publicLink(slug: string, query: URLSearchParams, client: string) {
    this.limit(`get:${client}`, 240, 10 * 60_000);
    const { account, link } = this.live(slug);
    const minutes = z.coerce.number().int().parse(query.get('minutes') ?? link.durations[0]);
    if (!link.durations.includes(minutes)) throw new HttpError(400, 'Choose one of the offered lengths');
    const { from, to } = this.range(query, link.timeZone, link.horizon);
    void this.google.sync(account).catch(() => {});
    // Moving a booking: its own time counts as open, and only its length is offered.
    const moving = query.get('booking') ? this.byToken(query.get('booking')!, link.id) : null;
    if (moving && minutes !== moving.minutes) throw new HttpError(400, 'A booking keeps its length when it moves');
    return { title: link.title, description: link.description, host: link.host ?? this.ownerName(account), durations: moving ? [moving.minutes!] : link.durations, minutes, timeZone: link.timeZone,
      approve: !!link.approve, from, to, lastDay: addDays(dayIn(this.now(), link.timeZone), link.horizon),
      slots: from > to ? [] : this.open(account, link, minutes, from, to, this.bookedOn(account, link, moving ?? undefined), moving ?? undefined) };
  }
  /** A booking by its guest's secret; only one that can still change. */
  private byToken(token: string, linkId?: string) {
    if (!TOKEN.test(token)) throw new HttpError(404, 'This booking cannot be changed here');
    const row = this.store.db.query("SELECT account,payload FROM bookings WHERE json_extract(payload,'$.token')=?").get(token) as { account: number; payload: string } | null;
    const record = row ? JSON.parse(row.payload) as BookingRecord & { account?: number } : null;
    if (!row || !record || (linkId && record.linkId !== linkId)) throw new HttpError(404, 'This booking cannot be changed here');
    return Object.assign(record, { minutes: record.minutes ?? Math.round((Date.parse(record.end) - Date.parse(record.start)) / 60_000), account: row.account });
  }
  /** What the guest's own address shows: the booking, and whether it can still move. */
  publicBooking(token: string, client: string) {
    this.limit(`get:${client}`, 240, 10 * 60_000);
    const record = this.byToken(token);
    const link = this.link(record.account!, record.linkId);
    return { status: record.status ?? 'confirmed', start: record.start, end: record.end, minutes: record.minutes, name: record.name, title: link.title,
      host: link.host ?? this.ownerName(record.account!), slug: link.slug, timeZone: link.timeZone,
      changeable: (record.status === 'confirmed' || record.status === 'pending') && Date.parse(record.end) > this.now() };
  }
  /** The guest moves or cancels. Moving checks the new time is open, as booking does; Google emails the change. */
  changeBooking(token: string, value: unknown, client: string) {
    this.limit(`book:${client}`, 10, 60 * 60_000);
    const run = this.lock.then(() => this.changeNow(token, value));
    this.lock = run.catch(() => {});
    return run;
  }
  private async changeNow(token: string, value: unknown) {
    const input = Change.parse(value);
    const record = this.byToken(token);
    const account = record.account!;
    const link = this.link(account, record.linkId);
    if (!(record.status === 'confirmed' || record.status === 'pending') || Date.parse(record.end) <= this.now()) throw new HttpError(409, 'This booking can no longer change');
    const { account: _, ...stored } = record;
    const changedAt = new Date(this.now()).toISOString();
    if (input.action === 'cancel') {
      if (record.status === 'confirmed' && record.eventId) await this.google.deleteEvent(account, record.calendarId, record.eventId, 'one', true);
      this.write(account, { ...stored, status: 'cancelled', changedAt, ...(input.reason ? { note: [record.note, `Cancelled: ${input.reason}`].filter(Boolean).join('\n\n') } : {}) });
      return { status: 'cancelled', start: record.start, end: record.end, title: link.title };
    }
    this.live(link.slug);
    const start = new Date(input.start).toISOString(), end = new Date(Date.parse(start) + record.minutes! * 60_000).toISOString();
    await this.google.sync(account, true).catch(() => {});
    const day = dayIn(Date.parse(start), link.timeZone);
    if (!this.open(account, link, record.minutes!, day, day, this.bookedOn(account, link, record), record).includes(start)) throw new HttpError(409, 'That time was just taken. Choose another');
    if (record.status === 'confirmed' && record.eventId) await this.google.updateEvent(account, record.calendarId, record.eventId, { allDay: false, start, end, timeZone: link.timeZone, notify: true });
    this.write(account, { ...stored, start, end, changedAt });
    return { status: record.status, start, end, title: link.title, host: link.host ?? this.ownerName(account), timeZone: link.timeZone };
  }
  private ownerName(account: number) {
    return (this.store.db.query('SELECT name FROM accounts WHERE id=?').get(account) as { name: string } | null)?.name ?? 'btd';
  }
  /** A visitor books an open time. One at a time, so two visitors cannot take the same one. */
  book(slug: string, value: unknown, client: string) {
    this.limit(`book:${client}`, 10, 60 * 60_000);
    const run = this.lock.then(() => this.bookNow(slug, value));
    this.lock = run.catch(() => {});
    return run;
  }
  private async bookNow(slug: string, value: unknown) {
    const input = Booking.parse(value);
    const { account, link } = this.live(slug);
    this.limit(`link:${link.id}`, 50, 86_400_000);
    if (!link.durations.includes(input.minutes)) throw new HttpError(400, 'Choose one of the offered lengths');
    const start = new Date(input.start).toISOString(), end = new Date(Date.parse(start) + input.minutes * 60_000).toISOString();
    // A fresh copy of the calendar first, so an event added in Google a minute ago counts.
    await this.google.sync(account, true).catch(() => {});
    const day = dayIn(Date.parse(start), link.timeZone);
    if (!this.open(account, link, input.minutes, day, day, this.bookedOn(account, link)).includes(start)) throw new HttpError(409, 'That time was just taken. Choose another');
    const note = input.note?.trim() || null;
    const token = Buffer.from(crypto.getRandomValues(new Uint8Array(24))).toString('base64url');
    const record: BookingRecord = { id: crypto.randomUUID(), linkId: link.id, linkTitle: link.title, eventId: '', calendarId: link.calendarId, start, end,
      name: input.name, email: input.email, note, createdAt: new Date(this.now()).toISOString(), status: link.approve ? 'pending' : 'confirmed', token, minutes: input.minutes, timeZone: input.timeZone ?? null };
    // A request waiting for approval holds its time without an event; Google invites the guest once it is approved.
    const event = link.approve ? null : await this.addEvent(account, link, record);
    if (event) record.eventId = event.id;
    this.store.db.query('INSERT INTO bookings VALUES (?,?,?,?,?,?)').run(record.id, account, link.id, start, end, JSON.stringify(record));
    this.store.publishChange(account);
    return { status: record.status, start, end, title: link.title, host: link.host ?? this.ownerName(account), meeting: event?.meeting ?? null, timeZone: link.timeZone, token };
  }
}
