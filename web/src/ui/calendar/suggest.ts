/**
 * Suggestions while a new event's title is typed: past events whose title starts with, or holds
 * every word of, what is typed. Picking one fills in its place, length, guests and calendar
 * (EventPanel.tsx). Titles that come up often and lately rank first.
 */
import type { CalendarEvent } from './model';

export type Suggestion = { title: string; location: string | null; minutes: number | null; guests: string[]; calendarId: string; times: number };

export function suggestions(history: CalendarEvent[], typed: string, now: number, limit = 5): Suggestion[] {
  const text = typed.trim().toLowerCase();
  if (text.length < 2) return [];
  const words = text.split(/\s+/);
  const byTitle = new Map<string, { latest: CalendarEvent; times: number; starts: boolean }>();
  for (const e of history) {
    if (e.kind || !e.title || e.title === '(No title)') continue;
    const title = e.title.toLowerCase();
    const starts = title.startsWith(text);
    if (!starts && !words.every((w) => title.includes(w))) continue;
    // The exact title already typed needs no suggestion.
    if (title === text) continue;
    const known = byTitle.get(title);
    if (!known) byTitle.set(title, { latest: e, times: 1, starts });
    else { known.times++; if (Date.parse(e.start) > Date.parse(known.latest.start) && Date.parse(e.start) <= now) known.latest = e; }
  }
  const age = (e: CalendarEvent) => Math.max(0, now - Date.parse(e.start)) / 86_400_000;
  return [...byTitle.values()]
    .sort((a, b) => Number(b.starts) - Number(a.starts) || (b.times - a.times) || age(a.latest) - age(b.latest))
    .slice(0, limit)
    .map(({ latest: e, times }) => ({ title: e.title, location: e.location, calendarId: e.calendarId, times,
      minutes: e.allDay ? null : Math.round((Date.parse(e.end) - Date.parse(e.start)) / 60_000),
      guests: (e.attendees ?? []).filter((a) => !a.self && !a.resource).map((a) => a.email) }));
}
