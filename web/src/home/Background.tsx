/**
 * What the old App does off screen for the Mac shell's main window, which loads `/`: event and due
 * reminders, booking request notifications and the timer and next meeting beside btd's icon in the menu
 * bar. The new shell keeps them running so moving the old UI to /raw loses none of them.
 */
import { useEffect, useMemo, useSyncExternalStore } from 'react';
import type { BtdClient } from '../api';
import { ItemsStore } from '../ui/items/store';
import { TimerStore } from '../ui/timer/store';
import { useReminders } from '../ui/calendar/reminders';
import { useBookingRequests } from '../ui/calendar/bookingRequests';
import { MenuBarStatusReporter } from '../ui/menubar-status';

export function Background({ api, token }: { api: () => BtdClient; token: string }) {
  const items = useMemo(() => new ItemsStore(api), [api]);
  const timer = useMemo(() => new TimerStore(api), [api]);
  const feed = useSyncExternalStore(items.subscribe, items.snapshot).feed;
  useEffect(() => {
    void items.refresh(); void timer.refresh();
    const stop = new AbortController();
    void items.follow(stop.signal);
    const poll = setInterval(() => { if (document.visibilityState !== 'hidden') void timer.refresh(); }, 30_000);
    return () => { stop.abort(); clearInterval(poll); };
  }, [token, items, timer]);
  const events = useReminders(api, true, feed);
  useBookingRequests(api, true, true);
  return <MenuBarStatusReporter timer={timer} events={events} />;
}
