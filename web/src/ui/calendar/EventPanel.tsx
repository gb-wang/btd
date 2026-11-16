/**
 * The calendar's event panel: a Google Calendar event in full, in the right column, drawn as the
 * dashboard's day column is (sections under small headings, divided by rules), so the two read
 * as one product (docs/CALENDAR.md, Editing). Clicking an event opens it here; hovering still
 * shows the short card under it. When Google lets btd write, the event edits in place, with Save
 * and Cancel, and a new event starts here too. A repeating event changes this occurrence only;
 * deleting one asks whether the later occurrences, or the whole series, go too.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { CloseOutline, LinkOutline, VideoOutline } from '@makeplane/propel/icons';
import type { BtdClient, EventDraft, GoogleStatus } from '../../api';
import { localDay } from '../items/model';
import { Button, IconButton, Input, Select, Textarea } from '../primitives';
import { GeistToggle } from '../geist';
import { confirmAction } from '../banners';
import { addDays, hours, type CalendarEvent } from './model';

/**
 * An event, or a new one on `day`. A new one may carry its times, as a drag or double-click
 * on the grid gives them (minutes from midnight; `end` may be 24 * 60), or span all day to
 * `endDay`, the last day.
 */
export type PanelTarget = { event: CalendarEvent } | { day: string; start?: number; end?: number; allDay?: boolean; endDay?: string };
type DeleteScope = 'one' | 'following' | 'all';
type Calendars = GoogleStatus['calendars'];
type Form = { title: string; calendarId: string; allDay: boolean; startDay: string; startTime: string; endDay: string; endTime: string; location: string; description: string };

const pad = (n: number) => String(n).padStart(2, '0');
const clock = (date: Date) => `${pad(date.getHours())}:${pad(date.getMinutes())}`;
const at = (day: string, time: string) => new Date(`${day}T${time || '00:00'}`);

/** The form for an event, or for a new one on `day`: the next whole hour today, else 9:00, for an hour. */
export function formFor(target: PanelTarget, calendars: Calendars, now = new Date()): Form {
  if ('event' in target) {
    const e = target.event;
    if (e.allDay) return { title: e.title, calendarId: e.calendarId, allDay: true, startDay: e.start, startTime: '09:00', endDay: addDays(e.end, -1), endTime: '10:00',
      location: e.location ?? '', description: e.description ?? '' };
    const start = new Date(e.start), end = new Date(e.end);
    return { title: e.title, calendarId: e.calendarId, allDay: false, startDay: localDay(start), startTime: clock(start), endDay: localDay(end), endTime: clock(end),
      location: e.location ?? '', description: e.description ?? '' };
  }
  const home = calendars.find((c) => c.primary && c.writable !== false) ?? calendars.find((c) => c.writable !== false);
  const blank = { title: '', calendarId: home?.id ?? '', location: '', description: '' };
  if (target.allDay) return { ...blank, allDay: true, startDay: target.day, startTime: '09:00', endDay: target.endDay && target.endDay > target.day ? target.endDay : target.day, endTime: '10:00' };
  if (target.start !== undefined) {
    const start = at(target.day, '00:00'), from = new Date(start), to = new Date(start);
    from.setMinutes(target.start); to.setMinutes(target.end ?? target.start + 60);
    return { ...blank, allDay: false, startDay: localDay(from), startTime: clock(from), endDay: localDay(to), endTime: clock(to) };
  }
  const hour = target.day === localDay(now) ? Math.min(23, now.getHours() + 1) : 9;
  const start = at(target.day, `${pad(hour)}:00`), end = new Date(start.getTime() + 3600_000);
  return { title: '', calendarId: home?.id ?? '', allDay: false, startDay: target.day, startTime: clock(start), endDay: localDay(end), endTime: clock(end), location: '', description: '' };
}

