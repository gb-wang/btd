/**
 * The calendar: work items, Google Calendar events, the brief's weather and each day's
 * screen time on one grid (docs/CALENDAR.md). Month, Week and Day beside a left column
 * with a small month, an add row and the coming days. On a phone the left column is the
 * whole page, as on the iPhone app. Where Google lets btd write, a double-click on empty grid
 * starts an event there and a drag marks its span: hours in Week and Day, days in Month.
 *
 * Since November 21, 2026: a work item dragged onto the hours becomes a block of time for it
 * (blocks.ts), whose play button starts the timer on it; an event's bottom edge drags to change
 * its length, with the length shown as it moves; the Calendars menu shows sets of calendars
 * (sets.ts); the Reminders menu snoozes and dismisses reminders; holiday and birthday calendars
 * show as quiet text; and with the device's place allowed, night is shaded on the hours and the
 * selected day says when the sun rises and sets (sun.ts).
 */
import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Popover, PopoverTrigger, PopoverContent } from '@makeplane/propel/components/popover';
import { Menu, MenuTrigger, MenuContent, MenuItem } from '@makeplane/propel/components/menu';
import { Calendar } from '../Calendar';
import { BuildingOutline, ChevronLeftOutline, ChevronRightOutline, ChevronDownOutline, CloseOutline, CloudOffOutline, GlobeOutline, HomeOutline, LinkOutline, MoonOutline, NewTabArrowOutline, PinOutline, PlayOutline, SyncOutline, VideoOutline } from '@makeplane/propel/icons';
import { isClosedGroup, type WorkItem, type WorkItemFeed } from '@btd/shared/work-items';
import type { BtdClient } from '../../api';
import type { ItemsStore } from '../items/store';
import { PriorityIcon, StateIcon } from '../items/properties';
import { PRIORITY_TITLES, localDay, ringAction, steppedState } from '../items/model';
import { Peek } from '../items/Peek';
import { CATEGORY_COLORS } from '../screen/colors';
import { categoryParts } from '../screen/model';
import { DaysStore, TasksStore } from './store';
import { EventPanel, type PanelTarget } from './EventPanel';
import { TaskPanel, type TaskTarget } from './TaskPanel';
import { ShareMenu } from './ShareMenu';
import { CalendarsMenu } from './CalendarsMenu';
import { RemindersMenu } from './RemindersMenu';
import { ITEM_DRAG, blockDraft, blockLength, dragging, rememberLength } from './blocks';
import { isQuietCalendar, useCalendarSets } from './sets';
import { sunTimes, usePlace } from './sun';
import { useBookingRequests } from './bookingRequests';
import { TimerContext } from '../timer/context';
import { LOCAL } from './outbox';
import { outbox } from './outbox';
import { addZone, removeZone, useExtraZones, LOCAL_ZONE, MAX_ZONES } from './zones';
import { dragPage, releasePage, turnPage } from './motion';
import type { GoogleStatus } from '../../api';
import { Button, IconButton, SearchField, SegmentedControl, usePresence } from '../primitives';
import { Banner, LoadingDots } from '../geist';
import { PageHeader, Roll } from '../PageHeader';
import { useShortcut } from '../shortcuts';
import { TaskInput } from '../items/TaskInput';
import { CreateDialog } from '../items/CreateDialog';
import { useItemMenu } from '../items/item-menu';
import { menu, usePageMenu } from '../menu/ContextMenu';
import { copyText, groups, type MenuEntries } from '../menu/model';
import {
  MEETING_NAMES, MODES, WEATHER_GLYPHS, addDays, allZones, dayRange, hours, itemsByDay, joinable, layoutTimed, monthOf, scoreTone, searchCalendar, step, visibleDays, zoneAbbreviation, zoneCity, zonedClock,
  type CalendarDay, type CalendarEvent, type CalendarMode, type DayItems, type GoogleTask, type SearchHit, type SearchTier,
} from './model';

const ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;
const LOCALE = typeof navigator === 'undefined' ? 'en-US' : navigator.language;
/** The locale's first day of the week where the browser says, else Sunday. 0 is Sunday. */
const FIRST_DAY = (() => {
  try { const info = (new Intl.Locale(LOCALE) as unknown as { weekInfo?: { firstDay: number }; getWeekInfo?: () => { firstDay: number } }); const first = (info.getWeekInfo?.() ?? info.weekInfo)?.firstDay; return first ? first % 7 : 0; }
  catch { return 0; }
})();
const LIST_DAYS = 21;
const HOUR = 48;
const asDate = (day: string) => new Date(day + 'T12:00:00');
const fmt = (day: string, options: Intl.DateTimeFormatOptions) => asDate(day).toLocaleDateString(LOCALE, options);
const time = (instant: string) => new Date(instant).toLocaleTimeString(LOCALE, { hour: 'numeric', minute: '2-digit' });

type Props = { feed: WorkItemFeed; items: ItemsStore; api: () => BtdClient; open: string | null; onOpen: (id: string | null) => void };

/** The project the calendar adds to: the one chosen beside its add row, else the first open one. */
function calendarProject(feed: WorkItemFeed): string | null {
  const open = feed.projects.filter((p) => !p.archived_on);
  let id: string | null = null;
  try { id = localStorage.getItem('btd.calendar.project'); } catch { /* No storage: the first project. */ }
  return (open.find((p) => p.id === id) ?? open[0])?.id ?? null;
}
/** The local day an event is on: its date when all day, else the day it starts. */
const eventDay = (event: CalendarEvent) => event.allDay ? event.start.slice(0, 10) : localDay(new Date(event.start));

/** An event's menu: open it in the panel, join it, open it in Google Calendar, make it a work item, or copy it. */
function eventEntries(event: CalendarEvent, add: ((event: CalendarEvent) => void) | null, show?: (event: CalendarEvent) => void): MenuEntries {
  return groups(
    [show && { label: 'Show Details', run: () => show(event) }],
    [event.meeting && { label: `Join ${MEETING_NAMES[event.meetingProvider ?? 'other']}`, run: () => { window.open(event.meeting!, '_blank', 'noopener'); } },
      event.link && { label: 'Open in Google Calendar', run: () => { window.open(event.link!, '_blank', 'noopener'); } }],
    [add && { label: 'Add as Work Item', detail: fmt(eventDay(event), { month: 'short', day: 'numeric' }), run: () => add(event) }],
    [{ label: 'Copy Title', run: () => copyText(event.title) },
      { label: 'Copy Time', run: () => copyText(eventWhen(event)) },
      event.location && { label: 'Copy Location', run: () => copyText(event.location!) },
      (event.meeting || event.link) && { label: 'Copy Link', run: () => copyText((event.meeting || event.link)!) }],
  );
}

