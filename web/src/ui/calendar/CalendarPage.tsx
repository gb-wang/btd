/**
 * The calendar: work items, Google Calendar events, the brief's weather and each day's
 * screen time on one grid (docs/CALENDAR.md). Month, Week and Day beside a left column
 * with a small month, an add row and the coming days. On a phone the left column is the
 * whole page, as on the iPhone app.
 */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Popover, PopoverTrigger, PopoverContent } from '@makeplane/propel/components/popover';
import { Menu, MenuTrigger, MenuContent, MenuItem } from '@makeplane/propel/components/menu';
import { Calendar } from '../Calendar';
import { ChevronLeftOutline, ChevronRightOutline, ChevronDownOutline, LinkOutline, VideoOutline } from '@makeplane/propel/icons';
import { isClosedGroup, type WorkItem, type WorkItemFeed } from '@btd/shared/work-items';
import type { BtdClient } from '../../api';
import type { ItemsStore } from '../items/store';
import { StateIcon } from '../items/properties';
import { localDay, toggledState } from '../items/model';
import { Peek } from '../items/Peek';
import { CATEGORY_COLORS } from '../screen/colors';
import { DaysStore } from './store';
import { Button, IconButton, SearchField, SegmentedControl } from '../primitives';
import { Banner, LoadingDots } from '../geist';
import { useShortcut } from '../shortcuts';
import { TaskInput } from '../items/TaskInput';
import {
  WEATHER_GLYPHS, addDays, dayRange, hours, itemsByDay, layoutTimed, monthOf, scoreTone, step, visibleDays,
  type CalendarDay, type CalendarEvent, type CalendarMode, type DayItems,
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

export function CalendarPage({ feed, items, api, open, onOpen }: Props) {
  const today = localDay();
  const daysStore = useMemo(() => new DaysStore(api, ZONE), [api]);
  const { days, loading, error } = useSyncExternalStore(daysStore.subscribe, daysStore.snapshot);
  const [mode, setMode] = useState<CalendarMode>(() => (localStorage.getItem('btd.calendar.mode') as CalendarMode) || 'month');
  const [selected, setSelected] = useState(today);
  const [search, setSearch] = useState('');
  const grid = visibleDays(mode, selected, FIRST_DAY);
  const listDays = dayRange(selected, LIST_DAYS);

  useEffect(() => { void daysStore.load(grid[0]!, grid.at(-1)!); }, [daysStore, grid[0], grid.at(-1)]);
  useEffect(() => { void daysStore.load(listDays[0]!, listDays.at(-1)!); }, [daysStore, listDays[0]]);
  useEffect(() => { localStorage.setItem('btd.calendar.mode', mode); }, [mode]);
  // Shortcuts, set in Settings › Shortcuts: today, previous and next, and the three views.
  useShortcut('today', () => setSelected(localDay()));
  useShortcut('previous', () => setSelected((s) => step(mode, s, -1)));
  useShortcut('next', () => setSelected((s) => step(mode, s, 1)));
  useShortcut('viewMonth', () => setMode('month'));
  useShortcut('viewWeek', () => setMode('week'));
  useShortcut('viewDay', () => setMode('day'));

  const query = search.trim().toLowerCase();
  const eventsOn = (day: string) => (days.get(day)?.events ?? []).filter((e) => !query || e.title.toLowerCase().includes(query));
  const placed = useMemo(() => itemsByDay(feed, [...new Set([...grid, ...listDays])], today, ZONE, search), [feed, grid[0], grid.at(-1), listDays[0], today, search]);
  const toggle = (item: WorkItem) => { const state = toggledState(item, feed.states); if (state) void items.update(item.id, { state_id: state }); };
  const ctx: Ctx = { feed, days, eventsOn, placed: placed.byDay, overdue: placed.overdue, today, selected, select: setSelected, toggle, onOpen, open };

  const title = mode === 'month' ? fmt(selected, { month: 'long', year: 'numeric' })
    : mode === 'week' ? `${fmt(grid[0]!, { month: 'short', day: 'numeric' })} – ${fmt(grid[6]!, { month: 'short', day: 'numeric', year: 'numeric' })}`
    : fmt(selected, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });

  return (
    <div className="btd-calendar-page flex h-full min-h-0 flex-col">
      {error && <Banner variant="error" label={<>Events and activity did not load: {error}</>}
        action={{ label: 'Retry Calendar', onClick: () => { void daysStore.load(grid[0]!, grid.at(-1)!, true); void daysStore.load(listDays[0]!, listDays.at(-1)!, true); } }} />}
    <div className="btd-calendar-workspace flex min-h-0 flex-1">
      <aside aria-label="Days" className="btd-calendar-sidebar flex w-full shrink-0 flex-col overflow-y-auto border-r border-subtle lg:w-[272px]">
        {loading && !days.size && <p className="px-4 pt-3 text-caption-sm-regular text-tertiary"><LoadingDots>Loading events and activity</LoadingDots></p>}
        <SideColumn ctx={ctx} items={items} listDays={listDays} />
      </aside>
      <section aria-label="Calendar" className="btd-calendar-grid hidden min-w-0 flex-1 flex-col lg:flex">
        <header className="btd-toolbar btd-calendar-toolbar">
          <h2 className="text-h6-semibold text-primary">{title}</h2>
          <span className="flex-1" />
          <SearchField label="Search calendar" value={search} onChange={setSearch} />
          <Button onClick={() => setSelected(localDay())} title="Go to today">Today</Button>
          <div className="flex">
            <IconButton label="Previous" onClick={() => setSelected(step(mode, selected, -1))}><ChevronLeftOutline /></IconButton>
            <IconButton label="Next" onClick={() => setSelected(step(mode, selected, 1))}><ChevronRightOutline /></IconButton>
          </div>
          <SegmentedControl label="View" value={mode} onChange={setMode} options={[{ value: 'day', label: 'Day' }, { value: 'week', label: 'Week' }, { value: 'month', label: 'Month' }]} />
        </header>
        {mode === 'month' ? <MonthGrid ctx={ctx} grid={grid} onDay={(day) => { setSelected(day); setMode('day'); }} /> : <TimeGrid ctx={ctx} grid={grid} />}
      </section>
      {open && feed.items.some((i) => i.id === open) && (
        <div className="btd-inspector fixed inset-0 z-30 md:left-auto md:w-[min(560px,calc(100vw-56px))]">
          <Peek id={open} feed={feed} store={items} api={api} onClose={() => onOpen(null)} onOpen={onOpen} />
        </div>
      )}
    </div>
    </div>
  );
}

