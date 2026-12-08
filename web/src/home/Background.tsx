/**
 * What the old App does off screen for the Mac shell's main window, which loads `/`: event and due
 * reminders, booking request notifications and the timer and next meeting beside btd's icon in the menu
 * bar. The new shell keeps them running so moving the old UI to /raw loses none of them. It also tells the
 * home today's next event.
 */
import { useEffect, useSyncExternalStore } from 'react';
import type { BtdClient } from '../api';
import type { ItemsStore } from '../ui/items/store';
import type { TimerStore } from '../ui/timer/store';
import type { CalendarEvent } from '../ui/calendar/model';
import { useReminders } from '../ui/calendar/reminders';
import { useBookingRequests } from '../ui/calendar/bookingRequests';
import { MenuBarStatusReporter } from '../ui/menubar-status';

/** "Standup at 10:00, in 20 min" for the next timed event later today, or null. */
export function nextEvent(events: CalendarEvent[] | null, now = new Date()): string | null {
  const end = new Date(now); end.setHours(23, 59, 59, 999);
  const e = (events ?? []).filter((x) => !x.allDay && +new Date(x.start) > +now && +new Date(x.start) <= +end).sort((a, b) => +new Date(a.start) - +new Date(b.start))[0];
  if (!e) return null;
  const at = new Date(e.start), min = Math.round((+at - +now) / 60000);
  return `${e.title} at ${at.toTimeString().slice(0, 5)}, in ${min < 60 ? `${min} min` : `${Math.floor(min / 60)}h ${min % 60}m`}`;
}

export function Background({ api, token, items, timer, onEvents }: { api: () => BtdClient; token: string; items: ItemsStore; timer: TimerStore; onEvents: (events: CalendarEvent[] | null) => void }) {
  const feed = useSyncExternalStore(items.subscribe, items.snapshot).feed;
  useEffect(() => {
    void items.refresh(); void timer.refresh();
    const stop = new AbortController();
    void items.follow(stop.signal);
    const poll = setInterval(() => { if (document.visibilityState !== 'hidden') void timer.refresh(); }, 30_000);
    return () => { stop.abort(); clearInterval(poll); };
  }, [token, items, timer]);
  const events = useReminders(api, true, feed);
  useEffect(() => onEvents(events), [events, onEvents]);
  useBookingRequests(api, true, true);
  return <MenuBarStatusReporter timer={timer} events={events} />;
}
