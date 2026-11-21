/**
 * The calendar's event panel: a Google Calendar event in full, in the right column, drawn as the
 * dashboard's day column is (sections under small headings, divided by rules), so the two read
 * as one product (docs/CALENDAR.md, Editing). Clicking an event opens it here; hovering still
 * shows the short card under it. When Google lets btd write, the event edits in place, with Save
 * and Cancel, and a new event starts here too. A repeating event changes this occurrence only;
 * deleting one asks whether the later occurrences, or the whole series, go too.
 *
 * Since November 20, 2026 a new event can be typed as a sentence ("Lunch with Sam tomorrow 1pm
 * @ Café", nlp.ts), be focus time, out of office or a working location, take its times in
 * another zone, invite guests and rooms with their free and busy times beside it (Find a Time),
 * and get a Google Meet link. Offline, a save waits in the outbox (outbox.ts).
 *
 * Since November 21, 2026 an event's Google reminders edit here, a new event's title suggests
 * past events as it is typed (suggest.ts), and a block of time for a work item names the item
 * and starts the project timer on it.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { BuildingOutline, ClockOutline, CloseOutline, GlobeOutline, LinkOutline, PlayOutline, UserPlusOutline, VideoOutline } from '@makeplane/propel/icons';
import type { BtdClient, EventDraft, GoogleStatus, Room } from '../../api';
import { localDay } from '../items/model';
import { Button, IconButton, Input, Select, SegmentedControl, Textarea } from '../primitives';
import { GeistToggle, LoadingDots } from '../geist';
import { confirmAction } from '../banners';
import { MEETING_NAMES, addDays, allZones, findFreeSlot, hours, joinable, zoneAbbreviation, zoneCity, zonedClock, zonedInstant, type Attendee, type Busy, type CalendarEvent } from './model';
import { parseEvent, type ParsedEvent } from './nlp';
import { LOCAL, outbox } from './outbox';
import { LOCAL_ZONE, useExtraZones } from './zones';
import { suggestions, type Suggestion } from './suggest';

/**
 * An event, or a new one on `day`. A new one may carry its times, as a drag or double-click
 * on the grid gives them (minutes from midnight; `end` may be 24 * 60), or span all day to
 * `endDay`, the last day. `kind` starts it as focus time, out of office or a working location.
 */
export type PanelTarget = { event: CalendarEvent } | { day: string; start?: number; end?: number; allDay?: boolean; endDay?: string; kind?: Kind; place?: Place['type'] };
type DeleteScope = 'one' | 'following' | 'all';
type Calendars = GoogleStatus['calendars'];
type Kind = 'event' | 'focusTime' | 'outOfOffice' | 'workingLocation';
type Place = { type: 'home' | 'office' | 'custom'; label: string };
type Guest = { email: string; name?: string | null; response?: Attendee['response']; resource?: boolean; optional?: boolean; organizer?: boolean; self?: boolean };
export type Form = { title: string; calendarId: string; allDay: boolean; startDay: string; startTime: string; endDay: string; endTime: string; location: string; description: string
  kind: Kind; timeZone: string; guests: Guest[]; addMeet: boolean; decline: 'all' | 'new' | 'none'; declineMessage: string; place: Place; notify: boolean
  /** Minutes before to remind; null is the calendar's own. */
  reminders?: number[] | null };

const pad = (n: number) => String(n).padStart(2, '0');
const at = (day: string, time: string, zone: string) => zone === LOCAL_ZONE ? new Date(`${day}T${time || '00:00'}`) : zonedInstant(day, time || '00:00', zone);
const clockIn = (date: Date, zone: string) => zone === LOCAL_ZONE ? { day: localDay(date), time: `${pad(date.getHours())}:${pad(date.getMinutes())}` } : zonedClock(date, zone);
const KINDS: { value: Kind; label: string }[] = [{ value: 'event', label: 'Event' }, { value: 'focusTime', label: 'Focus' }, { value: 'outOfOffice', label: 'Away' }, { value: 'workingLocation', label: 'Location' }];
const KIND_NAMES: Record<Kind, string> = { event: 'Event', focusTime: 'Focus time', outOfOffice: 'Out of office', workingLocation: 'Working location' };

/** The form for an event, or for a new one on `day`: the next whole hour today, else 9:00, for an hour. */
export function formFor(target: PanelTarget, calendars: Calendars, now = new Date(), zone = LOCAL_ZONE): Form {
  const home = calendars.find((c) => c.primary && c.writable !== false) ?? calendars.find((c) => c.writable !== false);
  const extra = { kind: 'event' as Kind, timeZone: zone, guests: [] as Guest[], addMeet: false, decline: 'new' as Form['decline'], declineMessage: '', place: { type: 'home', label: '' } as Place, notify: true };
  if ('event' in target) {
    const e = target.event;
    const known = { ...extra, kind: (e.kind ?? 'event') as Kind, guests: (e.attendees ?? []).map((a) => ({ ...a })), decline: e.autoDecline?.mode ?? 'new', declineMessage: e.autoDecline?.message ?? '',
      reminders: e.defaultReminders || !e.reminders ? null : [...e.reminders],
      place: e.workingLocation ? { type: e.workingLocation.type, label: e.workingLocation.label ?? '' } : extra.place };
    if (e.allDay) return { ...known, title: e.title, calendarId: e.calendarId, allDay: true, startDay: e.start, startTime: '09:00', endDay: addDays(e.end, -1), endTime: '10:00',
      location: e.location ?? '', description: e.description ?? '' };
    const start = clockIn(new Date(e.start), zone), end = clockIn(new Date(e.end), zone);
    return { ...known, title: e.title, calendarId: e.calendarId, allDay: false, startDay: start.day, startTime: start.time, endDay: end.day, endTime: end.time,
      location: e.location ?? '', description: e.description ?? '' };
  }
  const blank = { ...extra, kind: target.kind ?? 'event', place: { type: target.place ?? 'home', label: '' } as Place, title: '', calendarId: home?.id ?? '', location: '', description: '' };
  if (target.allDay || (target.kind === 'workingLocation' && target.start === undefined)) return { ...blank, allDay: true, startDay: target.day, startTime: '09:00', endDay: target.endDay && target.endDay > target.day ? target.endDay : target.day, endTime: '10:00' };
  if (target.start !== undefined) {
    const start = at(target.day, '00:00', zone), from = new Date(start.getTime() + target.start * 60_000), to = new Date(start.getTime() + (target.end ?? target.start + 60) * 60_000);
    const a = clockIn(from, zone), b = clockIn(to, zone);
    return { ...blank, allDay: false, startDay: a.day, startTime: a.time, endDay: b.day, endTime: b.time };
  }
  const hour = target.day === localDay(now) ? Math.min(23, now.getHours() + 1) : 9;
  const start = at(target.day, `${pad(hour)}:00`, zone), end = clockIn(new Date(start.getTime() + 3600_000), zone);
  return { ...blank, allDay: false, startDay: target.day, startTime: `${pad(hour)}:00`, endDay: end.day, endTime: end.time };
}

