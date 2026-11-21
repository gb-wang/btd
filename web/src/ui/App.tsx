/**
 * btd in the browser: one React shell on Plane's design system (propel). The sidebar
 * holds the pages and the project timer; the store keeps the session, health and
 * projects; work items, the calendar and screen time load their own data.
 */
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type RefObject } from 'react';
import { WorkItemsOutline, WorkItemsFilled, DashboardsOutline, DashboardsFilled, MonitorOutline, MonitorFilled, SettingsOutline, SettingsFilled, CalendarLayoutOutline, CalendarLayoutFilled, AgentOutline, AgentFilled, LeftSidePaneOutline } from '@makeplane/propel/icons';
import type { Store } from '../store';
import { ItemsStore } from './items/store';
import { loadRakazoStatus } from './agents/RakazoTab';
import { useReminders } from './calendar/reminders';
import { useBookingRequests } from './calendar/bookingRequests';
import { MenuBarStatusReporter } from './menubar-status';
import { nativeNotifications } from '../notifications';
import { ItemsPage, type Layout } from './items/ItemsPage';
import { CalendarPage } from './calendar/CalendarPage';
import { Dashboard } from './Dashboard';
import { markOpened } from './dashboard/feed';
import { Login } from './Login';
import { MenuBarPanel } from './MenuBarPanel';
import { TabBar } from './TabBar';
import { InstallHint } from './install';
import { Timer } from './timer/Timer';
import { TimerStore, toggleTimer } from './timer/store';
import { ShortcutHelp } from './ShortcutHelp';
import { TimerContext } from './timer/context';
import { updates } from './updateState';
import { EmptyState, useDirection, usePresence, useSwitched } from './primitives';
import { Banner, PieGauge } from './geist';
import { showError, useBanner } from './banners';
import { useShortcut, shortcutKeys } from './shortcuts';
import { comboParts } from './geist';
import { SIDEBAR_DEFAULT, SIDEBAR_FOLD, setSidebar, toggleSidebar, useSidebar } from './sidebar';
import { menu, useMenuTail, useSelectionMenu } from './menu/ContextMenu';
import { copyText, groups, linkMenu, metaKeys, type MenuEntries } from './menu/model';

export type Route = { page: 'calendar' | 'items' | 'dashboard' | 'screentime' | 'settings' | 'menubar' | 'agents'; item: string | null;
  /** A project picked in the sidebar: `#project/<id>`. */
  project?: string };

/**
 * `#dashboard`, `#calendar` and `#items`, each with `/<id>` for an open work item,
 * `#screentime`, `#agents` and `#settings`. `#tasks` is the old name for
 * items. The dashboard is the default: it is where the day starts.
 */