/** What Google is sent: days for all day (the end is the day after the last), else ISO times. Null when the times do not make sense. */
export function draftOf(form: Form): EventDraft | null {
  const base = { calendarId: form.calendarId, title: form.title.trim(), location: form.location.trim() || null, description: form.description.trim() || null };
  if (form.allDay) {
    if (!form.startDay || !form.endDay || form.endDay < form.startDay) return null;
    return { ...base, allDay: true, start: form.startDay, end: addDays(form.endDay, 1) };
  }
  const start = at(form.startDay, form.startTime), end = at(form.endDay, form.endTime);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) return null;
  return { ...base, allDay: false, start: start.toISOString(), end: end.toISOString() };
}

/** Only what changed, so Google keeps the rest as it was (a description's formatting, for one). */
export function changes(before: EventDraft, after: EventDraft): Partial<EventDraft> {
  const patch: Partial<EventDraft> = {};
  if (after.title !== before.title) patch.title = after.title;
  if (after.calendarId !== before.calendarId) patch.calendarId = after.calendarId;
  if ((after.location ?? null) !== (before.location ?? null)) patch.location = after.location ?? null;
  if ((after.description ?? null) !== (before.description ?? null)) patch.description = after.description ?? null;
  if (after.allDay !== before.allDay || after.start !== before.start || after.end !== before.end) Object.assign(patch, { allDay: after.allDay, start: after.start, end: after.end });
  return patch;
}

type Props = { target: PanelTarget; calendars: Calendars; canWrite: boolean; api: () => BtdClient; color: (calendarId: string) => string;
  onClose: () => void; onChanged: (event: CalendarEvent | null) => void; onAddWorkItem?: (event: CalendarEvent) => void
  /** Closed and on its way out (usePresence). */
  leaving?: boolean };