/** What Google is sent: days for all day (the end is the day after the last), else ISO times. Null when the times do not make sense. */
export function draftOf(form: Form): EventDraft | null {
  const base: EventDraft = { calendarId: form.calendarId, title: form.title.trim(), location: form.location.trim() || null, description: form.description.trim() || null, allDay: form.allDay, start: '', end: '' };
  const zone = form.timeZone ?? LOCAL_ZONE;
  const extras: Partial<EventDraft> = {
    ...(form.kind && form.kind !== 'event' ? { kind: form.kind } : {}),
    ...(form.kind === 'focusTime' || form.kind === 'outOfOffice' ? { autoDecline: { mode: form.decline, message: form.declineMessage.trim() || null } } : {}),
    ...(form.kind === 'workingLocation' ? { workingLocation: { type: form.place.type, label: form.place.label.trim() || null } } : {}),
    ...(form.guests?.length ? { attendees: form.guests.map((g) => ({ email: g.email, ...(g.resource ? { resource: true } : {}), ...(g.optional ? { optional: true } : {}) })) } : {}),
    ...(form.addMeet ? { addMeet: true } : {}),
    ...(!form.allDay && zone !== LOCAL_ZONE ? { timeZone: zone } : {}),
    ...(form.guests?.some((g) => !g.resource) && form.notify === false ? { notify: false } : {}),
    ...(form.reminders ? { reminders: form.reminders } : {}),
  };
  if (form.allDay) {
    if (!form.startDay || !form.endDay || form.endDay < form.startDay) return null;
    return { ...base, ...extras, allDay: true, start: form.startDay, end: addDays(form.endDay, 1) };
  }
  const start = at(form.startDay, form.startTime, zone), end = at(form.endDay, form.endTime, zone);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) return null;
  return { ...base, ...extras, allDay: false, start: start.toISOString(), end: end.toISOString() };
}

const guestKey = (list: EventDraft['attendees']) => (list ?? []).map((a) => `${a.email}${a.resource ? '!' : ''}${a.optional ? '?' : ''}`).sort().join(',');
/** Only what changed, so Google keeps the rest as it was (a description's formatting, for one). */
export function changes(before: EventDraft, after: EventDraft): Partial<EventDraft> {
  const patch: Partial<EventDraft> = {};
  if (after.title !== before.title) patch.title = after.title;
  if (after.calendarId !== before.calendarId) patch.calendarId = after.calendarId;
  if ((after.location ?? null) !== (before.location ?? null)) patch.location = after.location ?? null;
  if ((after.description ?? null) !== (before.description ?? null)) patch.description = after.description ?? null;
  if (after.allDay !== before.allDay || after.start !== before.start || after.end !== before.end) {
    Object.assign(patch, { allDay: after.allDay, start: after.start, end: after.end });
    if (after.timeZone) patch.timeZone = after.timeZone;
  }
  if (guestKey(after.attendees) !== guestKey(before.attendees)) { patch.attendees = after.attendees ?? []; if (after.notify === false) patch.notify = false; }
  if (after.addMeet && !before.addMeet) patch.addMeet = true;
  if (JSON.stringify(after.autoDecline ?? null) !== JSON.stringify(before.autoDecline ?? null) && after.autoDecline) patch.autoDecline = after.autoDecline;
  if (JSON.stringify(after.workingLocation ?? null) !== JSON.stringify(before.workingLocation ?? null) && after.workingLocation) patch.workingLocation = after.workingLocation;
  if (JSON.stringify(after.reminders ?? null) !== JSON.stringify(before.reminders ?? null)) patch.reminders = after.reminders ?? null;
  return patch;
}

/** The text a parsed sentence gives each field, so the panel can show what it understood. */
export function applyParsed(form: Form, parsed: ParsedEvent, touched: { times: boolean; location: boolean }): Form {
  const next: Form = { ...form, title: parsed.title };
  if (parsed.start && !touched.times) {
    const zone = form.timeZone;
    if (parsed.allDay) Object.assign(next, { allDay: true, startDay: localDay(parsed.start), endDay: localDay(parsed.end ?? parsed.start) });
    else {
      const a = clockIn(parsed.start, zone), b = clockIn(parsed.end ?? new Date(parsed.start.getTime() + 3600_000), zone);
      Object.assign(next, { allDay: false, startDay: a.day, startTime: a.time, endDay: b.day, endTime: b.time });
    }
  }
  if (parsed.location && !touched.location) next.location = parsed.location;
  if (parsed.guests.length) next.guests = [...form.guests.filter((g) => !parsed.guests.includes(g.email)), ...parsed.guests.map((email) => ({ email }))];
  if (parsed.meet) next.addMeet = true;
  if (parsed.kind && form.kind === 'event') { next.kind = parsed.kind; next.decline = parsed.kind === 'outOfOffice' ? 'all' : 'new'; next.allDay = false; }
  return next;
}

type Props = { target: PanelTarget; calendars: Calendars; canWrite: boolean; canRooms?: boolean; selfEmail?: string | null; api: () => BtdClient; color: (calendarId: string) => string;
  onClose: () => void; onChanged: (event: CalendarEvent | null) => void; onAddWorkItem?: (event: CalendarEvent) => void
  /** The work item a block of time is for, opening it, and starting the timer on it. */
  workItem?: (id: string) => { key: string; name: string } | null; onOpenItem?: (id: string) => void; onStartTimer?: (id: string) => void
  /** Closed and on its way out (usePresence). */
  leaving?: boolean };

