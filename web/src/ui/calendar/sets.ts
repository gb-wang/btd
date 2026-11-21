/**
 * Calendar sets: calendars hidden from view, and named groups of calendars shown in one click
 * (the calendar header's Calendars menu). Only what the calendar shows changes; Google keeps
 * syncing every calendar on in Settings, and booking links still see them all. Kept in the browser.
 */
import { useSyncExternalStore } from 'react';

export type CalendarSet = { name: string; calendars: string[] };
type Saved = { hidden: string[]; sets: CalendarSet[] };
const KEY = 'btd.calendar.sets';
const MAX_SETS = 12;

let saved: Saved = read();
const listeners = new Set<() => void>();
function read(): Saved {
  try { const v = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Saved | null; if (v && Array.isArray(v.hidden) && Array.isArray(v.sets)) return v; } catch { /* Fresh. */ }
  return { hidden: [], sets: [] };
}
function write(next: Saved) {
  saved = next;
  try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* Kept for this visit. */ }
  for (const l of listeners) l();
}
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
export const useCalendarSets = () => useSyncExternalStore(subscribe, () => saved);

export const calendarSets = {
  toggle(id: string) { write({ ...saved, hidden: saved.hidden.includes(id) ? saved.hidden.filter((h) => h !== id) : [...saved.hidden, id] }); },
  showAll() { write({ ...saved, hidden: [] }); },
  /** Shows the set's calendars and hides the rest of `all`. */
  apply(set: CalendarSet, all: string[]) { write({ ...saved, hidden: all.filter((id) => !set.calendars.includes(id)) }); },
  /** The calendars shown now, saved under `name` (replacing a set of that name). */
  save(name: string, all: string[]) {
    const trimmed = name.trim().slice(0, 40);
    if (!trimmed) return;
    const set = { name: trimmed, calendars: all.filter((id) => !saved.hidden.includes(id)) };
    write({ ...saved, sets: [...saved.sets.filter((s) => s.name !== trimmed), set].slice(-MAX_SETS) });
  },
  remove(name: string) { write({ ...saved, sets: saved.sets.filter((s) => s.name !== name) }); },
};

/** The set that matches what is shown, if one does. */
export function activeSet(state: Saved, all: string[]): CalendarSet | null {
  const shown = all.filter((id) => !state.hidden.includes(id)).sort().join('\n');
  return state.sets.find((s) => s.calendars.filter((id) => all.includes(id)).sort().join('\n') === shown) ?? null;
}

/** Google's holiday and birthday calendars, which show as quiet text rather than a band. */
export const isQuietCalendar = (calendarId: string) => /#(holiday|contacts)@group\.v\.calendar\.google\.com$/.test(calendarId) || calendarId.includes('#holiday@');