type Ctx = {
  feed: WorkItemFeed; days: Map<string, CalendarDay>; eventsOn: (day: string) => CalendarEvent[]; placed: Map<string, DayItems>; overdue: WorkItem[];
  today: string; selected: string; select: (day: string) => void; toggle: (item: WorkItem) => void; onOpen: (id: string) => void;
  /** The item open in the panel. */
  open: string | null;
};

/**
 * A work item where it appears. In the grids it is Plane's calendar block (issue-block.tsx):
 * a small card with the key and title; here its state icon also marks it done or reopens it,
 * as on the Mac. In lists it is a plain line.
 */
function ItemLine({ ctx, item, done, showDue, block }: { ctx: Ctx; item: WorkItem; done?: boolean; showDue?: boolean; block?: boolean }) {
  const state = ctx.feed.states.find((s) => s.id === item.state_id);
  const closed = state ? isClosedGroup(state.group) : false;
  const ring = (
    <button type="button" aria-label={closed ? `Reopen ${item.key}` : `Mark ${item.key} done`} title={closed ? 'Reopen' : 'Mark done'}
      onClick={(e) => { e.stopPropagation(); ctx.toggle(item); }} className="shrink-0 rounded-full"><StateIcon state={state} /></button>
  );
  if (block) {
    return (
      <div role="button" tabIndex={0} title={`${item.key} ${item.name}`} onClick={(e) => { e.stopPropagation(); ctx.onOpen(item.id); }}
        onKeyDown={(e) => { if (e.key === 'Enter' && e.target === e.currentTarget) ctx.onOpen(item.id); }}
        className={`btd-calendar-entry flex h-8 min-w-0 shrink-0 cursor-pointer items-center gap-1.5 rounded-md border px-1 transition-colors ${ctx.open === item.id ? 'border-transparent bg-layer-2-hover' : 'border-transparent bg-transparent hover:bg-layer-2-hover'}`}>
        {ring}
        <span className="hidden shrink-0 text-caption-md-medium text-tertiary 2xl:inline">{item.key}</span>
        <span className={`min-w-0 truncate text-caption-md-medium lg:text-body-xs-regular ${done ? 'text-tertiary line-through' : 'text-primary'}`}>{item.name}</span>
      </div>
    );
  }
  return (
    <div className="btd-agenda-row flex min-w-0 items-center gap-2">
      {ring}
      <button type="button" onClick={(e) => { e.stopPropagation(); ctx.onOpen(item.id); }} title={`${item.key} ${item.name}`}
        className={`btd-agenda-item-title min-w-0 text-left text-body-sm-regular hover:underline ${done ? 'text-tertiary line-through' : 'text-primary'}`}>{item.name}</button>
      {showDue && item.target_date && <span className="ml-auto shrink-0 text-caption-md-regular text-danger-primary">{fmt(item.target_date, { month: 'short', day: 'numeric' })}</span>}
    </div>
  );
}

