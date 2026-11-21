/**
 * What the Mac's menu bar shows beside btd's icon: the project timer, counting, and the next
 * meeting as it comes close (shell/src-tauri/src/status.rs). The main window hands the shell
 * the timer's start and the next day's events in one `btd-shell://status` link whenever they
 * change; the shell counts the seconds and picks the meeting itself, so the title stays right
 * while the page sleeps. Shells that cannot show it do not say `menuBar`, and get nothing.
 */
import { useEffect, useRef, useSyncExternalStore } from 'react';
import type { TimerSession } from '../api';
import { shellLink } from '../notifications';
import type { CalendarEvent } from './calendar/model';
import type { TimerStore } from './timer/store';

export type MenuBarStatus = {
  /** Running: counting from `since` (local milliseconds). Paused: `seconds` worked. */
  timer: { running: boolean; since: number; seconds: number; label: string } | null;
  meetings: { title: string; start: number; end: number }[];
};

const DAY = 86_400_000;

/** The timer's part. `skew` is the server's clock less the local one, as TimerStore keeps it. */
export function timerStatus(active: TimerSession | null, label: string, skew: number): MenuBarStatus['timer'] {
  if (!active || active.status === 'stopped') return null;
  const closed = active.segments.reduce((sum, s) => sum + (s.end ? Math.max(0, Date.parse(s.end) - Date.parse(s.start)) : 0), 0);
  const open = active.status === 'running' ? active.segments.find((s) => !s.end) : undefined;
  return open
    ? { running: true, since: Date.parse(open.start) - skew - closed, seconds: 0, label }
    : { running: false, since: 0, seconds: Math.round(closed / 1000), label };
}

/** Timed events of the next day that the owner has not declined, soonest first. */
export function meetingStatus(events: CalendarEvent[], now: number): MenuBarStatus['meetings'] {
  const seen = new Set<string>();
  return events
    .filter((e) => !e.allDay && e.kind !== 'workingLocation' && Date.parse(e.end) > now && Date.parse(e.start) < now + DAY
      && !(e.attendees ?? []).some((a) => a.self && a.response === 'declined'))
    .filter((e) => { const k = `${e.calendarId}/${e.id}`; if (seen.has(k)) return false; seen.add(k); return true; })
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start))
    .slice(0, 12)
    .map((e) => ({ title: e.title || 'Busy', start: Date.parse(e.start), end: Date.parse(e.end) }));
}

export const showsMenuBar = () => typeof window !== 'undefined' && !!window.btdShell?.menuBar;

/**
 * From the main window: hands the shell a new status whenever it changes. Rendered as its own
 * component, so a timer heartbeat redraws nothing else.
 */
export function MenuBarStatusReporter({ timer, events }: { timer: TimerStore; events: CalendarEvent[] | null }) {
  const view = useSyncExternalStore(timer.subscribe, timer.snapshot);
  const last = useRef('');
  const active = view.state?.active ?? null;
  // Sessions name their project by identifier (BTD).
  const status: MenuBarStatus = { timer: timerStatus(active, active?.project ?? '', view.skew), meetings: meetingStatus(events ?? [], Date.now()) };
  // A second of drift in the server's clock is not a change.
  const key = JSON.stringify({ ...status, timer: status.timer && { ...status.timer, since: Math.round(status.timer.since / 2000) } });
  useEffect(() => {
    if (!showsMenuBar() || key === last.current) return;
    last.current = key;
    shellLink(`btd-shell://status?value=${encodeURIComponent(JSON.stringify(status))}`, 'btd-shell://status?');
  });
  return null;
}
