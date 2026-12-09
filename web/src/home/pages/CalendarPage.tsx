/**
 * #calendar in the new shell: a quiet, minimalistic calendar where hierarchy comes from text contrast
 * and single 1px hairlines rather than boxed cards or pill buttons.
 *
 * Shows Google Calendar events, Plane-shaped work items (due, overdue under today, completed) and
 * daily screen time on one calm surface: Month, Week and Day beside a borderless mini-month and
 * selected-day agenda. Supports inline task capture (btd grammar) and quick event creation/editing.
 */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { isClosedGroup, PRIORITIES, type WorkItem, type WorkItemFeed } from '@btd/shared/work-items';
import type { GoogleStatus } from '../../api';
import type { Store } from '../../store';
import type { ItemsStore } from '../../ui/items/store';
import { capturedItem, parseCapture } from '../../ui/items/capture';
import { localDay, steppedState } from '../../ui/items/model';
import { DaysStore } from '../../ui/calendar/store';
import {
  MEETING_NAMES, addDays, dayRange, hours, itemsByDay, layoutTimed, monthOf, startOfWeek, step, visibleDays, zonedInstant,
  type CalendarEvent, type CalendarMode,
} from '../../ui/calendar/model';
import { readPrefs } from '../prefs';
import { typingIn } from '../model';
import { pageData, useFeed } from './data';
import { urgencyFor } from './model';
import { Bars, useToast, useWide } from './parts';

const ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;
const LOCALE = typeof navigator === 'undefined' ? 'en-US' : navigator.language;
const FIRST_DAY = (() => {
  try {
    const info = new Intl.Locale(LOCALE) as unknown as { weekInfo?: { firstDay: number }; getWeekInfo?: () => { firstDay: number } };
    const first = (info.getWeekInfo?.() ?? info.weekInfo)?.firstDay;
    return first ? first % 7 : 0;
  } catch { return 0; }
})();
const VIEWS: { mode: CalendarMode; label: string }[] = [{ mode: 'day', label: 'Day' }, { mode: 'week', label: 'Week' }, { mode: 'month', label: 'Month' }];
const LEVEL: Record<string, 1 | 2 | 3 | undefined> = { urgent: 3, high: 2, medium: 1 };
const HOUR_PX = 52;
const DAY_HOURS = Array.from({ length: 24 }, (_, h) => h);

const asDate = (day: string) => new Date(day + 'T12:00:00');
const fmt = (day: string, opts: Intl.DateTimeFormatOptions) => asDate(day).toLocaleDateString(LOCALE, opts);
const fmtTime = (iso: string) => new Date(iso).toLocaleTimeString(LOCALE, { hour: 'numeric', minute: '2-digit' });
const fmtHour = (h: number) => h === 0 ? '12a' : h < 12 ? `${h}a` : h === 12 ? '12p' : `${h - 12}p`;
const pad2 = (n: number) => String(n).padStart(2, '0');

type Sheet =
  | { kind: 'event'; event: CalendarEvent }
  | { kind: 'task'; item: WorkItem }
  | { kind: 'newEvent'; day: string; startHour: number };

function defaultProject(feed: WorkItemFeed | null): string | null {
  return feed?.projects.find((p) => !p.archived_on)?.id ?? null;
}

export function CalendarPage() {
  const { store, items } = pageData();
  const feed = useFeed();
  return <CalendarView store={store} items={items} feed={feed} />;
}