/** An event: a coloured bar and its title; all-day events are a tinted band, as in calendar apps. */
function EventLine({ ctx, event, compact, block }: { ctx: Ctx; event: CalendarEvent; compact?: boolean; block?: boolean }) {
  const color = ctx.feed && calendarColor(event);
  if (block) {
    return (
      <EventPopover event={event}>
        <span className="btd-calendar-entry flex h-8 min-w-0 items-center gap-1.5 rounded-md px-1 text-body-xs-regular"
          style={event.allDay ? { background: `color-mix(in srgb, ${color} 22%, transparent)` } : undefined}>
          <span className="h-3.5 w-0.5 shrink-0 rounded-sm" style={{ background: color }} />
          <span className="min-w-0 truncate text-primary">{event.title}</span>
          {!event.allDay && <span className="btd-month-event-time">{time(event.start)}</span>}
        </span>
      </EventPopover>
    );
  }
  return (
    <EventPopover event={event}>
      <span className="btd-agenda-event">
        <span className="btd-event-dot" style={{ background: color }} />
        <span className="min-w-0">
          {!event.allDay && !compact && <span className="btd-agenda-event-time">{time(event.start)} – {time(event.end)}</span>}
          <span className="btd-agenda-event-title">{event.title}</span>
          {event.location && <span className="btd-agenda-event-location">{event.location}</span>}
        </span>
      </span>
    </EventPopover>
  );
}
/** Google calendar colours are not in the per-day answer; a stable hue per calendar stands in. */
function calendarColor(event: CalendarEvent) {
  let hash = 0;
  for (const c of event.calendarId) hash = (hash * 31 + c.charCodeAt(0)) >>> 0;
  return `hsl(${hash % 360} 55% 60%)`;
}

