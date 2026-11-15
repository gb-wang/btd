/**
 * Event reminders: a notification a set number of minutes before each timed event (Settings ›
 * Calendar › Reminders, 15 by default). The page works out the next week's reminders and hands
 * them all to the shell, which schedules them with the system (web/src/notifications.ts), so they
 * arrive while the page sleeps. They are worked out again every quarter hour, when the page comes
 * back, and when the setting changes.
 */
import { useEffect } from 'react';
import type { BtdClient } from '../../api';
import { scheduleReminders, type Reminder } from '../../notifications';
import { localDay } from '../items/model';
import { addDays, type CalendarEvent } from './model';

/** The system keeps at most 64 pending notifications on iOS. */
const LIMIT = 60;

export function reminderText(minutes: number): string {
  if (minutes === 0) return 'Starting now';
  if (minutes < 60) return `In ${minutes} min`;
  const hours = minutes / 60;
  return Number.isInteger(hours) ? `In ${hours} hour${hours === 1 ? '' : 's'}` : `In ${minutes} min`;
}

/** The reminders still ahead of `now`, soonest first. All-day events get none. */
export function remindersFor(events: CalendarEvent[], minutes: number | null, now: number): Reminder[] {
  if (minutes === null) return [];
  const out: Reminder[] = [];
  for (const event of events) {
    if (event.allDay) continue;
    const start = Date.parse(event.start);
    if (Number.isNaN(start)) continue;
    const at = start - minutes * 60_000;
    if (at <= now) continue;
    const time = new Date(start).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
    out.push({ id: `event:${event.calendarId}:${event.id}:${start}`, title: event.title || 'Event', at, hash: '#calendar',
      body: [`${reminderText(minutes)} · ${time}`, event.location].filter(Boolean).join('\n') });
  }
  return out.sort((a, b) => a.at - b.at).slice(0, LIMIT);
}

/** Keeps the system's reminders in step with the calendar while btd is signed in. */
export function useEventReminders(api: () => BtdClient, enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    let running = false;
    const run = async (): Promise<void> => {
      if (running) return;
      running = true;
      try {
        const today = localDay();
        const { events, reminderMinutes } = await api().calendarEvents(addDays(today, -1), addDays(today, 7));
        if (live) scheduleReminders(remindersFor(events, reminderMinutes === undefined ? 15 : reminderMinutes, Date.now()));
      } catch { /* Offline: keep what the system already holds. */ }
      finally { running = false; }
    };
    void run();
    const every = setInterval(() => void run(), 15 * 60_000);
    const back = () => { if (document.visibilityState === 'visible') void run(); };
    document.addEventListener('visibilitychange', back);
    // Settings › Calendar says when the lead time changes here; another device's change arrives within the quarter hour.
    addEventListener('btd:reminders-changed', run);
    return () => { live = false; clearInterval(every); removeEventListener('btd:reminders-changed', run); document.removeEventListener('visibilitychange', back); };
  }, [api, enabled]);
}