export function CalendarPage({ feed, items, api, open, onOpen }: Props) {
  const today = localDay();
  const daysStore = useMemo(() => new DaysStore(api, ZONE), [api]);
  const { days, loading, error } = useSyncExternalStore(daysStore.subscribe, daysStore.snapshot);
  const [mode, setModeNow] = useState<CalendarMode>(() => (localStorage.getItem('btd.calendar.mode') as CalendarMode) || 'month');
  const [selected, setSelectedNow] = useState(today);
  // Every change of day or view goes through `go`, so the grid turns its page smoothly (motion.ts).
  const view = useRef({ mode, selected });
  view.current = { mode, selected };
  const surface = useRef<HTMLDivElement>(null);
  const go = (next: { selected?: string; mode?: CalendarMode }) => {
    const from = view.current, to = { selected: next.selected ?? from.selected, mode: next.mode ?? from.mode };
    if (to.selected === from.selected && to.mode === from.mode) return;
    turnPage(surface.current, { mode: from.mode, day: from.selected, first: visibleDays(from.mode, from.selected, FIRST_DAY)[0]! },
      { mode: to.mode, day: to.selected, first: visibleDays(to.mode, to.selected, FIRST_DAY)[0]! },
      () => { view.current = to; setSelectedNow(to.selected); setModeNow(to.mode); });
  };
  const setSelected = (day: string) => go({ selected: day });
  const setMode = (m: CalendarMode) => go({ mode: m });
  const page = (direction: 1 | -1) => setSelected(step(view.current.mode, view.current.selected, direction));
  const [search, setSearch] = useState('');
  const grid = visibleDays(mode, selected, FIRST_DAY);
  const modeName = MODES.find((m) => m.mode === mode)!.label;
  const listDays = dayRange(selected, LIST_DAYS);

  useEffect(() => { void daysStore.load(grid[0]!, grid.at(-1)!); }, [daysStore, grid[0], grid.at(-1)]);
  useEffect(() => { void daysStore.load(listDays[0]!, listDays.at(-1)!); }, [daysStore, listDays[0]]);
  useEffect(() => { localStorage.setItem('btd.calendar.mode', mode); }, [mode]);
  // The pages either side load once this one has, so turning to them shows their events at once.
  useEffect(() => {
    const timer = setTimeout(() => { for (const direction of [1, -1] as const) { const near = visibleDays(mode, step(mode, selected, direction), FIRST_DAY); void daysStore.load(near[0]!, near.at(-1)!); } }, 400);
    return () => clearTimeout(timer);
  }, [daysStore, mode, grid[0]]);
  // Shortcuts, set in Settings › Shortcuts: today, previous and next, and the three views.
  useShortcut('today', () => setSelected(localDay()));
  useShortcut('previous', () => page(-1));
  useShortcut('next', () => page(1));
  useShortcut('viewMonth', () => setMode('month'));
  useShortcut('viewWeek', () => setMode('week'));
  useShortcut('viewFiveDay', () => setMode('fiveDay'));
  useShortcut('viewDay', () => setMode('day'));
  useShortcut('newEvent', () => newEvent?.(view.current.selected));
  const [sharing, setSharing] = useState(false);
  useShortcut('shareAvailability', () => setSharing(true));
  useShortcut('joinMeeting', () => { if (nextMeeting) window.open(nextMeeting.meeting!, '_blank', 'noopener'); });
  // Two fingers left or right on the grid turn to the next or previous day, week or month.
  // The page follows the fingers until it turns, and settles back if they stop short (motion.ts).
  useSwipe(surface, page, (dx) => dragPage(surface.current, dx), () => releasePage(surface.current));
  // Events that load after their page is showing fade in. A page whose days are already here just shows them.
  const here = grid.every((day) => days.has(day));
  const awaited = useRef({ first: grid[0]!, here });
  useLayoutEffect(() => {
    const before = awaited.current;
    awaited.current = { first: grid[0]!, here };
    const node = surface.current;
    if (!node || !here || before.here || before.first !== grid[0]) return;
    node.dataset.arriving = '';
    const timer = setTimeout(() => { delete node.dataset.arriving; }, 300);
    return () => { clearTimeout(timer); delete node.dataset.arriving; };
  }, [here, grid[0]]);

  // Calendars hidden from view (the Calendars menu) leave the grid and the lists.
  const sets = useCalendarSets();
  const hidden = useMemo(() => new Set(sets.hidden), [sets.hidden]);
  const eventsOn = (day: string) => { const all = days.get(day)?.events ?? []; return hidden.size ? all.filter((e) => !hidden.has(e.calendarId)) : all; };
  // Google Tasks, by due day; undated open ones wait in the side column.
  const tasksStore = useMemo(() => new TasksStore(api), [api]);
  const tasks = useSyncExternalStore(tasksStore.subscribe, tasksStore.snapshot);
  const tasksByDay = useMemo(() => { const map = new Map<string, GoogleTask[]>(); for (const t of tasks.tasks) if (t.due && !t.parent) map.set(t.due, [...(map.get(t.due) ?? []), t]); return map; }, [tasks.tasks]);
  const sending = useSyncExternalStore(outbox.subscribe, outbox.snapshot);
  // The meeting that is on or starts within ten minutes, for the header's Join and the J key.
  const [clock, setClock] = useState(() => Date.now());
  useEffect(() => { const timer = setInterval(() => setClock(Date.now()), 30_000); return () => clearInterval(timer); }, []);
  const nextMeeting = useMemo(() => [...(days.get(today)?.events ?? []), ...(days.get(addDays(today, 1))?.events ?? [])]
    .filter((e) => joinable(e, clock)).sort((a, b) => Date.parse(a.start) - Date.parse(b.start))[0] ?? null, [days, today, clock]);
  const placed = useMemo(() => itemsByDay(feed, [...new Set([...grid, ...listDays])], today, ZONE), [feed, grid[0], grid.at(-1), listDays[0], today]);
  const toggle = (item: WorkItem) => { const state = steppedState(item, feed.states); if (state) void items.update(item.id, { state_id: state }); };
  const itemMenu = useItemMenu(feed, items, onOpen);
  // A day added to from its menu opens Create work item, due that day.
  const [adding, setAdding] = useState<string | null>(null);
  const show = (day: string, mode: CalendarMode) => go({ selected: day, mode });
  const dayMenu = (day: string) => menu(() => groups(
    [{ label: `Add Work Item on ${fmt(day, { month: 'short', day: 'numeric' })}`, disabled: !calendarProject(feed), run: () => setAdding(day) },
      newEvent && { label: `New Event on ${fmt(day, { month: 'short', day: 'numeric' })}`, run: () => newEvent(day) }],
    [tasks.available && { label: `New Google Task on ${fmt(day, { month: 'short', day: 'numeric' })}`, run: () => openTask({ due: day }) },
      create && { kind: 'submenu' as const, label: 'Working Location', items: [
        { label: 'Home', run: () => create({ day, kind: 'workingLocation', place: 'home' }) },
        { label: 'Office…', run: () => create({ day, kind: 'workingLocation', place: 'office' }) },
        { label: 'Elsewhere…', run: () => create({ day, kind: 'workingLocation', place: 'custom' }) }] },
      create && { label: 'Focus Time…', run: () => create({ day, kind: 'focusTime' }) },
      create && { label: 'Out of Office…', run: () => create({ day, kind: 'outOfOffice' }) }],
    [{ label: 'Show Day', keys: 'D', run: () => show(day, 'day') }, { label: 'Show 5 Days', keys: 'X', run: () => show(day, 'fiveDay') }, { label: 'Show Week', keys: 'W', run: () => show(day, 'week') }, { label: 'Show Month', keys: 'M', run: () => show(day, 'month') }],
    [day !== today && { label: 'Go to Today', keys: 'T', run: () => setSelected(today) }],
  ));
  const addEvent = async (event: CalendarEvent) => {
    const project = calendarProject(feed);
    if (!project) return;
    const item = await items.create({ project_id: project, name: event.title, target_date: eventDay(event) });
    if (item) onOpen(item.id);
  };
  // The event panel on the right: an event in full, editable when Google allows (EventPanel.tsx).
  const [panel, setPanel] = useState<PanelTarget | null>(null);
  const [taskPanel, setTaskPanel] = useState<TaskTarget | null>(null);
  const [google, setGoogle] = useState<GoogleStatus | null>(null);
  useEffect(() => { let live = true; api().googleStatus().then((s) => { if (live) setGoogle(s); }, () => {}); return () => { live = false; }; }, [api]);
  useEffect(() => { void tasksStore.load(); }, [tasksStore, google?.canTasks]);
  // Writes made offline go out when the device is back online; the calendar then reloads.
  useEffect(() => {
    outbox.onSynced = () => { daysStore.stale(); reload(); void tasksStore.load(true); };
    const detach = outbox.attach(api);
    return () => { detach(); outbox.onSynced = null; };
  }, [api, daysStore, tasksStore]);
  const canWrite = !!google?.connected && !!google.canWrite;
  const writableIds = new Set((google?.calendars ?? []).filter((c) => c.writable !== false).map((c) => c.id));
  // Time blocks go on the primary calendar, or the first one btd can add to.
  const blockCalendar = (google?.calendars ?? []).find((c) => c.primary && c.writable !== false && c.enabled)?.id ?? (google?.calendars ?? []).find((c) => c.writable !== false && c.enabled)?.id ?? null;
  const [gridError, setGridError] = useState<string | null>(null);
  const timer = useContext(TimerContext);
  const startItem = timer ? (id: string) => {
    const item = feed.items.find((i) => i.id === id), project = item && feed.projects.find((p) => p.id === item.project_id);
    if (item && project) void timer.start(project.identifier, item.id, '');
  } : undefined;
  const blockItem = canWrite && blockCalendar ? async (id: string, day: string, startMinute: number) => {
    const item = feed.items.find((i) => i.id === id);
    if (!item) return;
    const draft = blockDraft(item, new Date(`${day}T00:00:00`), startMinute, blockLength(id), blockCalendar);
    setGridError(null);
    try { await outbox.run({ kind: 'createEvent', tempId: `${LOCAL}${crypto.randomUUID()}`, draft }, () => api().createCalendarEvent(draft)); reload(); }
    catch (e) { setGridError(`${item.key} was not put on the calendar: ${e instanceof Error ? e.message : String(e)}`); }
  } : undefined;
  const resizeEvent = canWrite ? async (event: CalendarEvent, end: Date) => {
    const patch = { allDay: false, start: event.start, end: end.toISOString() };
    if (event.item) rememberLength(event.item, Math.round((end.getTime() - Date.parse(event.start)) / 60_000));
    setGridError(null);
    try { await outbox.run({ kind: 'updateEvent', calendarId: event.calendarId, eventId: event.id, patch, before: event }, () => api().updateCalendarEvent(event.calendarId, event.id, patch)); reload(); }
    catch (e) { setGridError(`“${event.title}” did not change: ${e instanceof Error ? e.message : String(e)}`); reload(); }
  } : undefined;
  const requests = useBookingRequests(api, true);
  const openEvent = (event: CalendarEvent) => { onOpen(null); setTaskPanel(null); setPanel({ event }); };
  const openTask = (target: TaskTarget) => { onOpen(null); setPanel(null); setTaskPanel(target); };
  const create = canWrite ? (target: NewEvent) => { onOpen(null); setTaskPanel(null); setPanel(target); } : undefined;
  const newEvent = create ? (day: string) => create({ day }) : null;
  const toggleTask = (task: GoogleTask) => { void tasksStore.update(task, { done: !task.done }).catch(() => {}); };
  // A work item opening takes the right side, as on the dashboard: three panels at most.
  useEffect(() => { if (open) { setPanel(null); setTaskPanel(null); } }, [open]);
  // Both stay a moment after they close, so they can leave rather than vanish.
  const shownPanel = usePresence(panel);
  const shownTask = usePresence(taskPanel);
  const peek = usePresence(open && feed.items.some((i) => i.id === open) ? open : null);
  const reload = () => { void daysStore.load(grid[0]!, grid.at(-1)!, true); void daysStore.load(listDays[0]!, listDays.at(-1)!, true); };
  const eventMenu = (event: CalendarEvent) => menu(() => eventEntries(event, calendarProject(feed) ? addEvent : null, openEvent));
  const colorOf = (calendarId: string) => calendarColor({ calendarId } as CalendarEvent);
  // The grid's blank space: today, paging and the view.
  usePageMenu(() => groups(
    [{ label: 'Go to Today', keys: 'T', disabled: selected === today, run: () => setSelected(today) }],
    [{ label: `Previous ${mode === 'fiveDay' ? 'Week' : modeName}`, keys: '←', run: () => page(-1) },
      { label: `Next ${mode === 'fiveDay' ? 'Week' : modeName}`, keys: '→', run: () => page(1) }],
    [{ kind: 'submenu', label: 'View', detail: modeName, items: MODES.map((m) => ({ label: m.label, keys: m.mode === 'fiveDay' ? 'X' : m.label[0]!, selected: mode === m.mode, run: () => setMode(m.mode) })) }],
    [{ label: `Add Work Item on ${fmt(selected, { month: 'short', day: 'numeric' })}`, disabled: !calendarProject(feed), run: () => setAdding(selected) },
      newEvent && { label: `New Event on ${fmt(selected, { month: 'short', day: 'numeric' })}`, run: () => newEvent(selected) }],
  ));
  const ctx: Ctx = { feed, days, eventsOn, placed: placed.byDay, overdue: placed.overdue, today, selected, select: setSelected, toggle, onOpen, open, itemMenu, dayMenu, eventMenu, openEvent,
    shownEvent: panel && 'event' in panel ? panel.event : null, create, draft: panel && 'day' in panel ? panel : null,
    tasksOn: (day) => tasksByDay.get(day) ?? [], undatedTasks: tasks.tasks.filter((t) => !t.due && !t.done && !t.parent), tasksAvailable: tasks.available, toggleTask, openTask,
    shownTask: taskPanel && 'task' in taskPanel ? taskPanel.task : null, now: clock,
    blockItem, startItem, resizeEvent: resizeEvent && ((event) => writableIds.has(event.calendarId) && !event.pending && !event.kind ? resizeEvent : undefined) };

  const title = mode === 'month' ? fmt(selected, { month: 'long', year: 'numeric' })
    : mode === 'week' || mode === 'fiveDay' ? `${fmt(grid[0]!, { month: 'short', day: 'numeric' })} – ${fmt(grid.at(-1)!, { month: 'short', day: 'numeric', year: 'numeric' })}`
    : fmt(selected, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
  const waiting = sending.ops.length;
  const deviceOffline = !sending.online && typeof navigator !== 'undefined' && navigator.onLine === false;

  return (
    <div className="btd-calendar-page flex h-full min-h-0 flex-col">
      {sending.failed.length > 0 && <Banner variant="error" label={<>{sending.failed.length === 1 ? `${sending.failed[0]!.label} was not saved: ${sending.failed[0]!.error}` : `${sending.failed.length} changes made offline were not saved: ${sending.failed.map((f) => f.error).join('; ')}`}</>}
        action={{ label: 'Dismiss', onClick: () => outbox.dismissFailed() }} />}
      {gridError && <Banner variant="error" label={<>{gridError}</>} action={{ label: 'Dismiss', onClick: () => setGridError(null) }} />}
      {requests.length > 0 && <Banner variant="gray" label={<>{requests.length === 1 ? `${requests[0]!.name} asked to book ${requests[0]!.linkTitle}` : `${requests.length} booking requests are waiting`}, {requests.length === 1 ? new Date(requests[0]!.start).toLocaleString(LOCALE, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'each holding its time'}.</>}
        action={{ label: 'Review', onClick: () => { location.href = '?settings=calendar&section=booking#settings'; } }} />}
      {error && <Banner variant="error" label={<>Events and activity did not load: {error}</>}
        action={{ label: 'Retry Calendar', onClick: () => { void daysStore.load(grid[0]!, grid.at(-1)!, true); void daysStore.load(listDays[0]!, listDays.at(-1)!, true); } }} />}
    <PageHeader title="Calendar" context={<Roll order={grid[0]!}>{title}</Roll>} contextWide className="btd-calendar-toolbar">
      {/* The grid's controls; below 1024px the page is the day list alone. */}
      <div className="hidden items-center gap-2 lg:flex">
        {(deviceOffline || waiting > 0) && <span className="btd-sync-pill" role="status" title={waiting ? `${waiting} change${waiting > 1 ? 's' : ''} waiting to go to Google; tried again when the connection returns, and each minute` : 'Showing the last copy'}>
          {deviceOffline ? <CloudOffOutline className="size-3.5" /> : <SyncOutline className={`size-3.5 ${sending.flushing ? 'btd-spin' : ''}`} />}
          {deviceOffline ? (waiting ? `Offline · ${waiting} waiting` : 'Offline') : `${waiting} waiting to sync`}</span>}
        {nextMeeting && <a href={nextMeeting.meeting!} target="_blank" rel="noopener noreferrer" className="btd-join-pill" title={`Join ${MEETING_NAMES[nextMeeting.meetingProvider ?? 'other']} (J)`}>
          <VideoOutline className="size-3.5" /><span className="truncate">{nextMeeting.title}</span>
          <span className="btd-join-when">{Date.parse(nextMeeting.start) > clock ? `in ${Math.max(1, Math.round((Date.parse(nextMeeting.start) - clock) / 60_000))}m` : 'now'}</span></a>}
        <SearchField label="Search calendar" value={search} onChange={setSearch} />
        <Button onClick={() => setSelected(localDay())} title="Go to today">Today</Button>
        <div className="flex">
          <IconButton label="Previous" onClick={() => page(-1)}><ChevronLeftOutline /></IconButton>
          <IconButton label="Next" onClick={() => page(1)}><ChevronRightOutline /></IconButton>
        </div>
        <SegmentedControl label="View" value={mode} onChange={setMode} options={MODES.map((m) => ({ value: m.mode, label: m.label }))} />
        {mode !== 'month' && <ZoneMenu />}
        <CalendarsMenu calendars={(google?.calendars ?? []).filter((c) => c.enabled)} color={colorOf} />
        <RemindersMenu />
        <ShareMenu api={api} open={sharing} onOpenChange={setSharing} />
        {newEvent && <Button tone="primary" onClick={() => newEvent(selected)} title={`New event on ${fmt(selected, { month: 'short', day: 'numeric' })}`}>New event</Button>}
      </div>
    </PageHeader>
    <div className="btd-calendar-workspace flex min-h-0 flex-1">
      <aside aria-label="Days" className="btd-calendar-sidebar flex w-full shrink-0 flex-col overflow-y-auto">
        {loading && !days.size && <p className="px-4 pt-3 text-caption-sm-regular text-tertiary"><LoadingDots>Loading events and activity</LoadingDots></p>}
        <SideColumn ctx={ctx} items={items} listDays={listDays} />
      </aside>
      <section aria-label="Calendar" className="btd-calendar-grid relative hidden min-w-0 flex-1 flex-col overflow-hidden lg:flex">
        <div ref={surface} className="btd-calendar-surface flex min-h-0 flex-1 flex-col">
          {mode === 'month' ? <MonthGrid ctx={ctx} grid={grid} onDay={(day) => show(day, 'day')} /> : <TimeGrid ctx={ctx} grid={grid} />}
        </div>
        {search.trim() && <SearchSheet ctx={ctx} api={api} query={search} from={grid[0]!} to={grid.at(-1)!} view={title} onClose={() => setSearch('')} />}
      </section>
      {shownTask.value && <TaskPanel key={'task' in shownTask.value ? `${shownTask.value.task.listId}/${shownTask.value.task.id}` : `new/${shownTask.value.due}`} target={shownTask.value} leaving={shownTask.leaving}
        store={tasksStore} lists={tasks.lists} onClose={() => setTaskPanel(null)} />}
      {shownPanel.value && <EventPanel key={'event' in shownPanel.value ? `${shownPanel.value.event.calendarId}/${shownPanel.value.event.id}` : `new/${JSON.stringify(shownPanel.value)}`} target={shownPanel.value} leaving={shownPanel.leaving} calendars={google?.calendars ?? []} canWrite={canWrite}
        canRooms={!!google?.canRooms} selfEmail={google?.email ?? null} api={api} color={colorOf} onClose={() => setPanel(null)} onAddWorkItem={calendarProject(feed) ? (e) => void addEvent(e) : undefined}
        onChanged={(event) => { reload(); setPanel(event ? { event } : null); }}
        workItem={(id) => { const item = feed.items.find((i) => i.id === id); return item ? { key: item.key, name: item.name } : null; }} onOpenItem={(id) => onOpen(id)} onStartTimer={startItem} />}
      {peek.value && (
        <div className="btd-inspector fixed inset-0 z-30 md:left-auto md:w-[min(560px,calc(100vw-56px))]" data-leaving={peek.leaving || undefined}>
          <Peek id={peek.value} feed={feed} store={items} api={api} onClose={() => onOpen(null)} onOpen={onOpen} />
        </div>
      )}
      {adding && <CreateDialog feed={feed} store={items} projectId={calendarProject(feed)} due={adding} onClose={() => setAdding(null)} onCreated={(id) => onOpen(id)} />}
    </div>
    </div>
  );
}

type Ctx = {
  feed: WorkItemFeed; days: Map<string, CalendarDay>; eventsOn: (day: string) => CalendarEvent[]; placed: Map<string, DayItems>; overdue: WorkItem[];
  today: string; selected: string; select: (day: string) => void; toggle: (item: WorkItem) => void; onOpen: (id: string) => void;
  /** The item open in the panel. */
  open: string | null;
  /** Right-click handlers for a work item, a day and an event. */
  itemMenu?: (item: WorkItem) => (e: React.MouseEvent) => void;
  dayMenu?: (day: string) => (e: React.MouseEvent) => void;
  eventMenu?: (event: CalendarEvent) => (e: React.MouseEvent) => void;
  /** Opens an event in the right panel; `shownEvent` is the one there. */
  openEvent?: (event: CalendarEvent) => void;
  shownEvent?: CalendarEvent | null;
  /** Starts a new event in the panel, when Google lets btd write; `draft` is the one there. */
  create?: (target: NewEvent) => void;
  draft?: NewEvent | null;
  /** Google Tasks due on a day, the open undated ones, and what a task's box and title do. */
  tasksOn?: (day: string) => GoogleTask[]; undatedTasks?: GoogleTask[]; tasksAvailable?: boolean;
  toggleTask?: (task: GoogleTask) => void; openTask?: (target: TaskTarget) => void; shownTask?: GoogleTask | null;
  /** Now, to the half minute, for Join buttons. */
  now?: number;
  /** Puts a work item on the hours as a block of time; starts the timer on an item. */
  blockItem?: (id: string, day: string, startMinute: number) => void; startItem?: (id: string) => void;
  /** How an event's end moves, when it can. */
  resizeEvent?: (event: CalendarEvent) => ((event: CalendarEvent, end: Date) => void) | undefined;
};
type NewEvent = Extract<PanelTarget, { day: string }>;
/** Whether a pointer is on a grid's empty space, not on an entry, date or link in it. */
const onEmpty = (e: React.SyntheticEvent) => !(e.target as HTMLElement).closest('button, a, input, [role="button"]');
const clockOf = (minutes: number) => new Date(2026, 0, 1, 0, minutes).toLocaleTimeString(LOCALE, { hour: 'numeric', minute: '2-digit' });
const SNAP = 15;
const isShown = (ctx: Ctx, event: CalendarEvent) => !!ctx.shownEvent && ctx.shownEvent.id === event.id && ctx.shownEvent.calendarId === event.calendarId;

/**
 * A work item where it appears. In the grids it is Plane's calendar block (issue-block.tsx):
 * a small card with the key and title; here its state icon also marks it done or reopens it,
 * as on the Mac. In lists it is a plain line.
 */
function ItemLine({ ctx, item, done, showDue, block }: { ctx: Ctx; item: WorkItem; done?: boolean; showDue?: boolean; block?: boolean }) {
  const state = ctx.feed.states.find((s) => s.id === item.state_id);
  const ring = (
    <button type="button" aria-label={`${ringAction(state)} ${item.key}`} title={ringAction(state)}
      onClick={(e) => { e.stopPropagation(); ctx.toggle(item); }} className="shrink-0 rounded-full"><StateIcon state={state} /></button>
  );
  const onContextMenu = ctx.itemMenu?.(item);
  const anchor = useRef<HTMLDivElement>(null);
  const preview = useHoverPreview();
  const card = <ItemPreview ctx={ctx} item={item} anchor={anchor} open={preview.open && ctx.open !== item.id} onClose={preview.close} />;
  // Open items drag onto the hours to become a block of time for them.
  const drag = ctx.blockItem && !done ? { draggable: true, onDragStart: (e: React.DragEvent) => { preview.close(); dragging.id = item.id; e.dataTransfer.setData(ITEM_DRAG, item.id); e.dataTransfer.setData('text/plain', `${item.key} ${item.name}`); e.dataTransfer.effectAllowed = 'copy'; },
    onDragEnd: () => { dragging.id = null; }, title: 'Drag onto the hours to block time for it' } : {};
  if (block) {
    return (
      <>
      <div ref={anchor} {...preview.bind} {...drag} data-no-tip="" role="button" tabIndex={0} onContextMenu={onContextMenu} onClick={(e) => { e.stopPropagation(); preview.close(); ctx.onOpen(item.id); }}
        onKeyDown={(e) => { if (e.key === 'Enter' && e.target === e.currentTarget) ctx.onOpen(item.id); }}
        className={`btd-calendar-entry flex h-8 min-w-0 shrink-0 cursor-pointer items-center gap-1.5 rounded-md border px-1 transition-colors ${ctx.open === item.id ? 'border-transparent bg-layer-2-hover' : 'border-transparent bg-transparent hover:bg-layer-2-hover'}`}>
        {ring}
        <span className="hidden shrink-0 text-caption-md-medium text-tertiary 2xl:inline">{item.key}</span>
        <span className={`min-w-0 truncate text-caption-md-medium lg:text-body-xs-regular ${done ? 'text-tertiary line-through' : 'text-primary'}`}>{item.name}</span>
      </div>
      {card}
      </>
    );
  }
  return (
    <div ref={anchor} {...preview.bind} {...drag} data-no-tip="" className="btd-agenda-row flex min-w-0 items-center gap-2" onContextMenu={onContextMenu}>
      {ring}
      <button type="button" onClick={(e) => { e.stopPropagation(); preview.close(); ctx.onOpen(item.id); }}
        className={`btd-agenda-item-title min-w-0 text-left text-body-sm-regular hover:underline ${done ? 'text-tertiary line-through' : 'text-primary'}`}>{item.name}</button>
      {showDue && item.target_date && <span className="ml-auto shrink-0 text-caption-md-regular text-danger-primary">{fmt(item.target_date, { month: 'short', day: 'numeric' })}</span>}
      {card}
    </div>
  );
}

/** A work item's short card, as an event's: key and project, title, state, priority, dates, labels and the start of its description. */
function ItemPreview({ ctx, item, anchor, open, onClose }: { ctx: Ctx; item: WorkItem; anchor: React.RefObject<HTMLElement | null>; open: boolean; onClose: () => void }) {
  if (!open) return null;
  const state = ctx.feed.states.find((s) => s.id === item.state_id);
  const project = ctx.feed.projects.find((p) => p.id === item.project_id);
  const labels = ctx.feed.labels.filter((l) => item.label_ids.includes(l.id));
  const day = (d: string) => fmt(d, { weekday: 'short', month: 'short', day: 'numeric' });
  return (
    <Popover open onOpenChange={(next) => { if (!next) onClose(); }}>
      <PopoverContent anchor={anchor} data-btd-event="" data-btd-preview="" initialFocus={false} finalFocus={false}>
        <div className="btd-event-details text-body-sm-regular">
          <p className="text-caption-sm-medium text-tertiary">{item.key}{project ? ` · ${project.name}` : ''}</p>
          <h3 className="text-h6-semibold text-primary">{item.name}</h3>
          <dl className="btd-event-facts">
            <dt>State</dt><dd className="flex items-center gap-1.5"><StateIcon state={state} />{state?.name ?? 'No state'}</dd>
            {item.priority !== 'none' && <><dt>Priority</dt><dd className="flex items-center gap-1.5"><PriorityIcon priority={item.priority} />{PRIORITY_TITLES[item.priority]}</dd></>}
            {item.target_date && <><dt>Due</dt><dd>{day(item.target_date)}</dd></>}
            {item.start_date && item.start_date !== item.target_date && <><dt>Starts</dt><dd>{day(item.start_date)}</dd></>}
            {item.completed_at && <><dt>Done</dt><dd>{day(localDay(new Date(item.completed_at)))}</dd></>}
            {labels.length > 0 && <><dt>Labels</dt><dd>{labels.map((l) => l.name).join(', ')}</dd></>}
          </dl>
          {item.description.trim() && <p className="btd-event-description text-body-xs-regular text-secondary">{item.description}</p>}
        </div>
      </PopoverContent>
    </Popover>
  );
}

/**
 * A preview that follows the pointer: it opens after a short rest on an entry and closes the
 * moment the pointer leaves, presses or the page scrolls, so it never hides the next entry.
 * Moving straight on to a neighbour opens its preview at once, as tooltips do.
 */
let previewClosedAt = 0;
function useHoverPreview(delay = 350) {
  const [open, setOpen] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const close = () => { clearTimeout(timer.current); setOpen((was) => { if (was) previewClosedAt = Date.now(); return false; }); };
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    if (!open) return;
    const away = () => close();
    window.addEventListener('wheel', away, { passive: true, capture: true });
    window.addEventListener('scroll', away, true);
    return () => { window.removeEventListener('wheel', away, { capture: true }); window.removeEventListener('scroll', away, true); };
  }, [open]);
  return { open, close, bind: {
    onPointerEnter: (e: React.PointerEvent) => {
      if (e.pointerType !== 'mouse' || e.buttons) return;
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setOpen(true), Date.now() - previewClosedAt < 400 ? 60 : delay);
    },
    onPointerLeave: close,
    onPointerDown: close,
  } };
}

