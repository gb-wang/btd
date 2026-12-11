/**
 * The new btd home (GOAL-ui.md, Studio's A3): one screen, Geist, a top line, and on #home two quiet margins
 * (pinned goals, screen time) around the sentence, the bar and the one open list. Other hashes show their slot
 * (slots/, filled by later cards). Keys: 1 2 3 lists, m t g s pages, / or c writes, j k move, e done, z undo,
 * Esc closes, ⌘K jumps.
 */
import { useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ComponentType } from 'react';
import type { Store } from '../store';
import { Login } from '../ui/Login';
import { ItemsStore } from '../ui/items/store';
import { TimerContext } from '../ui/timer/context';
import { useShortcut } from '../ui/shortcuts';
import { TimerStore, toggleTimer } from '../ui/timer/store';
import type { CalendarEvent } from '../ui/calendar/model';
import { Background, nextEvent } from './Background';
import { HomeProvider, LISTS, useHome } from './context';
import { ShellActions, TOOLS, WorkspaceTools } from './WorkspaceTools';
import { useNativeTabs } from './nativeTabs';
import { Palette } from './Palette';
import { GoalsSide, ScreenSide } from './Sides';
import { homeSlot, type Slot } from './routes';
import { typingIn } from './model';
import { readPrefs } from './prefs';
import { HomeSlot } from './slots/HomeSlot';
import { MailSlot } from './slots/MailSlot';
import { CalendarSlot } from './slots/CalendarSlot';
import { TasksSlot } from './slots/TasksSlot';
import { GoalsSlot } from './slots/GoalsSlot';
import { ScreenSlot } from './slots/ScreenSlot';
import { SettingsSlot } from './settings/SettingsSlot';

const SLOT_VIEWS: Record<Slot, ComponentType> = { home: HomeSlot, mail: MailSlot, calendar: CalendarSlot, tasks: TasksSlot, goals: GoalsSlot, screen: ScreenSlot, settings: SettingsSlot };
const LIST_HASH: Record<string, (typeof LISTS)[number]> = { read: 'toRead', todo: 'toDo', review: 'toReview', toRead: 'toRead', toDo: 'toDo', toReview: 'toReview' };

