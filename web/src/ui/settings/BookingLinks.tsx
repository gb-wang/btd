/**
 * Settings › Calendar › Booking links: shared availability, as cal.com and Calendly have it.
 * Each link has its lengths, weekly hours, buffer, notice and reach; anyone with its address
 * sees only the open times and books one, which lands on the chosen Google calendar with the
 * visitor as guest (server/src/booking.ts). Below, the bookings made lately.
 */
import { useEffect, useState } from 'react';
import type { BookingLink, BookingRecord, GoogleStatus } from '../../api';
import type { Store } from '../../store';
import { confirmAction } from '../banners';
import { CopyButton } from '../geist';
import { Select, Textarea } from '../primitives';
import { bookingUrl } from '../calendar/sharing';
import { Button, Group, Input, Note, Row, Toggle, message } from './parts';

const LENGTHS = [15, 20, 30, 45, 60, 90, 120];
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const ORDER = [1, 2, 3, 4, 5, 6, 0];
const LOCAL_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;
const length = (m: number) => m < 60 ? `${m} min` : m % 60 ? `${Math.floor(m / 60)} h ${m % 60}` : `${m / 60} h`;
type Draft = Omit<BookingLink, 'id' | 'createdAt'> & { id?: string };
const blank = (calendarId: string): Draft => ({ slug: '', title: '30 minute meeting', description: null, host: null, durations: [30], timeZone: LOCAL_ZONE,
  hours: [[], [['09:00', '17:00']], [['09:00', '17:00']], [['09:00', '17:00']], [['09:00', '17:00']], [['09:00', '17:00']], []],
  buffer: 0, notice: 240, horizon: 30, dailyLimit: null, calendarId, addMeet: true, enabled: true, approve: false });

const STATUS: Record<BookingRecord['status'], string> = { confirmed: 'Booked', pending: 'Waiting', declined: 'Declined', cancelled: 'Cancelled by the guest' };
const bookingHelp = (b: BookingRecord) => `${new Date(b.start).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })} · ${b.linkTitle}${b.note ? ` · “${b.note}”` : ''}`;