/** An event: a coloured bar and its title; all-day events are a tinted band, as in calendar apps. */
function EventLine({ ctx, event, compact, block }: { ctx: Ctx; event: CalendarEvent; compact?: boolean; block?: boolean }) {
  const color = ctx.feed && calendarColor(event);
  const onContextMenu = ctx.eventMenu?.(event);
  const live = ctx.now !== undefined && joinable(event, ctx.now);
  // Holidays and birthdays read as quiet text, not a band.
  const quiet = event.allDay && isQuietCalendar(event.calendarId);
  if (block && quiet) return (
    <EventPopover event={event} onContextMenu={onContextMenu} onClick={() => ctx.openEvent?.(event)} shown={isShown(ctx, event)}>
      <span className="btd-calendar-entry btd-quiet-event flex h-6 min-w-0 items-center px-1 text-body-xs-regular" data-pending={event.pending || undefined}><span className="min-w-0 truncate">{event.title}</span></span>
    </EventPopover>
  );
  if (block) {
    return (
      <EventPopover event={event} onContextMenu={onContextMenu} onClick={() => ctx.openEvent?.(event)} shown={isShown(ctx, event)}>
        <span className="btd-calendar-entry flex h-8 min-w-0 items-center gap-1.5 rounded-md px-1 text-body-xs-regular" data-kind={event.kind} data-pending={event.pending || undefined}
          style={event.allDay ? { background: `color-mix(in srgb, ${color} 22%, transparent)` } : undefined}>
          {event.kind ? <KindIcon event={event} /> : <span className="h-3.5 w-0.5 shrink-0 rounded-sm" style={{ background: color }} />}
          <span className="min-w-0 truncate text-primary">{event.title}</span>
          {!event.allDay && <span className="btd-month-event-time">{live ? <VideoOutline className="size-3 text-accent-primary" /> : time(event.start)}</span>}
        </span>
      </EventPopover>
    );
  }
  return (
    <EventPopover event={event} onContextMenu={onContextMenu} onClick={() => ctx.openEvent?.(event)} shown={isShown(ctx, event)}>
      <span className="btd-agenda-event" data-kind={event.kind} data-pending={event.pending || undefined} data-quiet={quiet || undefined}>
        {event.kind ? <KindIcon event={event} /> : quiet ? null : <span className="btd-event-dot" style={{ background: color }} />}
        <span className="min-w-0 flex-1">
          {!event.allDay && !compact && <span className="btd-agenda-event-time">{time(event.start)} – {time(event.end)}</span>}
          <span className="btd-agenda-event-title">{event.title}</span>
          {event.location && <span className="btd-agenda-event-location">{event.location}</span>}
        </span>
        {live && <JoinButton event={event} />}
        {!live && event.item && ctx.startItem && !event.allDay && <StartBlockButton ctx={ctx} event={event} />}
      </span>
    </EventPopover>
  );
}
/** Starts the timer on the work item a block of time is for. */
function StartBlockButton({ ctx, event, small }: { ctx: Ctx; event: CalendarEvent; small?: boolean }) {
  const item = ctx.feed.items.find((i) => i.id === event.item);
  if (!item || !ctx.startItem) return null;
  return <span role="button" tabIndex={0} className={`btd-join btd-block-start ${small ? 'btd-join-small' : ''}`} title={`Start the timer on ${item.key}`} aria-label={`Start the timer on ${item.key}`}
    onClick={(e) => { e.stopPropagation(); ctx.startItem!(item.id); }} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); ctx.startItem!(item.id); } }}>
    <PlayOutline className="size-3" />{small ? null : 'Start'}</span>;
}

