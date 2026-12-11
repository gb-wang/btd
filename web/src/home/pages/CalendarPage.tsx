/**
 * #calendar in the new shell: a quiet, minimalistic calendar where hierarchy comes from text contrast
 * and single 1px hairlines rather than boxed cards or pill buttons.
 *
 * Shows Google Calendar events, Plane-shaped work items (due, overdue under today, completed) and
 * daily screen time on one calm surface: Month, Week and Day beside a borderless mini-month and
 * selected-day agenda. Supports inline task capture (btd grammar) and quick event creation/editing.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { isClosedGroup, PRIORITIES, type WorkItem, type WorkItemFeed } from '@btd/shared/work-items';
import type { GoogleStatus } from '../../api';
import type { Store } from '../../store';
import type { ItemsStore } from '../../ui/items/store';
import { capturedItem, parseCapture } from '../../ui/items/capture';
import { localDay, steppedState } from '../../ui/items/model';
import { DaysStore } from '../../ui/calendar/store';
import {
  MEETING_NAMES, addDays, dayRange, hours, itemsByDay, layoutTimed, monthOf, startOfWeek, step, visibleDays, zonedClock, zonedInstant,
  type CalendarEvent, type CalendarMode,
} from '../../ui/calendar/model';
import { readPrefs } from '../prefs';
import { quickAddProject, useView, viewValue } from '../prefs';
import { useCalendarSets } from '../../ui/calendar/sets';
import { useExtraZones } from '../../ui/calendar/zones';
import { sunTimes, usePlace } from '../../ui/calendar/sun';
import { typingIn } from '../model';
import { isKeyInput, place } from '../quiet';
import { pageData, useFeed } from './data';
import { urgencyFor } from './model';
import { useWide } from './parts';

const ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;
const LOCALE = typeof navigator === 'undefined' ? 'en-US' : navigator.language;
const FIRST_DAY = (() => {
  try {
    const info = new Intl.Locale(LOCALE) as unknown as { weekInfo?: { firstDay: number }; getWeekInfo?: () => { firstDay: number } };
    const first = (info.getWeekInfo?.() ?? info.weekInfo)?.firstDay;
    return first ? first % 7 : 0;
  } catch { return 0; }
})();
const VIEWS: { mode: CalendarMode; label: string }[] = [{ mode: 'day', label: 'Day' }, { mode: 'week', label: 'Week' }, { mode: 'fiveDay', label: 'Five days' }, { mode: 'month', label: 'Month' }];

const asDate = (day: string) => new Date(day + 'T12:00:00');
const fmt = (day: string, opts: Intl.DateTimeFormatOptions) => asDate(day).toLocaleDateString(LOCALE, opts);
const pad2 = (n: number) => String(n).padStart(2, '0');
const tm = (m: number) => {
  const h = Math.floor(m / 60), mm = m % 60, h12 = ((h + 11) % 12) + 1;
  return mm ? `${h12}:${String(mm).padStart(2, '0')}` : `${h12}`;
};
const ap = (m: number) => (Math.floor(m / 60) % 24) < 12 ? 'AM' : 'PM';
const fmtMinutes = (m: number) => `${tm(m)} ${ap(m)}`;
const fmtRangeMin = (s: number, e: number) => ap(s) === ap(e) ? `${tm(s)} – ${tm(e)} ${ap(e)}` : `${fmtMinutes(s)} – ${fmtMinutes(e)}`;
const fmtDurMin = (m: number) => m % 60 === 0 ? `${m / 60} hr` : m > 60 ? `${Math.floor(m / 60)} hr ${m % 60} min` : `${m} min`;
const shortMeet = (provider?: CalendarEvent['meetingProvider']) => {
  const full = MEETING_NAMES[provider ?? 'other'];
  return full.split(' ').pop() ?? full;
};
const eventKey = (ev: Pick<CalendarEvent, 'calendarId' | 'id'>) => `${ev.calendarId}:${ev.id}`;

type PopTarget =
  | { kind: 'event'; event: CalendarEvent }
  | { kind: 'task'; item: WorkItem }
  | { kind: 'newEvent'; day: string; startHour: number };

type PopState = PopTarget & { anchor: HTMLElement | null; moved: boolean; seq: number };

type UndoFn = () => Promise<unknown>;

function useQuietToast(portalTarget: () => HTMLElement) {
  const [note, setNote] = useState<{ text: string; undo: boolean; on: boolean } | null>(null);
  const undos = useRef<UndoFn[]>([]);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const show = useCallback((text: string, undo?: UndoFn) => {
    if (timer.current) clearTimeout(timer.current);
    if (clearTimer.current) clearTimeout(clearTimer.current);
    if (undo) undos.current.push(undo);
    setNote({ text, undo: !!undo, on: true });
    timer.current = setTimeout(() => {
      setNote((n) => (n ? { ...n, on: false } : null));
      clearTimer.current = setTimeout(() => setNote(null), 260);
    }, 4000);
  }, []);

  const act = useCallback(async (text: string, run: () => Promise<UndoFn | void>) => {
    try {
      const back = await run();
      show(text, back ?? undefined);
    } catch (e) {
      show(`Not saved: ${e instanceof Error ? e.message : String(e)}`);
    }
  }, [show]);

  const undo = useCallback(async () => {
    const last = undos.current.pop();
    if (!last) return;
    if (timer.current) clearTimeout(timer.current);
    if (clearTimer.current) clearTimeout(clearTimer.current);
    setNote((n) => (n ? { ...n, on: false } : null));
    await last().catch(() => {});
  }, []);

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
    if (clearTimer.current) clearTimeout(clearTimer.current);
  }, []);

  const toast = note ? createPortal(
    <div className="qtoast" role="status" data-on={note.on ? '' : undefined}>
      <span>{note.text}</span>
      {note.undo && <button type="button" onClick={() => void undo()}>Undo</button>}
    </div>,
    portalTarget(),
  ) : null;

  return { toast, act, undo };
}

function defaultProject(feed: WorkItemFeed | null): string | null {
  return quickAddProject(feed?.projects ?? [], viewValue('calendar.project'));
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
    try { const saved = localStorage.getItem('btd.home.cal.mode'); if (saved === 'fiveDay' || saved === 'day' || saved === 'week' || saved === 'month') return saved; } catch {}
    return 'month';
  });
  const [selected, setSelected] = useState(today);
  const [miniAnchor, setMiniAnchor] = useState(today);
  const [google, setGoogle] = useState<GoogleStatus | null>(null);
  const { hidden } = useCalendarSets();
  const zones = useExtraZones(), placeForSun = usePlace();
  const sun = placeForSun && sunTimes(selected, placeForSun.lat, placeForSun.lon);
  const showTasks = useView('calendar.gtasks', 'open') === 'open';
  const [googleTasks, setGoogleTasks] = useState<{id:string;listId:string;title:string;done:boolean}[]>([]);
  useEffect(() => {
    if (!showTasks || !google?.canTasks) return;
    let active = true;
    store.api.googleTasks().then(res => { if (active) setGoogleTasks(res.tasks); }, () => {});
    return () => { active = false; };
  }, [store, showTasks, google?.canTasks]);
  const [addKind, setAddKind] = useState<'task' | 'event'>('task');
  const [draftLine, setDraftLine] = useState('');
  const [pop, setPop] = useState<PopState | null>(null);
  const [popLeaving, setPopLeaving] = useState(false);
  const [ghost, setGhost] = useState<{ day: string; startHour: number } | null>(null);
  const [removing, setRemoving] = useState<Set<string>>(() => new Set());
  const [nowMin, setNowMin] = useState(() => { const d = new Date(); return d.getHours() * 60 + d.getMinutes(); });
  const [motion, setMotion] = useState<{
    cal?: 'load' | 'step';
    main?: 'load' | 'next' | 'prev' | 'view';
    agenda?: 'day';
    step?: 'next' | 'prev';
    stepSeq: number;
    agendaSeq: number;
  }>(() => (isKeyInput() ? { stepSeq: 0, agendaSeq: 0 } : { cal: 'load', main: 'load', stepSeq: 0, agendaSeq: 0 }));
  const rootRef = useRef<HTMLElement>(null);
  const timeWrapRef = useRef<HTMLDivElement>(null);
  const hoursRef = useRef<HTMLDivElement>(null);
  const viewsRef = useRef<HTMLElement>(null);
  const viewsIndRef = useRef<HTMLElement>(null);
  const miniGridRef = useRef<HTMLDivElement>(null);
  const miniIndRef = useRef<HTMLElement>(null);
  const monthGridRef = useRef<HTMLDivElement>(null);
  const monthIndRef = useRef<HTMLElement>(null);
  const timeHeadRef = useRef<HTMLDivElement>(null);
  const timeIndRef = useRef<HTMLElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const popInRef = useRef<HTMLDivElement>(null);
  const ghostRef = useRef<HTMLDivElement>(null);
  const popCloseTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const enterTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const popSeq = useRef(0);
  const narrow = !useWide('(min-width: 721px)');
  const portalTarget = useCallback(() => rootRef.current?.closest<HTMLElement>('.btd-home') ?? document.querySelector<HTMLElement>('.btd-home') ?? document.body, []);
  const { toast, act, undo } = useQuietToast(portalTarget);

  const clearEnterSoon = useCallback(() => {
    if (enterTimer.current) clearTimeout(enterTimer.current);
    enterTimer.current = setTimeout(() => {
      enterTimer.current = null;
      setMotion((m) => (m.cal || m.main || m.agenda || m.step ? { ...m, cal: undefined, main: undefined, agenda: undefined, step: undefined } : m));
    }, 1100);
  }, []);

  useEffect(() => {
    clearEnterSoon();
    return () => { if (enterTimer.current) clearTimeout(enterTimer.current); };
  }, [clearEnterSoon]);

  const placeWashes = useCallback((resetReady = false) => {
    if (resetReady) {
      rootRef.current?.querySelectorAll<HTMLElement>('.ind').forEach((n) => { delete n.dataset.ready; });
    }
    place(viewsIndRef.current, viewsRef.current?.querySelector<HTMLElement>('[aria-pressed="true"]') ?? null, 'word');
    place(miniIndRef.current, miniGridRef.current?.querySelector<HTMLElement>('[data-selected]') ?? null, 'mini');
    if (mode === 'month') {
      place(monthIndRef.current, monthGridRef.current?.querySelector<HTMLElement>('.cal-cell[data-selected]') ?? null, narrow ? 'cellPhone' : 'cell');
    } else {
      place(timeIndRef.current, mode === 'day' ? null : timeHeadRef.current?.querySelector<HTMLElement>('.cal-time-day[data-selected]') ?? null, 'day');
    }
  }, [mode, narrow]);

  useLayoutEffect(() => {
    placeWashes(false);
  }, [mode, selected, miniAnchor, narrow, placeWashes]);

  useEffect(() => {
    const onResize = () => placeWashes(true);
    addEventListener('resize', onResize);
    let cancelled = false;
    document.fonts?.ready.then(() => { if (!cancelled) placeWashes(false); });
    return () => {
      cancelled = true;
      removeEventListener('resize', onResize);
    };
  }, [placeWashes]);

  const closePop = useCallback((now = false) => {
    if (popCloseTimer.current) { clearTimeout(popCloseTimer.current); popCloseTimer.current = null; }
    setGhost(null);
    if (now || isKeyInput(rootRef.current)) {
      setPopLeaving(false);
      setPop(null);
      return;
    }
    setPop((cur) => {
      if (!cur) return null;
      setPopLeaving(true);
      popCloseTimer.current = setTimeout(() => {
        popCloseTimer.current = null;
        setPopLeaving(false);
        setPop(null);
      }, 240);
      return cur;
    });
  }, []);

  const openPop = useCallback((target: PopTarget, anchor: HTMLElement | null) => {
    if (popCloseTimer.current) { clearTimeout(popCloseTimer.current); popCloseTimer.current = null; }
    if (target.kind !== 'newEvent') setGhost(null);
    setPopLeaving(false);
    setPop((cur) => {
      const moving = Boolean(cur && !popLeaving && !narrow);
      return { ...target, anchor, moved: moving && !isKeyInput(rootRef.current), seq: ++popSeq.current };
    });
  }, [narrow, popLeaving]);

  useEffect(() => () => { if (popCloseTimer.current) clearTimeout(popCloseTimer.current); }, []);
  useEffect(() => { try { localStorage.setItem('btd.home.cal.mode', mode); } catch {} }, [mode]);
  useEffect(() => { setMiniAnchor(selected); }, [selected]);
  useEffect(() => { store.api.googleStatus().then(setGoogle, () => {}); }, [store]);
  useEffect(() => {
    const t = setInterval(() => { const d = new Date(); setNowMin(d.getHours() * 60 + d.getMinutes()); }, 60_000);
    return () => clearInterval(t);
  }, []);

  // Close popover on route change.
  useEffect(() => {
    const onHash = () => closePop(true);
    addEventListener('hashchange', onHash);
    return () => removeEventListener('hashchange', onHash);
  }, [closePop]);

  // Outside pointerdown closes desktop popover (phone sheet uses scrim click).
  useEffect(() => {
    if (!pop || narrow) return;
    const onDown = (e: PointerEvent) => {
      const el = e.target instanceof Element ? e.target : null;
      if (el?.closest('.cal-pop, [data-open], [data-open-task], .cal-hour-line, .qtoast')) return;
      closePop();
    };
    addEventListener('pointerdown', onDown, true);
    return () => removeEventListener('pointerdown', onDown, true);
  }, [pop, narrow, closePop]);

  // Position desktop popover beside its anchor (right if it fits, else left; y clamped).
  useLayoutEffect(() => {
    if (!pop || narrow) return;
    const p = popRef.current;
    const inner = popInRef.current;
    const anchor = pop.kind === 'newEvent' && ghostRef.current ? ghostRef.current : pop.anchor;
    if (!p || !inner || !anchor) return;
    const r = anchor.getBoundingClientRect();
    const w = 320;
    const h = inner.offsetHeight;
    const right = r.right + 12 + w < window.innerWidth - 16;
    const xPos = right ? r.right + 12 : Math.max(16, r.left - 12 - w);
    const yPos = Math.min(Math.max(64, r.top - 10), Math.max(64, window.innerHeight - h - 16));
    const oy = Math.min(Math.max(r.top + r.height / 2 - yPos, 0), h);
    if (!pop.moved) inner.style.setProperty('--origin', `${right ? 0 : 100}% ${oy}px`);
    p.style.transform = `translate(${Math.round(xPos)}px, ${Math.round(yPos)}px)`;
  }, [pop, narrow, ghost]);

  const gridDays = useMemo(() => visibleDays(mode, selected, FIRST_DAY), [mode, selected]);
  const miniDays = useMemo(() => visibleDays('month', miniAnchor, FIRST_DAY), [miniAnchor]);

  const selectDay = useCallback((nextDay: string, forceDir?: 'next' | 'prev', silent = false) => {
    if (nextDay === selected) return;
    const before = visibleDays(mode, selected, FIRST_DAY);
    const after = visibleDays(mode, nextDay, FIRST_DAY);
    const rangeChanged = !after.every((x, i) => x === before[i]) || (narrow && mode !== 'month');
    const dir = forceDir ?? (nextDay > selected ? 'next' : 'prev');
    setSelected(nextDay);
    if (silent || isKeyInput(rootRef.current)) {
      if (enterTimer.current) { clearTimeout(enterTimer.current); enterTimer.current = null; }
      setMotion((m) => ({ ...m, cal: undefined, main: undefined, agenda: undefined, step: undefined }));
      return;
    }
    if (rangeChanged) {
      setMotion((m) => ({
        cal: 'step',
        main: narrow && mode !== 'month' ? undefined : dir,
        agenda: 'day',
        step: dir,
        stepSeq: m.stepSeq + 1,
        agendaSeq: m.agendaSeq + 1,
      }));
    } else {
      setMotion((m) => ({
        ...m,
        cal: undefined,
        main: undefined,
        agenda: 'day',
        step: undefined,
        agendaSeq: m.agendaSeq + 1,
      }));
    }
    clearEnterSoon();
  }, [mode, narrow, selected, clearEnterSoon]);

  const stepPeriod = useCallback((dir: 1 | -1, silent = false) => {
    selectDay(step(mode, selected, dir), dir > 0 ? 'next' : 'prev', silent);
  }, [mode, selected, selectDay]);

  const goToday = useCallback((silent = false) => {
    if (gridDays.includes(today) && selected === today) return;
    selectDay(today, today > selected ? 'next' : 'prev', silent);
  }, [gridDays, today, selected, selectDay]);

  const switchMode = useCallback((nextMode: CalendarMode) => {
    if (nextMode === mode) return;
    setMode(nextMode);
    if (isKeyInput(rootRef.current)) {
      if (enterTimer.current) { clearTimeout(enterTimer.current); enterTimer.current = null; }
      setMotion((m) => ({ ...m, cal: undefined, main: undefined, agenda: undefined, step: undefined }));
      return;
    }
    setMotion((m) => ({ ...m, cal: undefined, main: 'view', agenda: undefined, step: undefined }));
    clearEnterSoon();
  }, [mode, clearEnterSoon]);

  useEffect(() => { void daysStore.load(gridDays[0]!, gridDays.at(-1)!); }, [daysStore, gridDays[0], gridDays.at(-1)]);
  useEffect(() => { void daysStore.load(miniDays[0]!, miniDays.at(-1)!); }, [daysStore, miniDays[0], miniDays.at(-1)]);

  // Keyboard navigation inside Calendar (arrows step period, Esc closes popover, z undoes) — zero animation.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && pop) {
        e.stopImmediatePropagation();
        if (typingIn(e.target)) (e.target as HTMLElement).blur();
        closePop(true);
        return;
      }
      if (typingIn(e.target) || e.metaKey || e.ctrlKey || e.altKey || pop) return;
      if (!readPrefs().singleKeys) return;
      if (e.key === 'ArrowLeft') { e.preventDefault(); stepPeriod(-1, true); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); stepPeriod(1, true); }
      else if (e.key === '0' || e.key === '.') { e.preventDefault(); goToday(true); }
      else if (e.key === 'z') { e.preventDefault(); e.stopImmediatePropagation(); void undo(); }
    };
    addEventListener('keydown', onKey, true);
    return () => removeEventListener('keydown', onKey, true);
  }, [pop, closePop, stepPeriod, goToday, undo]);

  const calendarColors = useMemo(() => new Map((google?.calendars ?? []).map((c) => [c.id, c.color])), [google]);
  const calendarById = useMemo(() => new Map((google?.calendars ?? []).map((c) => [c.id, c])), [google]);
  const writableCalendar = useMemo(() => {
    const cals = (google?.calendars ?? []).filter((c) => c.enabled && c.writable);
    return cals.find((c) => c.primary) ?? cals[0] ?? null;
  }, [google]);

  const allDays = useMemo(() => [...new Set([...gridDays, ...miniDays, selected])], [gridDays, miniDays, selected]);
  const placed = useMemo(() => feed ? itemsByDay(feed, allDays, today, ZONE) : { byDay: new Map<string, { due: WorkItem[]; done: WorkItem[] }>(), overdue: [] as WorkItem[] }, [feed, allDays, today]);
  const statesById = useMemo(() => new Map((feed?.states ?? []).map((s) => [s.id, s])), [feed]);

  const eventsOn = useCallback((day: string): CalendarEvent[] => {
    const list = days.get(day)?.events ?? [];
    return list.filter(event => !hidden.includes(event.calendarId)).sort((a, b) => (Number(b.allDay) - Number(a.allDay)) || (Date.parse(a.start) - Date.parse(b.start)));
  }, [days, hidden]);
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
  const isEmptyDay = selectedEvents.length === 0 && selectedDayItems.due.length === 0 && selectedDayItems.done.length === 0 && (selected !== today || placed.overdue.length === 0);

  // Never an empty surface: when a day is empty, load up to 45 days ahead to find the next event.
  useEffect(() => {
    if (!isEmptyDay) return;
    void daysStore.load(addDays(selected, 1), addDays(selected, 45));
  }, [daysStore, isEmptyDay, selected]);

  const nextUpcoming = useMemo(() => {
    if (!isEmptyDay) return null;
    for (let k = 1; k <= 45; k++) {
      const d = addDays(selected, k);
      const evs = eventsOn(d);
      if (evs.length > 0) {
        const chosen = evs.find((e) => !e.allDay) ?? evs[0]!;
        return { day: d, event: chosen };
      }
    }
    return null;
  }, [isEmptyDay, selected, eventsOn]);

  const dowHeaders = useMemo(() => dayRange(startOfWeek(today, FIRST_DAY), 7).map((d) => ({
    narrow: fmt(d, { weekday: 'narrow' }),
    short: fmt(d, { weekday: 'short' }),
  })), [today]);

  const titleParts = useMemo(() => {
    const yr = selected.slice(0, 4);
    if (mode === 'month') return { text: fmt(selected, { month: 'long' }), yr };
    if (mode === 'week' || mode === 'fiveDay') {
      const s = gridDays[0]!, e = gridDays.at(-1)!;
      const text = monthOf(s) === monthOf(e)
        ? `${fmt(s, { month: 'short' })} ${Number(s.slice(8))} – ${Number(e.slice(8))}`
        : `${fmt(s, { month: 'short', day: 'numeric' })} – ${fmt(e, { month: 'short', day: 'numeric' })}`;
      return { text, yr };
    }
    return { text: fmt(selected, { weekday: 'long', month: 'short', day: 'numeric' }), yr };
  }, [mode, selected, gridDays]);

  // Week and day views: trim hours to the events (minimum 8 AM to 6 PM, widened for now on today) and fit hour height to viewport.
  const timeCols = useMemo(() => (narrow ? [selected] : gridDays), [narrow, selected, gridDays]);
  const timedByDay = useMemo(() => {
    if (mode === 'month') return new Map<string, ReturnType<typeof layoutTimed>>();
    return new Map(timeCols.map((d) => [d, layoutTimed(eventsOn(d), d, ZONE)]));
  }, [mode, timeCols, eventsOn]);

  const { loHour, spanHours } = useMemo(() => {
    let lo = 8;
    let hi = 18;
    for (const blocks of timedByDay.values()) {
      for (const b of blocks) {
        lo = Math.min(lo, Math.floor(b.top / 60));
        hi = Math.max(hi, Math.ceil((b.top + b.height) / 60));
      }
    }
    if (timeCols.includes(today)) {
      lo = Math.min(lo, Math.floor(nowMin / 60));
      hi = Math.max(hi, Math.ceil(nowMin / 60));
    }
    lo = Math.max(0, lo);
    hi = Math.min(24, Math.max(lo + 1, hi));
    return { loHour: lo, spanHours: hi - lo };
  }, [timedByDay, timeCols, today, nowMin]);

  const hasAllDay = useMemo(() => mode !== 'month' && timeCols.some((d) =>
    eventsOn(d).some((e) => e.allDay) || (placed.byDay.get(d)?.due.length ?? 0) > 0,
  ), [mode, timeCols, eventsOn, placed]);

  const fitHourHeight = useCallback(() => {
    const sc = hoursRef.current;
    const wrap = timeWrapRef.current;
    if (!sc || !wrap) return;
    const fit = sc.clientHeight > 0 ? Math.max(narrow ? 44 : 40, Math.floor(sc.clientHeight / spanHours)) : 52;
    wrap.style.setProperty('--hour', `${fit}px`);
  }, [narrow, spanHours]);

  useLayoutEffect(() => {
    if (mode === 'month') return;
    fitHourHeight();
  }, [mode, spanHours, hasAllDay, narrow, gridDays[0], fitHourHeight]);

  useEffect(() => {
    if (mode === 'month') return;
    addEventListener('resize', fitHourHeight);
    return () => removeEventListener('resize', fitHourHeight);
  }, [mode, fitHourHeight]);

  const refreshCalendar = async () => {
    daysStore.stale();
    await daysStore.load(gridDays[0]!, gridDays.at(-1)!, true);
  };

  const openNewEvent = (day: string, startHour: number, anchor: HTMLElement | null) => {
    if (!writableCalendar) return;
    if (mode !== 'month') {
      setGhost({ day, startHour });
      openPop({ kind: 'newEvent', day, startHour }, null);
    } else {
      setGhost(null);
      openPop({ kind: 'newEvent', day, startHour }, anchor);
    }
  };

  const deleteEvent = (ev: CalendarEvent) => {
    const key = eventKey(ev);
    closePop();
    const wait = isKeyInput(rootRef.current) ? 0 : 200;
    setRemoving((prev) => new Set(prev).add(key));
    setTimeout(() => {
      void act(`Deleted: ${ev.title}`, async () => {
        await store.api.deleteCalendarEvent(ev.calendarId, ev.id);
        setRemoving((prev) => { const next = new Set(prev); next.delete(key); return next; });
        await refreshCalendar();
        return async () => {
          await store.api.createCalendarEvent({
            calendarId: ev.calendarId,
            title: ev.title,
            allDay: ev.allDay,
            start: ev.start,
            end: ev.end,
            ...(ev.location ? { location: ev.location } : {}),
            ...(ev.description ? { description: ev.description } : {}),
          });
          await refreshCalendar();
        };
      });
    }, wait);
  };

  const deleteTask = (item: WorkItem) => {
    closePop();
    const wait = isKeyInput(rootRef.current) ? 0 : 200;
    setRemoving((prev) => new Set(prev).add(item.id));
    setTimeout(() => {
      void act(`Deleted: ${item.name}`, async () => {
        await items.remove(item.id);
        setRemoving((prev) => { const next = new Set(prev); next.delete(item.id); return next; });
        return async () => {
          await items.create({
            project_id: item.project_id,
            name: item.name,
            state_id: item.state_id,
            priority: item.priority,
            ...(item.target_date ? { target_date: item.target_date } : {}),
            ...(item.start_date ? { start_date: item.start_date } : {}),
            ...(item.description ? { description: item.description } : {}),
          });
        };
      });
    }, wait);
  };

  // Keep open task popover synchronized with feed updates.
  const openTask = pop?.kind === 'task' ? feed?.items.find((x) => x.id === pop.item.id) ?? pop.item : null;
  const activeEventKey = pop?.kind === 'event' && !popLeaving ? eventKey(pop.event) : null;

  let agendaIdx = 0;
  const renderTaskRow = (item: WorkItem, done: boolean, overdue: boolean) => {
    const u = done ? '' : overdue ? 'late' : urgencyFor(item.target_date, today);
    return (
      <div key={item.id} className="cal-item" data-task={item.id}
        data-done={done ? '' : undefined}
        data-removing={removing.has(item.id) ? '' : undefined}
        style={stagger(agendaIdx++)}>
        <span className="cal-item-time">
          <button type="button" className="cal-ring"
            data-done={done ? '' : undefined}
            data-u={u}
            aria-label={`${done ? 'Reopen' : 'Done'}: ${item.name}`}
            onClick={() => toggleItem(item)}>
            <svg viewBox="0 0 14 14"><circle cx="7" cy="7" r="6.3" /><path d="M4.2 7.2l1.9 1.9 3.8-4.2" /></svg>
          </button>
        </span>
        <button type="button" className="cal-item-main" data-open-task={item.id}
          onClick={(e) => openPop({ kind: 'task', item }, e.currentTarget)}>
          <span className="cal-item-title"><b>{item.name}</b></span>
          <span className="cal-item-sub" data-u={done ? '' : u}>
            {item.key}
            {done ? ' · done' : (item.target_date && item.target_date < today) ? ` · due ${fmt(item.target_date, { month: 'short', day: 'numeric' })}` : ''}
          </span>
        </button>
      </div>
    );
  };

  return (
    <section className="pg cal" data-page="calendar" data-slot="calendar" data-enter={motion.cal} aria-label="Calendar" ref={rootRef}>
      <header className="cal-head">
        <div className="cal-title-wrap">
          <h1 data-step={motion.step}><span className="t" key={motion.stepSeq}>{titleParts.text}<span className="yr">{titleParts.yr}</span></span></h1>
          <nav className="cal-nav" aria-label="Calendar navigation">
            <button type="button" aria-label="Previous" onClick={() => stepPeriod(-1)}>←</button>
            <button type="button" data-at-today={String(gridDays.includes(today) && selected === today)} onClick={() => goToday()}>Today</button>
            <button type="button" aria-label="Next" onClick={() => stepPeriod(1)}>→</button>
          </nav>
        </div>
        <nav className="cal-views" aria-label="Calendar view" ref={viewsRef}>
          {VIEWS.map((v) => (
            <button key={v.mode} type="button" data-mode={v.mode} aria-pressed={mode === v.mode} onClick={() => switchMode(v.mode)}>{v.label}</button>
          ))}
          <i className="ind" aria-hidden="true" ref={viewsIndRef} />
        </nav>
      </header>

      {error && <p role="alert" className="pg-note">Calendar could not load: {error}</p>}

      <div className="cal-body">
        <aside className="cal-aside" aria-label="Day agenda">
          <div className="cal-mini" style={stagger(0)}>
            <div className="cal-mini-head">
              <span>{fmt(miniAnchor, { month: 'long', year: 'numeric' })}</span>
              <span className="cal-mini-arrows">
                <button type="button" aria-label="Previous month" onClick={() => setMiniAnchor(step('month', miniAnchor, -1))}>←</button>
                <button type="button" aria-label="Next month" onClick={() => setMiniAnchor(step('month', miniAnchor, 1))}>→</button>
              </span>
            </div>
            <div className="cal-mini-grid" ref={miniGridRef}>
              {dowHeaders.map((d, idx) => <span key={idx} className="cal-mini-dow">{d.narrow}</span>)}
              {miniDays.map((d) => {
                const has = eventsOn(d).length > 0 || (placed.byDay.get(d)?.due.length ?? 0) > 0;
                return (
                  <button key={d} type="button" className="cal-mini-day"
                    data-d={d}
                    aria-label={fmt(d, { weekday: 'long', month: 'long', day: 'numeric' })}
                    aria-current={d === today ? 'date' : undefined}
                    data-out={monthOf(d) !== monthOf(miniAnchor) || undefined}
                    data-today={d === today || undefined}
                    data-selected={d === selected || undefined}
                    data-has={has || undefined}
                    onClick={() => selectDay(d)}>{Number(d.slice(8))}</button>
                );
              })}
              <i className="ind" aria-hidden="true" ref={miniIndRef} />
            </div>
          </div>

          <form className="cal-add" style={stagger(1)} onSubmit={(e) => { e.preventDefault(); void submitAdd(); }}>
            <div className="cal-add-row">
              <input
                aria-label={addKind === 'task' ? `Add task for ${selected}` : `Add event for ${selected}`}
                placeholder={`${addKind === 'task' ? 'Add a task for' : 'Add an all day event on'} ${fmt(selected, { weekday: 'short', month: 'short', day: 'numeric' })}`}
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

          {zones.length > 0 && <div>{zones.map(zone => <p key={zone}>{zone} · {new Date().toLocaleTimeString([], { timeZone: zone, hour: 'numeric', minute: '2-digit' })}</p>)}</div>}
          {sun && <p>Sunrise {sun.rise?.toLocaleTimeString([], {hour:'numeric',minute:'2-digit'}) ?? 'unavailable'} · Sunset {sun.set?.toLocaleTimeString([], {hour:'numeric',minute:'2-digit'}) ?? 'unavailable'}</p>}
          {showTasks && google?.canTasks && googleTasks.some(t => !t.done) && <section aria-label="Google Tasks"><h3>Google Tasks</h3>{googleTasks.filter(t => !t.done).map(t => <p key={t.listId+t.id}>{t.title}</p>)}</section>}
          <div className="cal-agenda" key={motion.agendaSeq} data-enter={motion.agenda} style={stagger(2)}>
            <div className="cal-agenda-day" style={stagger(agendaIdx++)}>
              <h2>{fmt(selected, { weekday: 'long' })}<span>{fmt(selected, { month: 'short', day: 'numeric' })}</span></h2>
              {selectedScreen > 0 && <span className="cal-agenda-meta">{hours(selectedScreen)}</span>}
            </div>

            {selected === today && placed.overdue.length > 0 && (
              <div>
                <p className="cal-group-label" data-u="late" style={stagger(agendaIdx++)}>Overdue · {placed.overdue.length}</p>
                {placed.overdue.map((item) => renderTaskRow(item, false, true))}
              </div>
            )}

            {selectedEvents.length > 0 && (
              <div>
                <p className="cal-group-label" style={stagger(agendaIdx++)}>Events</p>
                {selectedEvents.map((ev) => {
                  const key = eventKey(ev);
                  const startClock = !ev.allDay ? zonedClock(ev.start, ZONE) : null;
                  const mins = !ev.allDay ? Math.max(1, Math.round((Date.parse(ev.end) - Date.parse(ev.start)) / 60_000)) : 0;
                  return (
                    <button key={key} type="button" className="cal-item" data-open={key}
                      data-removing={removing.has(key) ? '' : undefined}
                      style={{ '--i': agendaIdx++, '--ev-c': colorOf(ev) } as React.CSSProperties}
                      onClick={(e) => openPop({ kind: 'event', event: ev }, e.currentTarget)}>
                      <span className="cal-item-time">{ev.allDay ? 'All day' : fmtMinutes(startClock!.minutes)}</span>
                      <span className="cal-item-main">
                        <span className="cal-item-title"><i className="cal-dot" aria-hidden="true" /><b>{ev.title}</b></span>
                        {!ev.allDay && (
                          <span className="cal-item-sub">
                            {fmtDurMin(mins)}
                            {ev.location ? ` · ${ev.location}` : ev.meeting ? ` · ${MEETING_NAMES[ev.meetingProvider ?? 'other']}` : ''}
                          </span>
                        )}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}

            {(selectedDayItems.due.length > 0 || selectedDayItems.done.length > 0) && (
              <div>
                <p className="cal-group-label" style={stagger(agendaIdx++)}>Tasks</p>
                {selectedDayItems.due.map((item) => renderTaskRow(item, false, false))}
                {selectedDayItems.done.map((item) => renderTaskRow(item, true, false))}
              </div>
            )}

            {isEmptyDay && (
              <>
                <p className="cal-empty" style={stagger(agendaIdx++)}>Nothing on {fmt(selected, { weekday: 'long' })}.</p>
                {nextUpcoming && (
                  <button type="button" className="cal-next" style={stagger(agendaIdx++)} onClick={() => selectDay(nextUpcoming.day)}>
                    Next, {fmt(nextUpcoming.day, { weekday: 'short', month: 'short', day: 'numeric' })}
                    <b>
                      {nextUpcoming.event.title}
                      {nextUpcoming.event.allDay ? '' : ` at ${fmtMinutes(zonedClock(nextUpcoming.event.start, ZONE).minutes)}`}
                    </b>
                  </button>
                )}
              </>
            )}
          </div>
        </aside>

        <div className="cal-main" data-enter={motion.main}>
          {mode === 'month' ? (
            <div className="cal-month" role="grid" aria-label="Month grid">
              <div className="cal-dow-row" role="row">
                {dowHeaders.map((d, idx) => <span key={idx} role="columnheader">{d.short}</span>)}
              </div>
              <div className="cal-month-grid" key={gridDays[0]} ref={monthGridRef}>
                {gridDays.map((d, idx) => {
                  const evs = eventsOn(d);
                  const di = placed.byDay.get(d) ?? { due: [], done: [] };
                  const st = screenOn(d);
                  const rows: ({ kind: 'ev'; ev: CalendarEvent } | { kind: 'item'; item: WorkItem })[] = [
                    ...evs.map((ev) => ({ kind: 'ev' as const, ev })),
                    ...di.due.map((item) => ({ kind: 'item' as const, item })),
                  ];
                  const shown = rows.slice(0, 3);
                  const more = rows.length - shown.length;
                  const tail = [more > 0 ? `${more} more` : '', di.done.length > 0 ? `${di.done.length} done` : ''].filter(Boolean).join(' · ');
                  return (
                    <div key={d} className="cal-cell" role="gridcell"
                      data-day={d}
                      style={{ '--w': Math.floor(idx / 7) } as React.CSSProperties}
                      data-out={monthOf(d) !== monthOf(selected) || undefined}
                      data-today={d === today || undefined}
                      data-selected={d === selected || undefined}
                      onClick={() => selectDay(d)}
                      onDoubleClick={(e) => { if (!(e.target instanceof Element && e.target.closest('button'))) openNewEvent(d, 9, e.currentTarget); }}>
                      <div className="cal-cell-top">
                        <span className="cal-cell-num">{Number(d.slice(8))}</span>
                        {st > 0 && <span className="cal-cell-st">{hours(st)}</span>}
                      </div>
                      {shown.map((r) => r.kind === 'ev' ? (
                        <button key={`e:${eventKey(r.ev)}`} type="button" className="cal-cell-row"
                          data-open={eventKey(r.ev)}
                          data-removing={removing.has(eventKey(r.ev)) ? '' : undefined}
                          style={{ '--ev-c': colorOf(r.ev) } as React.CSSProperties}
                          onClick={(e) => { e.stopPropagation(); selectDay(d); openPop({ kind: 'event', event: r.ev }, e.currentTarget); }}>
                          <i className="cal-dot" aria-hidden="true" />
                          <span>{r.ev.title}</span>
                        </button>
                      ) : (
                        <button key={`t:${r.item.id}`} type="button" className="cal-cell-row"
                          data-open-task={r.item.id}
                          data-removing={removing.has(r.item.id) ? '' : undefined}
                          onClick={(e) => { e.stopPropagation(); selectDay(d); openPop({ kind: 'task', item: r.item }, e.currentTarget); }}>
                          <i className="cal-cell-ring" data-u={urgencyFor(r.item.target_date, today)} aria-hidden="true" />
                          <span>{r.item.name}</span>
                        </button>
                      ))}
                      {tail && <span className="cal-cell-more">{tail}</span>}
                      <span className="cal-cell-dots" aria-hidden="true">
                        {evs.slice(0, 3).map((ev) => <i key={eventKey(ev)} style={{ '--ev-c': colorOf(ev) } as React.CSSProperties} />)}
                        {di.due.length > 0 && <i />}
                      </span>
                    </div>
                  );
                })}
                <i className="ind cal-sel" aria-hidden="true" ref={monthIndRef} />
              </div>
            </div>
          ) : (
            <div className="cal-time-wrap" key={`${mode}:${gridDays[0]}`} ref={timeWrapRef}
              style={{ '--cols': timeCols.length, '--span': spanHours, '--hour': '52px' } as React.CSSProperties}>
              <div className="cal-time-head" ref={timeHeadRef} style={{ '--cols': gridDays.length } as React.CSSProperties}>
                <span />
                {gridDays.map((d, c) => (
                  <button key={d} type="button" className="cal-time-day"
                    data-d={d}
                    style={{ '--c': c } as React.CSSProperties}
                    data-today={d === today || undefined}
                    data-selected={d === selected || undefined}
                    onClick={() => selectDay(d)}>
                    <span>{fmt(d, { weekday: 'short' })}</span>
                    <b>{Number(d.slice(8))}</b>
                  </button>
                ))}
                <i className="ind" aria-hidden="true" ref={timeIndRef} />
              </div>
              {hasAllDay && (
                <div className="cal-allday" style={{ '--cols': timeCols.length } as React.CSSProperties}>
                  <span className="cal-allday-label">All day</span>
                  {timeCols.map((d) => {
                    const allDayEvs = eventsOn(d).filter((e) => e.allDay);
                    const dueItems = placed.byDay.get(d)?.due ?? [];
                    return (
                      <div key={d} className="cal-allday-col">
                        {allDayEvs.map((ev) => (
                          <button key={eventKey(ev)} type="button" className="cal-cell-row"
                            data-open={eventKey(ev)}
                            data-removing={removing.has(eventKey(ev)) ? '' : undefined}
                            style={{ '--ev-c': colorOf(ev) } as React.CSSProperties}
                            onClick={(e) => openPop({ kind: 'event', event: ev }, e.currentTarget)}>
                            <i className="cal-dot" aria-hidden="true" /><span>{ev.title}</span>
                          </button>
                        ))}
                        {dueItems.map((item) => (
                          <button key={item.id} type="button" className="cal-cell-row"
                            data-open-task={item.id}
                            data-removing={removing.has(item.id) ? '' : undefined}
                            onClick={(e) => openPop({ kind: 'task', item }, e.currentTarget)}>
                            <i className="cal-cell-ring" data-u={urgencyFor(item.target_date, today)} aria-hidden="true" /><span>{item.name}</span>
                          </button>
                        ))}
                      </div>
                    );
                  })}
                </div>
              )}
              <div className="cal-hours-scroll" ref={hoursRef}>
                <div className="cal-hours-grid" style={{ '--cols': timeCols.length } as React.CSSProperties}>
                  <div className="cal-axis" aria-hidden="true">
                    {Array.from({ length: Math.max(0, spanHours - 1) }, (_, k) => loHour + k + 1).map((h) => (
                      <span key={h} style={{ top: `calc(${h - loHour} * var(--hour))` }}>{fmtMinutes(h * 60)}</span>
                    ))}
                  </div>
                  {timeCols.map((d, c) => {
                    const blocks = timedByDay.get(d) ?? [];
                    return (
                      <div key={d} className="cal-col" data-day={d} style={{ '--c': c } as React.CSSProperties}>
                        {Array.from({ length: spanHours }, (_, k) => loHour + k).map((h, k) => (
                          <div key={h} className="cal-hour-line" data-h={h} style={{ top: `calc(${k} * var(--hour))` }}
                            onClick={(e) => { selectDay(d); openNewEvent(d, h, e.currentTarget); }} />
                        ))}
                        {d === today && (
                          <div className="cal-now" style={{ top: `calc(${((nowMin / 60) - loHour).toFixed(3)} * var(--hour))` }} />
                        )}
                        {blocks.map((b) => {
                          const key = eventKey(b.event);
                          const hgt = b.height / 60;
                          const past = d < today || (d === today && b.top + b.height < nowMin);
                          return (
                            <button key={key} type="button" className="cal-block"
                              data-open={key}
                              data-past={past ? '' : undefined}
                              data-active={activeEventKey === key ? '' : undefined}
                              data-removing={removing.has(key) ? '' : undefined}
                              style={{
                                '--ev-c': colorOf(b.event),
                                '--c': c,
                                top: `calc(${((b.top / 60) - loHour).toFixed(3)} * var(--hour) + 1px)`,
                                height: `max(22px, calc(${hgt.toFixed(3)} * var(--hour) - 2px))`,
                                left: `calc(${(b.column / b.columns) * 100}% + 2px)`,
                                width: `calc(${(1 / b.columns) * 100}% - 4px)`,
                              } as React.CSSProperties}
                              onClick={(e) => { e.stopPropagation(); openPop({ kind: 'event', event: b.event }, e.currentTarget); }}>
                              <span className="cal-block-title">{b.event.title}</span>
                              {hgt >= 0.7 && <span className="cal-block-time">{fmtRangeMin(b.top, b.top + b.height)}</span>}
                            </button>
                          );
                        })}
                        {ghost && ghost.day === d && (
                          <div ref={ghostRef} className="cal-block" data-ghost=""
                            style={{ top: `calc(${ghost.startHour - loHour} * var(--hour) + 1px)`, height: 'calc(var(--hour) - 2px)', left: '2px', width: 'calc(100% - 4px)' }}>
                            <span className="cal-block-title">New event</span>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {pop && createPortal(
        <>
          {narrow && <div className="cal-scrim" data-leaving={popLeaving ? '' : undefined} onClick={() => closePop()} />}
          <div ref={popRef} className="cal-pop" role="dialog"
            aria-label={pop.kind === 'event' ? pop.event.title : pop.kind === 'task' ? (openTask?.name ?? pop.item.name) : 'New event'}
            data-kind={pop.kind === 'newEvent' ? 'new' : pop.kind}
            data-sheet={narrow ? '' : undefined}
            data-moved={pop.moved ? '' : undefined}
            data-leaving={popLeaving ? '' : undefined}>
            <div ref={popInRef} className="cal-pop-in" key={pop.seq}>
              {pop.kind === 'event' && (
                <EventPop
                  event={pop.event}
                  calendarName={calendarById.get(pop.event.calendarId)?.name ?? pop.event.calendarId}
                  calendarColor={colorOf(pop.event)}
                  canDelete={Boolean(writableCalendar && calendarById.get(pop.event.calendarId)?.writable)}
                  onDelete={() => deleteEvent(pop.event)}
                />
              )}
              {pop.kind === 'task' && openTask && feed && (
                <TaskPop
                  item={openTask}
                  feed={feed}
                  onToggle={() => { closePop(); toggleItem(openTask); }}
                  onUpdate={(patch) => void act('Updated task', async () => {
                    await items.update(openTask.id, patch);
                  })}
                  onDelete={() => deleteTask(openTask)}
                />
              )}
              {pop.kind === 'newEvent' && writableCalendar && (
                <NewEventPop
                  day={pop.day}
                  startHour={pop.startHour}
                  calendarName={writableCalendar.name}
                  calendarColor={writableCalendar.color}
                  onSave={async ({ title, startTime, endTime, location }) => {
                    closePop();
                    await act(`Added: ${title}`, async () => {
                      const startDate = zonedInstant(pop.day, startTime, ZONE);
                      let endDate = zonedInstant(pop.day, endTime, ZONE);
                      if (endDate.getTime() <= startDate.getTime()) endDate = new Date(startDate.getTime() + 15 * 60_000);
                      const ev = await store.api.createCalendarEvent({
                        calendarId: writableCalendar.id,
                        title,
                        allDay: false,
                        start: startDate.toISOString(),
                        end: endDate.toISOString(),
                        ...(location ? { location } : {}),
                      });
                      await refreshCalendar();
                      return async () => { await store.api.deleteCalendarEvent(ev.calendarId, ev.id); await refreshCalendar(); };
                    });
                  }}
                />
              )}
            </div>
          </div>
        </>,
        portalTarget(),
      )}
      {toast}
    </section>
  );
}

const stagger = (n: number) => ({ '--i': n } as React.CSSProperties);

function EventPop({ event, calendarName, calendarColor, canDelete, onDelete }: {
  event: CalendarEvent; calendarName: string; calendarColor: string; canDelete: boolean; onDelete: () => void;
}) {
  let i = 0;
  const guests = (event.attendees ?? []).filter((a) => !a.self).map((a) => a.name || a.email);
  const startClock = !event.allDay ? zonedClock(event.start, ZONE) : null;
  const endClock = !event.allDay ? zonedClock(event.end, ZONE) : null;
  const mins = !event.allDay ? Math.max(1, Math.round((Date.parse(event.end) - Date.parse(event.start)) / 60_000)) : 0;
  return (
    <>
      <h2 style={stagger(i++)}>{event.title}</h2>
      <div className="cal-pop-when" style={stagger(i++)}>
        {event.allDay
          ? fmt(event.start.slice(0, 10), { weekday: 'long', month: 'long', day: 'numeric' })
          : <>
              {fmt(startClock!.day, { weekday: 'short', month: 'short', day: 'numeric' })} · {fmtRangeMin(startClock!.minutes, endClock!.minutes)}{' '}
              <span>· {fmtDurMin(mins)}</span>
            </>}
      </div>
      {event.location && <div className="cal-pop-line" style={stagger(i++)}>{event.location}</div>}
      {guests.length > 0 && <div className="cal-pop-line" style={stagger(i++)}><span>With</span> {guests.join(', ')}</div>}
      {event.description && <p className="cal-pop-desc" style={stagger(i++)}>{event.description}</p>}
      <div className="cal-acts" style={stagger(i++)}>
        {event.meeting && <a href={event.meeting} target="_blank" rel="noopener noreferrer" data-tone="primary">Join {shortMeet(event.meetingProvider)}</a>}
        {event.link && <a href={event.link} target="_blank" rel="noopener noreferrer">Open in Google</a>}
        {canDelete && <button type="button" data-tone="danger" onClick={onDelete}>Delete</button>}
        <span className="cal-src">
          <i className="cal-dot" style={{ '--ev-c': calendarColor } as React.CSSProperties} aria-hidden="true" />
          {calendarName}
        </span>
      </div>
    </>
  );
}

function TaskPop({ item, feed, onToggle, onUpdate, onDelete }: {
  item: WorkItem; feed: WorkItemFeed; onToggle: () => void;
  onUpdate: (patch: Partial<Pick<WorkItem, 'name' | 'target_date' | 'priority' | 'state_id'>>) => void; onDelete: () => void;
}) {
  const [name, setName] = useState(item.name);
  const states = feed.states.filter((s) => s.project_id === item.project_id);
  const project = feed.projects.find((p) => p.id === item.project_id);
  const done = isClosedGroup(states.find((s) => s.id === item.state_id)?.group ?? 'unstarted');
  useEffect(() => { setName(item.name); }, [item.name]);
  let i = 0;
  return (
    <>
      <input className="cal-title-input" style={stagger(i++)} value={name} aria-label="Title"
        onChange={(e) => setName(e.target.value)}
        onBlur={() => { const t = name.trim(); if (t && t !== item.name) onUpdate({ name: t }); }}
        onKeyDown={(e) => { if (e.key === 'Enter') (e.currentTarget).blur(); }} />
      <div className="cal-pop-when" style={stagger(i++)}>
        {item.key}{project ? ` · ${project.name}` : ''}{done && <> · <span>done</span></>}
      </div>
      <label className="cal-field" style={stagger(i++)}>
        <span>Due</span>
        <input type="date" value={item.target_date ?? ''} onChange={(e) => onUpdate({ target_date: e.target.value || null })} />
      </label>
      <label className="cal-field" style={stagger(i++)}>
        <span>State</span>
        <select value={item.state_id} onChange={(e) => onUpdate({ state_id: e.target.value })}>
          {states.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      </label>
      <label className="cal-field" style={stagger(i++)}>
        <span>Priority</span>
        <select value={item.priority} onChange={(e) => onUpdate({ priority: e.target.value as WorkItem['priority'] })}>
          {PRIORITIES.map((p) => <option key={p} value={p}>{p}</option>)}
        </select>
      </label>
      <div className="cal-acts" style={stagger(i++)}>
        <button type="button" data-tone="primary" onClick={onToggle}>{done ? 'Reopen' : 'Mark done'}</button>
        <button type="button" data-tone="danger" onClick={onDelete}>Delete</button>
      </div>
    </>
  );
}

function NewEventPop({ day, startHour, calendarName, calendarColor, onSave }: {
  day: string; startHour: number; calendarName: string; calendarColor: string;
  onSave: (v: { title: string; startTime: string; endTime: string; location: string }) => Promise<void>;
}) {
  const [title, setTitle] = useState('');
  const [startTime, setStartTime] = useState(`${pad2(startHour)}:00`);
  const [endTime, setEndTime] = useState(`${pad2(Math.min(23, startHour + 1))}:00`);
  const [location, setLocation] = useState('');
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const t = title.trim();
    if (!t) return;
    void onSave({ title: t, startTime, endTime, location: location.trim() });
  };
  let i = 0;
  return (
    <form data-new="" onSubmit={submit}>
      <input className="cal-title-input" style={stagger(i++)} placeholder="New event" aria-label="Title" autoFocus
        value={title} onChange={(e) => setTitle(e.target.value)} />
      <div className="cal-pop-when cal-times" style={stagger(i++)}>
        {fmt(day, { weekday: 'short', month: 'short', day: 'numeric' })} ·
        <span className="cal-field" style={{ display: 'inline', margin: 0 }}>
          <input type="time" value={startTime} aria-label="Start" onChange={(e) => setStartTime(e.target.value)} />
        </span>–
        <span className="cal-field" style={{ display: 'inline', margin: 0 }}>
          <input type="time" value={endTime} aria-label="End" onChange={(e) => setEndTime(e.target.value)} />
        </span>
      </div>
      <label className="cal-field" style={stagger(i++)}>
        <span>Where</span>
        <input placeholder="Add a place" value={location} onChange={(e) => setLocation(e.target.value)} />
      </label>
      <div className="cal-acts" style={stagger(i++)}>
        <button type="submit" data-tone="primary">Save</button>
        <span className="cal-src">
          <i className="cal-dot" style={{ '--ev-c': calendarColor } as React.CSSProperties} aria-hidden="true" />
          {calendarName}
        </span>
      </div>
    </form>
  );
}