export function BookingLinks({ store }: { store: Store }) {
  const [links, setLinks] = useState<BookingLink[] | null>(null);
  const [bookings, setBookings] = useState<BookingRecord[]>([]);
  const [google, setGoogle] = useState<GoogleStatus | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const load = () => store.api.bookingLinks().then((r) => { setLinks(r.links); setBookings(r.bookings); }, (e) => setError(message(e)));
  useEffect(() => { void load(); void store.api.googleStatus().then(setGoogle, () => {}); }, [store]);
  const calendars = (google?.calendars ?? []).filter((c) => c.writable !== false);
  const ready = !!google?.connected && !!google.canWrite;
  const act = async (run: () => Promise<unknown>) => { setBusy(true); setError(null); try { await run(); await load(); return true; } catch (e) { setError(message(e)); return false; } finally { setBusy(false); } };
  const save = async () => {
    if (!draft) return;
    const { id, slug, createdAt: _made, ...rest } = draft as Draft & { createdAt?: string };
    const body = { ...rest, ...(slug.trim() ? { slug: slug.trim().toLowerCase() } : {}) };
    if (await act(() => id ? store.api.updateBookingLink(id, body) : store.api.createBookingLink(body))) setDraft(null);
  };

  return (<>
    {!ready && google && <Group title="Booking links"><Row label="Connect Google Calendar first" help="Booking links add events to your Google calendar, so btd needs to be connected with editing allowed (Settings › Calendar › Google Calendar)." /></Group>}
    {ready && links && (links.length > 0 || !draft) && (
      <Group title="Booking links" action={!draft && <Button tone="primary" onClick={() => setDraft(blank(calendars.find((c) => c.primary)?.id ?? calendars[0]?.id ?? ''))}>New link</Button>}>
        {!links.length && !draft && <Row label="No booking links yet" help="Make one, then send its address. People see only your open times, never what fills the rest, and pick one; it lands on your calendar with them as guest." />}
        {links.map((link) => draft?.id === link.id ? null : (
          <Row key={link.id} label={<>{link.title}<span className="font-normal text-tertiary">{link.durations.map(length).join(' · ')}</span></>}
            help={<a className="btd-aside-link" href={bookingUrl(link.slug)} target="_blank" rel="noopener noreferrer">{bookingUrl(link.slug).replace(/^https?:\/\//, '')}</a>}>
            <CopyButton value={bookingUrl(link.slug)} label="Copy link" />
            <Button tone="quiet" onClick={() => setDraft({ ...link })}>Edit</Button>
            <Toggle checked={link.enabled} label={`${link.enabled ? 'Turn off' : 'Turn on'} ${link.title}`} onChange={(enabled) => void act(() => store.api.updateBookingLink(link.id, { enabled }))} />
          </Row>
        ))}
      </Group>
    )}
    {draft && <Editor draft={draft} setDraft={setDraft} calendars={calendars} busy={busy} onSave={() => void save()} onCancel={() => { setDraft(null); setError(null); }}
      onDelete={draft.id ? async () => { if (await confirmAction({ label: <>Delete “{draft.title}”? Its address stops working.</>, confirm: 'Delete Link' })) { if (await act(() => store.api.deleteBookingLink(draft.id!))) setDraft(null); } } : undefined} />}
    <Note text={error} tone="error" />
    {ready && bookings.some((b) => b.status === 'pending') && (
      <Group title="Waiting for approval">
        {bookings.filter((b) => b.status === 'pending').map((b) => (
          <Row key={b.id} label={<>{b.name}<span className="font-normal text-tertiary">{b.email}</span></>} help={bookingHelp(b)}>
            <Button tone="quiet" disabled={busy} onClick={() => void act(async () => { await store.api.answerBooking(b.id, 'decline'); dispatchEvent(new Event('btd:bookings-changed')); })}>Decline</Button>
            <Button tone="primary" disabled={busy} onClick={() => void act(async () => { await store.api.answerBooking(b.id, 'approve'); dispatchEvent(new Event('btd:bookings-changed')); })}>Approve</Button>
          </Row>
        ))}
      </Group>
    )}
    {ready && bookings.some((b) => b.status !== 'pending') && (
      <Group title="Bookings">
        {bookings.filter((b) => b.status !== 'pending').map((b) => (
          <Row key={b.id} label={<>{b.name}<span className="font-normal text-tertiary">{b.email}</span>{b.status !== 'confirmed' && <span className="font-normal text-tertiary">{STATUS[b.status]}</span>}</>}
            help={bookingHelp(b)}>
            {b.status === 'confirmed' && <a className="btd-button btd-button-quiet" href={`#calendar/${new Date(b.start).toISOString().slice(0, 10)}`}>Show</a>}
          </Row>
        ))}
      </Group>
    )}
  </>);
}

function Editor({ draft, setDraft, calendars, busy, onSave, onCancel, onDelete }: { draft: Draft; setDraft: (d: Draft) => void; calendars: GoogleStatus['calendars']; busy: boolean;
  onSave: () => void; onCancel: () => void; onDelete?: () => void }) {
  const set = (patch: Partial<Draft>) => setDraft({ ...draft, ...patch });
  const zones = (() => { try { return Intl.supportedValuesOf('timeZone'); } catch { return [LOCAL_ZONE]; } })();
  const setDay = (day: number, window: [string, string][]) => set({ hours: draft.hours.map((w, i) => i === day ? window : w) });
  const valid = draft.title.trim() && draft.durations.length && draft.calendarId && draft.hours.every((w) => w.every(([a, b]) => a < b));
  return (
    <form onSubmit={(e) => { e.preventDefault(); if (valid) onSave(); }} className="space-y-6">
      <Group title={draft.id ? `Edit ${draft.title}` : 'New booking link'}>
        <Row label="Title" htmlFor="btd-book-title" help="What people see, and the start of the event's name.">
          <Input id="btd-book-title" value={draft.title} maxLength={200} onChange={(e) => set({ title: e.target.value })} className="w-72" />
        </Row>
        <Row label="Address" htmlFor="btd-book-slug" help={draft.slug ? bookingUrl(draft.slug) : 'Left empty, btd picks one nobody would guess.'}>
          <Input id="btd-book-slug" value={draft.slug} placeholder="intro-call" maxLength={60} onChange={(e) => set({ slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-') })} className="w-72" />
        </Row>
        <Row label="Description" htmlFor="btd-book-desc" help="Optional, shown beside the times.">
          <Textarea id="btd-book-desc" rows={2} value={draft.description ?? ''} maxLength={2000} onChange={(e) => set({ description: e.target.value || null })} className="w-72" />
        </Row>
        <Row label="Your name" htmlFor="btd-book-host" help="Shown above the title. Left empty, your btd name.">
          <Input id="btd-book-host" value={draft.host ?? ''} maxLength={100} onChange={(e) => set({ host: e.target.value || null })} className="w-72" />
        </Row>
        <Row label="Lengths" help="Offer up to four; the visitor picks one.">
          <div className="btd-book-lengths" role="group" aria-label="Lengths">
            {LENGTHS.map((m) => { const on = draft.durations.includes(m); return (
              <button key={m} type="button" aria-pressed={on} disabled={!on && draft.durations.length >= 4}
                onClick={() => set({ durations: on ? draft.durations.filter((d) => d !== m) : [...draft.durations, m].sort((a, b) => a - b) })}>{length(m)}</button>); })}
          </div>
        </Row>
        <Row label="Adds to" htmlFor="btd-book-cal">
          <Select id="btd-book-cal" value={draft.calendarId} onChange={(e) => set({ calendarId: e.target.value })}>
            {calendars.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
        </Row>
        <Row label="Google Meet" help="Each booking gets its own Meet link.">
          <Toggle checked={draft.addMeet} label="Add Google Meet" onChange={(addMeet) => set({ addMeet })} />
        </Row>
        <Row label="Approve each request" help="The time is held, and the event reaches your calendar only once you approve it here. btd sends no email when you decline.">
          <Toggle checked={!!draft.approve} label="Approve each request" onChange={(approve) => set({ approve })} />
        </Row>
      </Group>
      <Group title="When">
        <Row label="Time zone" htmlFor="btd-book-zone" help="The hours below are in this zone; visitors see times in their own.">
          <Select id="btd-book-zone" value={draft.timeZone} onChange={(e) => set({ timeZone: e.target.value })}>
            {zones.map((z) => <option key={z} value={z}>{z.replace(/_/g, ' ')}</option>)}
          </Select>
        </Row>
        {ORDER.map((day) => { const window = draft.hours[day]![0]; return (
          <Row key={day} label={WEEKDAYS[day]}>
            {window && <span className="btd-book-hours">
              <Input type="time" aria-label={`${WEEKDAYS[day]} from`} value={window[0]} step={900} onChange={(e) => setDay(day, [[e.target.value, window[1]], ...draft.hours[day]!.slice(1)])} />
              <span className="text-tertiary">–</span>
              <Input type="time" aria-label={`${WEEKDAYS[day]} until`} value={window[1]} step={900} onChange={(e) => setDay(day, [[window[0], e.target.value], ...draft.hours[day]!.slice(1)])} />
              {draft.hours[day]!.length > 1 && <span className="text-caption-sm-regular text-tertiary">+{draft.hours[day]!.length - 1} more</span>}
            </span>}
            <Toggle checked={!!window} label={`Open on ${WEEKDAYS[day]}`} onChange={(on) => setDay(day, on ? [['09:00', '17:00']] : [])} />
          </Row>); })}
        <Row label="Buffer" htmlFor="btd-book-buffer" help="Kept clear before and after other events.">
          <Select id="btd-book-buffer" value={draft.buffer} onChange={(e) => set({ buffer: Number(e.target.value) })}>
            {[0, 5, 10, 15, 30, 60].map((m) => <option key={m} value={m}>{m ? `${m} min` : 'None'}</option>)}
          </Select>
        </Row>
        <Row label="Notice" htmlFor="btd-book-notice" help="How soon a booking may start.">
          <Select id="btd-book-notice" value={draft.notice} onChange={(e) => set({ notice: Number(e.target.value) })}>
            {[[0, 'Any time'], [60, '1 hour'], [240, '4 hours'], [720, '12 hours'], [1440, '1 day'], [2880, '2 days'], [10080, '1 week']].map(([m, l]) => <option key={m} value={m}>{l}</option>)}
          </Select>
        </Row>
        <Row label="Reach" htmlFor="btd-book-horizon" help="How many days ahead people can book.">
          <Select id="btd-book-horizon" value={draft.horizon} onChange={(e) => set({ horizon: Number(e.target.value) })}>
            {[7, 14, 30, 60, 90].map((d) => <option key={d} value={d}>{d} days</option>)}
          </Select>
        </Row>
        <Row label="Each day, at most" htmlFor="btd-book-limit">
          <Select id="btd-book-limit" value={draft.dailyLimit ?? ''} onChange={(e) => set({ dailyLimit: e.target.value ? Number(e.target.value) : null })}>
            <option value="">No limit</option>
            {[1, 2, 3, 4, 6, 8].map((n) => <option key={n} value={n}>{n} booking{n > 1 ? 's' : ''}</option>)}
          </Select>
        </Row>
      </Group>
      <div className="flex items-center gap-2">
        {onDelete && <Button tone="quiet" className="btd-calendar-detail-delete" onClick={onDelete}>Delete</Button>}
        <span className="flex-1" />
        <Button tone="quiet" onClick={onCancel}>Cancel</Button>
        <Button tone="primary" type="submit" busy={busy} disabled={!valid}>{draft.id ? 'Save' : 'Create link'}</Button>
      </div>
    </form>
  );
}