export function EventPanel({ target, calendars, canWrite, canRooms, selfEmail, api, color, onClose, onChanged, onAddWorkItem, workItem, onOpenItem, onStartTimer, leaving }: Props) {
  const existing = 'event' in target ? target.event : null;
  const [zone, setZone] = useState(LOCAL_ZONE);
  const initial = useMemo(() => formFor(target, calendars, new Date(), zone), [existing?.id, existing?.calendarId, 'day' in target ? JSON.stringify(target) : null, calendars.length, zone]);
  const [form, setForm] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { setForm(initial); setError(null); }, [initial]);
  const title = useRef<HTMLInputElement>(null);
  useEffect(() => { if (!existing) title.current?.focus(); }, [existing]);
  // A new event's title reads as a sentence: dates, times, a place after @, guests' addresses, "on meet".
  const [phrase, setPhrase] = useState('');
  const [parsed, setParsed] = useState<ParsedEvent | null>(null);
  const touched = useRef({ times: false, location: false });
  const extraZones = useExtraZones();

  const calendar = calendars.find((c) => c.id === form.calendarId);
  const writable = calendars.filter((c) => c.writable !== false);
  // An event edits when Google lets btd write and its calendar is not read-only.
  const editable = canWrite && (existing ? calendars.find((c) => c.id === existing.calendarId)?.writable !== false : writable.length > 0) && !existing?.pending;
  const draft = draftOf(form), before = draftOf(initial);
  const patch = existing && draft && before ? changes(before, draft) : null;
  const dirty = existing ? !!patch && Object.keys(patch).length > 0 : true;
  // Only an ordinary event needs a title; Google names the others.
  const valid = !!draft && (!!draft.title || form.kind !== 'event') && !!draft.calendarId;
  const set = (next: Partial<Form>) => setForm((f) => ({ ...f, ...next }));
  const setTimes = (next: Partial<Form>) => { touched.current.times = true; set(next); };
  // Moving the start keeps the length, as calendar apps do.
  const moveStart = (startDay: string, startTime: string) => { touched.current.times = true; setForm((f) => {
    if (f.allDay) { const span = Math.round((Date.parse(f.endDay) - Date.parse(f.startDay)) / 86_400_000); return { ...f, startDay, endDay: startDay ? addDays(startDay, Math.max(0, span)) : f.endDay }; }
    const length = at(f.endDay, f.endTime, f.timeZone).getTime() - at(f.startDay, f.startTime, f.timeZone).getTime();
    const end = new Date(at(startDay, startTime, f.timeZone).getTime() + (length > 0 ? length : 3600_000));
    if (Number.isNaN(end.getTime())) return { ...f, startDay, startTime };
    const c = clockIn(end, f.timeZone);
    return { ...f, startDay, startTime, endDay: c.day, endTime: c.time };
  }); };
  const placeAt = (start: Date, end: Date) => { const a = clockIn(start, form.timeZone), b = clockIn(end, form.timeZone); setTimes({ allDay: false, startDay: a.day, startTime: a.time, endDay: b.day, endTime: b.time }); };
  const onPhrase = (text: string) => {
    setPhrase(text);
    const read = parseEvent(text);
    const understood = read.start || read.location || read.guests.length || read.meet || read.kind;
    setParsed(understood ? read : null);
    setForm((f) => understood ? applyParsed(f, read, touched.current) : { ...f, title: text });
    setPicked(false);
  };
  // Past events, for suggestions while a new event's title is typed.
  const history = usePastEvents(api, !existing && editable);
  const [picked, setPicked] = useState(false);
  const [cursor, setCursor] = useState(0);
  // On the title the sentence leaves, or on the words typed when the sentence took them all ("lun" reads as Monday).
  const offered = !existing && !picked ? suggestions(history, form.title.trim().length >= 2 ? form.title : phrase, Date.now()) : [];
  const pick = (s: Suggestion) => {
    setPicked(true);
    // The typed sentence keeps its date and time; only its title becomes the past event's.
    setPhrase((p) => { const i = form.title.trim().length >= 2 ? p.toLowerCase().indexOf(form.title.toLowerCase()) : -1; return i >= 0 ? p.slice(0, i) + s.title + p.slice(i + form.title.length) : s.title; });
    // A title taken from the past replaces what the sentence read, so its dates do not linger.
    if (!(form.title.trim().length >= 2)) setParsed(null);
    const raw = !(form.title.trim().length >= 2);
    setForm((current) => {
      // When the sentence had read the words as a date, the times go back to where the event started.
      const f = raw && !touched.current.times ? { ...current, allDay: initial.allDay, startDay: initial.startDay, startTime: initial.startTime, endDay: initial.endDay, endTime: initial.endTime } : current;
      const next: Form = { ...f, title: s.title, ...(s.location && !touched.current.location ? { location: s.location } : {}),
        ...(calendars.some((c) => c.id === s.calendarId && c.writable !== false) ? { calendarId: s.calendarId } : {}),
        guests: [...f.guests, ...s.guests.filter((g) => !f.guests.some((x) => x.email === g)).map((email) => ({ email }))] };
      if (s.minutes && !f.allDay && !touched.current.times) {
        const end = clockIn(new Date(at(f.startDay, f.startTime, f.timeZone).getTime() + s.minutes * 60_000), f.timeZone);
        Object.assign(next, { endDay: end.day, endTime: end.time });
      }
      return next;
    });
  };

  const save = async () => {
    if (!valid || busy || !dirty) return;
    setBusy(true); setError(null);
    try {
      const saved = existing
        ? await outbox.run({ kind: 'updateEvent', calendarId: existing.calendarId, eventId: existing.id, patch: patch!, before: existing }, () => api().updateCalendarEvent(existing.calendarId, existing.id, patch!))
        : await outbox.run({ kind: 'createEvent', tempId: `${LOCAL}${crypto.randomUUID()}`, draft: draft! }, () => api().createCalendarEvent(draft!));
      if (saved === 'queued') { onChanged(null); onClose(); return; }
      onChanged(saved);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };
  // A repeating event asks in the panel which occurrences go, as Google Calendar does.
  const [asking, setAsking] = useState<DeleteScope | null>(null);
  const remove = async (scope?: DeleteScope) => {
    if (!existing || busy) return;
    if (existing.recurring && !scope) { setAsking('one'); return; }
    if (!existing.recurring && !await confirmAction({ label: <>Delete “{existing.title}” from Google Calendar?</>, confirm: 'Delete Event' })) return;
    setBusy(true); setError(null);
    try {
      await outbox.run({ kind: 'deleteEvent', calendarId: existing.calendarId, eventId: existing.id, scope: scope ?? 'one' }, () => api().deleteCalendarEvent(existing.calendarId, existing.id, scope ?? 'one'));
      setAsking(null); onChanged(null); onClose();
    }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void save(); }
    else if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); if (asking) setAsking(null); else if (existing && dirty) setForm(initial); else onClose(); }
  };

  const span = draft ? (draft.allDay ? `${Math.round((Date.parse(draft.end) - Date.parse(draft.start)) / 86_400_000)} day${Date.parse(draft.end) - Date.parse(draft.start) > 86_400_000 ? 's' : ''}`
    : hours((Date.parse(draft.end) - Date.parse(draft.start)) / 1000)) : null;
  const shownColor = color(form.calendarId || existing?.calendarId || '');
  const kindName = KIND_NAMES[form.kind];
  const heading = existing ? (editable ? kindName : `${kindName} · ${existing.pending ? 'waiting to sync' : 'read only'}`) : `New ${kindName.toLowerCase()}`;
  const timedOnly = form.kind === 'focusTime' || form.kind === 'outOfOffice';
  const people = form.guests.filter((g) => !g.resource), rooms = form.guests.filter((g) => g.resource);
  const meeting = existing?.meeting ?? null;
  const live = existing ? joinable(existing, Date.now()) : false;

  return (
    <aside aria-label={existing ? `Event: ${existing.title}` : 'New event'} className="btd-calendar-detail btd-dashboard-aside" data-leaving={leaving || undefined} data-kind={form.kind} onKeyDown={onKeyDown}>
      <section className="btd-aside-section">
        <h2 className="btd-aside-heading"><span>{heading}</span>
          <IconButton label="Close event" onClick={onClose} className="btd-calendar-detail-close"><CloseOutline /></IconButton></h2>
        <div className="flex items-start gap-2">
          <span className="btd-event-dot mt-2" style={{ background: shownColor }} />
          {editable && !existing
            ? <span className="relative min-w-0 flex-1">
              <input ref={title} aria-label="Title, or describe the event" className="btd-calendar-detail-title" value={phrase} maxLength={500}
                role="combobox" aria-expanded={offered.length > 0} aria-controls="btd-event-suggestions" aria-autocomplete="list"
                aria-activedescendant={offered.length ? `btd-suggestion-${Math.min(cursor, offered.length - 1)}` : undefined}
                placeholder={form.kind !== 'event' ? 'Optional title' : 'Lunch with Sam tomorrow 1pm @ Café'} onChange={(e) => { onPhrase(e.target.value); setCursor(0); }}
                onKeyDown={(e) => {
                  if (!offered.length) return;
                  if (e.key === 'ArrowDown') { e.preventDefault(); setCursor((c) => (c + 1) % offered.length); }
                  else if (e.key === 'ArrowUp') { e.preventDefault(); setCursor((c) => (c - 1 + offered.length) % offered.length); }
                  else if (e.key === 'Tab' || (e.key === 'Enter' && !e.metaKey && !e.ctrlKey)) { e.preventDefault(); pick(offered[Math.min(cursor, offered.length - 1)]!); }
                  else if (e.key === 'Escape') { e.preventDefault(); setPicked(true); }
                }} />
              {offered.length > 0 && <ul id="btd-event-suggestions" role="listbox" aria-label="Past events" className="btd-suggestions">
                {offered.map((s, i) => <li key={s.title} id={`btd-suggestion-${i}`} role="option" aria-selected={i === cursor}
                  onPointerDown={(e) => { e.preventDefault(); pick(s); }}>
                  <span className="btd-event-dot" style={{ background: color(s.calendarId) }} />
                  <span className="min-w-0 flex-1 truncate">{s.title}</span>
                  <span className="shrink-0 text-caption-sm-regular text-tertiary">{[s.minutes ? hours(s.minutes * 60) : null, s.location, s.guests.length ? `${s.guests.length} guest${s.guests.length > 1 ? 's' : ''}` : null].filter(Boolean).join(' · ')}</span>
                </li>)}
              </ul>}
            </span>
            : editable ? <input ref={title} aria-label="Title" className="btd-calendar-detail-title" value={form.title} placeholder="Add a title" maxLength={500} onChange={(e) => set({ title: e.target.value })} />
            : <h3 className="btd-calendar-detail-title">{existing?.title}</h3>}
        </div>
        {parsed && !existing && <p className="btd-nlp-preview" aria-live="polite">
          <span className="btd-nlp-title">{form.title || <em>No title</em>}</span>
          {parsed.start && <span>{draft ? whenText({ ...fromForm(form, draft) }) : ''}</span>}
          {parsed.location && <span>@ {parsed.location}</span>}
          {parsed.guests.length > 0 && <span>{parsed.guests.length} guest{parsed.guests.length > 1 ? 's' : ''}</span>}
          {parsed.meet && <span>Google Meet</span>}
          {parsed.kind && <span>{KIND_NAMES[parsed.kind]}</span>}
        </p>}
        <p className="btd-aside-quiet mt-1 pl-4">{calendar?.name ?? 'Google Calendar'}{existing?.recurring ? ' · Repeats; changes apply to this one' : ''}</p>
        {editable && !existing && <div className="btd-kind-picker mt-3">
          <SegmentedControl key={parsed?.kind ?? 'chosen'} label="Kind of event" value={form.kind} options={KINDS} onChange={(kind) => set({ kind, ...(kind === 'workingLocation' ? { allDay: true } : kind === 'focusTime' || kind === 'outOfOffice' ? { allDay: false, decline: kind === 'outOfOffice' ? 'all' : 'new' } : {}) })} />
        </div>}
      </section>

      {meeting && <section aria-label="Meeting" className="btd-aside-section">
        <a href={meeting} target="_blank" rel="noopener noreferrer" className={`btd-button ${live ? 'btd-button-primary' : 'btd-button-secondary'} btd-join-wide`}>
          <VideoOutline className="size-4" />Join {MEETING_NAMES[existing?.meetingProvider ?? 'other']}</a>
        <p className="btd-aside-quiet mt-1 truncate">{meeting.replace(/^https:\/\//, '')}</p>
      </section>}

      <section aria-label="When" className="btd-aside-section">
        <h2 className="btd-aside-heading"><span>When</span>{span && <span className="font-normal text-tertiary">{span}</span>}</h2>
        {editable ? <div className="btd-calendar-detail-when">
          {!timedOnly && <label className="flex items-center justify-between gap-2 text-body-sm-regular text-secondary">All day
            <GeistToggle checked={form.allDay} label="All day" onChange={(allDay) => setTimes({ allDay })} /></label>}
          <div className="btd-calendar-detail-times">
            <span>Starts</span>
            <Input type="date" aria-label="Start date" value={form.startDay} onChange={(e) => moveStart(e.target.value, form.startTime)} />
            {!form.allDay && <Input type="time" aria-label="Start time" value={form.startTime} onChange={(e) => moveStart(form.startDay, e.target.value)} />}
            <span>Ends</span>
            <Input type="date" aria-label="End date" value={form.endDay} onChange={(e) => setTimes({ endDay: e.target.value })} />
            {!form.allDay && <Input type="time" aria-label="End time" value={form.endTime} onChange={(e) => setTimes({ endTime: e.target.value })} />}
          </div>
          {!form.allDay && <ZonePicker zone={form.timeZone} onChange={(next) => {
            // The same instants, read in the other zone.
            const d = draftOf(form);
            setZone(next);
            if (d && !d.allDay) { const a = clockIn(new Date(d.start), next), b = clockIn(new Date(d.end), next); setForm((f) => ({ ...f, timeZone: next, startDay: a.day, startTime: a.time, endDay: b.day, endTime: b.time })); }
            else set({ timeZone: next });
          }} />}
          {!draft && <p role="alert" className="text-caption-sm-regular text-danger-primary">The end must come after the start.</p>}
        </div> : existing && <p className="text-body-sm-regular text-primary">{whenText(existing)}</p>}
        {draft && !draft.allDay && <ElsewhereTimes start={draft.start} end={draft.end} zones={[...(form.timeZone !== LOCAL_ZONE ? [LOCAL_ZONE] : []), ...extraZones.filter((z) => z !== form.timeZone),
          ...(existing?.timeZone && existing.timeZone !== form.timeZone && existing.timeZone !== LOCAL_ZONE && !extraZones.includes(existing.timeZone) ? [existing.timeZone] : [])]} />}
      </section>

      {existing?.item && <section aria-label="Work item" className="btd-aside-section">
        <h2 className="btd-aside-heading"><span>Time for</span></h2>
        {(() => { const item = workItem?.(existing.item); return item
          ? <div className="flex flex-wrap items-center gap-2">
            <button type="button" className="btd-aside-link min-w-0 truncate text-left text-body-sm-regular" onClick={() => onOpenItem?.(existing.item!)}>{item.key} · {item.name}</button>
            <span className="flex-1" />
            {onStartTimer && <Button tone="secondary" onClick={() => onStartTimer(existing.item!)}><PlayOutline className="size-3.5" />Start timer</Button>}
          </div>
          : <p className="btd-aside-quiet">A work item btd no longer has.</p>; })()}
      </section>}

      {form.kind !== 'workingLocation' && !form.allDay && (editable || (existing?.reminders?.length ?? 0) > 0) && <Reminders editable={editable} value={form.reminders ?? null}
        defaults={existing?.defaultReminders ? existing.reminders ?? [] : null} onChange={(reminders) => set({ reminders })} />}

      {form.kind === 'workingLocation' && <section aria-label="Where you work" className="btd-aside-section">
        <h2 className="btd-aside-heading"><span>Working from</span></h2>
        {editable ? <div className="grid gap-2">
          <SegmentedControl label="Working location" value={form.place.type} onChange={(type) => set({ place: { ...form.place, type } })}
            options={[{ value: 'home', label: 'Home' }, { value: 'office', label: 'Office' }, { value: 'custom', label: 'Elsewhere' }]} />
          {form.place.type !== 'home' && <Input aria-label="Which office or place" value={form.place.label} maxLength={200} placeholder={form.place.type === 'office' ? 'Which office' : 'Where'}
            onChange={(e) => set({ place: { ...form.place, label: e.target.value } })} />}
        </div> : <p className="text-body-sm-regular text-primary">{placeText(existing!)}</p>}
      </section>}

      {timedOnly && <section aria-label="Invitations" className="btd-aside-section">
        <h2 className="btd-aside-heading"><span>{form.kind === 'focusTime' ? 'During focus time' : 'While away'}</span></h2>
        {editable ? <div className="grid gap-2">
          <Select aria-label="Which invitations Google declines" value={form.decline} onChange={(e) => set({ decline: e.target.value as Form['decline'] })} className="w-full">
            <option value="new">Decline new invitations</option>
            <option value="all">Decline new and existing meetings</option>
            <option value="none">Don't decline</option>
          </Select>
          {form.decline !== 'none' && <Textarea aria-label="Message for declined invitations" rows={2} value={form.declineMessage} maxLength={2000}
            placeholder={form.kind === 'focusTime' ? 'Declined because I am in focus time' : 'I am out of office and will reply when I return'} onChange={(e) => set({ declineMessage: e.target.value })} className="w-full" />}
          <p className="btd-aside-quiet">Google declines for you on your primary calendar. It needs a Google Workspace account.</p>
        </div> : <p className="text-body-sm-regular text-primary">{existing?.autoDecline?.mode === 'none' ? "Doesn't decline" : existing?.autoDecline?.mode === 'all' ? 'Declines new and existing meetings' : 'Declines new invitations'}
          {existing?.autoDecline?.message && <span className="block text-secondary">“{existing.autoDecline.message}”</span>}</p>}
      </section>}

      {editable && <section aria-label="Calendar" className="btd-aside-section">
        <h2 className="btd-aside-heading"><span>Calendar</span></h2>
        <Select aria-label="Calendar" value={form.calendarId} onChange={(e) => set({ calendarId: e.target.value })} className="w-full">
          {writable.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </Select>
      </section>}

      {form.kind === 'event' && (editable || people.length > 0) && <Guests editable={editable} guests={people} organizer={existing?.organizer ?? null} notify={form.notify}
        onNotify={(notify) => set({ notify })} onChange={(next) => set({ guests: [...next, ...rooms] })} />}

      {form.kind === 'event' && editable && people.length > 0 && draft && !draft.allDay && (
        <FindTime api={api} emails={[...new Set([...(selfEmail ? [selfEmail] : []), ...people.filter((g) => !g.self).map((g) => g.email)])]} start={draft.start} end={draft.end} zone={form.timeZone} onPick={placeAt} />
      )}

      {form.kind === 'event' && (editable || rooms.length > 0) && <Rooms api={api} editable={editable} canRooms={!!canRooms} rooms={rooms} start={draft && !draft.allDay ? draft.start : null} end={draft && !draft.allDay ? draft.end : null}
        onChange={(next) => set({ guests: [...people, ...next] })} />}

      {form.kind === 'event' && editable && !meeting && <section aria-label="Video" className="btd-aside-section">
        <label className="flex items-center justify-between gap-2 text-body-sm-regular text-secondary"><span className="inline-flex items-center gap-1.5"><VideoOutline className="size-4" />Add Google Meet</span>
          <GeistToggle checked={form.addMeet} label="Add Google Meet" onChange={(addMeet) => set({ addMeet })} /></label>
      </section>}

      {form.kind !== 'workingLocation' && (editable || existing?.location) && <section aria-label="Location" className="btd-aside-section">
        <h2 className="btd-aside-heading"><span>Location</span></h2>
        {editable ? <Input aria-label="Location" value={form.location} placeholder="Add a place" maxLength={500} onChange={(e) => { touched.current.location = true; set({ location: e.target.value }); }} className="w-full" />
          : <p className="text-body-sm-regular text-primary">{existing!.location}</p>}
      </section>}

      {(editable || existing?.description) && <section aria-label="Description" className="btd-aside-section">
        <h2 className="btd-aside-heading"><span>Description</span></h2>
        {editable ? <Textarea aria-label="Description" rows={5} value={form.description} placeholder="Add notes" maxLength={8000} onChange={(e) => set({ description: e.target.value })} className="w-full" />
          : <p className="btd-event-description text-body-sm-regular text-secondary">{existing!.description}</p>}
      </section>}

      {existing && (existing.link || onAddWorkItem) && <section aria-label="Links" className="btd-aside-section">
        <div className="flex flex-wrap gap-2">
          {existing.link && <a href={existing.link} target="_blank" rel="noopener noreferrer" className="btd-button btd-button-quiet"><LinkOutline className="size-3.5" />Open in Google</a>}
          {onAddWorkItem && <Button tone="quiet" onClick={() => onAddWorkItem(existing)}>Add as work item</Button>}
        </div>
      </section>}

      {!canWrite && <section className="btd-aside-section"><p className="btd-aside-quiet">
        To create and edit events here, connect Google Calendar again in <a href="?settings=calendar#settings" className="btd-aside-link">Settings › Calendar</a> and allow editing.</p></section>}

      {editable && <div className="btd-calendar-detail-actions">
        {error && <p role="alert" className="text-caption-sm-regular text-danger-primary">{error}</p>}
        {asking ? <fieldset className="btd-series-delete">
          <legend className="text-body-sm-medium text-primary">Delete a repeating event</legend>
          {([['one', 'This event'], ['following', 'This and following events'], ['all', 'All events']] as const).map(([value, label]) => (
            <label key={value} className="btd-series-delete-option">
              <input type="radio" name="btd-series-delete" value={value} checked={asking === value} onChange={() => setAsking(value)} autoFocus={value === 'one'} />
              {label}
            </label>
          ))}
          <div className="flex items-center justify-end gap-2 pt-1">
            <Button tone="quiet" disabled={busy} onClick={() => setAsking(null)}>Cancel</Button>
            <Button tone="danger" busy={busy} onClick={() => void remove(asking)}>Delete</Button>
          </div>
        </fieldset> : <div className="flex items-center gap-2">
          {existing && <Button tone="quiet" className="btd-calendar-detail-delete" disabled={busy} onClick={() => void remove()}>Delete</Button>}
          <span className="flex-1" />
          {existing ? dirty && <Button tone="quiet" disabled={busy} onClick={() => setForm(initial)}>Cancel</Button>
            : <Button tone="quiet" disabled={busy} onClick={onClose}>Cancel</Button>}
          {(dirty || !existing) && <Button tone="primary" busy={busy} disabled={!valid} onClick={() => void save()} title="⌘Enter">
            {existing ? 'Save' : people.length ? 'Create and invite' : 'Create'}</Button>}
        </div>}
      </div>}
    </aside>
  );
}

const REMINDER_MINUTES = [0, 5, 10, 15, 30, 60, 120, 1440];
const beforeText = (m: number) => m === 0 ? 'At the start' : m < 60 ? `${m} min before` : m % 1440 === 0 ? `${m / 1440} day${m > 1440 ? 's' : ''} before` : m % 60 === 0 ? `${m / 60} h before` : `${m} min before`;
/**
 * Google's reminders for the event: its own, up to five, or its calendar's (`value` null; `defaults`
 * are those, when known). They are what btd notifies with when Settings › Calendar says so.
 */
function Reminders({ editable, value, defaults, onChange }: { editable: boolean; value: number[] | null; defaults: number[] | null; onChange: (value: number[] | null) => void }) {
  const shown = value ?? defaults ?? [];
  const own = value !== null;
  return (
    <section aria-label="Reminders" className="btd-aside-section">
      <h2 className="btd-aside-heading"><span>Reminders</span>{!own && <span className="font-normal text-tertiary">The calendar's</span>}</h2>
      {shown.length > 0 ? <ul className="btd-reminder-list">
        {[...shown].sort((a, b) => a - b).map((m) => <li key={m}><ClockOutline className="size-3.5 text-tertiary" /><span className="flex-1">{beforeText(m)}</span>
          {editable && <IconButton label={`Remove the reminder ${beforeText(m)}`} onClick={() => onChange(shown.filter((x) => x !== m))}><CloseOutline /></IconButton>}</li>)}
      </ul> : <p className="btd-aside-quiet">{own ? 'None' : defaults === null ? "Google's default for the calendar" : 'None'}</p>}
      {editable && <div className="mt-2 flex items-center gap-2">
        {shown.length < 5 && <Select aria-label="Add a reminder" value="" onChange={(e) => { if (e.target.value !== '') onChange([...new Set([...shown, Number(e.target.value)])]); }}>
          <option value="">Add a reminder…</option>
          {REMINDER_MINUTES.filter((m) => !shown.includes(m)).map((m) => <option key={m} value={m}>{beforeText(m)}</option>)}
        </Select>}
        {own && <Button tone="quiet" onClick={() => onChange(null)}>Use the calendar's</Button>}
      </div>}
    </section>
  );
}

/** Events of the last four months and the next one, fetched once per page, for suggestions. */
let pastCache: Promise<CalendarEvent[]> | null = null;
function usePastEvents(api: () => BtdClient, wanted: boolean) {
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  useEffect(() => {
    if (!wanted) return;
    let live = true;
    const today = localDay();
    pastCache ??= api().calendarEvents(addDays(today, -120), addDays(today, 30)).then((r) => r.events, () => { pastCache = null; return []; });
    void pastCache.then((list) => { if (live) setEvents(list); });
    return () => { live = false; };
  }, [wanted, api]);
  return events;
}

const fromForm = (form: Form, draft: EventDraft): CalendarEvent => ({ id: '', calendarId: form.calendarId, title: form.title, start: draft.start, end: draft.end, allDay: draft.allDay, location: null, link: null });
const placeText = (event: CalendarEvent) => event.workingLocation?.type === 'home' ? 'Home' : event.workingLocation?.label || (event.workingLocation?.type === 'office' ? 'Office' : 'Elsewhere');

/** The zone a new event's times are in; the owner's own unless changed. */
function ZonePicker({ zone, onChange }: { zone: string; onChange: (zone: string) => void }) {
  const [open, setOpen] = useState(false);
  const zones = useMemo(() => allZones(), []);
  if (!open) return (
    <button type="button" className="btd-zone-link" onClick={() => setOpen(true)}>
      <GlobeOutline className="size-3.5" />{zone === LOCAL_ZONE ? `${zoneCity(zone)} time (${zoneAbbreviation(zone)})` : `${zoneCity(zone)} time (${zoneAbbreviation(zone)}) · not yours`}
    </button>
  );
  return (
    <label className="grid gap-1 text-caption-sm-regular text-secondary">Times are in
      <Select aria-label="Time zone" value={zone} onChange={(e) => { onChange(e.target.value); setOpen(false); }} className="w-full" autoFocus onBlur={() => setOpen(false)}>
        {zones.map((z) => <option key={z} value={z}>{z.replace(/_/g, ' ')} ({zoneAbbreviation(z)})</option>)}
      </Select>
    </label>
  );
}

/** When the event is in the other zones the calendar shows. */
function ElsewhereTimes({ start, end, zones }: { start: string; end: string; zones: string[] }) {
  if (!zones.length) return null;
  const t = (instant: string, zone: string) => new Date(instant).toLocaleTimeString(LOCALE, { hour: 'numeric', minute: '2-digit', timeZone: zone });
  const d = (instant: string, zone: string) => new Date(instant).toLocaleDateString(LOCALE, { weekday: 'short', timeZone: zone });
  return (
    <ul className="btd-elsewhere mt-2">
      {zones.map((zone) => <li key={zone}><span>{zoneCity(zone)}</span><span>{d(start, zone)} {t(start, zone)} – {t(end, zone)} <span className="text-tertiary">{zoneAbbreviation(zone, new Date(start))}</span></span></li>)}
    </ul>
  );
}

const RESPONSE: Record<Attendee['response'], string> = { accepted: 'Going', declined: 'Not going', tentative: 'Maybe', needsAction: 'Invited' };
/** Guests: add by address, see who answered, take one off. */
function Guests({ editable, guests, organizer, notify, onNotify, onChange }: { editable: boolean; guests: Guest[]; organizer: string | null; notify: boolean; onNotify: (on: boolean) => void; onChange: (guests: Guest[]) => void }) {
  const [text, setText] = useState('');
  const [bad, setBad] = useState(false);
  const add = () => {
    const emails = text.split(/[\s,;]+/).map((e) => e.trim().toLowerCase()).filter(Boolean);
    if (!emails.length) return;
    if (emails.some((e) => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e))) { setBad(true); return; }
    onChange([...guests, ...emails.filter((e) => !guests.some((g) => g.email === e)).map((email) => ({ email }))]);
    setText(''); setBad(false);
  };
  const going = guests.filter((g) => g.response === 'accepted').length;
  return (
    <section aria-label="Guests" className="btd-aside-section">
      <h2 className="btd-aside-heading"><span>Guests</span>{guests.length > 0 && <span className="font-normal text-tertiary">{guests.length}{going ? ` · ${going} going` : ''}</span>}</h2>
      {editable && <div className="flex gap-2">
        <Input aria-label="Add guests by address" value={text} placeholder="Add guests by email" onChange={(e) => { setText(e.target.value); setBad(false); }} className="min-w-0 flex-1"
          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); add(); } }} onBlur={add} />
        <IconButton label="Add guest" onClick={add}><UserPlusOutline /></IconButton>
      </div>}
      {bad && <p role="alert" className="mt-1 text-caption-sm-regular text-danger-primary">That is not an email address.</p>}
      {guests.length > 0 && <ul className="btd-guests mt-2">
        {guests.map((g) => (
          <li key={g.email}>
            <span className="btd-guest-avatar" data-response={g.response ?? 'needsAction'} aria-hidden>{(g.name ?? g.email)[0]!.toUpperCase()}</span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-body-sm-regular text-primary">{g.name ?? g.email}{g.self ? ' (you)' : ''}</span>
              <span className="block truncate text-caption-sm-regular text-tertiary">{g.email === organizer || g.organizer ? 'Organiser · ' : ''}{g.optional ? 'Optional · ' : ''}{RESPONSE[g.response ?? 'needsAction']}</span>
            </span>
            {editable && !g.self && <IconButton label={`Remove ${g.email}`} onClick={() => onChange(guests.filter((x) => x.email !== g.email))}><CloseOutline /></IconButton>}
          </li>
        ))}
      </ul>}
      {editable && guests.some((g) => !g.self) && <label className="mt-2 flex items-center justify-between gap-2 text-caption-sm-regular text-secondary">Email the guests about it
        <GeistToggle checked={notify} label="Email the guests" onChange={onNotify} /></label>}
    </section>
  );
}