export function parseHash(hash: string): Route {
  const [name, rest] = hash.replace(/^#\/?/, '').split('/');
  // Agents is rakazo, which keeps its own routes; older `#agents/<bot>/<chat>` links open the tab.
  if (name === 'screentime' || name === 'agents' || name === 'settings' || name === 'menubar') return { page: name, item: null };
  if (name === 'project' && rest && /^[0-9a-f-]{36}$/i.test(rest)) return { page: 'items', item: null, project: rest };
  const item = rest && /^[0-9a-f-]{36}$/i.test(rest) ? rest : null;
  return { page: name === 'items' || name === 'tasks' ? 'items' : name === 'calendar' ? 'calendar' : 'dashboard', item };
}
const withItem = (page: Route['page']) => page === 'items' || page === 'calendar' || page === 'dashboard';
export const routeHash = (route: Route) => `#${route.page}${withItem(route.page) && route.item ? `/${route.item}` : ''}`;

function useHashRoute(): [Route, (route: Route) => void] {
  const [route, setRoute] = useState(() => parseHash(location.hash));
  useEffect(() => {
    const changed = () => setRoute(parseHash(location.hash));
    window.addEventListener('hashchange', changed);
    return () => window.removeEventListener('hashchange', changed);
  }, []);
  const go = useCallback((next: Route) => { if (routeHash(next) !== location.hash) location.hash = routeHash(next); setRoute(next); }, []);
  return [route, go];
}

// Pages opened less often than the day's three load on first use, as their own chunks.
const AgentsPage = lazy(() => import('./agents/AgentsPage').then((m) => ({ default: m.AgentsPage })));
const ScreenPage = lazy(() => import('./screen/ScreenPage').then((m) => ({ default: m.ScreenPage })));
const SettingsPage = lazy(() => import('./settings/SettingsPage').then((m) => ({ default: m.SettingsPage })));
const ReportDialog = lazy(() => import('./report/ReportDialog').then((m) => ({ default: m.ReportDialog })));

const NAV = [
  { page: 'dashboard', label: 'Dashboard', Glyph: DashboardsOutline, Active: DashboardsFilled },
  { page: 'calendar', label: 'Calendar', Glyph: CalendarLayoutOutline, Active: CalendarLayoutFilled },
  { page: 'items', label: 'Work items', Glyph: WorkItemsOutline, Active: WorkItemsFilled },
  { page: 'screentime', label: 'Screen time', Glyph: MonitorOutline, Active: MonitorFilled },
  { page: 'agents', label: 'Agents', Glyph: AgentOutline, Active: AgentFilled },
  { page: 'settings', label: 'Settings', Glyph: SettingsOutline, Active: SettingsFilled },
] as const;

export function App({ store }: { store: Store }) {
  const subscribe = useMemo(() => store.subscribe.bind(store), [store]);
  const session = useSyncExternalStore(subscribe, () => store.current).session;
  const api = useCallback(() => store.api, [store]);
  const items = useMemo(() => new ItemsStore(api), [api]);
  const timer = useMemo(() => new TimerStore(api), [api]);
  const state = useSyncExternalStore(items.subscribe, items.snapshot);
  const update = useSyncExternalStore(updates.subscribe, updates.snapshot);
  const [route, go] = useHashRoute();
  const [layout, setLayout] = useState<Layout>(() => localStorage.getItem('btd.items.layout') === 'board' ? 'board' : 'list');
  const [report, setReport] = useState<string | null>(null);
  const pageKey = route.project ? `project/${route.project}` : route.page;
  // A page enters from the side its sidebar link lies on (projects sit below the pages), and so
  // does one that takes the place of "Loading your workspace".
  const waiting = !state.feed && (route.page === 'calendar' || route.page === 'items' || route.page === 'dashboard');
  const shownKey = waiting ? `${pageKey}|loading` : pageKey;
  const switched = useSwitched(shownKey);
  const place = route.project ? NAV.length + (state.feed?.projects.findIndex((p) => p.id === route.project) ?? 0) : NAV.findIndex((n) => n.page === route.page);
  const entering = useDirection(String(place).padStart(4, '0'));
  // Agents is a whole app in a frame. Once opened (or pointed at in the sidebar) it stays loaded,
  // hidden, so coming back is instant instead of loading rakazo again.
  // In the Mac and iOS shells it loads at once, so rakazo's messages notify before Agents is opened.
  const [agentsKept, setAgentsKept] = useState(route.page === 'agents' || (nativeNotifications() && route.page !== 'menubar'));
  useEffect(() => { if (route.page === 'agents') setAgentsKept(true); }, [route.page]);
  // Fetch the other pages' chunks once the app is idle, so opening one never waits.
  useEffect(() => {
    if (!session) return;
    const warm = () => { void import('./agents/AgentsPage'); void import('./screen/ScreenPage'); void import('./settings/SettingsPage'); void import('./report/ReportDialog'); };
    if (typeof requestIdleCallback === 'function') { const id = requestIdleCallback(warm, { timeout: 4000 }); return () => cancelIdleCallback(id); }
    const id = setTimeout(warm, 1500); return () => clearTimeout(id);
  }, [!!session]);
  // The sidebar's open count and done share per project, counted once per feed rather than on every render.
  const projectStats = useMemo(() => {
    const stats = new Map<string, { open: number; done: number }>();
    const feed = state.feed;
    if (!feed) return stats;
    const closedStates = new Set(feed.states.filter((s) => s.group === 'completed' || s.group === 'cancelled').map((s) => s.id));
    const counts = new Map<string, { all: number; closed: number }>();
    for (const i of feed.items) {
      if (i.parent_id) continue;
      const c = counts.get(i.project_id) ?? { all: 0, closed: 0 };
      c.all++; if (closedStates.has(i.state_id)) c.closed++;
      counts.set(i.project_id, c);
    }
    for (const [id, c] of counts) stats.set(id, { open: c.all - c.closed, done: Math.round((c.closed / c.all) * 100) });
    return stats;
  }, [state.feed]);
  const nav = useRef<HTMLElement>(null);
  // One frame on every page: the sidebar keeps the width the owner dragged it to, or the icon
  // rail they folded it to, whichever page is open (Agents included).
  const sidebar = useSidebar();
  const rail = sidebar.collapsed;
  useShortcut('toggleSidebar', toggleSidebar);
  // Pages by number, the project timer on P and the list of shortcuts on ?.
  const [helping, setHelping] = useState(false);
  useShortcut('shortcutHelp', () => setHelping((h) => !h));
  useShortcut('goCalendar', () => go({ page: 'calendar', item: null }));
  useShortcut('goItems', () => go({ page: 'items', item: null }));
  useShortcut('goDashboard', () => go({ page: 'dashboard', item: null }));
  useShortcut('goScreenTime', () => go({ page: 'screentime', item: null }));
  useShortcut('goAgents', () => go({ page: 'agents', item: null }));
  useShortcut('startTimer', () => { if (state.feed) void toggleTimer(timer, state.feed); });
  const wide = (classes: string) => rail ? 'sr-only' : classes;
  const indicator = useNavIndicator(nav, `${pageKey}|${rail}|${sidebar.width}|${state.feed?.projects.length ?? 0}`);
  // Opening an item is attention; the dashboard's ranking restores faded overdue work.
  useEffect(() => { if (route.item) markOpened(route.item); }, [route.item]);
  // Every menu on a page ends with the sidebar and a reload; selected text can become a work item.
  const sidebarEntries = (): MenuEntries => [{ label: rail ? 'Expand Sidebar' : 'Collapse Sidebar', keys: comboParts(shortcutKeys('toggleSidebar')!).join(''), run: toggleSidebar },
    !rail && sidebar.width !== SIDEBAR_DEFAULT && { label: 'Reset Sidebar Width', run: () => setSidebar({ collapsed: false, width: SIDEBAR_DEFAULT }) }];
  useMenuTail(() => groups(sidebarEntries(), [{ label: 'Reload btd', keys: metaKeys('R'), run: () => location.reload() }]));
  useSelectionMenu((text) => {
    const projects = state.feed?.projects.filter((p) => !p.archived_on) ?? [];
    const saved = (() => { try { return localStorage.getItem('btd.add.project'); } catch { return null; } })();
    const project = projects.find((p) => p.id === saved) ?? projects[0];
    const name = text.replace(/\s+/g, ' ').trim().slice(0, 255);
    return project ? [{ label: 'Add as Work Item', detail: project.identifier, run: async () => { const item = await items.create({ project_id: project.id, name }); if (item) go({ page: 'items', item: item.id }); } }] : [];
  });
  /** A page link in the sidebar: open it here or in a new tab, or copy its link. */
  const pageMenu = (label: string) => menu((e) => groups(
    linkMenu(e.currentTarget as HTMLAnchorElement).map((entry) => entry && entry.kind !== 'separator' && 'label' in entry && entry.label === 'Open' ? { ...entry, label: `Open ${label}` } : entry),
    sidebarEntries(),
  ));

  // Event and due reminders are scheduled from the main window only, not the menu bar panel.
  const events = useReminders(api, !!session && route.page !== 'menubar', state.feed);
  // A new booking request waiting for approval is a notification once, from the main window.
  useBookingRequests(api, !!session && route.page !== 'menubar', true);
  useEffect(() => {
    items.onError = (message) => showError(<>A change was not saved: {message}</>, { label: 'Reload Work Items', run: () => items.refresh() });
  }, [items]);
  // Load and follow the server while signed in; the timer refreshes with every change.
  useEffect(() => {
    if (!session) return;
    void items.refresh(); void timer.refresh(); void store.refreshHealth(); void store.refreshProjects();
    // Where rakazo is, before Agents is opened.
    void loadRakazoStatus(store.api).catch(() => {});
    const stop = new AbortController();
    void items.follow(stop.signal);
    let seen = items.snapshot().feed;
    const off = items.subscribe(() => { const next = items.snapshot().feed; if (next !== seen) { seen = next; void timer.refresh(); } });
    // A hidden window skips the poll and catches up when it is shown again.
    const poll = setInterval(() => { if (document.visibilityState !== 'hidden') void timer.refresh(); }, 30_000);
    const focus = () => { void timer.refresh(); void items.refresh(); };
    const shown = () => { if (document.visibilityState === 'visible') void timer.refresh(); };
    window.addEventListener('focus', focus);
    document.addEventListener('visibilitychange', shown);
    return () => { stop.abort(); off(); clearInterval(poll); window.removeEventListener('focus', focus); document.removeEventListener('visibilitychange', shown); };
  }, [session?.token, items, timer, store]);

  if (!session) return <Login store={store} />;
  const feed = state.feed;
  if (route.page === 'menubar') return <TimerContext.Provider value={timer}><MenuBarPanel feed={feed} items={items} api={api} timer={timer} /></TimerContext.Provider>;
  const loading = <EmptyState title={state.error ?? 'Loading your workspace…'} loading={!state.error} />;

  return (
    <TimerContext.Provider value={timer}>
      {/* The timer and the next meeting beside btd's icon in the Mac menu bar, from the main window only. */}
      <MenuBarStatusReporter timer={timer} events={events} />
      {helping && <ShortcutHelp onClose={() => setHelping(false)} />}
      <div className="btd-shell flex h-dvh flex-col bg-canvas text-primary md:flex-row">
        <nav ref={nav} aria-label="Main" data-rail={rail || undefined} style={{ '--btd-nav-width': `${sidebar.width}px` } as CSSProperties}
          className={`btd-main-nav relative hidden w-14 shrink-0 flex-col items-center gap-1 bg-surface-1 py-4 md:flex ${rail ? '' : 'md:items-stretch md:px-3'}`}>
          <span className="btd-nav-indicator" aria-hidden {...indicator} />
          <div className={`flex h-8 items-center gap-2.5 px-2 ${rail ? 'mb-1' : 'mb-5'}`}>
            <img src="/icon.svg" alt="" className="size-6 rounded-md" /><span className={wide('text-h5-semibold text-primary')}>btd</span>
            {!rail && <><span className="flex-1" /><FoldButton rail={false} /></>}
          </div>
          {rail && <div className="mb-4"><FoldButton rail /></div>}
          {NAV.map(({ page, label, Glyph, Active }) => {
            // The current page's icon is filled, as in Plane's and the Mac's own sidebars.
            const current = route.page === page && !route.project;
            const Icon = current ? Active : Glyph;
            return <a key={page} href={`#${page}`} aria-current={current ? 'page' : undefined} title={rail ? label : undefined} onContextMenu={pageMenu(label)}
              onPointerEnter={page === 'agents' ? () => setAgentsKept(true) : undefined} onFocus={page === 'agents' ? () => setAgentsKept(true) : undefined}
              className={`btd-nav-link flex items-center gap-2.5 rounded-md px-2.5 text-body-sm-medium ${current ? 'text-primary' : 'text-secondary hover:bg-layer-transparent-hover'}`}>
              <Icon className="size-4 shrink-0" aria-hidden /><span className={wide('')}>{label}</span>
            </a>;
          })}
          {/* Plane's Projects section: each opens its work items. */}
          {feed && feed.projects.some((p) => !p.archived_on) && (
            <div className={`mt-5 flex flex-col gap-1 pt-4 ${rail ? 'items-center' : ''}`} aria-label="Projects">
              <span className={rail ? 'sr-only' : 'px-2 pb-1 text-caption-sm-medium text-tertiary'}>Projects</span>
              {feed.projects.filter((p) => !p.archived_on).map((p) => {
                const { open, done } = projectStats.get(p.id) ?? { open: 0, done: 0 };
                return (
                  <a key={p.id} href={`#project/${p.id}`} aria-current={route.project === p.id ? 'page' : undefined} title={rail ? `${p.name} · ${open} open` : undefined}
                    onContextMenu={menu(() => groups(
                      [{ label: `Open ${p.name}`, run: () => go({ page: 'items', item: null, project: p.id }) }],
                      [timer && { label: 'Start Timer', detail: p.identifier, disabled: !!timer.snapshot().state?.active, run: () => timer.start(p.identifier, null, '') }],
                      [{ label: 'Copy Key', detail: p.identifier, run: () => copyText(p.identifier) }, { label: 'Project Settings', run: () => { location.hash = '#settings'; } }],
                      sidebarEntries(),
                    ))}
                    className={`btd-nav-link flex items-center gap-2.5 rounded-md px-2.5 text-body-xs-medium ${route.project === p.id ? 'text-primary' : 'text-secondary hover:bg-layer-transparent-hover'}`}>
                    <span className="grid size-4 place-items-center"><span className="size-2 rounded-full" style={{ background: p.color }} /></span>
                    <span className={rail ? 'sr-only' : 'truncate'}>{p.name}</span>
                    {!rail && <span className="ml-auto flex items-center gap-1.5 text-caption-md-regular text-tertiary" title={`${open} open · ${done}% done`}>{open}<PieGauge value={done} size={13} label={`${done}% done`} /></span>}
                  </a>
                );
              })}
            </div>
          )}
          <span className="flex-1" />
          {rail ? <Timer timer={timer} feed={feed} items={items} compact />
            : <div className="btd-timer"><Timer timer={timer} feed={feed} items={items} /></div>}
          <ResizeEdge rail={rail} width={sidebar.width} />
        </nav>
        <main className="flex min-h-0 min-w-0 flex-1 flex-col">
          <PageBanner update={update.status} />
          {/* One workspace panel for every page, beside the sidebar, as in Linear. */}
          <div className="btd-workspace min-h-0 flex-1">
          {/* Keyed by page, so a switch fades the new page in; the page on load just appears. */}
          {route.page !== 'agents' && <div key={shownKey} className="btd-page h-full" data-enter={switched ? entering : undefined}>
          {route.page === 'calendar' ? (feed ? <CalendarPage feed={feed} items={items} api={api} open={route.item} onOpen={(item) => go({ page: 'calendar', item })} /> : loading)
            : route.page === 'items' ? (feed ? <ItemsPage feed={feed} store={items} api={api} layout={layout} open={route.item} project={route.project} onOpen={(item) => go({ page: 'items', item })}
                onLayout={(next) => { setLayout(next); localStorage.setItem('btd.items.layout', next); }} /> : loading)
            : route.page === 'dashboard' ? (feed ? <Dashboard store={store} feed={feed} items={items} api={api} open={route.item} onOpen={(item) => go({ page: 'dashboard', item })} go={(hash) => { location.hash = hash; }} onReport={setReport} /> : loading)
            : route.page === 'screentime' ? <Suspense fallback={null}><ScreenPage api={api} onReport={setReport} /></Suspense>
            : <Suspense fallback={null}><SettingsPage store={store} items={items} /></Suspense>}
          </div>}
          {agentsKept && <div className="btd-page h-full" style={route.page === 'agents' ? undefined : { display: 'none' }} aria-hidden={route.page !== 'agents' || undefined}>
            <Suspense fallback={null}><AgentsPage api={api} /></Suspense></div>}
          </div>
        </main>
        <InstallHint banner />
        <TabBar page={route.page} project={route.project} feed={feed} items={items} timer={timer} />
        {report && <Suspense fallback={null}><ReportDialog store={store} date={report} onClose={() => setReport(null)} /></Suspense>}
        {update.status === 'available' && (
          <div role="status" className="btd-toast fixed bottom-4 right-4 z-40 px-4 py-2 text-body-sm-regular text-primary">
            Update ready. Finish or clear your draft; this page will refresh when idle.
          </div>
        )}
      </div>
    </TimerContext.Provider>
  );
}

/** Folds the sidebar to its rail, or opens it again; ⌘\ does the same. */
function FoldButton({ rail }: { rail: boolean }) {
  const label = `${rail ? 'Expand' : 'Collapse'} sidebar (${comboParts(shortcutKeys('toggleSidebar')!).join('')})`;
  return <button type="button" onClick={toggleSidebar} aria-label={rail ? 'Expand sidebar' : 'Collapse sidebar'} aria-expanded={!rail} title={label}
    className="btd-nav-fold grid size-8 place-items-center rounded-md text-secondary hover:bg-layer-transparent-hover hover:text-primary">
    <LeftSidePaneOutline className="size-4" aria-hidden />
  </button>;
}

/**
 * The sidebar's right edge: drag to set its width, or past the fold to leave the icon rail.
 * Arrow keys step it, Enter folds it, and a double click goes back to the default width.
 */
function ResizeEdge({ rail, width }: { rail: boolean; width: number }) {
  const [dragging, setDragging] = useState(false);
  const start = useRef<{ x: number; width: number } | null>(null);
  const RAIL = 56;
  return <div role="separator" aria-orientation="vertical" aria-label="Sidebar width" tabIndex={0}
    aria-valuenow={rail ? RAIL : width} aria-valuemin={RAIL} aria-valuemax={360} data-dragging={dragging || undefined}
    className="btd-nav-resize"
    onPointerDown={(e) => { if (e.button !== 0) return; e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); start.current = { x: e.clientX, width: rail ? RAIL : width }; setDragging(true); }}
    onPointerMove={(e) => {
      if (!start.current) return;
      const next = start.current.width + e.clientX - start.current.x;
      setSidebar(next < SIDEBAR_FOLD ? { collapsed: true } : { collapsed: false, width: next });
    }}
    onPointerUp={(e) => { start.current = null; setDragging(false); e.currentTarget.releasePointerCapture(e.pointerId); }}
    onPointerCancel={() => { start.current = null; setDragging(false); }}
    onDoubleClick={() => setSidebar({ collapsed: false, width: SIDEBAR_DEFAULT })}
    onKeyDown={(e) => {
      if (e.key === 'ArrowLeft') { e.preventDefault(); if (!rail) setSidebar(width - 16 < SIDEBAR_FOLD + 40 ? { collapsed: true } : { width: width - 16 }); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); setSidebar(rail ? { collapsed: false } : { width: width + 16 }); }
      else if (e.key === 'Enter') { e.preventDefault(); toggleSidebar(); }
    }} />;
}