export function CalendarView({ store, items, feed }: {
  store: Pick<Store, 'api'>;
  items: Pick<ItemsStore, 'create' | 'update' | 'remove'>;
  feed: WorkItemFeed | null;
}) {
  const api = () => store.api;
  const today = localDay();
  const daysStore = useMemo(() => new DaysStore(api, ZONE), [store]);
  const { days, error } = useSyncExternalStore(daysStore.subscribe, daysStore.snapshot);
  const [mode, setMode] = useState<CalendarMode>(() => {
    try { const saved = localStorage.getItem('btd.home.cal.mode'); if (saved === 'day' || saved === 'week' || saved === 'month') return saved; } catch {}
    return 'month';
  });
  const [selected, setSelected] = useState(today);
  const [miniAnchor, setMiniAnchor] = useState(today);
  const [google, setGoogle] = useState<GoogleStatus | null>(null);
  const [addKind, setAddKind] = useState<'task' | 'event'>('task');
  const [draftLine, setDraftLine] = useState('');
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [nowMin, setNowMin] = useState(() => { const d = new Date(); return d.getHours() * 60 + d.getMinutes(); });
  const hoursRef = useRef<HTMLDivElement>(null);
  const wide = useWide();
  const { toast, act, undo } = useToast();

  useEffect(() => { try { localStorage.setItem('btd.home.cal.mode', mode); } catch {} }, [mode]);
  useEffect(() => { setMiniAnchor(selected); }, [selected]);
  useEffect(() => { store.api.googleStatus().then(setGoogle, () => {}); }, [store]);
  useEffect(() => {
    const t = setInterval(() => { const d = new Date(); setNowMin(d.getHours() * 60 + d.getMinutes()); }, 60_000);
    return () => clearInterval(t);
  }, []);

  const gridDays = useMemo(() => visibleDays(mode, selected, FIRST_DAY), [mode, selected]);
  const miniDays = useMemo(() => visibleDays('month', miniAnchor, FIRST_DAY), [miniAnchor]);

  useEffect(() => { void daysStore.load(gridDays[0]!, gridDays.at(-1)!); }, [daysStore, gridDays[0], gridDays.at(-1)]);
  useEffect(() => { void daysStore.load(miniDays[0]!, miniDays.at(-1)!); }, [daysStore, miniDays[0], miniDays.at(-1)]);

  // Scroll the Week/Day time grid quietly to ~7:30am on open or mode switch.
  useEffect(() => {
    if ((mode === 'week' || mode === 'day') && hoursRef.current) {
      hoursRef.current.scrollTop = Math.max(0, 7.5 * HOUR_PX);
    }
  }, [mode]);

  // Keyboard navigation inside Calendar (arrows step period, Esc closes drawer, z undoes).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && sheet) { e.stopImmediatePropagation(); setSheet(null); return; }
      if (typingIn(e.target) || e.metaKey || e.ctrlKey || e.altKey || sheet) return;
      if (!readPrefs().singleKeys) return;
      if (e.key === 'ArrowLeft') { e.preventDefault(); setSelected((d) => step(mode, d, -1)); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); setSelected((d) => step(mode, d, 1)); }
      else if (e.key === '0' || e.key === '.') { e.preventDefault(); setSelected(today); }
      else if (e.key === 'z') { e.preventDefault(); e.stopImmediatePropagation(); void undo(); }
    };
    addEventListener('keydown', onKey, true);
    return () => removeEventListener('keydown', onKey, true);
  }, [mode, sheet, today, undo]);

  const calendarColors = useMemo(() => new Map((google?.calendars ?? []).map((c) => [c.id, c.color])), [google]);
  const writableCalendar = useMemo(() => {
    const cals = (google?.calendars ?? []).filter((c) => c.enabled && c.writable);
    return cals.find((c) => c.primary) ?? cals[0] ?? null;
  }, [google]);

  const allDays = useMemo(() => [...new Set([...gridDays, ...miniDays, selected])], [gridDays, miniDays, selected]);
  const placed = useMemo(() => feed ? itemsByDay(feed, allDays, today, ZONE) : { byDay: new Map<string, { due: WorkItem[]; done: WorkItem[] }>(), overdue: [] as WorkItem[] }, [feed, allDays, today]);
  const statesById = useMemo(() => new Map((feed?.states ?? []).map((s) => [s.id, s])), [feed]);

  const eventsOn = (day: string): CalendarEvent[] => days.get(day)?.events ?? [];
  const screenOn = (day: string) => days.get(day)?.screenTime?.total ?? 0;
  const colorOf = (ev: CalendarEvent) => calendarColors.get(ev.calendarId) ?? 'var(--blue)';

  const capture = useMemo(() => addKind === 'task' && feed && draftLine.trim()
    ? parseCapture(draftLine, { projects: feed.projects, states: feed.states, labels: feed.labels, defaultProject: defaultProject(feed), today, start: selected })
    : null, [addKind, feed, draftLine, today, selected]);

  const toggleItem = (item: WorkItem) => {
    if (!feed) return;
    const next = steppedState(item, feed.states);
    if (!next) return;
    const was = item.state_id;
    const closing = isClosedGroup(statesById.get(next)?.group ?? 'unstarted');
    void act(closing ? `Done: ${item.name}` : `Reopened: ${item.name}`, async () => {
      await items.update(item.id, { state_id: next });
      return async () => { await items.update(item.id, { state_id: was }); };
    });
  };

  const submitAdd = async () => {
    const raw = draftLine.trim();
    if (!raw) return;
    if (addKind === 'task') {
      if (!feed || !capture) return;
      const base = capturedItem(capture, { projectId: capture.projectId ?? defaultProject(feed) }, feed.states);
      if (!base) return;
      const input = base.target_date ? base : { ...base, target_date: selected };
      await act(`Added: ${input.name}`, async () => {
        const made = await items.create(input);
        setDraftLine('');
        if (made) return async () => { await items.remove(made.id); };
      });
      return;
    }
    if (!writableCalendar) return;
    await act(`Event added: ${raw}`, async () => {
      const ev = await store.api.createCalendarEvent({ calendarId: writableCalendar.id, title: raw, allDay: true, start: selected, end: addDays(selected, 1) });
      setDraftLine('');
      daysStore.stale();
      await daysStore.load(gridDays[0]!, gridDays.at(-1)!, true);
      return async () => {
        await store.api.deleteCalendarEvent(ev.calendarId, ev.id);
        daysStore.stale();
        await daysStore.load(gridDays[0]!, gridDays.at(-1)!, true);
      };
    });
  };

  const selectedDayItems = placed.byDay.get(selected) ?? { due: [], done: [] };
  const selectedEvents = eventsOn(selected);
  const selectedScreen = screenOn(selected);
  const dowHeaders = useMemo(() => dayRange(startOfWeek(today, FIRST_DAY), 7).map((d) => ({
    narrow: fmt(d, { weekday: 'narrow' }),
    short: fmt(d, { weekday: 'short' }),
  })), [today]);

  const titleLabel = mode === 'day'
    ? fmt(selected, { weekday: 'long', month: 'long', day: 'numeric' })
    : mode === 'week'
      ? `${fmt(gridDays[0]!, { month: 'short', day: 'numeric' })} – ${fmt(gridDays[6]!, { month: 'short', day: 'numeric', year: 'numeric' })}`
      : fmt(selected, { month: 'long', year: 'numeric' });

  const refreshCalendar = async () => {
    daysStore.stale();
    await daysStore.load(gridDays[0]!, gridDays.at(-1)!, true);
  };

  // Keep open task sheet synchronized with feed updates.
  const openTask = sheet?.kind === 'task' ? feed?.items.find((x) => x.id === sheet.item.id) ?? sheet.item : null;

  return (
    <section className="pg cal" data-page="calendar" data-slot="calendar" aria-label="Calendar">
      <header className="cal-head">
        <div className="cal-title-wrap">
          <h1>{titleLabel}</h1>
          <nav className="cal-nav" aria-label="Calendar navigation">
            <button type="button" aria-label="Previous" onClick={() => setSelected(step(mode, selected, -1))}>←</button>
            <button type="button" data-at-today={selected === today} onClick={() => setSelected(today)}>Today</button>
            <button type="button" aria-label="Next" onClick={() => setSelected(step(mode, selected, 1))}>→</button>
          </nav>
        </div>
        <nav className="cal-views" aria-label="Calendar view">
          {VIEWS.map((v) => (
            <button key={v.mode} type="button" aria-pressed={mode === v.mode} onClick={() => setMode(v.mode)}>{v.label}</button>
          ))}
        </nav>
      </header>

      {error && <p role="alert" className="pg-note">Calendar could not load: {error}</p>}

      <div className="cal-body">
        <aside className="cal-aside" aria-label="Day agenda">
          <div className="cal-mini">
            <div className="cal-mini-head">
              <span>{fmt(miniAnchor, { month: 'long', year: 'numeric' })}</span>
              <span className="cal-mini-arrows">
                <button type="button" aria-label="Previous month" onClick={() => setMiniAnchor(step('month', miniAnchor, -1))}>←</button>
                <button type="button" aria-label="Next month" onClick={() => setMiniAnchor(step('month', miniAnchor, 1))}>→</button>
              </span>
            </div>
            <div className="cal-mini-grid">
              {dowHeaders.map((d, idx) => <span key={idx} className="cal-mini-dow">{d.narrow}</span>)}
              {miniDays.map((d) => {
                const has = eventsOn(d).length > 0 || (placed.byDay.get(d)?.due.length ?? 0) > 0;
                return (
                  <button key={d} type="button" className="cal-mini-day"
                    aria-label={fmt(d, { weekday: 'long', month: 'long', day: 'numeric' })}
                    aria-current={d === today ? 'date' : undefined}
                    data-out={monthOf(d) !== monthOf(miniAnchor) || undefined}
                    data-today={d === today || undefined}
                    data-selected={d === selected || undefined}
                    data-has={has || undefined}
                    onClick={() => setSelected(d)}>{Number(d.slice(8))}</button>
                );
              })}
            </div>
          </div>

          <form className="cal-add" onSubmit={(e) => { e.preventDefault(); void submitAdd(); }}>
            <div className="cal-add-row">
              <input
                aria-label={addKind === 'task' ? `Add task for ${selected}` : `Add event for ${selected}`}
                placeholder={addKind === 'task' ? `Add task for ${fmt(selected, { month: 'short', day: 'numeric' })}…` : `New all-day event on ${fmt(selected, { month: 'short', day: 'numeric' })}…`}
                value={draftLine}
                onChange={(e) => setDraftLine(e.target.value)}
              />
              {writableCalendar && (
                <button type="button" className="cal-add-kind"
                  onClick={() => setAddKind((k) => k === 'task' ? 'event' : 'task')}>
                  {addKind === 'task' ? 'Task' : 'Event'}
                </button>
              )}
            </div>
            {capture && capture.tokens.some((t) => t.ok) && (
              <div className="cal-add-meta" aria-live="polite">
                {capture.tokens.filter((t) => t.ok).map((t) => <span key={t.start}>{t.display}</span>)}
              </div>
            )}
          </form>

          <div className="cal-agenda">
            <div className="cal-agenda-day">
              <h2>{fmt(selected, { weekday: 'long', month: 'short', day: 'numeric' })}</h2>
              {selectedScreen > 0 && <span className="cal-agenda-meta">{hours(selectedScreen)}</span>}
            </div>

            {selected === today && placed.overdue.length > 0 && (
              <div>
                <p className="cal-group-label" data-u="late">Overdue · {placed.overdue.length}</p>
                {placed.overdue.map((item) => (
                  <div key={item.id} className="cal-item" data-task={item.id}>
                    <button type="button" className="cal-ring" data-u="late" aria-label={`Done: ${item.name}`} onClick={() => toggleItem(item)} />
                    <button type="button" className="cal-item-main" onClick={() => setSheet({ kind: 'task', item })}>
                      <span className="cal-item-title">{item.name}</span>
                      <span className="cal-item-sub" data-u="late">{item.key} · {item.target_date}</span>
                    </button>
                    {LEVEL[item.priority] && <Bars level={LEVEL[item.priority]!} />}
                  </div>
                ))}
              </div>
            )}

            {selectedEvents.length > 0 && (
              <div>
                <p className="cal-group-label">Events</p>
                {selectedEvents.map((ev) => (
                  <button key={`${ev.calendarId}:${ev.id}`} type="button" className="cal-item"
                    style={{ '--ev-c': colorOf(ev) } as React.CSSProperties}
                    onClick={() => setSheet({ kind: 'event', event: ev })}>
                    <span className="cal-ev-bar" aria-hidden />
                    <span className="cal-item-main">
                      <span className="cal-item-title">{ev.title}</span>
                      <span className="cal-item-sub">
                        {ev.allDay ? 'All day' : `${fmtTime(ev.start)} – ${fmtTime(ev.end)}`}
                        {ev.location ? ` · ${ev.location}` : ''}
                      </span>
                    </span>
                  </button>
                ))}
              </div>
            )}

            {(selectedDayItems.due.length > 0 || selectedDayItems.done.length > 0) && (
              <div>
                <p className="cal-group-label">Tasks</p>
                {selectedDayItems.due.map((item) => {
                  const u = urgencyFor(item.target_date, today);
                  return (
                    <div key={item.id} className="cal-item" data-task={item.id}>
                      <button type="button" className="cal-ring" data-u={u} aria-label={`Done: ${item.name}`} onClick={() => toggleItem(item)} />
                      <button type="button" className="cal-item-main" onClick={() => setSheet({ kind: 'task', item })}>
                        <span className="cal-item-title">{item.name}</span>
                        <span className="cal-item-sub" data-u={u}>{item.key}</span>
                      </button>
                      {LEVEL[item.priority] && <Bars level={LEVEL[item.priority]!} />}
                    </div>
                  );
                })}
                {selectedDayItems.done.map((item) => (
                  <div key={item.id} className="cal-item" data-done="" data-task={item.id}>
                    <button type="button" className="cal-ring" data-done="" aria-label={`Reopen: ${item.name}`} onClick={() => toggleItem(item)} />
                    <button type="button" className="cal-item-main" onClick={() => setSheet({ kind: 'task', item })}>
                      <span className="cal-item-title">{item.name}</span>
                      <span className="cal-item-sub">{item.key} · done</span>
                    </button>
                  </div>
                ))}
              </div>
            )}

            {selectedEvents.length === 0 && selectedDayItems.due.length === 0 && selectedDayItems.done.length === 0 && (selected !== today || placed.overdue.length === 0) && (
              <p className="cal-empty">Nothing scheduled.</p>
            )}
          </div>
        </aside>

        <div className="cal-main">
          {mode === 'month' ? (
            <div className="cal-month" role="grid" aria-label="Month grid">
              <div className="cal-dow-row" role="row">
                {dowHeaders.map((d, idx) => <span key={idx} role="columnheader">{d.short}</span>)}
              </div>
              <div className="cal-month-grid">
                {gridDays.map((d) => {
                  const evs = eventsOn(d);
                  const di = placed.byDay.get(d) ?? { due: [], done: [] };
                  const st = screenOn(d);
                  const rows: ({ kind: 'ev'; ev: CalendarEvent } | { kind: 'item'; item: WorkItem; done: boolean })[] = [
                    ...evs.map((ev) => ({ kind: 'ev' as const, ev })),
                    ...di.due.map((item) => ({ kind: 'item' as const, item, done: false })),
                    ...di.done.map((item) => ({ kind: 'item' as const, item, done: true })),
                  ];
                  const shown = rows.slice(0, 4);
                  const extra = rows.length - shown.length;
                  return (
                    <div key={d} className="cal-cell" role="gridcell"
                      data-day={d}
                      data-out={monthOf(d) !== monthOf(selected) || undefined}
                      data-today={d === today || undefined}
                      data-selected={d === selected || undefined}
                      onClick={() => setSelected(d)}
                      onDoubleClick={() => { if (writableCalendar) setSheet({ kind: 'newEvent', day: d, startHour: 9 }); }}>
                      <div className="cal-cell-top">
                        <span className="cal-cell-num">{Number(d.slice(8))}</span>
                        {st > 0 && <span className="cal-cell-st">{hours(st)}</span>}
                      </div>
                      {shown.map((r) => r.kind === 'ev' ? (
                        <button key={`e:${r.ev.calendarId}:${r.ev.id}`} type="button" className="cal-cell-row"
                          style={{ '--ev-c': colorOf(r.ev) } as React.CSSProperties}
                          onClick={(e) => { e.stopPropagation(); setSelected(d); setSheet({ kind: 'event', event: r.ev }); }}>
                          <i className="cal-cell-line" aria-hidden />
                          <span>{r.ev.title}</span>
                        </button>
                      ) : (
                        <button key={`t:${r.item.id}`} type="button" className="cal-cell-row" data-done={r.done || undefined}
                          onClick={(e) => { e.stopPropagation(); setSelected(d); setSheet({ kind: 'task', item: r.item }); }}>
                          <i className="cal-cell-dot" data-u={r.done ? undefined : urgencyFor(r.item.target_date, today)} data-done={r.done || undefined} aria-hidden />
                          <span>{r.item.name}</span>
                        </button>
                      ))}
                      {extra > 0 && <span className="cal-cell-more">+{extra} more</span>}
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="cal-time-wrap" style={{ '--cols': gridDays.length } as React.CSSProperties}>
              <div className="cal-time-head">
                <span />
                {gridDays.map((d) => (
                  <button key={d} type="button" className="cal-time-day"
                    data-today={d === today || undefined}
                    data-selected={d === selected || undefined}
                    onClick={() => setSelected(d)}>
                    <span>{fmt(d, { weekday: 'short' })}</span>
                    <b>{Number(d.slice(8))}</b>
                  </button>
                ))}
              </div>
              <div className="cal-allday">
                <span className="cal-allday-label">All day</span>
                {gridDays.map((d) => {
                  const allDayEvs = eventsOn(d).filter((e) => e.allDay);
                  const dueItems = placed.byDay.get(d)?.due ?? [];
                  return (
                    <div key={d} className="cal-allday-col">
                      {allDayEvs.map((ev) => (
                        <button key={`${ev.calendarId}:${ev.id}`} type="button" className="cal-cell-row"
                          style={{ '--ev-c': colorOf(ev) } as React.CSSProperties}
                          onClick={() => setSheet({ kind: 'event', event: ev })}>
                          <i className="cal-cell-line" aria-hidden /><span>{ev.title}</span>
                        </button>
                      ))}
                      {dueItems.map((item) => (
                        <button key={item.id} type="button" className="cal-cell-row" onClick={() => setSheet({ kind: 'task', item })}>
                          <i className="cal-cell-dot" data-u={urgencyFor(item.target_date, today)} aria-hidden /><span>{item.name}</span>
                        </button>
                      ))}
                    </div>
                  );
                })}
              </div>
              <div className="cal-hours-scroll" ref={hoursRef}>
                <div className="cal-hours-grid">
                  <div className="cal-axis" aria-hidden>
                    {DAY_HOURS.slice(1).map((h) => <span key={h} style={{ top: `${h * HOUR_PX}px` }}>{fmtHour(h)}</span>)}
                  </div>
                  {gridDays.map((d) => {
                    const blocks = layoutTimed(eventsOn(d), d, ZONE);
                    return (
                      <div key={d} className="cal-col" data-day={d}>
                        {DAY_HOURS.map((h) => (
                          <div key={h} className="cal-hour-line" style={{ top: `${h * HOUR_PX}px` }}
                            onClick={() => { setSelected(d); if (writableCalendar) setSheet({ kind: 'newEvent', day: d, startHour: h }); }} />
                        ))}
                        {d === today && <div className="cal-now" style={{ top: `${(nowMin / 60) * HOUR_PX}px` }} />}
                        {blocks.map((b) => (
                          <button key={`${b.event.calendarId}:${b.event.id}`} type="button" className="cal-block"
                            style={{
                              '--ev-c': colorOf(b.event),
                              top: `${(b.top / 60) * HOUR_PX}px`,
                              height: `${Math.max(22, (b.height / 60) * HOUR_PX - 2)}px`,
                              left: `calc(${(b.column / b.columns) * 100}% + 2px)`,
                              width: `calc(${(1 / b.columns) * 100}% - 4px)`,
                            } as React.CSSProperties}
                            onClick={(e) => { e.stopPropagation(); setSheet({ kind: 'event', event: b.event }); }}>
                            <span className="cal-block-title">{b.event.title}</span>
                            {b.height >= 35 && <span className="cal-block-time">{fmtTime(b.event.start)}</span>}
                          </button>
                        ))}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {sheet && (
        <div className="pg-scrim" onClick={(e) => { if (e.target === e.currentTarget) setSheet(null); }}>
          <div className="pg-drawer" data-drawer={wide ? 'side' : 'sheet'} role="dialog" aria-modal="true"
            aria-label={sheet.kind === 'event' ? sheet.event.title : sheet.kind === 'task' ? openTask!.name : 'New event'}>
            {sheet.kind === 'event' && (
              <EventSheet event={sheet.event} canDelete={Boolean(writableCalendar && google?.calendars.some((c) => c.id === sheet.event.calendarId && c.writable))}
                onClose={() => setSheet(null)}
                onDelete={async () => {
                  const ev = sheet.event;
                  setSheet(null);
                  await act(`Deleted: ${ev.title}`, async () => {
                    await store.api.deleteCalendarEvent(ev.calendarId, ev.id);
                    await refreshCalendar();
                  });
                }} />
            )}
            {sheet.kind === 'task' && openTask && feed && (
              <TaskSheet item={openTask} feed={feed} onClose={() => setSheet(null)}
                onToggle={() => toggleItem(openTask)}
                onUpdate={(patch) => void act('Updated task', async () => {
                  await items.update(openTask.id, patch);
                })}
                onDelete={() => {
                  setSheet(null);
                  void act(`Deleted: ${openTask.name}`, async () => { await items.remove(openTask.id); });
                }} />
            )}
            {sheet.kind === 'newEvent' && writableCalendar && (
              <NewEventSheet day={sheet.day} startHour={sheet.startHour} calendarName={writableCalendar.name}
                onClose={() => setSheet(null)}
                onSave={async ({ title, startTime, endTime, allDay, location }) => {
                  setSheet(null);
                  await act(`Added: ${title}`, async () => {
                    const ev = await store.api.createCalendarEvent({
                      calendarId: writableCalendar.id, title, allDay,
                      start: allDay ? sheet.day : zonedInstant(sheet.day, startTime, ZONE).toISOString(),
                      end: allDay ? addDays(sheet.day, 1) : zonedInstant(sheet.day, endTime, ZONE).toISOString(),
                      ...(location ? { location } : {}),
                    });
                    await refreshCalendar();
                    return async () => { await store.api.deleteCalendarEvent(ev.calendarId, ev.id); await refreshCalendar(); };
                  });
                }} />
            )}
          </div>
        </div>
      )}
      {toast}
    </section>
  );
}

function EventSheet({ event, canDelete, onClose, onDelete }: { event: CalendarEvent; canDelete: boolean; onClose: () => void; onDelete: () => Promise<void> }) {
  return (
    <div className="cal-sheet">
      <header className="cal-sheet-head">
        <h2>{event.title}</h2>
        <button type="button" className="cal-sheet-close" onClick={onClose}>Close</button>
      </header>
      <dl className="cal-sheet-rows">
        <div className="cal-sheet-row">
          <dt>When</dt>
          <dd className="mono">{event.allDay ? fmt(event.start.slice(0, 10), { weekday: 'long', month: 'long', day: 'numeric' })
            : `${fmt(localDay(new Date(event.start)), { weekday: 'short', month: 'short', day: 'numeric' })} · ${fmtTime(event.start)} – ${fmtTime(event.end)}`}</dd>
        </div>
        {event.location && <div className="cal-sheet-row"><dt>Location</dt><dd>{event.location}</dd></div>}
        {event.attendees && event.attendees.length > 0 && (
          <div className="cal-sheet-row">
            <dt>Guests</dt>
            <dd>{event.attendees.filter((a) => !a.self).map((a) => a.name || a.email).join(', ') || 'Only you'}</dd>
          </div>
        )}
      </dl>
      {event.description && <p className="cal-sheet-desc">{event.description}</p>}
      <div className="cal-sheet-actions">
        {event.meeting && <a className="cal-text-action" data-tone="primary" href={event.meeting} target="_blank" rel="noopener noreferrer">Join {MEETING_NAMES[event.meetingProvider ?? 'other']}</a>}
        {event.link && <a className="cal-text-action" href={event.link} target="_blank" rel="noopener noreferrer">Open in Google Calendar</a>}
        {canDelete && <button type="button" className="cal-text-action" data-tone="danger" onClick={() => void onDelete()}>Delete event</button>}
      </div>
    </div>
  );
}

function TaskSheet({ item, feed, onClose, onToggle, onUpdate, onDelete }: {
  item: WorkItem; feed: WorkItemFeed; onClose: () => void; onToggle: () => void;
  onUpdate: (patch: Partial<Pick<WorkItem, 'name' | 'target_date' | 'priority' | 'state_id'>>) => void; onDelete: () => void;
}) {
  const [name, setName] = useState(item.name);
  const states = feed.states.filter((s) => s.project_id === item.project_id);
  const project = feed.projects.find((p) => p.id === item.project_id);
  const done = isClosedGroup(states.find((s) => s.id === item.state_id)?.group ?? 'unstarted');
  useEffect(() => { setName(item.name); }, [item.name]);
  return (
    <div className="cal-sheet">
      <header className="cal-sheet-head">
        <h2>{item.key}</h2>
        <button type="button" className="cal-sheet-close" onClick={onClose}>Close</button>
      </header>
      <div className="cal-sheet-rows">
        <div className="cal-sheet-row">
          <label htmlFor="cal-task-name">Title</label>
          <input id="cal-task-name" className="cal-sheet-input" value={name} onChange={(e) => setName(e.target.value)}
            onBlur={() => { const t = name.trim(); if (t && t !== item.name) onUpdate({ name: t }); }} />
        </div>
        {project && <div className="cal-sheet-row"><span className="cal-sheet-k">Project</span><span className="cal-sheet-v">{project.name}</span></div>}
        <div className="cal-sheet-row">
          <label htmlFor="cal-task-due">Due</label>
          <input id="cal-task-due" type="date" className="cal-sheet-input mono" value={item.target_date ?? ''}
            onChange={(e) => onUpdate({ target_date: e.target.value || null })} />
        </div>
        <div className="cal-sheet-row">
          <label htmlFor="cal-task-state">State</label>
          <select id="cal-task-state" className="cal-sheet-select" value={item.state_id} onChange={(e) => onUpdate({ state_id: e.target.value })}>
            {states.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </div>
        <div className="cal-sheet-row">
          <label htmlFor="cal-task-priority">Priority</label>
          <select id="cal-task-priority" className="cal-sheet-select" value={item.priority}
            onChange={(e) => onUpdate({ priority: e.target.value as WorkItem['priority'] })}>
            {PRIORITIES.map((p) => <option key={p} value={p}>{p}</option>)}
          </select>
        </div>
      </div>
      {item.description && <p className="cal-sheet-desc">{item.description}</p>}
      <div className="cal-sheet-actions">
        <button type="button" className="cal-text-action" data-tone="primary" onClick={onToggle}>{done ? 'Reopen task' : 'Mark done'}</button>
        <button type="button" className="cal-text-action" data-tone="danger" onClick={onDelete}>Delete</button>
      </div>
    </div>
  );
}

function NewEventSheet({ day, startHour, calendarName, onClose, onSave }: {
  day: string; startHour: number; calendarName: string; onClose: () => void;
  onSave: (v: { title: string; startTime: string; endTime: string; allDay: boolean; location: string }) => Promise<void>;
}) {
  const [title, setTitle] = useState('');
  const [allDay, setAllDay] = useState(false);
  const [startTime, setStartTime] = useState(`${pad2(startHour)}:00`);
  const [endTime, setEndTime] = useState(`${pad2(Math.min(23, startHour + 1))}:00`);
  const [location, setLocation] = useState('');
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const t = title.trim();
    if (!t) return;
    void onSave({ title: t, startTime, endTime, allDay, location: location.trim() });
  };
  return (
    <form className="cal-sheet" onSubmit={submit}>
      <header className="cal-sheet-head">
        <h2>New event · {fmt(day, { month: 'short', day: 'numeric' })}</h2>
        <button type="button" className="cal-sheet-close" onClick={onClose}>Close</button>
      </header>
      <div className="cal-sheet-rows">
        <div className="cal-sheet-row">
          <label htmlFor="cal-ev-title">Title</label>
          <input id="cal-ev-title" autoFocus className="cal-sheet-input" placeholder="Event title" value={title} onChange={(e) => setTitle(e.target.value)} />
        </div>
        <div className="cal-sheet-row">
          <label htmlFor="cal-ev-allday">All day</label>
          <input id="cal-ev-allday" type="checkbox" checked={allDay} onChange={(e) => setAllDay(e.target.checked)} />
        </div>
        {!allDay && (
          <>
            <div className="cal-sheet-row">
              <label htmlFor="cal-ev-start">Start</label>
              <input id="cal-ev-start" type="time" className="cal-sheet-input mono" value={startTime} onChange={(e) => setStartTime(e.target.value)} />
            </div>
            <div className="cal-sheet-row">
              <label htmlFor="cal-ev-end">End</label>
              <input id="cal-ev-end" type="time" className="cal-sheet-input mono" value={endTime} onChange={(e) => setEndTime(e.target.value)} />
            </div>
          </>
        )}
        <div className="cal-sheet-row">
          <label htmlFor="cal-ev-loc">Location</label>
          <input id="cal-ev-loc" className="cal-sheet-input" placeholder="Optional" value={location} onChange={(e) => setLocation(e.target.value)} />
        </div>
        <div className="cal-sheet-row"><span className="cal-sheet-k">Calendar</span><span className="cal-sheet-v dim">{calendarName}</span></div>
      </div>
      <div className="cal-sheet-actions">
        <button type="submit" className="cal-text-action" data-tone="primary">Save event</button>
        <button type="button" className="cal-text-action" onClick={onClose}>Cancel</button>
      </div>
    </form>
  );
}