export function EventPanel({ target, calendars, canWrite, api, color, onClose, onChanged, onAddWorkItem, leaving }: Props) {
  const existing = 'event' in target ? target.event : null;
  const initial = useMemo(() => formFor(target, calendars), [existing?.id, existing?.calendarId, 'day' in target ? JSON.stringify(target) : null, calendars.length]);
  const [form, setForm] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { setForm(initial); setError(null); }, [initial]);
  const title = useRef<HTMLInputElement>(null);
  useEffect(() => { if (!existing) title.current?.focus(); }, [existing]);

  const calendar = calendars.find((c) => c.id === form.calendarId);
  const writable = calendars.filter((c) => c.writable !== false);
  // An event edits when Google lets btd write and its calendar is not read-only.
  const editable = canWrite && (existing ? calendars.find((c) => c.id === existing.calendarId)?.writable !== false : writable.length > 0);
  const draft = draftOf(form), before = draftOf(initial);
  const patch = existing && draft && before ? changes(before, draft) : null;
  const dirty = existing ? !!patch && Object.keys(patch).length > 0 : true;
  const valid = !!draft && !!draft.title && !!draft.calendarId;
  const set = (next: Partial<Form>) => setForm((f) => ({ ...f, ...next }));
  // Moving the start keeps the length, as calendar apps do.
  const moveStart = (startDay: string, startTime: string) => setForm((f) => {
    if (f.allDay) { const span = Math.round((Date.parse(f.endDay) - Date.parse(f.startDay)) / 86_400_000); return { ...f, startDay, endDay: startDay ? addDays(startDay, Math.max(0, span)) : f.endDay }; }
    const length = at(f.endDay, f.endTime).getTime() - at(f.startDay, f.startTime).getTime();
    const end = new Date(at(startDay, startTime).getTime() + (length > 0 ? length : 3600_000));
    return Number.isNaN(end.getTime()) ? { ...f, startDay, startTime } : { ...f, startDay, startTime, endDay: localDay(end), endTime: clock(end) };
  });

  const save = async () => {
    if (!valid || busy || !dirty) return;
    setBusy(true); setError(null);
    try {
      const saved = existing ? await api().updateCalendarEvent(existing.calendarId, existing.id, patch!) : await api().createCalendarEvent(draft!);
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
    try { await api().deleteCalendarEvent(existing.calendarId, existing.id, scope ?? 'one'); setAsking(null); onChanged(null); onClose(); }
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
  const heading = existing ? (editable ? 'Event' : 'Event · read only') : 'New event';

  return (
    <aside aria-label={existing ? `Event: ${existing.title}` : 'New event'} className="btd-calendar-detail btd-dashboard-aside" data-leaving={leaving || undefined} onKeyDown={onKeyDown}>
      <section className="btd-aside-section">
        <h2 className="btd-aside-heading"><span>{heading}</span>
          <IconButton label="Close event" onClick={onClose} className="btd-calendar-detail-close"><CloseOutline /></IconButton></h2>
        <div className="flex items-start gap-2">
          <span className="btd-event-dot mt-2" style={{ background: shownColor }} />
          {editable
            ? <input ref={title} aria-label="Title" className="btd-calendar-detail-title" value={form.title} placeholder="Add a title" maxLength={500} onChange={(e) => set({ title: e.target.value })} />
            : <h3 className="btd-calendar-detail-title">{existing?.title}</h3>}
        </div>
        <p className="btd-aside-quiet mt-1 pl-4">{calendar?.name ?? 'Google Calendar'}{existing?.recurring ? ' · Repeats; changes apply to this one' : ''}</p>
      </section>

      <section aria-label="When" className="btd-aside-section">
        <h2 className="btd-aside-heading"><span>When</span>{span && <span className="font-normal text-tertiary">{span}</span>}</h2>
        {editable ? <div className="btd-calendar-detail-when">
          <label className="flex items-center justify-between gap-2 text-body-sm-regular text-secondary">All day
            <GeistToggle checked={form.allDay} label="All day" onChange={(allDay) => set({ allDay })} /></label>
          <div className="btd-calendar-detail-times">
            <span>Starts</span>
            <Input type="date" aria-label="Start date" value={form.startDay} onChange={(e) => moveStart(e.target.value, form.startTime)} />
            {!form.allDay && <Input type="time" aria-label="Start time" value={form.startTime} onChange={(e) => moveStart(form.startDay, e.target.value)} />}
            <span>Ends</span>
            <Input type="date" aria-label="End date" value={form.endDay} onChange={(e) => set({ endDay: e.target.value })} />
            {!form.allDay && <Input type="time" aria-label="End time" value={form.endTime} onChange={(e) => set({ endTime: e.target.value })} />}
          </div>
          {!draft && <p role="alert" className="text-caption-sm-regular text-danger-primary">The end must come after the start.</p>}
        </div> : existing && <p className="text-body-sm-regular text-primary">{whenText(existing)}</p>}
      </section>

      {editable && <section aria-label="Calendar" className="btd-aside-section">
        <h2 className="btd-aside-heading"><span>Calendar</span></h2>
        <Select aria-label="Calendar" value={form.calendarId} onChange={(e) => set({ calendarId: e.target.value })} className="w-full">
          {writable.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </Select>
      </section>}

      {(editable || existing?.location) && <section aria-label="Location" className="btd-aside-section">
        <h2 className="btd-aside-heading"><span>Location</span></h2>
        {editable ? <Input aria-label="Location" value={form.location} placeholder="Add a place" maxLength={500} onChange={(e) => set({ location: e.target.value })} className="w-full" />
          : <p className="text-body-sm-regular text-primary">{existing!.location}</p>}
      </section>}

      {(editable || existing?.description) && <section aria-label="Description" className="btd-aside-section">
        <h2 className="btd-aside-heading"><span>Description</span></h2>
        {editable ? <Textarea aria-label="Description" rows={5} value={form.description} placeholder="Add notes" maxLength={8000} onChange={(e) => set({ description: e.target.value })} className="w-full" />
          : <p className="btd-event-description text-body-sm-regular text-secondary">{existing!.description}</p>}
      </section>}

      {existing && (existing.meeting || existing.link || onAddWorkItem) && <section aria-label="Links" className="btd-aside-section">
        <div className="flex flex-wrap gap-2">
          {existing.meeting && <a href={existing.meeting} target="_blank" rel="noopener noreferrer" className="btd-button btd-button-secondary"><VideoOutline className="size-3.5" />Join meeting</a>}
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
          {(dirty || !existing) && <Button tone="primary" busy={busy} disabled={!valid} onClick={() => void save()} title="⌘Enter">{existing ? 'Save' : 'Create event'}</Button>}
        </div>}
      </div>}
    </aside>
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