/**
 * The sidebar's selection: one highlight that slides to the current link, as the
 * segmented control's does. It lands without motion the first time and on resize.
 */
function useNavIndicator(nav: RefObject<HTMLElement | null>, key: string) {
  const [box, setBox] = useState<{ top: number; left: number; width: number; height: number } | null>(null);
  const [ready, setReady] = useState(false);
  useLayoutEffect(() => {
    const root = nav.current;
    if (!root) return;
    const measure = () => {
      const link = root.querySelector<HTMLElement>('a[aria-current="page"]');
      setBox(link ? { top: link.offsetTop, left: link.offsetLeft, width: link.offsetWidth, height: link.offsetHeight } : null);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    return () => observer.disconnect();
  }, [nav, key]);
  useEffect(() => { if (box && !ready) { const frame = requestAnimationFrame(() => setReady(true)); return () => cancelAnimationFrame(frame); } }, [box, ready]);
  if (!box) return { hidden: true };
  return { 'data-ready': ready || undefined, style: { translate: `${box.left}px ${box.top}px`, width: box.width, height: box.height } };
}

/** The one banner: a confirmation, else an operation error, else an update that needs a reload. */
function PageBanner({ update }: { update: string }) {
  const { value: banner, leaving } = usePresence(useBanner());
  if (banner) return <Banner key={banner.id} variant={banner.variant} label={banner.label} leaving={leaving}
    action={{ label: banner.action.label, onClick: () => void banner.action.run() }}
    secondary={banner.cancel && { label: banner.cancel.label, onClick: banner.cancel.run }} />;
  if (update === 'retry') return <Banner label="A new version of btd is ready. Reload this tab to use it." action={{ label: 'Reload Tab', onClick: () => location.reload() }} />;
  return null;
}