/** Focus time, out of office and working location carry their own mark instead of the calendar's. */
function KindIcon({ event }: { event: CalendarEvent }) {
  const Icon = event.kind === 'focusTime' ? MoonOutline : event.kind === 'outOfOffice' ? CloudOffOutline
    : event.workingLocation?.type === 'home' ? HomeOutline : event.workingLocation?.type === 'office' ? BuildingOutline : PinOutline;
  return <Icon aria-hidden className="btd-kind-icon size-3.5 shrink-0" />;
}
/** Join, on an event that is on or starts within ten minutes. A link of its own, so it opens the meeting rather than the event. */
export function JoinButton({ event, small }: { event: CalendarEvent; small?: boolean }) {
  return <a href={event.meeting!} target="_blank" rel="noopener noreferrer" className={`btd-join ${small ? 'btd-join-small' : ''}`} onClick={(e) => e.stopPropagation()}
    title={`Join ${MEETING_NAMES[event.meetingProvider ?? 'other']}`}><VideoOutline className="size-3" />{small ? null : 'Join'}</a>;
}
/** Where the owner works that day, in a day's header. */
function WorkingChip({ ctx, event }: { ctx: Ctx; event: CalendarEvent }) {
  const label = event.workingLocation?.type === 'home' ? 'Home' : event.workingLocation?.label || (event.workingLocation?.type === 'office' ? 'Office' : 'Elsewhere');
  return (
    <button type="button" className="btd-working-chip" data-pending={event.pending || undefined} onClick={(e) => { e.stopPropagation(); ctx.openEvent?.(event); }} onContextMenu={ctx.eventMenu?.(event)}
      title={`Working from ${label}`} aria-label={`Working from ${label}`}><KindIcon event={event} /><span className="truncate">{label}</span></button>
  );
}
const working = (events: CalendarEvent[]) => events.filter((e) => e.kind === 'workingLocation');
const notWorking = (events: CalendarEvent[]) => events.filter((e) => e.kind !== 'workingLocation');

/** A Google Task: a square box that completes or reopens it, and its title, which opens it in the panel. */
function TaskLine({ ctx, task, block }: { ctx: Ctx; task: GoogleTask; block?: boolean }) {
  const shown = ctx.shownTask?.id === task.id && ctx.shownTask.listId === task.listId;
  return (
    <div className={`btd-gtask ${block ? 'btd-calendar-entry h-8 rounded-md px-1' : ''}`} data-done={task.done || undefined} data-pending={task.pending || undefined} data-shown={shown || undefined}>
      <button type="button" role="checkbox" aria-checked={task.done} aria-label={`${task.done ? 'Reopen' : 'Complete'} ${task.title}`} className="btd-gtask-box"
        onClick={(e) => { e.stopPropagation(); ctx.toggleTask?.(task); }} />
      <button type="button" className="btd-gtask-title min-w-0 truncate text-left" onClick={(e) => { e.stopPropagation(); ctx.openTask?.({ task }); }} title={task.notes ?? task.title}>{task.title || 'Untitled task'}</button>
    </div>
  );
}

/** The extra time zones beside the hours: add up to three, take one off. */
function ZoneMenu() {
  const zones = useExtraZones();
  const [adding, setAdding] = useState(false);
  const all = useMemo(() => allZones(), []);
  return (
    <Popover open={adding} onOpenChange={setAdding}>
      <PopoverTrigger render={<IconButton label={zones.length ? `Time zones: ${zones.map(zoneCity).join(', ')}` : 'Add a time zone'}><GlobeOutline /></IconButton>} />
      <PopoverContent>
        <div className="btd-zone-menu">
          <p className="text-caption-sm-medium text-tertiary">Hours shown</p>
          <ul>
            <li><span>{zoneCity(LOCAL_ZONE)}</span><span className="text-tertiary">{zoneAbbreviation(LOCAL_ZONE)} · yours</span></li>
            {zones.map((z) => <li key={z}><span>{zoneCity(z)}</span><span className="text-tertiary">{zoneAbbreviation(z)}</span>
              <IconButton label={`Remove ${zoneCity(z)}`} onClick={() => removeZone(z)}><CloseOutline /></IconButton></li>)}
          </ul>
          {zones.length < MAX_ZONES && <label className="grid gap-1 text-caption-sm-regular text-secondary">Add a zone
            <select className="btd-field" aria-label="Add a time zone" value="" onChange={(e) => { if (e.target.value) addZone(e.target.value); }}>
              <option value="">Choose a city…</option>
              {all.filter((z) => z !== LOCAL_ZONE && !zones.includes(z)).map((z) => <option key={z} value={z}>{z.replace(/_/g, ' ')} ({zoneAbbreviation(z)})</option>)}
            </select></label>}
        </div>
      </PopoverContent>
    </Popover>
  );
}
/** Google calendar colours are not in the per-day answer; a stable hue per calendar stands in. */
export function calendarColor(event: CalendarEvent) {
  let hash = 0;
  for (const c of event.calendarId) hash = (hash * 31 + c.charCodeAt(0)) >>> 0;
  return `hsl(${hash % 360} 55% 60%)`;
}

const guestSummary = (event: CalendarEvent) => {
  const people = (event.attendees ?? []).filter((a) => !a.self && !a.resource);
  const going = people.filter((a) => a.response === 'accepted').length;
  return `${people.slice(0, 3).map((a) => a.name ?? a.email.split('@')[0]).join(', ')}${people.length > 3 ? ` and ${people.length - 3} more` : ''}${going ? ` · ${going} going` : ''}`;
};
/** When an event is, as the popover and Copy Time say it. */
function eventWhen(event: CalendarEvent) {
  return event.allDay
    ? (addDays(event.start, 1) === event.end ? fmt(event.start, { weekday: 'long', month: 'long', day: 'numeric' }) : `${fmt(event.start, { month: 'short', day: 'numeric' })} – ${fmt(addDays(event.end, -1), { month: 'short', day: 'numeric' })}`)
    : `${new Date(event.start).toLocaleDateString(LOCALE, { weekday: 'short', month: 'short', day: 'numeric' })}, ${time(event.start)} – ${time(event.end)}`;
}

