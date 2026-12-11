/**
 * Settings › Calendar, below Google Calendar: the place sunrise and sunset are worked out for
 * (the device's own, kept in this browser; calendar/sun.ts), and .ics files (calendar/ics.ts):
 * the events btd keeps, out to another calendar app, and a file's events in to a Google calendar.
 */
import { useState } from 'react';
import type { GoogleStatus } from '../../api';
import type { Store } from '../../store';
import { Select } from '../../ui/primitives';
import { parseIcs, toIcs, type ImportedEvent } from '../../ui/calendar/ics';
import { addDays } from '../../ui/calendar/model';
import { setPlace, usePlace } from '../../ui/calendar/sun';
import { localDay } from '../../ui/items/model';
import { Button, Group, Note, Row, message } from './parts';

export function SunPlace() {
  const place = usePlace();
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const locate = () => {
    if (!navigator.geolocation) { setError('This browser cannot tell where it is.'); return; }
    setAsking(true); setError(null);
    navigator.geolocation.getCurrentPosition((p) => { setAsking(false); setPlace({ lat: p.coords.latitude, lon: p.coords.longitude }); },
      (e) => { setAsking(false); setError(e.code === e.PERMISSION_DENIED ? 'Location was not allowed. Allow it for btd in the browser or System Settings, then try again.' : 'Could not find where this device is.'); },
      { maximumAge: 86_400_000, timeout: 15_000 });
  };
  return (
    <Group title="Sunrise and sunset">
      <Row label={place ? 'Worked out for this device' : 'Not set'}
        help={place ? `Near ${place.lat.toFixed(2)}, ${place.lon.toFixed(2)}, kept in this browser only. Night is shaded on the hours, and the selected day says when the sun rises and sets.`
          : "Allow this device's location once to shade night on the hours and show sunrise and sunset. It stays in this browser; btd's server never sees it."}>
        <Button busy={asking} onClick={locate}>{place ? 'Update' : 'Use this location'}</Button>
        {place && <Button tone="quiet" onClick={() => setPlace(null)}>Forget</Button>}
      </Row>
      <Note text={error} tone="error" />
    </Group>
  );
}

const download = (name: string, text: string) => {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/calendar;charset=utf-8' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
};

export function CalendarFiles({ store, status }: { store: Store; status: GoogleStatus }) {
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [file, setFile] = useState<{ name: string; events: ImportedEvent[] } | null>(null);
  const writable = status.calendars.filter((c) => c.writable !== false);
  const [calendarId, setCalendarId] = useState(() => writable.find((c) => c.primary)?.id ?? writable[0]?.id ?? '');
  const [progress, setProgress] = useState<{ done: number; failed: number } | null>(null);

  const exportAll = async () => {
    setBusy(true); setError(null); setNote(null);
    try {
      const today = localDay();
      const { events } = await store.api.calendarEvents(addDays(today, -40), addDays(today, 100));
      download(`btd-calendar-${today}.ics`, toIcs(events));
      setNote(`${events.length} event${events.length === 1 ? '' : 's'} saved.`);
    } catch (e) { setError(message(e)); }
    finally { setBusy(false); }
  };
  const choose = async (input: HTMLInputElement) => {
    const picked = input.files?.[0];
    input.value = '';
    if (!picked) return;
    setError(null); setNote(null); setProgress(null);
    if (picked.size > 5_000_000) { setError('That file is over 5 MB.'); return; }
    const events = parseIcs(await picked.text());
    if (!events.length) { setError('No events in that file.'); return; }
    setFile({ name: picked.name, events });
  };
  const importAll = async () => {
    if (!file || !calendarId) return;
    setBusy(true); setError(null);
    let done = 0, failed = 0, last = '';
    // One at a time, so Google is not asked for hundreds at once.
    for (const e of file.events) {
      try { await store.api.createCalendarEvent({ calendarId, title: e.title, allDay: e.allDay, start: e.start, end: e.end, location: e.location, description: e.description, notify: false }); done++; }
      catch (err) { failed++; last = message(err); }
      setProgress({ done, failed });
    }
    setBusy(false); setFile(null);
    setNote(`${done} event${done === 1 ? '' : 's'} added to ${writable.find((c) => c.id === calendarId)?.name ?? 'the calendar'}.`);
    if (failed) setError(`${failed} could not be added: ${last}`);
  };
  const repeating = file?.events.filter((e) => e.recurring).length ?? 0;
  return (
    <Group title="Import and export">
      <Row label="Export" help="The events btd keeps, from about a month ago to three months ahead, on the calendars shown, as an .ics file for another calendar app.">
        <Button busy={busy && !file} onClick={() => void exportAll()}>Save .ics</Button>
      </Row>
      {status.canWrite && <Row label="Import" help={file ? `${file.events.length} event${file.events.length === 1 ? '' : 's'} in ${file.name}${repeating ? `; ${repeating} repeating, each added once, at its first time` : ''}. Guests are not invited.`
        : 'Add the events in an .ics file to one of your Google calendars.'}>
        {file ? <>
          <Select aria-label="Calendar to add them to" value={calendarId} onChange={(e) => setCalendarId(e.target.value)}>
            {writable.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
          <Button tone="quiet" disabled={busy} onClick={() => setFile(null)}>Cancel</Button>
          <Button tone="primary" busy={busy} onClick={() => void importAll()}>{busy && progress ? `${progress.done + progress.failed} of ${file.events.length}` : `Add ${file.events.length}`}</Button>
        </> : <label className="set-action set-action-secondary cursor-pointer">Choose a file…
          <input type="file" accept=".ics,text/calendar" className="sr-only" onChange={(e) => void choose(e.currentTarget)} /></label>}
      </Row>}
      <Note text={note} />
      <Note text={error} tone="error" />
    </Group>
  );
}
