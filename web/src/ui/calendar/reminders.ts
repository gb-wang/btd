/**
 * Reminders the system holds for btd: one a set number of minutes before each timed event
 * (Settings › Calendar › Reminders, 15 by default), and one for each open work item close to its
 * due date (Settings › General › Notifications, 9:00 on the due day by default). The page works
 * out the next week's reminders and hands them all to the shell in one schedule, which replaces
 * the last (web/src/notifications.ts), so they arrive while the page sleeps. They are worked out
 * again every quarter hour, when the page comes back, when a setting changes and when the work
 * items change.
 */
import { useEffect, useRef, useState } from 'react';
import { isClosedGroup, type WorkItemFeed } from '@btd/shared/work-items';
import type { BtdClient, NotificationSettings } from '../../api';
import { scheduleReminders, setRakazoNotifications, type Reminder } from '../../notifications';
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

export function dueText(days: number): string {
  return days === 0 ? 'Due today' : days === 1 ? 'Due tomorrow' : `Due in ${days} days`;
}

/**
 * The due reminders still ahead of `now`, soonest first: for each open work item with a due
 * date, one at `due.hour` on each of `due.days` days before it. Done, cancelled and archived
 * items get none.
 */
export function dueRemindersFor(feed: WorkItemFeed, due: NotificationSettings['due'], now: number): Reminder[] {
  if (!due) return [];
  const closed = new Set(feed.states.filter((s) => isClosedGroup(s.group)).map((s) => s.id));
  const out: Reminder[] = [];
  for (const item of feed.items) {
    if (!item.target_date || item.archived_at || item.completed_at || closed.has(item.state_id)) continue;
    const [y, m, d] = item.target_date.split('-').map(Number);
    if (!y || !m || !d) continue;
    for (const days of due.days) {
      const at = new Date(y, m - 1, d - days, due.hour).getTime();
      if (at <= now) continue;
      out.push({ id: `due:${item.id}:${item.target_date}:${days}`, title: item.name || item.key, at, hash: `#items/${item.id}`,
        body: `${dueText(days)} · ${item.key}` });
    }
  }
  return out.sort((a, b) => a.at - b.at);
}

/** Every reminder the system should hold, soonest first, within its limit. */
export function allReminders(...lists: Reminder[][]): Reminder[] {
  return lists.flat().sort((a, b) => a.at - b.at).slice(0, LIMIT);
}

type Events = { events: CalendarEvent[]; minutes: number | null };

/**
 * Keeps the system's reminders in step with the calendar and the work items while btd is
 * signed in. Nothing is handed over until the events, the settings and the items are all known,
 * so an offline start keeps what the system already holds.
 */
export function useReminders(api: () => BtdClient, enabled: boolean, feed: WorkItemFeed | null) {
  const [events, setEvents] = useState<Events | null>(null);
  const [settings, setSettings] = useState<NotificationSettings | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    let running = false;
    const run = async (): Promise<void> => {
      if (running) return;
      running = true;
      const today = localDay();
      // Each source keeps its last answer when it fails, so one being offline never drops the other's reminders.
      await Promise.all([
        api().calendarEvents(addDays(today, -1), addDays(today, 7))
          .then(({ events, reminderMinutes }) => { if (live) setEvents({ events, minutes: reminderMinutes === undefined ? 15 : reminderMinutes }); }).catch(() => {}),
        api().notificationSettings()
          .then((next) => { if (live) { setSettings(next); setRakazoNotifications(next.rakazo); } }).catch(() => {}),
      ]);
      running = false;
    };
    void run();
    const every = setInterval(() => void run(), 15 * 60_000);
    const back = () => { if (document.visibilityState === 'visible') void run(); };
    document.addEventListener('visibilitychange', back);
    // Settings say when a choice changes here; another device's change arrives within the quarter hour.
    addEventListener('btd:reminders-changed', run);
    return () => { live = false; clearInterval(every); removeEventListener('btd:reminders-changed', run); document.removeEventListener('visibilitychange', back); };
  }, [api, enabled]);

  // Every edit to a work item gives a new feed; hand over a schedule only when it differs.
  const last = useRef('');
  useEffect(() => {
    if (!enabled || !events || !settings || !feed) return;
    const wait = setTimeout(() => {
      const now = Date.now();
      const reminders = allReminders(remindersFor(events.events, events.minutes, now), dueRemindersFor(feed, settings.due, now));
      const key = JSON.stringify(reminders);
      if (key === last.current) return;
      last.current = key;
      scheduleReminders(reminders);
    }, 300);
    return () => clearTimeout(wait);
  }, [enabled, events, settings, feed]);
}