/**
 * An event's short card shows under it while the pointer rests on it, and goes the moment the
 * pointer moves off (useHoverPreview). A click opens the event in full in the right panel
 * instead (EventPanel.tsx); where there is no panel, a click or Enter pins the card open.
 */
function EventPopover({ event, children, onClick, onContextMenu, shown }: { event: CalendarEvent; children: ReactNode; onClick?: () => void; onContextMenu?: (e: React.MouseEvent) => void; shown?: boolean }) {
  const when = eventWhen(event);
  const preview = useHoverPreview();
  const [pinned, setPinned] = useState(false);
  return (
    <Popover open={(pinned || preview.open) && !shown} onOpenChange={(next) => { if (!next) { setPinned(false); preview.close(); } }}>
      <PopoverTrigger openOnClick={false} render={<button type="button" data-no-tip="" data-shown={shown || undefined} onContextMenu={onContextMenu} {...preview.bind}
        onClick={(e) => { e.stopPropagation(); preview.close(); if (onClick) onClick(); else setPinned((p) => !p); }} className="btd-event-trigger block w-full min-w-0 rounded text-left hover:bg-layer-1-hover">{children}</button>} />
      <PopoverContent data-btd-event="" data-btd-preview={pinned ? undefined : ''} initialFocus={pinned} finalFocus={pinned}>
        <div className="btd-event-details text-body-sm-regular">
          <div className="flex items-start gap-2">
            <span className="btd-event-dot" style={{ background: calendarColor(event) }} />
            <h3 className="text-h6-semibold text-primary">{event.title}</h3>
          </div>
          {event.location && <p className="text-secondary">{event.location}</p>}
          <dl className="btd-event-facts">
            <dt>{event.allDay ? 'All day' : 'When'}</dt><dd>{when}</dd>
            {!event.allDay && <><dt>Duration</dt><dd>{hours(Math.max(0, (Date.parse(event.end) - Date.parse(event.start)) / 1000))}</dd></>}
            {event.recurring && <><dt>Repeats</dt><dd>Yes</dd></>}
            {event.attendees && event.attendees.some((a) => !a.self && !a.resource) && <><dt>Guests</dt><dd>{guestSummary(event)}</dd></>}
            {event.meeting && <><dt>Video</dt><dd>{MEETING_NAMES[event.meetingProvider ?? 'other']}</dd></>}
            {event.pending && <><dt>Sync</dt><dd>Waiting to go to Google</dd></>}
          </dl>
          {event.description && <p className="btd-event-description text-body-xs-regular text-secondary">{event.description}</p>}
          {pinned && <div className="flex gap-3">
            {event.meeting && <a href={event.meeting} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-accent-primary"><VideoOutline className="size-3.5" />Join {MEETING_NAMES[event.meetingProvider ?? 'other']}</a>}
            {event.link && <a href={event.link} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-accent-primary"><LinkOutline className="size-3.5" />Google Calendar</a>}
          </div>}
        </div>
      </PopoverContent>
    </Popover>
  );
}

/** Runs `cancel` on Escape while `active`, before anything else hears the key. */
function useEscape(active: boolean, cancel: () => void) {
  const latest = useRef(cancel);
  latest.current = cancel;
  useEffect(() => {
    if (!active) return;
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); latest.current(); } };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [active]);
}

/**
 * Calls `onStep` once per horizontal two-finger swipe. A swipe is a run of wheel events
 * mostly sideways; it fires after 60px, then waits for the run (and its momentum) to stop,
 * so one swipe turns one page. Vertical scrolling and pinching pass through.
 */
function useSwipe(ref: { current: HTMLElement | null }, onStep: (direction: 1 | -1) => void, onDrag: (dx: number) => void, onRelease: () => void) {
  const latest = useRef({ onStep, onDrag, onRelease });
  latest.current = { onStep, onDrag, onRelease };
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    let sum = 0, fired = false, idle: ReturnType<typeof setTimeout> | undefined, rest: ReturnType<typeof setTimeout> | undefined;
    // A swipe that has not turned the page lets it go back once the fingers stop.
    const release = () => { clearTimeout(rest); if (!fired && sum) { sum = 0; latest.current.onRelease(); } };
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey) return;
      clearTimeout(idle);
      idle = setTimeout(() => { release(); sum = 0; fired = false; }, 200);
      const dx = e.deltaX * (e.deltaMode === 1 ? 16 : 1);
      if (Math.abs(dx) <= Math.abs(e.deltaY)) { release(); return; }
      e.preventDefault();
      if (fired) return;
      sum += dx;
      clearTimeout(rest);
      if (Math.abs(sum) >= 60) { fired = true; latest.current.onStep(sum > 0 ? 1 : -1); }
      else { latest.current.onDrag(sum); rest = setTimeout(release, 110); }
    };
    node.addEventListener('wheel', onWheel, { passive: false });
    return () => { node.removeEventListener('wheel', onWheel); clearTimeout(idle); clearTimeout(rest); };
  }, [ref]);
}

const WIDE = { from: '2000-01-01', to: '2100-12-31' };
/**
 * Search results on a sheet over the lower half of the grid: exact matches from any date,
 * then loose matches in the days on screen, then loose matches on every other date. Events
 * beyond the loaded days come from the server's whole copy, fetched as the sheet opens.
 */
function SearchSheet({ ctx, api, query, from, to, view, onClose }: { ctx: Ctx; api: () => BtdClient; query: string; from: string; to: string; view: string; onClose: () => void }) {
  const [all, setAll] = useState<{ events: CalendarEvent[]; loading: boolean; error: string | null }>({ events: [], loading: true, error: null });
  useEffect(() => {
    let live = true;
    api().calendarEvents(WIDE.from, WIDE.to).then(({ events }) => { if (live) setAll({ events, loading: false, error: null }); },
      (error) => { if (live) setAll((a) => ({ ...a, loading: false, error: error instanceof Error ? error.message : String(error) })); });
    return () => { live = false; };
  }, [api]);
  // Google's own search reaches events btd does not keep (older than a month, further than three).
  const [remote, setRemote] = useState<{ query: string; events: CalendarEvent[]; loading: boolean; failed: string | null }>({ query: '', events: [], loading: false, failed: null });
  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) return;
    let live = true;
    setRemote((r) => ({ ...r, loading: true }));
    const timer = setTimeout(() => {
      api().calendarSearch(q).then((r) => { if (live) setRemote({ query: q, events: r.events, loading: false, failed: r.failed.length ? r.failed.join(', ') : null }); },
        (e) => { if (live) setRemote({ query: q, events: [], loading: false, failed: e instanceof Error ? e.message : String(e) }); });
    }, 350);
    return () => { live = false; clearTimeout(timer); };
  }, [api, query]);
  const loaded = [...ctx.days.values()].flatMap((d) => d.events ?? []);
  const hits = useMemo(() => searchCalendar({ query, items: ctx.feed.items, states: ctx.feed.states, events: [...loaded, ...all.events, ...remote.events],
    from, to, anchor: ctx.selected, timeZone: ZONE }).slice(0, 200), [query, ctx.feed, ctx.days, all.events, remote.events, from, to, ctx.selected]);
  const groups: { tier: SearchTier; label: string }[] = [
    { tier: 'exact', label: 'Matches' }, { tier: 'inView', label: `Similar in ${view}` }, { tier: 'elsewhere', label: 'Similar on other dates' }];
  const year = ctx.today.slice(0, 4);
  const dateLabel = (day: string | null) => !day ? 'No date' : day === ctx.today ? 'Today'
    : fmt(day, { weekday: 'short', month: 'short', day: 'numeric', ...(day.slice(0, 4) !== year ? { year: 'numeric' } : {}) });
  const row = (hit: SearchHit) => {
    const go = () => { if (hit.day) ctx.select(hit.day); };
    const date = <span className="w-32 shrink-0 text-caption-sm-regular text-tertiary">{dateLabel(hit.day)}</span>;
    if (hit.kind === 'event') {
      const e = hit.event;
      return (
        <li key={'e' + e.calendarId + e.id}>
          <EventPopover event={e} onClick={() => { go(); ctx.openEvent?.(e); }}>
            <span className="btd-search-row">
              {date}
              <span className="btd-event-dot" style={{ background: calendarColor(e) }} />
              <span className="min-w-0 truncate text-body-sm-regular text-primary">{e.title}</span>
              <span className="ml-auto shrink-0 truncate text-caption-sm-regular text-tertiary">{e.allDay ? 'All day' : time(e.start)}{e.location ? ` · ${e.location}` : ''}</span>
            </span>
          </EventPopover>
        </li>
      );
    }
    const item = hit.item, state = ctx.feed.states.find((s) => s.id === item.state_id), closed = state ? isClosedGroup(state.group) : false;
    return (
      <li key={'i' + item.id}>
        <button type="button" className="btd-search-row w-full text-left hover:bg-layer-1-hover" onClick={() => { go(); ctx.onOpen(item.id); }}>
          {date}
          <StateIcon state={state} />
          <span className={`min-w-0 truncate text-body-sm-regular ${closed ? 'text-tertiary line-through' : 'text-primary'}`}>{item.name}</span>
          <span className="ml-auto shrink-0 text-caption-sm-regular text-tertiary">{item.key}</span>
        </button>
      </li>
    );
  };
  return (
    <div role="region" aria-label="Search results" className="btd-search-sheet" onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } }}>
      <header className="flex shrink-0 items-center gap-2 border-b border-subtle px-4 py-2">
        <h3 className="text-body-sm-medium text-primary">{hits.length ? `${hits.length}${hits.length === 200 ? '+' : ''} results for “${query.trim()}”` : `Nothing matches “${query.trim()}”`}</h3>
        {(all.loading || remote.loading) && <span className="text-caption-sm-regular text-tertiary"><LoadingDots>{remote.loading ? 'Searching Google Calendar' : 'Searching every date'}</LoadingDots></span>}
        {!remote.loading && remote.failed && <span className="text-caption-sm-regular text-tertiary">Google did not search {remote.failed}</span>}
        {all.error && <span className="text-caption-sm-regular text-danger-primary">Events beyond these days did not load: {all.error}</span>}
        <span className="flex-1" />
        <IconButton label="Close search" onClick={onClose}><CloseOutline /></IconButton>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
        {groups.map(({ tier, label }) => {
          const list = hits.filter((h) => h.tier === tier);
          return list.length ? (
            <section key={tier} aria-label={label} className="pb-2">
              <h4 className="px-2 py-1 text-caption-sm-medium text-tertiary">{label}</h4>
              <ul>{list.map(row)}</ul>
            </section>
          ) : null;
        })}
      </div>
    </div>
  );
}

function Weather({ day, quiet }: { day: CalendarDay | undefined; quiet?: boolean }) {
  const w = day?.weather;
  if (!w) return null;
  return <span title={w.headline} className={`text-caption-sm-regular ${w.forecast || quiet ? 'text-tertiary' : 'text-secondary'}`}>{WEATHER_GLYPHS[w.glyph] ?? ''} {w.high}°</span>;
}