function Frame({ slot }: { slot: Slot }) {
  const { feed, panel, setPanel, reading, setReading, undo, toast, bar } = useHome();
  const timer = useContext(TimerContext);
  useShortcut(slot === 'mail' ? null : 'startTimer', () => {
    if (feed && timer && readPrefs().singleKeys && !document.querySelector('dialog[open]')) void toggleTimer(timer, feed);
  });
  const [pal, setPal] = useState(false);
  const openJump = useCallback(() => setPal(true), []);
  const timerStatus = useSyncExternalStore(timer!.subscribe, () => timer!.snapshot().state?.active?.status ?? null);
  useNativeTabs(slot, timerStatus, openJump);
  useEffect(() => { const k = LIST_HASH[location.hash.slice(1)]; if (k) setPanel(k); }, [setPanel]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setPal((p) => !p); return; }
      if (document.querySelector('dialog[open], [role="menu"], [role="listbox"], .workspace-tools .btd-inspector')) return;
      if (e.key === 'Escape') {
        if (typingIn(e.target)) return (e.target as HTMLElement).blur();
        if (reading) return setReading(null);
        if (slot !== 'home') { location.hash = '#home'; return; }
        if (panel) setPanel(panel);
        return;
      }
      if (typingIn(e.target) || pal || e.metaKey || e.ctrlKey || e.altKey) return;
      // Card 49: Settings > Keyboard can turn single key shortcuts off; ⌘K and Esc above always work.
      if (!readPrefs().singleKeys) return;
      // Card 45: with a mail open its own keys (s star, t task, 1 to 9 in menus) win; z still undoes.
      if (e.key !== 'z' && document.querySelector('[data-reader]')) return;
      const list = ({ 1: 'toRead', 2: 'toDo', 3: 'toReview' } as const)[e.key as '1'];
      if (list) { if (slot !== 'home') location.hash = '#home'; setPanel(list); return; }
      const page = ({ m: 'mail', a: 'calendar', t: 'tasks', g: 'goals', s: 'screen' } as Record<string, string>)[e.key];
      if (page) { location.hash = '#' + page; return; }
      if (e.key === ',') { location.hash = '#settings/mail'; return; }
      if (e.key === 'z') { void undo(); return; }
      if (e.key === '/' || e.key === 'c') { e.preventDefault(); if (slot !== 'home') location.hash = '#home'; setTimeout(() => bar.current?.focus(), 60); return; }
      const rows = [...document.querySelectorAll<HTMLElement>('#panel .row:not([hidden])')], i = rows.indexOf(document.activeElement as HTMLElement);
      if (e.key === 'j' || (e.key === 'ArrowDown' && i >= 0)) { e.preventDefault(); rows[Math.min(i + 1, rows.length - 1)]?.focus(); }
      if (e.key === 'k' || (e.key === 'ArrowUp' && i >= 0)) { e.preventDefault(); rows[Math.max(i - 1, 0)]?.focus(); }
      if (i >= 0 && e.key === 'e') rows[i]!.querySelector<HTMLElement>('[data-a="complete"]')?.click();
    };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, [slot, panel, setPanel, reading, setReading, undo, pal, bar]);
  const View = SLOT_VIEWS[slot];
  return (
    <>
      <header className="home-top">
        <a href="#home" aria-label="btd home">btd</a>
        <nav aria-label="Top">
          <a href="#mail" aria-current={slot === 'mail' ? 'page' : undefined}>Mail</a>
          <a href="#calendar" aria-current={slot === 'calendar' ? 'page' : undefined}>Calendar</a>
          <a href="#tasks" aria-current={slot === 'tasks' ? 'page' : undefined}>Tasks</a>
          <button type="button" onClick={() => setPal(true)}>Jump <span className="kbd">⌘K</span></button>
          <a href="#settings" aria-current={slot === 'settings' ? 'page' : undefined}>Settings</a>
        </nav>
      </header>
      <ShellActions />
      {Object.hasOwn(TOOLS, location.hash) ? <main className="home-page"><WorkspaceTools key={location.hash} address={location.hash as keyof typeof TOOLS} /></main> : slot === 'home'
        ? <div className="home-stage"><GoalsSide /><main className="home-col"><HomeSlot /></main><ScreenSide /></div>
        : <main className="home-page"><View key={slot} /></main>}
      <div className={`utoast${toast ? ' on' : ''}`} role="status" key={toast?.at}>
        <span>{toast?.text}</span>{toast?.undo && <button type="button" onClick={() => void undo()}>Undo <span className="kbd">Z</span></button>}
      </div>
      {pal && <Palette onClose={() => setPal(false)} />}
    </>
  );
}

export function Home({ store }: { store: Store }) {
  const session = useSyncExternalStore(useCallback((f: () => void) => store.subscribe(f), [store]), () => store.current).session;
  const api = useCallback(() => store.api, [store]);
  const items = useMemo(() => new ItemsStore(api), [api, session?.token]);
  const timer = useMemo(() => new TimerStore(api), [api, session?.token]);
  const feed = useSyncExternalStore(items.subscribe, items.snapshot).feed;
  const [events, setEvents] = useState<CalendarEvent[] | null>(null);
  const slot = homeSlot(location.hash);
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onPointer = () => { if (rootRef.current) rootRef.current.dataset.input = 'pointer'; };
    const onKey = (e: KeyboardEvent) => { if (e.key !== 'Tab' && e.key !== 'Shift' && rootRef.current) rootRef.current.dataset.input = 'key'; };
    addEventListener('pointerdown', onPointer, true);
    addEventListener('keydown', onKey, true);
    return () => {
      removeEventListener('pointerdown', onPointer, true);
      removeEventListener('keydown', onKey, true);
    };
  }, []);
  if (!session) return <Login store={store} />;
  return (
    <div className="btd-home" data-view={slot} ref={rootRef}>
      <Background api={api} token={session.token} items={items} timer={timer} onEvents={setEvents} />
      <TimerContext.Provider value={timer}><HomeProvider api={api} feed={feed} next={nextEvent(events)}><Frame slot={slot} /></HomeProvider></TimerContext.Provider>
    </div>
  );
}