function EventPopover({ event, children }: { event: CalendarEvent; children: ReactNode }) {
  const when = event.allDay
    ? (addDays(event.start, 1) === event.end ? fmt(event.start, { weekday: 'long', month: 'long', day: 'numeric' }) : `${fmt(event.start, { month: 'short', day: 'numeric' })} – ${fmt(addDays(event.end, -1), { month: 'short', day: 'numeric' })}`)
    : `${new Date(event.start).toLocaleDateString(LOCALE, { weekday: 'short', month: 'short', day: 'numeric' })}, ${time(event.start)} – ${time(event.end)}`;
  return (
    <Popover>
      <PopoverTrigger render={<button type="button" onClick={(e) => e.stopPropagation()} className="block w-full min-w-0 rounded text-left hover:bg-layer-1-hover">{children}</button>} />
      <PopoverContent data-btd-event="">
        <div className="btd-event-details text-body-sm-regular">
          <div className="flex items-start gap-2">
            <span className="btd-event-dot" style={{ background: calendarColor(event) }} />
            <h3 className="text-h6-semibold text-primary">{event.title}</h3>
          </div>
          {event.location && <p className="text-secondary">{event.location}</p>}
          <dl className="btd-event-facts">
            <dt>{event.allDay ? 'All day' : 'When'}</dt><dd>{when}</dd>
            {!event.allDay && <><dt>Duration</dt><dd>{hours(Math.max(0, (Date.parse(event.end) - Date.parse(event.start)) / 1000))}</dd></>}
          </dl>
          {event.description && <p className="btd-event-description text-body-xs-regular text-secondary">{event.description}</p>}
          <div className="flex gap-3">
            {event.meeting && <a href={event.meeting} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-accent-primary"><VideoOutline className="size-3.5" />Join</a>}
            {event.link && <a href={event.link} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-accent-primary"><LinkOutline className="size-3.5" />Google Calendar</a>}
          </div>
        </div>
      </PopoverContent>
    </Popover>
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
  const [capacity, setCapacity] = useState(2);
  // Keep the date, overflow action and activity footer visible at every height.
  useEffect(() => {
    const node = cells.current;
    if (!node) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setCapacity(Math.max(0, Math.min(8, Math.floor((entry.contentRect.height / 6 - 76) / 36))));
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="grid grid-cols-7 border-b border-subtle">
        {grid.slice(0, 7).map((day) => <div key={day} className="px-3 py-3 text-left text-caption-sm-medium text-tertiary">{fmt(day, { weekday: 'short' })}</div>)}
      </div>
      <div ref={cells} className="grid min-h-0 flex-1 grid-cols-7 grid-rows-6">
        {grid.map((day) => {
          const data = ctx.days.get(day), placed = ctx.placed.get(day) ?? { due: [], done: [] };
          const events = ctx.eventsOn(day), allDay = events.filter((e) => e.allDay), timed = events.filter((e) => !e.allDay);
          // Items due come before timed events, so what is due is not hidden behind "+N more".
          const rows: ReactNode[] = [
            ...allDay.map((e) => <EventLine key={e.id} ctx={ctx} event={e} block />),
            ...placed.due.map((i) => <ItemLine key={i.id} ctx={ctx} item={i} block />),
            ...timed.map((e) => <EventLine key={e.id} ctx={ctx} event={e} block />),
            ...placed.done.map((i) => <ItemLine key={i.id} ctx={ctx} item={i} done block />),
          ];
          const shown = rows.slice(0, capacity), more = rows.length - shown.length;
          const isToday = day === ctx.today, isSelected = day === ctx.selected, inMonth = monthOf(day) === month;
          return (
            <div key={day} data-selected={isSelected} data-outside={!inMonth} onClick={() => ctx.select(day)}
              className="btd-month-cell flex min-h-0 min-w-0 flex-col gap-1 overflow-hidden border-b border-r border-subtle px-2 pb-2">
              <div className={`flex h-8 shrink-0 items-center gap-1 text-caption-sm-regular ${inMonth ? 'text-primary' : 'text-tertiary'}`}>
                <button type="button" className="btd-date" aria-current={isToday ? 'date' : undefined} aria-pressed={isSelected}
                  aria-label={`Select ${fmt(day, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}`} onClick={() => ctx.select(day)}>
                  {Number(day.slice(8))}
                </button>
                {day.endsWith('-01') && <span className="font-medium">{fmt(day, { month: 'short' })}</span>}
                <span className="flex-1" />
                <Weather day={data} />
              </div>
              {shown}
              {more > 0 && <button type="button" onClick={(e) => { e.stopPropagation(); onDay(day); }} className="px-1 text-left text-caption-md-medium text-tertiary hover:text-secondary">+{more} more</button>}
              <span className="flex-1" />
              {day <= ctx.today && <ScreenFooter day={data} />}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function TimeGrid({ ctx, grid }: { ctx: Ctx; grid: string[] }) {
  const scroller = useRef<HTMLDivElement>(null);
  const [now, setNow] = useState(() => new Date());
  useEffect(() => { const timer = setInterval(() => setNow(new Date()), 60_000); return () => clearInterval(timer); }, []);
  // Open at eight in the morning, or just before now on today.
  useEffect(() => { if (scroller.current) scroller.current.scrollTop = Math.max(0, (grid.includes(ctx.today) ? now.getHours() - 1 : 8)) * HOUR; }, [grid[0]]);
  const columns = `3.5rem repeat(${grid.length}, minmax(0, 1fr))`;
  return (
    <div className="btd-time-grid flex min-h-0 flex-1 flex-col">
      <div className="grid border-b border-subtle" style={{ gridTemplateColumns: columns }}>
        <div />
        {grid.map((day) => (
          <button key={day} type="button" onClick={() => ctx.select(day)} className={`flex items-baseline gap-1.5 px-2 py-1.5 text-left ${day === ctx.selected ? 'bg-layer-1-selected' : ''}`}>
            <span className="text-caption-sm-medium text-tertiary">{fmt(day, { weekday: 'short' })}</span>
            <span className={`text-body-sm-medium ${day === ctx.today ? 'text-accent-primary' : 'text-primary'}`}>{Number(day.slice(8))}</span>
            <span className="ml-auto"><Weather day={ctx.days.get(day)} /></span>
          </button>
        ))}
      </div>
      {/* All-day events and the items due that day. */}
      <div className="grid max-h-32 overflow-y-auto border-b border-subtle" style={{ gridTemplateColumns: columns }}>
        <div className="px-1 py-1 text-right text-caption-sm-regular text-tertiary">all day</div>
        {grid.map((day) => {
          const placed = ctx.placed.get(day) ?? { due: [], done: [] };
          return (
            <div key={day} className="min-w-0 space-y-0.5 border-l border-subtle p-1">
              {ctx.eventsOn(day).filter((e) => e.allDay).map((e) => <EventLine key={e.id} ctx={ctx} event={e} block />)}
              {placed.due.map((i) => <ItemLine key={i.id} ctx={ctx} item={i} block />)}
              {placed.done.map((i) => <ItemLine key={i.id} ctx={ctx} item={i} done block />)}
            </div>
          );
        })}
      </div>
      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto">
        <div className="relative grid" style={{ gridTemplateColumns: columns, height: 24 * HOUR }}>
          <div className="relative">
            {Array.from({ length: 23 }, (_, h) => (
              <span key={h} className="absolute right-2 -translate-y-1/2 text-caption-sm-regular text-tertiary" style={{ top: (h + 1) * HOUR }}>
                {new Date(2026, 0, 1, h + 1).toLocaleTimeString(LOCALE, { hour: 'numeric' })}</span>
            ))}
          </div>
          {grid.map((day) => (
            <div key={day} className="relative border-l border-subtle" style={{ backgroundImage: `repeating-linear-gradient(to bottom, transparent 0 ${HOUR - 1}px, var(--btd-divider) ${HOUR - 1}px ${HOUR}px)` }}>
              {layoutTimed(ctx.eventsOn(day), day, ZONE).map((block) => (
                <div key={block.event.id} className="absolute px-0.5" style={{ top: block.top * HOUR / 60, height: Math.max(18, block.height * HOUR / 60),
                  left: `${(block.column / block.columns) * 100}%`, width: `${100 / block.columns}%` }}>
                  <EventPopover event={block.event}>
                    <span className="btd-timed-event flex h-full flex-col overflow-hidden rounded-md border-l-2 px-1.5 py-0.5 text-caption-sm-regular"
                      style={{ borderColor: calendarColor(block.event), background: `color-mix(in srgb, ${calendarColor(block.event)} 18%, transparent)`, height: Math.max(18, block.height * HOUR / 60) - 2 }}>
                      <span className="text-secondary">{time(block.event.start)}</span>
                      <span className="btd-timed-event-title text-primary">{block.event.title}</span>
                      {block.height >= 70 && block.event.location && <span className="truncate text-secondary">{block.event.location}</span>}
                    </span>
                  </EventPopover>
                </div>
              ))}
              {day === ctx.today && (
                <div aria-hidden className="pointer-events-none absolute inset-x-0 z-10 h-0.5 bg-[var(--geist-blue-700)]" style={{ top: (now.getHours() * 60 + now.getMinutes()) * HOUR / 60 }} />
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/**
 * The calendar's side column on its own: small month, add row, the selected day's screen
 * time and the coming days. The Mac menu bar panel shows this (ui/MenuBarPanel.tsx).
 */
export function CalendarColumn({ feed, items, api, onOpen }: { feed: WorkItemFeed; items: ItemsStore; api: () => BtdClient; onOpen: (id: string) => void }) {
  const today = localDay();
  const daysStore = useMemo(() => new DaysStore(api, ZONE), [api]);
  const { days } = useSyncExternalStore(daysStore.subscribe, daysStore.snapshot);
  const [selected, setSelected] = useState(today);
  const grid = visibleDays('month', selected, FIRST_DAY);
  const listDays = dayRange(selected, LIST_DAYS);
  useEffect(() => { void daysStore.load(grid[0]!, grid.at(-1)!); }, [daysStore, grid[0], grid.at(-1)]);
  useEffect(() => { void daysStore.load(listDays[0]!, listDays.at(-1)!); }, [daysStore, listDays[0]]);
  const placed = useMemo(() => itemsByDay(feed, [...new Set([...grid, ...listDays])], today, ZONE, ''), [feed, grid[0], grid.at(-1), listDays[0], today]);
  const toggle = (item: WorkItem) => { const state = toggledState(item, feed.states); if (state) void items.update(item.id, { state_id: state }); };
  const ctx: Ctx = { feed, days, eventsOn: (day) => days.get(day)?.events ?? [], placed: placed.byDay, overdue: placed.overdue,
    today, selected, select: setSelected, toggle, onOpen, open: null };
  return <SideColumn ctx={ctx} items={items} listDays={listDays} />;
}

function SideColumn({ ctx, items, listDays }: { ctx: Ctx; items: ItemsStore; listDays: string[] }) {
  const projects = ctx.feed.projects.filter((p) => !p.archived_on);
  const [projectId, setProjectId] = useState<string | null>(() => localStorage.getItem('btd.calendar.project'));
  const project = projects.find((p) => p.id === projectId) ?? projects[0];
  const busy = new Set(ctx.feed.items.filter((i) => i.target_date && !isClosedGroup(ctx.feed.states.find((s) => s.id === i.state_id)?.group ?? 'backlog')).map((i) => i.target_date!));
  for (const [date, day] of ctx.days) if (day.events?.length) busy.add(date);
  const selectedData = ctx.days.get(ctx.selected);
  const categories = Object.entries(selectedData?.screenTime?.categories ?? {}).filter(([, s]) => s > 0).sort((a, b) => b[1] - a[1]);
  const total = selectedData?.screenTime?.total ?? 0;
  // The selected day, then the days after it that hold anything.
  const shown = listDays.filter((day, index) => index === 0 || (ctx.placed.get(day)?.due.length ?? 0) + ctx.eventsOn(day).length > 0);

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
      {(selectedData?.weather || total > 0 || selectedData?.score != null) && (
        <section aria-label="The selected day" className="space-y-2 border-b border-subtle px-3 py-3">
          {selectedData?.weather && <p className="text-caption-sm-regular text-secondary"><Weather day={selectedData} /> · {selectedData.weather.headline}{selectedData.mood ? ` · ${selectedData.mood}` : ''}</p>}
          {total > 0 && (<>
            <div className="flex items-baseline justify-between text-caption-sm-regular">
              <span className="text-secondary">Screen time {hours(total)}</span>
              {selectedData?.score != null && <span className={scoreTone(selectedData.score)}>Score {selectedData.score}</span>}
            </div>
            <div className="flex h-1.5 overflow-hidden rounded-full bg-layer-2" role="img" aria-label={categories.map(([c, s]) => `${c} ${hours(s)}`).join(', ')}>
              {categories.map(([c, s]) => <span key={c} style={{ width: `${(s / total) * 100}%`, background: CATEGORY_COLORS[c] ?? CATEGORY_COLORS.other }} />)}
            </div>
          </>)}
        </section>
      )}
      <ol className="flex-1 space-y-4 px-4 py-3">
        {shown.map((day) => {
          const placed = ctx.placed.get(day) ?? { due: [], done: [] }, events = ctx.eventsOn(day);
          const overdue = day === ctx.today ? ctx.overdue : [];
          const empty = !placed.due.length && !events.length && !overdue.length && !placed.done.length;
          return (
            <li key={day} className="btd-agenda-day space-y-1.5">
              <button type="button" onClick={() => ctx.select(day)} className="flex w-full items-baseline gap-2 text-left">
                <span className={`text-caption-sm-medium ${day === ctx.today ? 'text-accent-primary' : 'text-secondary'}`}>
                  {day === ctx.today ? 'Today' : day === addDays(ctx.today, 1) ? 'Tomorrow' : fmt(day, { weekday: 'long' })}</span>
                <span className="text-caption-sm-regular text-tertiary">{fmt(day, { month: 'short', day: 'numeric' })}</span>
                <span className="ml-auto"><Weather day={ctx.days.get(day)} /></span>
              </button>
              {events.filter((e) => e.allDay).map((e) => <EventLine key={e.id} ctx={ctx} event={e} compact />)}
              {overdue.map((i) => <ItemLine key={i.id} ctx={ctx} item={i} showDue />)}
              {placed.due.map((i) => <ItemLine key={i.id} ctx={ctx} item={i} />)}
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