/** Recorded screen time and the day report score, for past days and today. */
function ScreenFooter({ day }: { day: CalendarDay | undefined }) {
  const total = day?.screenTime?.total;
  if (!total && day?.score == null) return null;
  return (
    <div className="btd-screen-footer flex items-center gap-1.5 text-caption-sm-regular text-tertiary">
      {total ? <span>{hours(total)}</span> : null}
      {day?.score != null && <span className={scoreTone(day.score)}>{day.score}</span>}
    </div>
  );
}

function MonthGrid({ ctx, grid, onDay }: { ctx: Ctx; grid: string[]; onDay: (day: string) => void }) {
  const month = monthOf(ctx.selected);
  const cells = useRef<HTMLDivElement>(null);
  // How many 24px entries fit under the date row; one fewer when "+N more" needs its line.
  const [room, setRoom] = useState(3);
  // Keep the date, overflow action and activity footer visible at every height. Measured before
  // the first paint too, so a view change's transition captures the month as it settles (motion.ts).
  useLayoutEffect(() => {
    const node = cells.current;
    if (!node) return;
    const fit = (height: number) => setRoom(Math.max(0, Math.min(10, Math.floor((height / 6 - 28 - 6) / 26))));
    fit(node.clientHeight);
    const observer = new ResizeObserver(([entry]) => { if (entry) fit(entry.contentRect.height); });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  // A drag from one day to another marks an all-day event across them; the panel's draft keeps the mark.
  const [span, setSpan] = useState<{ anchor: string; over: string; pointer: number } | null>(null);
  useEscape(!!span, () => setSpan(null));
  const dayAt = (e: React.PointerEvent) => (document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-grid-day]') as HTMLElement | null)?.dataset.gridDay;
  const marked = span ? [span.anchor, span.over].sort() as [string, string] : ctx.draft?.allDay ? [ctx.draft.day, ctx.draft.endDay ?? ctx.draft.day] : null;
  const create = ctx.create;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="grid grid-cols-7 border-b border-subtle">
        {grid.slice(0, 7).map((day) => <div key={day} className="px-3 py-3 text-left text-caption-sm-medium text-tertiary">{fmt(day, { weekday: 'short' })}</div>)}
      </div>
      <div ref={cells} className="flex min-h-0 flex-1 flex-col"
        onPointerDown={create && ((e) => { const day = dayAt(e); if (day && e.button === 0 && e.pointerType !== 'touch' && onEmpty(e)) setSpan({ anchor: day, over: day, pointer: e.pointerId }); })}
        onPointerMove={(e) => {
          if (!span || e.pointerId !== span.pointer) return;
          const over = dayAt(e);
          if (!over || over === span.over) return;
          // Held from the first move on, so a plain click still reaches its day.
          if (!e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.setPointerCapture(e.pointerId);
          setSpan({ ...span, over });
        }}
        onPointerUp={() => {
          if (!span) return;
          setSpan(null);
          if (span.over !== span.anchor) { const [from, to] = [span.anchor, span.over].sort() as [string, string]; create?.({ day: from, allDay: true, endDay: to }); }
        }}
        onPointerCancel={() => setSpan(null)}>
        {/* Six week rows, so a week can morph into the Week view (motion.ts). */}
        {[0, 1, 2, 3, 4, 5].map((week) => <div key={week} className="btd-month-row grid min-h-0 flex-1 grid-cols-7">{grid.slice(week * 7, week * 7 + 7).map((day) => {
          const data = ctx.days.get(day), placed = ctx.placed.get(day) ?? { due: [], done: [] };
          const all = ctx.eventsOn(day), events = notWorking(all), allDay = events.filter((e) => e.allDay), timed = events.filter((e) => !e.allDay);
          const tasks = ctx.tasksOn?.(day) ?? [], where = working(all)[0];
          // Items due come before timed events, so what is due is not hidden behind "+N more".
          const rows: ReactNode[] = [
            ...allDay.map((e) => <EventLine key={e.id} ctx={ctx} event={e} block />),
            ...placed.due.map((i) => <ItemLine key={i.id} ctx={ctx} item={i} block />),
            ...tasks.filter((t) => !t.done).map((t) => <TaskLine key={t.listId + t.id} ctx={ctx} task={t} block />),
            ...timed.map((e) => <EventLine key={e.id} ctx={ctx} event={e} block />),
            ...placed.done.map((i) => <ItemLine key={i.id} ctx={ctx} item={i} done block />),
            ...tasks.filter((t) => t.done).map((t) => <TaskLine key={t.listId + t.id} ctx={ctx} task={t} block />),
          ];
          const shown = rows.length <= room ? rows : rows.slice(0, Math.max(0, room - 1)), more = rows.length - shown.length;
          const isToday = day === ctx.today, isSelected = day === ctx.selected, inMonth = monthOf(day) === month;
          return (
            <div key={day} data-grid-day={day} data-selected={isSelected} data-outside={!inMonth} data-marked={(marked && day >= marked[0] && day <= marked[1]) || undefined}
              onClick={() => ctx.select(day)} onContextMenu={ctx.dayMenu?.(day)} onDoubleClick={create && ((e) => { if (onEmpty(e)) create({ day, allDay: true }); })}
              className="btd-month-cell flex min-h-0 min-w-0 flex-col gap-0.5 overflow-hidden border-b border-r border-subtle px-1.5 pb-1.5">
              <div className={`flex h-7 shrink-0 items-center gap-1.5 text-caption-sm-regular ${inMonth ? 'text-primary' : 'text-tertiary'}`}>
                <button type="button" className="btd-date" aria-current={isToday ? 'date' : undefined} aria-pressed={isSelected}
                  aria-label={`Select ${fmt(day, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}`} onClick={() => ctx.select(day)}>
                  {Number(day.slice(8))}
                </button>
                {day.endsWith('-01') && <span className="font-medium">{fmt(day, { month: 'short' })}</span>}
                {where && <span className="btd-month-where" title={`Working from ${where.title}`}><KindIcon event={where} /></span>}
                <span className="flex-1" />
                {/* Screen time and score share the date row, so every other line holds an entry. */}
                {day <= ctx.today && <ScreenFooter day={data} />}
                <Weather day={data} />
              </div>
              {shown}
              {more > 0 && <button type="button" onClick={(e) => { e.stopPropagation(); onDay(day); }} className="btd-month-more">+{more} more</button>}
            </div>
          );
        })}</div>)}
      </div>
    </div>
  );
}

function TimeGrid({ ctx, grid }: { ctx: Ctx; grid: string[] }) {
  const scroller = useRef<HTMLDivElement>(null);
  const [now, setNow] = useState(() => new Date());
  useEffect(() => { const timer = setInterval(() => setNow(new Date()), 60_000); return () => clearInterval(timer); }, []);
  // Open at eight in the morning, or just before now on today.
  // Turning the page keeps the hours in view, so the slide reads as one surface moving.
  useLayoutEffect(() => { if (scroller.current) scroller.current.scrollTop = Math.max(0, (grid.includes(ctx.today) ? now.getHours() - 1 : 8)) * HOUR; }, []);
  // A drag down a day's column marks a new event's span in quarter hours; a double-click starts an hour there.
  const [drag, setDrag] = useState<{ day: string; anchor: number; from: number; to: number; y: number; moved: boolean; pointer: number } | null>(null);
  useEscape(!!drag, () => setDrag(null));
  const create = ctx.create;
  const minuteAt = (e: React.MouseEvent, column: HTMLElement) => Math.max(0, Math.min(24 * 60, (e.clientY - column.getBoundingClientRect().top) / HOUR * 60));
  const dragHandlers = (day: string) => create ? {
    onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0 || e.pointerType === 'touch' || !onEmpty(e)) return;
      const anchor = Math.min(24 * 60 - SNAP, Math.floor(minuteAt(e, e.currentTarget) / SNAP) * SNAP);
      setDrag({ day, anchor, from: anchor, to: anchor + SNAP, y: e.clientY, moved: false, pointer: e.pointerId });
    },
    onPointerMove: (e: React.PointerEvent<HTMLDivElement>) => {
      if (!drag || drag.day !== day || e.pointerId !== drag.pointer) return;
      const moved = drag.moved || Math.abs(e.clientY - drag.y) > 4;
      if (!moved) return;
      if (!e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.setPointerCapture(e.pointerId);
      // Near the scroller's edges the hours scroll on, so a long span fits one drag.
      const box = scroller.current?.getBoundingClientRect();
      if (box && scroller.current) { if (e.clientY > box.bottom - 32) scroller.current.scrollTop += 12; else if (e.clientY < box.top + 32) scroller.current.scrollTop -= 12; }
      const m = minuteAt(e, e.currentTarget);
      const down = m >= drag.anchor;
      setDrag({ ...drag, moved, from: down ? drag.anchor : Math.floor(m / SNAP) * SNAP, to: down ? Math.min(24 * 60, Math.max(drag.anchor + SNAP, Math.ceil(m / SNAP) * SNAP)) : drag.anchor + SNAP });
    },
    onPointerUp: () => { if (!drag) return; setDrag(null); if (drag.moved) create({ day, start: drag.from, end: drag.to }); },
    onPointerCancel: () => setDrag(null),
    onDoubleClick: (e: React.MouseEvent<HTMLDivElement>) => {
      if (!onEmpty(e)) return;
      const start = Math.min(23 * 60, Math.floor(minuteAt(e, e.currentTarget) / 30) * 30);
      create({ day, start, end: start + 60 });
    },
  } : {};
  const ghostOn = (day: string) => drag?.moved && drag.day === day ? drag
    : ctx.draft && !ctx.draft.allDay && ctx.draft.start !== undefined && ctx.draft.day === day ? { from: ctx.draft.start, to: ctx.draft.end ?? ctx.draft.start + 60 } : null;
  // A work item dragged over the hours: where its block would go.
  const [dropping, setDropping] = useState<{ day: string; from: number; minutes: number } | null>(null);
  const dropHandlers = (day: string) => ctx.blockItem ? {
    onDragOver: (e: React.DragEvent<HTMLDivElement>) => {
      if (!e.dataTransfer.types.includes(ITEM_DRAG)) return;
      e.preventDefault(); e.dataTransfer.dropEffect = 'copy';
      const from = Math.min(24 * 60 - SNAP, Math.round(minuteAt(e, e.currentTarget) / SNAP) * SNAP);
      if (dropping?.day !== day || dropping.from !== from) setDropping({ day, from, minutes: dragging.id ? blockLength(dragging.id) : 60 });
    },
    onDragLeave: (e: React.DragEvent<HTMLDivElement>) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropping(null); },
    onDrop: (e: React.DragEvent<HTMLDivElement>) => {
      const id = e.dataTransfer.getData(ITEM_DRAG);
      setDropping(null);
      if (!id) return;
      e.preventDefault();
      ctx.blockItem!(id, day, Math.min(24 * 60 - SNAP, Math.round(minuteAt(e, e.currentTarget) / SNAP) * SNAP));
    },
  } : {};
  // An event's bottom edge, dragged: its new end, in minutes from the day's start, shown as it moves.
  const [resizing, setResizing] = useState<{ event: CalendarEvent; day: string; top: number; end: number; pointer: number } | null>(null);
  useEscape(!!resizing, () => setResizing(null));
  const place = usePlace();
  // Extra zones each get an hour column, left of the owner's own (zones.ts).
  const zones = useExtraZones();
  const gutters = [...zones].reverse();
  const columns = `${gutters.map(() => '3rem ').join('')}3.5rem repeat(${grid.length}, minmax(0, 1fr))`;
  const noon = new Date(`${grid[0]}T12:00:00`);
  const minuteNow = now.getHours() * 60 + now.getMinutes();
  return (
    <div className="btd-time-grid flex min-h-0 flex-1 flex-col">
      <div className="grid border-b border-subtle" style={{ gridTemplateColumns: columns }}>
        {gutters.map((z) => <div key={z} className="btd-zone-head" title={z}>{zoneAbbreviation(z, noon)}</div>)}
        <div className="btd-zone-head" title={LOCAL_ZONE}>{gutters.length ? zoneAbbreviation(LOCAL_ZONE, noon) : ''}</div>
        {grid.map((day) => {
          const where = working(ctx.eventsOn(day))[0];
          return (
            <div key={day} data-head-day={day} className={`btd-time-head flex min-w-0 flex-col gap-0.5 px-2 py-1.5 ${day === ctx.selected ? 'bg-layer-1-selected' : ''}`} onContextMenu={ctx.dayMenu?.(day)}>
              <button type="button" onClick={() => ctx.select(day)} className="flex w-full items-baseline gap-1.5 text-left">
                <span className="text-caption-sm-medium text-tertiary">{fmt(day, { weekday: 'short' })}</span>
                <span className={`btd-time-head-date text-body-sm-medium ${day === ctx.today ? 'is-today' : 'text-primary'}`}>{Number(day.slice(8))}</span>
                <span className="ml-auto"><Weather day={ctx.days.get(day)} /></span>
              </button>
              {where && <WorkingChip ctx={ctx} event={where} />}
            </div>
          );
        })}
      </div>
      {/* All-day events, the items due that day, and Google Tasks. */}
      <div className="grid max-h-32 overflow-y-auto border-b border-subtle" style={{ gridTemplateColumns: columns }}>
        {gutters.map((z) => <div key={z} />)}
        <div className="px-1 py-1 text-right text-caption-sm-regular text-tertiary">all day</div>
        {grid.map((day) => {
          const placed = ctx.placed.get(day) ?? { due: [], done: [] };
          return (
            <div key={day} data-allday-day={day} className="min-w-0 space-y-0.5 border-l border-subtle p-1" onContextMenu={ctx.dayMenu?.(day)}
              data-marked={(ctx.draft?.allDay && day >= ctx.draft.day && day <= (ctx.draft.endDay ?? ctx.draft.day)) || undefined}
              onDoubleClick={create && ((e) => { if (onEmpty(e)) create({ day, allDay: true }); })}>
              {notWorking(ctx.eventsOn(day)).filter((e) => e.allDay).map((e) => <EventLine key={e.id} ctx={ctx} event={e} block />)}
              {placed.due.map((i) => <ItemLine key={i.id} ctx={ctx} item={i} block />)}
              {(ctx.tasksOn?.(day) ?? []).map((t) => <TaskLine key={t.listId + t.id} ctx={ctx} task={t} block />)}
              {placed.done.map((i) => <ItemLine key={i.id} ctx={ctx} item={i} done block />)}
            </div>
          );
        })}
      </div>
      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto">
        <div className="relative grid" style={{ gridTemplateColumns: columns, height: 24 * HOUR }}>
          {gutters.map((zone) => (
            <div key={zone} className="btd-zone-gutter relative" aria-label={`Hours in ${zoneCity(zone)}`}>
              {Array.from({ length: 23 }, (_, h) => {
                const at = new Date(`${grid[0]}T${String(h + 1).padStart(2, '0')}:00:00`);
                const there = zonedClock(at, zone);
                const label = new Date(2026, 0, 1, Math.floor(there.minutes / 60), there.minutes % 60).toLocaleTimeString(LOCALE, there.minutes % 60 ? { hour: 'numeric', minute: '2-digit' } : { hour: 'numeric' });
                return <span key={h} className="absolute right-1.5 -translate-y-1/2 text-caption-sm-regular text-tertiary" style={{ top: (h + 1) * HOUR }}>{label}</span>;
              })}
            </div>
          ))}
          <div className="relative">
            {Array.from({ length: 23 }, (_, h) => (
              <span key={h} className="absolute right-2 -translate-y-1/2 text-caption-sm-regular text-tertiary" style={{ top: (h + 1) * HOUR }}>
                {new Date(2026, 0, 1, h + 1).toLocaleTimeString(LOCALE, { hour: 'numeric' })}</span>
            ))}
            {grid.includes(ctx.today) && <span aria-hidden className="btd-now-label" style={{ top: minuteNow * HOUR / 60 }}>{now.toLocaleTimeString(LOCALE, { hour: 'numeric', minute: '2-digit' })}</span>}
          </div>
          {grid.map((day) => { const ghost = ghostOn(day); const sun = place ? sunTimes(day, place.lat, place.lon) : null;
            const midnight = new Date(`${day}T00:00:00`).getTime(); const minuteOf = (d: Date) => Math.max(0, Math.min(24 * 60, (d.getTime() - midnight) / 60_000));
            return (
            <div key={day} className="btd-time-column relative border-l border-subtle" data-today={day === ctx.today || undefined} onContextMenu={ctx.dayMenu?.(day)} {...dragHandlers(day)} {...dropHandlers(day)}
              style={{ backgroundImage: `repeating-linear-gradient(to bottom, transparent 0 ${HOUR - 1}px, var(--btd-divider) ${HOUR - 1}px ${HOUR}px)` }}>
              {/* Night, before sunrise and after sunset, where the device's place is known. */}
              {sun?.rise && <div aria-hidden className="btd-night" style={{ top: 0, height: minuteOf(sun.rise) * HOUR / 60 }} />}
              {sun?.set && <div aria-hidden className="btd-night" style={{ top: minuteOf(sun.set) * HOUR / 60, bottom: 0 }} />}
              {layoutTimed(ctx.eventsOn(day), day, ZONE).map((block) => {
                const sized = resizing && resizing.event.id === block.event.id && resizing.event.calendarId === block.event.calendarId && resizing.day === day ? resizing : null;
                const height = sized ? sized.end - block.top : block.height;
                const color = calendarColor(block.event), tall = height * HOUR / 60;
                const resize = ctx.resizeEvent?.(block.event);
                const live = joinable(block.event, now.getTime());
                const past = Date.parse(block.event.end) < now.getTime();
                return (
                  <div key={block.event.id} className="absolute px-0.5" style={{ top: block.top * HOUR / 60, height: Math.max(18, tall),
                    left: `${(block.column / block.columns) * 100}%`, width: `${100 / block.columns}%` }}>
                    <EventPopover event={block.event} onContextMenu={ctx.eventMenu?.(block.event)} onClick={() => { if (!resizing) ctx.openEvent?.(block.event); }} shown={isShown(ctx, block.event) || !!sized}>
                      <span className="btd-timed-event flex h-full flex-col overflow-hidden rounded-md border-l-2 px-1.5 py-0.5 text-caption-sm-regular" data-kind={block.event.kind} data-pending={block.event.pending || undefined} data-past={past || undefined}
                        data-block={block.event.item ? '' : undefined} data-resizing={sized ? '' : undefined}
                        style={{ borderColor: color, ['--event-color' as string]: color, background: `color-mix(in srgb, ${color} 18%, transparent)`, height: Math.max(18, tall) - 2 }}>
                        <span className="flex items-center gap-1 text-secondary">{block.event.kind && <KindIcon event={block.event} />}{time(block.event.start)}
                          {block.event.meeting && !live && tall >= 36 && <VideoOutline aria-label={MEETING_NAMES[block.event.meetingProvider ?? 'other']} className="ml-auto size-3 shrink-0" />}</span>
                        <span className="btd-timed-event-title text-primary">{block.event.title}</span>
                        {tall >= 70 && block.event.location && <span className="truncate text-secondary">{block.event.location}</span>}
                      </span>
                    </EventPopover>
                    {sized && <span className="btd-resize-label" aria-live="polite">{clockOf(block.top)} – {clockOf(sized.end)} · {hours((sized.end - block.top) * 60)}</span>}
                    {live && <JoinButton event={block.event} small={tall < 36} />}
                    {!live && !sized && block.event.item && ctx.startItem && tall >= 36 && <StartBlockButton ctx={ctx} event={block.event} small={tall < 54} />}
                    {resize && <span aria-hidden className="btd-resize-handle" title="Drag to change the length"
                      onPointerDown={(e) => { if (e.button !== 0) return; e.stopPropagation(); e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId);
                        setResizing({ event: block.event, day, top: block.top, end: block.top + block.height, pointer: e.pointerId }); }}
                      onPointerMove={(e) => {
                        if (!resizing || e.pointerId !== resizing.pointer) return;
                        const column = e.currentTarget.closest('.btd-time-column') as HTMLElement;
                        const end = Math.max(resizing.top + SNAP, Math.min(24 * 60, Math.round(minuteAt(e, column) / SNAP) * SNAP));
                        if (end !== resizing.end) setResizing({ ...resizing, end });
                      }}
                      onPointerUp={(e) => {
                        if (!resizing || e.pointerId !== resizing.pointer) return;
                        const done = resizing; setResizing(null);
                        const end = new Date(midnight + done.end * 60_000);
                        if (Math.abs(end.getTime() - Date.parse(done.event.end)) >= 60_000) resize(done.event, end);
                      }}
                      onPointerCancel={() => setResizing(null)} onClick={(e) => e.stopPropagation()} />}
                  </div>
                );
              })}
              {ghost && (
                <div aria-hidden className="btd-draft-event" style={{ top: ghost.from * HOUR / 60, height: Math.max(12, (ghost.to - ghost.from) * HOUR / 60) }}>
                  <span>New event</span>
                  <span className="btd-draft-event-time">{clockOf(ghost.from)} – {clockOf(ghost.to)} · {hours((ghost.to - ghost.from) * 60)}</span>
                </div>
              )}
              {dropping?.day === day && (
                <div aria-hidden className="btd-draft-event btd-drop-block" style={{ top: dropping.from * HOUR / 60, height: dropping.minutes * HOUR / 60 }}>
                  <span>Block time</span>
                  <span className="btd-draft-event-time">{clockOf(dropping.from)} – {clockOf(dropping.from + dropping.minutes)}</span>
                </div>
              )}
              {day === ctx.today && (
                <div aria-hidden className="btd-now-line" style={{ top: minuteNow * HOUR / 60 }} />
              )}
            </div>
          ); })}
        </div>
      </div>
    </div>
  );
}