const DAY_FROM = 7, DAY_TO = 21;
/**
 * Find a Time: each person's busy times on the event's day beside the event itself, from Google's
 * free/busy, and a button that moves the event to the next span everyone is free, on a weekday
 * between 9:00 and 18:00 in the event's zone.
 */
function FindTime({ api, emails, start, end, zone, onPick }: { api: () => BtdClient; emails: string[]; start: string; end: string; zone: string; onPick: (start: Date, end: Date) => void }) {
  const day = zonedClock(start, zone).day;
  const from = zonedInstant(day, `${pad(DAY_FROM)}:00`, zone), to = zonedInstant(day, `${pad(DAY_TO)}:00`, zone);
  const key = emails.join(',');
  const [answer, setAnswer] = useState<{ key: string; people: { email: string; busy: Busy[]; unknown?: string }[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [looking, setLooking] = useState(false);
  useEffect(() => {
    let live = true;
    const timer = setTimeout(() => {
      api().freeBusy(from.toISOString(), to.toISOString(), emails).then((r) => { if (live) { setAnswer({ key: key + day, people: r.people }); setError(null); } },
        (e) => { if (live) setError(e instanceof Error ? e.message : String(e)); });
    }, 300);
    return () => { live = false; clearTimeout(timer); };
  }, [key, day, zone]);
  const span = to.getTime() - from.getTime();
  const pos = (instant: string | number) => Math.max(0, Math.min(100, ((typeof instant === 'number' ? instant : Date.parse(instant)) - from.getTime()) / span * 100));
  const length = Math.max(15, Math.round((Date.parse(end) - Date.parse(start)) / 60_000));
  const clash = answer?.people.filter((p) => p.busy.some((b) => Date.parse(b.start) < Date.parse(end) && Date.parse(b.end) > Date.parse(start))) ?? [];
  const next = async () => {
    setLooking(true); setError(null);
    try {
      const after = new Date(Math.max(Date.now(), Date.parse(start) + (clash.length ? 0 : 15 * 60_000)));
      const r = await api().freeBusy(after.toISOString(), new Date(after.getTime() + 14 * 86_400_000).toISOString(), emails);
      const slot = findFreeSlot(r.people.flatMap((p) => p.busy), after, length, zone);
      if (slot) onPick(slot.start, slot.end); else setError('No free time for everyone in the next two weeks.');
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setLooking(false); }
  };
  const hoursShown = Array.from({ length: (DAY_TO - DAY_FROM) / 2 + 1 }, (_, i) => DAY_FROM + i * 2);
  return (
    <section aria-label="Find a time" className="btd-aside-section">
      <h2 className="btd-aside-heading"><span>Find a time</span>
        <span className={`font-normal ${clash.length ? 'text-danger-primary' : 'text-tertiary'}`}>{!answer ? '' : clash.length ? `${clash.length} busy` : 'Everyone is free'}</span></h2>
      <div className="btd-findtime" role="img" aria-label={answer ? `${clash.length ? `${clash.map((p) => p.email).join(', ')} busy then` : 'Everyone is free then'}` : 'Loading free and busy times'}>
        <div className="btd-findtime-scale">{hoursShown.map((h) => <span key={h} style={{ left: `${(h - DAY_FROM) / (DAY_TO - DAY_FROM) * 100}%` }}>{new Date(2026, 0, 1, h).toLocaleTimeString(LOCALE, { hour: 'numeric' })}</span>)}</div>
        {emails.map((email) => {
          const person = answer?.people.find((p) => p.email === email);
          return (
            <div key={email} className="btd-findtime-row">
              <span className="btd-findtime-name" title={person?.unknown ?? email}>{email.split('@')[0]}</span>
              <span className="btd-findtime-track" data-unknown={person?.unknown ? '' : undefined}>
                {person?.busy.map((b) => <span key={b.start} className="btd-findtime-busy" style={{ left: `${pos(b.start)}%`, width: `${pos(b.end) - pos(b.start)}%` }} />)}
                <span className="btd-findtime-event" style={{ left: `${pos(start)}%`, width: `${Math.max(0.8, pos(end) - pos(start))}%` }} />
              </span>
            </div>
          );
        })}
      </div>
      {!answer && !error && <p className="mt-1 text-caption-sm-regular text-tertiary"><LoadingDots>Asking Google who is free</LoadingDots></p>}
      {answer?.people.some((p) => p.unknown) && <p className="mt-1 text-caption-sm-regular text-tertiary">Google does not share some of these calendars.</p>}
      {error && <p role="alert" className="mt-1 text-caption-sm-regular text-danger-primary">{error}</p>}
      <Button tone="secondary" className="mt-2" busy={looking} onClick={() => void next()}>{clash.length ? 'Find a time everyone is free' : 'Next free time'}</Button>
    </section>
  );
}

/** Rooms: the Workspace's rooms, free or busy at the event's time; picking one invites it. */
function Rooms({ api, editable, canRooms, rooms, start, end, onChange }: { api: () => BtdClient; editable: boolean; canRooms: boolean; rooms: Guest[]; start: string | null; end: string | null; onChange: (rooms: Guest[]) => void }) {
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<{ available: boolean; reason: string | null; rooms: Room[] } | null>(null);
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState<Map<string, boolean>>(new Map());
  useEffect(() => { if (open && !list) api().calendarRooms().then(setList, (e) => setList({ available: false, reason: e instanceof Error ? e.message : String(e), rooms: [] })); }, [open]);
  const shown = (list?.rooms ?? []).filter((r) => !rooms.some((x) => x.email === r.email) && `${r.name} ${r.building ?? ''} ${r.features.join(' ')}`.toLowerCase().includes(query.toLowerCase())).slice(0, 50);
  const shownKey = shown.map((r) => r.email).join(',');
  useEffect(() => {
    if (!open || !start || !end || !shown.length) return;
    let live = true;
    api().freeBusy(start, end, shown.map((r) => r.email)).then((r) => { if (live) setBusy(new Map(r.people.map((p) => [p.email, p.busy.length > 0]))); }, () => {});
    return () => { live = false; };
  }, [open, start, end, shownKey]);
  const names = new Map((list?.rooms ?? []).map((r) => [r.email, r.name]));
  if (!editable && !rooms.length) return null;
  return (
    <section aria-label="Rooms" className="btd-aside-section">
      <h2 className="btd-aside-heading"><span>Rooms</span>
        {editable && !open && <button type="button" className="btd-aside-link font-normal" onClick={() => setOpen(true)}>Find a room</button>}</h2>
      {rooms.length > 0 && <ul className="btd-guests">
        {rooms.map((r) => <li key={r.email}>
          <span className="btd-guest-avatar" data-response={r.response ?? 'needsAction'} aria-hidden><BuildingOutline className="size-3.5" /></span>
          <span className="min-w-0 flex-1"><span className="block truncate text-body-sm-regular text-primary">{r.name ?? names.get(r.email) ?? r.email}</span>
            <span className="block text-caption-sm-regular text-tertiary">{r.response === 'accepted' ? 'Booked' : r.response === 'declined' ? 'Declined, busy' : 'Asked'}</span></span>
          {editable && <IconButton label={`Remove ${r.name ?? r.email}`} onClick={() => onChange(rooms.filter((x) => x.email !== r.email))}><CloseOutline /></IconButton>}
        </li>)}
      </ul>}
      {open && editable && (!list ? <p className="text-caption-sm-regular text-tertiary"><LoadingDots>Loading rooms</LoadingDots></p>
        : !list.available ? <p className="btd-aside-quiet">{list.reason ?? 'No rooms.'}{!canRooms && <> <a href="?settings=calendar#settings" className="btd-aside-link">Settings › Calendar</a></>}</p>
        : <div className="mt-2 grid gap-2">
          <Input aria-label="Search rooms" value={query} placeholder="Search rooms, buildings, features" onChange={(e) => setQuery(e.target.value)} autoFocus />
          <ul className="btd-room-list">
            {shown.map((r) => { const taken = busy.get(r.email); return (
              <li key={r.email}><button type="button" onClick={() => onChange([...rooms, { email: r.email, name: r.name, resource: true }])} disabled={taken === true}>
                <span className="min-w-0 flex-1 truncate text-left">{r.name}</span>
                <span className="text-caption-sm-regular text-tertiary">{r.capacity ? `${r.capacity} seats` : ''}</span>
                <span className={`btd-room-state ${taken ? 'text-danger-primary' : taken === false ? 'text-success-primary' : 'text-tertiary'}`}>{taken ? 'Busy' : taken === false ? 'Free' : ''}</span>
              </button></li>); })}
            {!shown.length && <li className="text-caption-sm-regular text-tertiary">No rooms match.</li>}
          </ul>
        </div>)}
    </section>
  );
}

const LOCALE = typeof navigator === 'undefined' ? 'en-US' : navigator.language;
function whenText(event: CalendarEvent) {
  const fmt = (day: string, o: Intl.DateTimeFormatOptions) => new Date(day + 'T12:00:00').toLocaleDateString(LOCALE, o);
  if (event.allDay) return addDays(event.start, 1) === event.end ? fmt(event.start, { weekday: 'long', month: 'long', day: 'numeric' })
    : `${fmt(event.start, { month: 'short', day: 'numeric' })} – ${fmt(addDays(event.end, -1), { month: 'short', day: 'numeric' })}`;
  const t = (i: string) => new Date(i).toLocaleTimeString(LOCALE, { hour: 'numeric', minute: '2-digit' });
  return `${new Date(event.start).toLocaleDateString(LOCALE, { weekday: 'long', month: 'long', day: 'numeric' })}, ${t(event.start)} – ${t(event.end)}`;
}
