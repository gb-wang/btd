/**
 * The Mac menu bar panel: the shell opens `?panel#menubar` in a small window under its
 * menu bar icon (shell/src-tauri, docs/adr/0004-stable-recorder.md). From the top: a search
 * over the coming weeks, the next event with Join and how long until it starts, the project
 * timer started in one tap, then the calendar's side column. The page has no bridge into
 * the shell; it asks the shell for things through btd-shell:// links, which the shell
 * intercepts and never loads.
 */
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import type { WorkItemFeed } from '@btd/shared/work-items';
import type { BtdClient } from '../api';
import type { ItemsStore } from './items/store';
import { lastProject, toggleTimer, type TimerStore } from './timer/store';
import { CalendarColumn, JoinButton, calendarColor } from './calendar/CalendarPage';
import { DaysStore } from './calendar/store';
import { addDays, joinable, MEETING_NAMES, type CalendarEvent } from './calendar/model';
import { localDay } from './items/model';
import { Timer } from './timer/Timer';
import { CalendarLayoutOutline, DashboardsOutline, MonitorOutline, PlayFilled, SettingsOutline, VideoOutline, WorkItemsOutline, TimeTrackingOutline } from '@makeplane/propel/icons';
import { Button, IconButton, SearchField } from './primitives';
import { useShortcut } from './shortcuts';

/** Whether this page is the shell's menu bar panel rather than a browser tab. */
export const IN_PANEL = typeof location !== 'undefined' && new URLSearchParams(location.search).has('panel');
// The shell's panel window is transparent, so the page draws its own rounded edge.
if (IN_PANEL) document.documentElement.classList.add('btd-in-panel');

/** Shows btd's main window at `hash`, or, outside the shell, simply goes there. */
export function openInMain(hash: string) {
  if (IN_PANEL) location.href = `btd-shell://open?hash=${encodeURIComponent(hash)}`;
  else location.hash = hash;
}

const ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;
const AHEAD = 14;
const clock = (instant: string) => new Date(instant).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
/** "in 12 min", "in 1 h 5 min", "now · 20 min left". */
export function untilText(event: Pick<CalendarEvent, 'start' | 'end'>, now: number) {
  const start = Date.parse(event.start), end = Date.parse(event.end);
  const span = (ms: number) => { const m = Math.max(1, Math.round(ms / 60_000)); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`; };
  if (start <= now) return `now · ${span(end - now)} left`;
  if (start - now < 18 * 3600_000) return `in ${span(start - now)}`;
  return new Date(start).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
}
/** The event on now or next: timed, not a working location, not declined, not over. Meetings with a link win a tie. */
export function upNext(events: CalendarEvent[], now: number): CalendarEvent | null {
  return events.filter((e) => !e.allDay && e.kind !== 'workingLocation' && Date.parse(e.end) > now && !(e.attendees ?? []).some((a) => a.self && a.response === 'declined'))
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start) || Number(!!b.meeting) - Number(!!a.meeting))[0] ?? null;
}

/** Events whose title, place, notes or guests hold every word of the query. */
export function matching(events: CalendarEvent[], query: string) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return events.filter((e) => {
    const text = [e.title, e.location, e.description, e.organizer, ...(e.attendees ?? []).flatMap((a) => [a.name, a.email])].filter(Boolean).join(' ').toLowerCase();
    return words.every((w) => text.includes(w));
  });
}

export function MenuBarPanel({ feed, items, api, timer }: { feed: WorkItemFeed | null; items: ItemsStore; api: () => BtdClient; timer: TimerStore }) {
  useEffect(() => {
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape' && IN_PANEL && !event.defaultPrevented) location.href = 'btd-shell://hide'; };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);
  const days = useMemo(() => new DaysStore(api, ZONE), [api]);
  const { days: loaded } = useSyncExternalStore(days.subscribe, days.snapshot);
  const today = localDay();
  useEffect(() => { void days.load(today, addDays(today, AHEAD)); }, [days, today]);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 15_000); return () => clearInterval(t); }, []);
  const upcoming = useMemo(() => {
    const seen = new Set<string>(), out: CalendarEvent[] = [];
    for (let i = 0; i <= AHEAD; i++) for (const e of loaded.get(addDays(today, i))?.events ?? []) { const k = `${e.calendarId}/${e.id}`; if (!seen.has(k)) { seen.add(k); out.push(e); } }
    return out;
  }, [loaded, today]);
  const next = upNext(upcoming, now);
  const [query, setQuery] = useState('');
  const found = query.trim() ? matching(upcoming.filter((e) => Date.parse(e.end) > now), query).sort((a, b) => Date.parse(a.start) - Date.parse(b.start)).slice(0, 30) : null;
  useShortcut('joinMeeting', () => { if (next?.meeting && joinable(next, now)) window.open(next.meeting, '_blank', 'noopener'); });

  return (
    <div className="btd-menubar">
      <header className="btd-menubar-header">
        <SearchField label="Search events" value={query} onChange={setQuery} />
        <Button tone="quiet" onClick={() => openInMain('#calendar')}>Open btd</Button>
      </header>
      {found ? (
        <div className="btd-menubar-calendar">
          <ol className="btd-menubar-results" aria-label="Events found">
            {found.map((e) => <li key={`${e.calendarId}/${e.id}`}><EventRow event={e} now={now} onOpen={() => openInMain(`#calendar`)} showDay /></li>)}
            {!found.length && <li className="text-caption-sm-regular text-tertiary">No events in the next {AHEAD} days match.</li>}
          </ol>
        </div>
      ) : <>
        {next && <UpNext event={next} now={now} />}
        <div className="btd-menubar-timer"><QuickTimer timer={timer} feed={feed} items={items} /></div>
        <div className="btd-menubar-calendar">
          {feed ? <CalendarColumn feed={feed} items={items} api={api} store={days} onOpen={(id) => openInMain(`#calendar/${id}`)} />
            : <p className="p-4 text-body-sm-regular text-secondary">Loading…</p>}
        </div>
      </>}
      <nav aria-label="btd" className="btd-menubar-footer">
        <IconButton label="Calendar" onClick={() => openInMain('#calendar')}><CalendarLayoutOutline /></IconButton>
        <IconButton label="Work items" onClick={() => openInMain('#items')}><WorkItemsOutline /></IconButton>
        <IconButton label="Dashboard" onClick={() => openInMain('#dashboard')}><DashboardsOutline /></IconButton>
        <IconButton label="Screen time" onClick={() => openInMain('#screentime')}><MonitorOutline /></IconButton>
        <span className="flex-1" />
        {IN_PANEL && <IconButton label="btd Recorder" onClick={() => { location.href = 'btd-shell://recorder'; }}><TimeTrackingOutline /></IconButton>}
        <IconButton label="Settings" onClick={() => openInMain('#settings')}><SettingsOutline /></IconButton>
      </nav>
    </div>
  );
}