/**
 * The calendar's side column on its own: small month, add row, the selected day's screen
 * time and the coming days. The Mac menu bar panel shows this (ui/MenuBarPanel.tsx).
 */
export function CalendarColumn({ feed, items, api, onOpen, store }: { feed: WorkItemFeed; items: ItemsStore; api: () => BtdClient; onOpen: (id: string) => void; store?: DaysStore }) {
  const today = localDay();
  const daysStore = useMemo(() => store ?? new DaysStore(api, ZONE), [api, store]);
  const { days } = useSyncExternalStore(daysStore.subscribe, daysStore.snapshot);
  const [selected, setSelected] = useState(today);
  const grid = visibleDays('month', selected, FIRST_DAY);
  const listDays = dayRange(selected, LIST_DAYS);
  useEffect(() => { void daysStore.load(grid[0]!, grid.at(-1)!); }, [daysStore, grid[0], grid.at(-1)]);
  useEffect(() => { void daysStore.load(listDays[0]!, listDays.at(-1)!); }, [daysStore, listDays[0]]);
  const placed = useMemo(() => itemsByDay(feed, [...new Set([...grid, ...listDays])], today, ZONE, ''), [feed, grid[0], grid.at(-1), listDays[0], today]);
  const toggle = (item: WorkItem) => { const state = steppedState(item, feed.states); if (state) void items.update(item.id, { state_id: state }); };
  const itemMenu = useItemMenu(feed, items, onOpen);
  const ctx: Ctx = { feed, days, eventsOn: (day) => days.get(day)?.events ?? [], placed: placed.byDay, overdue: placed.overdue,
    today, selected, select: setSelected, toggle, onOpen, open: null, itemMenu, eventMenu: (event) => menu(() => eventEntries(event, null)) };
  return <SideColumn ctx={ctx} items={items} listDays={listDays} />;
}

