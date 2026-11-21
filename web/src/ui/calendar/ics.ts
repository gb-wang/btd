/**
 * .ics files (RFC 5545): the events btd keeps, written out for another calendar app, and events
 * read from a file to add to a Google calendar (Settings › Calendar › Import and export). Reading
 * keeps the title, times, place and notes; a repeating event comes in once, at its first time.
 */
import type { CalendarEvent } from './model';
import { addDays, zonedInstant } from './model';

const escape = (text: string) => text.replace(/\\/g, '\\\\').replace(/;/g, '\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
const unescape = (text: string) => text.replace(/\\([nN])/g, '\n').replace(/\\([\;,])/g, '$1');
const stamp = (iso: string) => new Date(iso).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
const date = (day: string) => day.replace(/-/g, '');
/** Lines of at most 75 characters, the rest on lines that start with a space. */
const fold = (line: string) => line.length <= 75 ? line : line.slice(0, 75) + (line.slice(75).match(/.{1,74}/g) ?? []).map((part) => '\r\n ' + part).join('');

export function toIcs(events: CalendarEvent[], now = new Date()): string {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//btd//Calendar//EN', 'CALSCALE:GREGORIAN'];
  for (const e of events) {
    lines.push('BEGIN:VEVENT', `UID:${escape(`${e.id}@${e.calendarId}`)}`, `DTSTAMP:${stamp(now.toISOString())}`,
      e.allDay ? `DTSTART;VALUE=DATE:${date(e.start)}` : `DTSTART:${stamp(e.start)}`,
      e.allDay ? `DTEND;VALUE=DATE:${date(e.end)}` : `DTEND:${stamp(e.end)}`,
      `SUMMARY:${escape(e.title)}`);
    if (e.location) lines.push(`LOCATION:${escape(e.location)}`);
    if (e.description) lines.push(`DESCRIPTION:${escape(e.description)}`);
    if (e.meeting) lines.push(`URL:${escape(e.meeting)}`);
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}

export type ImportedEvent = { title: string; allDay: boolean; start: string; end: string; location: string | null; description: string | null; recurring: boolean };

type Property = { name: string; params: Record<string, string>; value: string };
function property(line: string): Property | null {
  // The value starts at the first colon outside quotes.
  let quoted = false, at = -1;
  for (let i = 0; i < line.length; i++) { const c = line[i]; if (c === '"') quoted = !quoted; else if (c === ':' && !quoted) { at = i; break; } }
  if (at < 0) return null;
  const [name, ...params] = line.slice(0, at).split(';');
  return { name: name!.toUpperCase(), value: line.slice(at + 1),
    params: Object.fromEntries(params.map((p) => { const [k, v = ''] = p.split('='); return [k!.toUpperCase(), v.replace(/^"|"$/g, '')]; })) };
}
/** A DTSTART or DTEND: a day for all day, else an ISO instant (UTC, in its TZID, or the device's time when floating). */
function when(p: Property, localZone: string): { allDay: boolean; value: string } | null {
  const m = p.value.trim().match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/);
  if (!m) return null;
  const day = `${m[1]}-${m[2]}-${m[3]}`;
  if (p.params.VALUE === 'DATE' || !m[4]) return { allDay: true, value: day };
  if (m[7]) return { allDay: false, value: new Date(Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]!, +(m[6] ?? 0))).toISOString() };
  let zone = p.params.TZID || localZone;
  try { new Intl.DateTimeFormat('en-US', { timeZone: zone }); } catch { zone = localZone; }
  return { allDay: false, value: zonedInstant(day, `${m[4]}:${m[5]}`, zone).toISOString() };
}
/** PT1H30M, P1D, P1W: milliseconds. */
function duration(text: string): number | null {
  const m = text.trim().match(/^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/);
  if (!m) return null;
  const ms = (((+(m[2] ?? 0) * 7 + +(m[3] ?? 0)) * 24 + +(m[4] ?? 0)) * 60 + +(m[5] ?? 0)) * 60_000 + +(m[6] ?? 0) * 1000;
  return m[1] === '-' ? -ms : ms;
}

/** The events in a file, up to `limit`; cancelled ones and ones without a start are left out. */
export function parseIcs(text: string, localZone = Intl.DateTimeFormat().resolvedOptions().timeZone, limit = 2000): ImportedEvent[] {
  const lines = text.replace(/\r\n[ \t]/g, '').replace(/\n[ \t]/g, '').split(/\r?\n/);
  const out: ImportedEvent[] = [];
  let current: Property[] | null = null, depth = 0;
  for (const raw of lines) {
    const line = raw.trimEnd();
    if (/^BEGIN:VEVENT$/i.test(line)) { current = []; depth = 0; continue; }
    if (!current) continue;
    if (/^BEGIN:/i.test(line)) { depth++; continue; }
    if (/^END:/i.test(line) && depth > 0) { depth--; continue; }
    if (depth > 0) continue;
    if (/^END:VEVENT$/i.test(line)) {
      const get = (name: string) => current!.find((p) => p.name === name);
      const start = get('DTSTART') && when(get('DTSTART')!, localZone);
      const status = get('STATUS')?.value.toUpperCase();
      if (!start || status === 'CANCELLED') { current = null; continue; }
      const endProp = get('DTEND') ?? get('DUE');
      let end = endProp ? when(endProp, localZone) : null;
      if (!end || end.allDay !== start.allDay) {
        const span = get('DURATION') ? duration(get('DURATION')!.value) : null;
        end = start.allDay ? { allDay: true, value: addDays(start.value, Math.max(1, Math.round((span ?? 86_400_000) / 86_400_000))) }
          : { allDay: false, value: new Date(Date.parse(start.value) + (span ?? 3600_000)).toISOString() };
      }
      if (Date.parse(end.value) <= Date.parse(start.value)) end = start.allDay ? { allDay: true, value: addDays(start.value, 1) } : { allDay: false, value: new Date(Date.parse(start.value) + 3600_000).toISOString() };
      const textOf = (name: string) => { const v = get(name)?.value; return v ? unescape(v).trim() || null : null; };
      out.push({ title: (textOf('SUMMARY') ?? 'Untitled').slice(0, 500), allDay: start.allDay, start: start.value, end: end.value,
        location: textOf('LOCATION')?.slice(0, 500) ?? null, description: textOf('DESCRIPTION')?.slice(0, 8000) ?? null, recurring: !!get('RRULE') });
      current = null;
      if (out.length >= limit) break;
      continue;
    }
    const p = property(line);
    if (p) current.push(p);
  }
  return out;
}