/** The next event as a card: its calendar's colour, times, a video mark, how long until it, and Join. */
function UpNext({ event, now }: { event: CalendarEvent; now: number }) {
  const live = joinable(event, now);
  const on = Date.parse(event.start) <= now;
  return (
    <section aria-label="Up next" className="btd-up-next" data-live={live || undefined}>
      <div className="min-w-0 flex-1">
        <p className="btd-up-next-when">
          <span className="size-2 shrink-0 rounded-full" style={{ background: calendarColor(event) }} aria-hidden />
          <span className="tabular-nums">{clock(event.start)} – {clock(event.end)}</span>
          {event.meeting && <VideoOutline className="size-3.5 text-success-primary" aria-label={MEETING_NAMES[event.meetingProvider ?? 'other']} />}
          <span className={on ? 'text-accent-primary' : 'text-tertiary'}>· {untilText(event, now)}</span>
        </p>
        <p className="btd-up-next-title" title={event.title}>{event.title}</p>
      </div>
      {event.meeting && <a href={event.meeting} target="_blank" rel="noopener noreferrer" className="btd-up-next-join" data-live={live || undefined} title={`Join ${MEETING_NAMES[event.meetingProvider ?? 'other']} (J)`}>Join</a>}
    </section>
  );
}

function EventRow({ event, now, onOpen, showDay }: { event: CalendarEvent; now: number; onOpen: () => void; showDay?: boolean }) {
  return (
    <button type="button" className="btd-menubar-event" onClick={onOpen}>
      <span className="btd-menubar-event-time tabular-nums">
        {showDay && <span>{new Date(event.start).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}</span>}
        <span>{event.allDay ? 'All day' : clock(event.start)}</span>
      </span>
      <span className="size-2 shrink-0 rounded-full" style={{ background: calendarColor(event) }} aria-hidden />
      <span className="min-w-0 flex-1 truncate">{event.title}</span>
      {event.meeting && joinable(event, now) && <JoinButton event={event} />}
    </button>
  );
}

/**
 * The project timer, ready in one tap: a running or paused timer shows as usual; otherwise
 * Start goes on the project used last, a project's chip starts on that one, and the timer's
 * own picker chooses a work item or a note.
 */
function QuickTimer({ timer, feed, items }: { timer: TimerStore; feed: WorkItemFeed | null; items: ItemsStore }) {
  const view = useSyncExternalStore(timer.subscribe, timer.snapshot);
  const projects = (feed?.projects ?? []).filter((p) => !p.archived_on);
  if (view.state?.active || view.askDone || !feed || !projects.length) return <Timer timer={timer} feed={feed} items={items} />;
  const last = lastProject();
  const first = projects.find((p) => p.id === last) ?? projects[0]!;
  const start = (project: typeof first) => { try { localStorage.setItem('btd.timer.project', project.id); } catch { /* Kept for now. */ } void timer.start(project.identifier, null, ''); };
  return (
    <div className="btd-quick-timer" aria-label="Project timer">
      <button type="button" className="btd-quick-timer-start" disabled={view.busy} onClick={() => void toggleTimer(timer, feed)} title="Start the timer (P)">
        <PlayFilled className="size-3.5" /><span className="min-w-0 truncate">Start {first.name}</span>
      </button>
      <div className="btd-quick-timer-projects" role="group" aria-label="Start on a project">
        {projects.filter((p) => p.id !== first.id).slice(0, 4).map((p) => (
          <button key={p.id} type="button" disabled={view.busy} onClick={() => start(p)} title={`Start the timer on ${p.name}`}>
            <span className="size-1.5 rounded-full" style={{ background: p.color }} />{p.identifier}</button>
        ))}
        <span className="btd-quick-timer-more"><Timer timer={timer} feed={feed} items={items} compact /></span>
      </div>
      {view.error && <p role="alert" className="text-caption-sm-regular text-danger-primary">{view.error}</p>}
    </div>
  );
}