/**
 * The selected day's screen time: the total and score, one bar of categories, and the
 * three largest by name, so the colours read without a key. The rest fold into "Other".
 */
export function ScreenTimeSummary({ total, categories, score }: { total: number; categories: { id: string; label: string; seconds: number }[]; score: number | null }) {
  const top = categories.slice(0, 3);
  const rest = categories.slice(3).reduce((sum, c) => sum + c.seconds, 0);
  const rows = rest > 0 ? [...top, { id: 'rest', label: 'Other', seconds: rest }] : top;
  const color = (id: string) => CATEGORY_COLORS[id] ?? CATEGORY_COLORS.other!;
  return (
    <a href="#screentime" className="btd-screen-summary -mx-2 mt-2 block rounded-md px-2 py-1.5 hover:bg-layer-1-hover" aria-label={`Screen time ${hours(total)}: ${categories.map((c) => `${c.label} ${hours(c.seconds)}`).join(', ')}. Open Screen time`}>
      <div className="flex items-baseline gap-2">
        <span className="text-caption-sm-regular text-secondary">Screen time</span>
        <span className="text-body-sm-semibold tabular-nums text-primary">{hours(total)}</span>
        {score != null && <span className={`ml-auto text-caption-sm-medium tabular-nums ${scoreTone(score)}`}>Score {score}</span>}
      </div>
      <div className="btd-screen-bar mt-2" aria-hidden="true">
        {categories.map((c) => <span key={c.id} style={{ flexGrow: c.seconds, background: color(c.id) }} />)}
      </div>
      <ul className="mt-2 space-y-0.5" aria-hidden="true">
        {rows.map((c) => (
          <li key={c.id} className="flex items-center gap-2 text-caption-sm-regular">
            {c.id === 'rest'
              ? <span className="size-2 shrink-0 rounded-full border border-strong" />
              : <span className="size-2 shrink-0 rounded-full" style={{ background: color(c.id) }} />}
            <span className="min-w-0 flex-1 truncate text-secondary">{c.label}</span>
            <span className="tabular-nums text-tertiary">{hours(c.seconds)}</span>
          </li>
        ))}
      </ul>
    </a>
  );
}

/** Google Tasks with no date, and a row to add one due on the selected day. */
function GoogleTasksSection({ ctx }: { ctx: Ctx }) {
  const [open, setOpen] = useState(() => localStorage.getItem('btd.calendar.gtasks') !== 'closed');
  const undated = ctx.undatedTasks ?? [];
  return (
    <section aria-label="Google Tasks" className="btd-gtasks border-b border-subtle px-4 py-3">
      <div className="flex items-center gap-2">
        <button type="button" aria-expanded={open} className="flex items-center gap-1 text-caption-sm-medium text-secondary"
          onClick={() => { setOpen(!open); localStorage.setItem('btd.calendar.gtasks', open ? 'closed' : 'open'); }}>
          <ChevronDownOutline className={`size-3 transition-transform ${open ? '' : '-rotate-90'}`} />Google Tasks
          {undated.length > 0 && <span className="text-tertiary">· {undated.length} without a date</span>}</button>
        <span className="flex-1" />
        <button type="button" className="text-caption-sm-medium text-accent-primary" onClick={() => ctx.openTask?.({ due: ctx.selected })}>Add</button>
      </div>
      {open && undated.length > 0 && <div className="mt-2 space-y-1">{undated.slice(0, 12).map((t) => <TaskLine key={t.listId + t.id} ctx={ctx} task={t} />)}</div>}
    </section>
  );
}

function SideColumn({ ctx, items, listDays }: { ctx: Ctx; items: ItemsStore; listDays: string[] }) {
  const projects = ctx.feed.projects.filter((p) => !p.archived_on);
  const [projectId, setProjectId] = useState<string | null>(() => localStorage.getItem('btd.calendar.project'));
  const project = projects.find((p) => p.id === projectId) ?? projects[0];
  const busy = new Set(ctx.feed.items.filter((i) => i.target_date && !isClosedGroup(ctx.feed.states.find((s) => s.id === i.state_id)?.group ?? 'backlog')).map((i) => i.target_date!));
  for (const [date, day] of ctx.days) if (day.events?.length) busy.add(date);
  const selectedData = ctx.days.get(ctx.selected);
  const categories = categoryParts(selectedData?.screenTime?.categories ?? {}).sort((a, b) => b.seconds - a.seconds);
  const total = selectedData?.screenTime?.total ?? 0;
  // The selected day, then the days after it that hold anything.
  const shown = listDays.filter((day, index) => index === 0 || (ctx.placed.get(day)?.due.length ?? 0) + ctx.eventsOn(day).length + (ctx.tasksOn?.(day).filter((t) => !t.done).length ?? 0) > 0);
  const place = usePlace();
  const sun = place ? sunTimes(ctx.selected, place.lat, place.lon) : null;

  return (
    <>
      <div className="btd-mini-month border-b border-subtle p-4">
        <Calendar size="small" mode="single" required selected={asDate(ctx.selected)} month={asDate(monthOf(ctx.selected) + '-01')}
          onMonthChange={(date: Date) => ctx.select(localDay(date))} onSelect={(date: Date | undefined) => { if (date) ctx.select(localDay(date)); }}
          weekStartsOn={FIRST_DAY as 0} modifiers={{ busy: [...busy].map(asDate) }} modifiersClassNames={{ busy: 'btd-busy' }} />
      </div>
      <TaskInput className="btd-quick-add" feed={ctx.feed} defaultProject={project?.id ?? null} today={ctx.today} defaultDue={ctx.selected}
        label={`Add a work item due ${fmt(ctx.selected, { month: 'long', day: 'numeric' })}`}
        placeholder={project ? `Add for ${ctx.selected === ctx.today ? 'today' : fmt(ctx.selected, { month: 'short', day: 'numeric' })}` : 'Add a project first'}
        onCreate={async (c) => !!await items.create({ project_id: c.projectId, name: c.name, target_date: c.targetDate, start_date: c.startDate,
          ...(c.stateId ? { state_id: c.stateId } : {}), ...(c.priority ? { priority: c.priority } : {}), ...(c.labelIds.length ? { label_ids: c.labelIds } : {}) })}
        suffix={projects.length > 1 && project ? (
          <Menu>
            <MenuTrigger render={<button type="button" aria-label={`Default project: ${project.name}`} className="inline-flex shrink-0 items-center gap-0.5 rounded-md px-1.5 py-0.5 text-caption-sm-medium text-secondary hover:bg-layer-1-hover">
              {project.identifier}<ChevronDownOutline className="size-3" /></button>} />
            <MenuContent align="end">
              {projects.map((p) => <MenuItem key={p.id} label={p.name} secondaryText={p.identifier} selected={p.id === project.id}
                onClick={() => { setProjectId(p.id); localStorage.setItem('btd.calendar.project', p.id); }} />)}
            </MenuContent>
          </Menu>
        ) : undefined} />
      {(selectedData?.weather || sun || total > 0 || selectedData?.score != null || selectedData?.briefPage || selectedData?.reportPage) && (
        <section aria-label="The selected day" className="btd-day-summary border-b border-subtle px-4 py-3">
          {/* The weather redar posts with the Daily Brief; its one-line summary of the day stays a tooltip. */}
          {selectedData?.weather && <p className="btd-day-brief text-caption-sm-regular text-secondary" title={selectedData.mood ? `${selectedData.weather.headline}. ${selectedData.mood}` : selectedData.weather.headline}>
            <Weather day={selectedData} /> · {selectedData.weather.headline}</p>}
          {sun && <p className="btd-day-sun text-caption-sm-regular text-tertiary">{sun.rise && sun.set
            ? <>Sunrise {sun.rise.toLocaleTimeString(LOCALE, { hour: 'numeric', minute: '2-digit' })} · Sunset {sun.set.toLocaleTimeString(LOCALE, { hour: 'numeric', minute: '2-digit' })} · {hours((sun.set.getTime() - sun.rise.getTime()) / 1000)} of daylight</>
            : 'The sun neither rises nor sets today'}</p>}
          {total > 0 && <ScreenTimeSummary total={total} categories={categories} score={selectedData?.score ?? null} />}
          {/* Pages redar (rakazo) published for the day; in btd's apps they open in the viewer. */}
          {(selectedData?.briefPage || selectedData?.reportPage) && (
            <p className="btd-day-pages mt-2 flex flex-wrap gap-x-4 gap-y-1 text-caption-sm-medium">
              {selectedData.briefPage && <a href={selectedData.briefPage} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-accent-primary"><NewTabArrowOutline className="size-3.5" />Daily Brief</a>}
              {selectedData.reportPage && <a href={selectedData.reportPage} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-accent-primary"><NewTabArrowOutline className="size-3.5" />Day report</a>}
            </p>
          )}
        </section>
      )}
      {ctx.tasksAvailable && <GoogleTasksSection ctx={ctx} />}
      <ol className="flex-1 space-y-4 px-4 py-3">
        {shown.map((day) => {
          const placed = ctx.placed.get(day) ?? { due: [], done: [] }, all = ctx.eventsOn(day), events = notWorking(all), where = working(all)[0];
          const overdue = day === ctx.today ? ctx.overdue : [];
          const tasks = (ctx.tasksOn?.(day) ?? []).filter((t) => !t.done || day === ctx.selected);
          const empty = !placed.due.length && !events.length && !overdue.length && !placed.done.length && !tasks.length;
          return (
            <li key={day} className="btd-agenda-day space-y-1.5" onContextMenu={ctx.dayMenu?.(day)}>
              <button type="button" onClick={() => ctx.select(day)} className="flex w-full items-baseline gap-2 text-left">
                <span className={`text-caption-sm-medium ${day === ctx.today ? 'text-accent-primary' : 'text-secondary'}`}>
                  {day === ctx.today ? 'Today' : day === addDays(ctx.today, 1) ? 'Tomorrow' : fmt(day, { weekday: 'long' })}</span>
                <span className="text-caption-sm-regular text-tertiary">{fmt(day, { month: 'short', day: 'numeric' })}</span>
                <span className="ml-auto"><Weather day={ctx.days.get(day)} /></span>
              </button>
              {where && <WorkingChip ctx={ctx} event={where} />}
              {events.filter((e) => e.allDay).map((e) => <EventLine key={e.id} ctx={ctx} event={e} compact />)}
              {overdue.map((i) => <ItemLine key={i.id} ctx={ctx} item={i} showDue />)}
              {placed.due.map((i) => <ItemLine key={i.id} ctx={ctx} item={i} />)}
              {tasks.map((t) => <TaskLine key={t.listId + t.id} ctx={ctx} task={t} />)}
              {events.filter((e) => !e.allDay).map((e) => <EventLine key={e.id} ctx={ctx} event={e} />)}
              {day === ctx.selected && placed.done.map((i) => <ItemLine key={i.id} ctx={ctx} item={i} done />)}
              {empty && <p className="text-caption-sm-regular text-tertiary">Nothing planned</p>}
            </li>
          );
        })}
      </ol>
    </>
  );
}
