/**
 * btd in the browser: one React shell on Plane's design system (propel). The sidebar
 * holds the pages and the project timer; the store keeps the session, health and
 * projects; work items, the calendar and screen time load their own data.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from 'react';
import { WorkItemsOutline, WorkItemsFilled, DashboardsOutline, DashboardsFilled, MonitorOutline, MonitorFilled, SettingsOutline, SettingsFilled, CalendarLayoutOutline, CalendarLayoutFilled, AgentOutline, AgentFilled } from '@makeplane/propel/icons';
import type { Store } from '../store';
import { ItemsStore } from './items/store';
import { AgentsStore } from './agents/store';
import { AgentsPage } from './agents/AgentsPage';
import { ItemsPage, type Layout } from './items/ItemsPage';
import { CalendarPage } from './calendar/CalendarPage';
import { ScreenPage } from './screen/ScreenPage';
import { Dashboard } from './Dashboard';
import { markOpened } from './dashboard/feed';
import { Login } from './Login';
import { MenuBarPanel } from './MenuBarPanel';
import { SettingsPage } from './settings/SettingsPage';
import { ReportDialog } from './report/ReportDialog';
import { Timer } from './timer/Timer';
import { TimerStore } from './timer/store';
import { TimerContext } from './timer/context';
import { updates } from './updateState';
import { EmptyState, useSwitched } from './primitives';
import { Banner, PieGauge } from './geist';
import { showError, useBanner } from './banners';

export type Route = { page: 'calendar' | 'items' | 'dashboard' | 'screentime' | 'settings' | 'menubar' | 'agents'; item: string | null;
  /** A project picked in the sidebar: `#project/<id>`. */
  project?: string
  /** Agents: `#agents/<profile>/<session>`; either part may be missing. */
  agent?: { profile: string | null; session: string | null } };

const PROFILE = /^[a-z0-9][a-z0-9_-]{0,63}$/, SESSION = /^[A-Za-z0-9_.:-]{4,150}$/;
/**
 * `#dashboard`, `#calendar` and `#items`, each with `/<id>` for an open work item,
 * `#screentime`, `#agents/<bot>/<chat>` and `#settings`. `#tasks` is the old name for
 * items. The dashboard is the default: it is where the day starts.
 */
export function parseHash(hash: string): Route {
  const [name, rest, third] = hash.replace(/^#\/?/, '').split('/');
  if (name === 'agents') {
    const profile = rest && PROFILE.test(rest) ? rest : null;
    const session = profile && third && SESSION.test(decodeURIComponent(third)) ? decodeURIComponent(third) : null;
    return { page: 'agents', item: null, agent: { profile, session } };
  }
  if (name === 'screentime' || name === 'settings' || name === 'menubar') return { page: name, item: null };
  if (name === 'project' && rest && /^[0-9a-f-]{36}$/i.test(rest)) return { page: 'items', item: null, project: rest };
  const item = rest && /^[0-9a-f-]{36}$/i.test(rest) ? rest : null;
  return { page: name === 'items' || name === 'tasks' ? 'items' : name === 'calendar' ? 'calendar' : 'dashboard', item };
}
const withItem = (page: Route['page']) => page === 'items' || page === 'calendar' || page === 'dashboard';
export const routeHash = (route: Route) => route.page === 'agents'
  ? `#agents${route.agent?.profile ? `/${route.agent.profile}${route.agent.session ? `/${encodeURIComponent(route.agent.session)}` : ''}` : ''}`
  : `#${route.page}${withItem(route.page) && route.item ? `/${route.item}` : ''}`;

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

const NAV = [
  { page: 'dashboard', label: 'Dashboard', Glyph: DashboardsOutline, Active: DashboardsFilled },
  { page: 'calendar', label: 'Calendar', Glyph: CalendarLayoutOutline, Active: CalendarLayoutFilled },
  { page: 'items', label: 'Work items', Glyph: WorkItemsOutline, Active: WorkItemsFilled },
  { page: 'screentime', label: 'Screen time', Glyph: MonitorOutline, Active: MonitorFilled },
  { page: 'agents', label: 'Agents', Glyph: AgentOutline, Active: AgentFilled },
  { page: 'settings', label: 'Settings', Glyph: SettingsOutline, Active: SettingsFilled },
] as const;

export function App({ store }: { store: Store }) {
  const session = useSyncExternalStore(store.subscribe.bind(store), () => store.current).session;
  const api = useCallback(() => store.api, [store]);
  const items = useMemo(() => new ItemsStore(api), [api]);
  const timer = useMemo(() => new TimerStore(api), [api]);
  const agents = useMemo(() => new AgentsStore(api), [api]);
  const state = useSyncExternalStore(items.subscribe, items.snapshot);
  const update = useSyncExternalStore(updates.subscribe, updates.snapshot);
  const [route, go] = useHashRoute();
  const [layout, setLayout] = useState<Layout>(() => localStorage.getItem('btd.items.layout') === 'board' ? 'board' : 'list');
  const [report, setReport] = useState<string | null>(null);
  const pageKey = route.project ? `project/${route.project}` : route.page;
  const switched = useSwitched(pageKey);
  const nav = useRef<HTMLElement>(null);
  const indicator = useNavIndicator(nav, `${pageKey}|${state.feed?.projects.length ?? 0}`);
  // Opening an item is attention; the dashboard's ranking restores faded overdue work.
  useEffect(() => { if (route.item) markOpened(route.item); }, [route.item]);

  useEffect(() => {
    items.onError = (message) => showError(<>A change was not saved: {message}</>, { label: 'Reload Work Items', run: () => items.refresh() });
    agents.onError = (message) => showError(<>Hermes refused: {message}</>, { label: 'Reload chats', run: () => agents.refreshSessions() });
  }, [items, agents]);
  // The bots and their chats load when the Agents page opens, and follow Hermes while it is open.
  useEffect(() => {
    if (!session || route.page !== 'agents') return;
    void agents.refreshStatus(); void agents.refreshProfiles(); void agents.refreshSessions();
    const stop = new AbortController();
    void agents.follow(stop.signal);
    const focus = () => { void agents.poll(); void agents.refreshSessions(); };
    window.addEventListener('focus', focus);
    return () => { stop.abort(); window.removeEventListener('focus', focus); };
  }, [session?.token, route.page, agents]);
  // Load and follow the server while signed in; the timer refreshes with every change.
  useEffect(() => {
    if (!session) return;
    void items.refresh(); void timer.refresh(); void store.refreshHealth(); void store.refreshProjects();
    const stop = new AbortController();
    void items.follow(stop.signal);
    let seen = items.snapshot().feed;
    const off = items.subscribe(() => { const next = items.snapshot().feed; if (next !== seen) { seen = next; void timer.refresh(); } });
    const poll = setInterval(() => void timer.refresh(), 30_000);
    const focus = () => { void timer.refresh(); void items.refresh(); };
    window.addEventListener('focus', focus);
    return () => { stop.abort(); off(); clearInterval(poll); window.removeEventListener('focus', focus); };
  }, [session?.token, items, timer, store]);

  if (!session) return <Login store={store} />;
  const feed = state.feed;
  if (route.page === 'menubar') return <TimerContext.Provider value={timer}><MenuBarPanel feed={feed} items={items} api={api} timer={timer} /></TimerContext.Provider>;
  const loading = <EmptyState title={state.error ?? 'Loading your workspace…'} loading={!state.error} />;

  return (
    <TimerContext.Provider value={timer}>
      <div className="flex h-dvh bg-canvas text-primary">
        <nav ref={nav} aria-label="Main" className="btd-main-nav relative flex w-14 shrink-0 flex-col items-center gap-1 bg-surface-1 py-4 md:w-[220px] md:items-stretch md:px-3">
          <span className="btd-nav-indicator" aria-hidden {...indicator} />
          <div className="mb-5 flex h-8 items-center gap-2.5 px-2"><img src="/icon.svg" alt="" className="size-6 rounded-md" /><span className="hidden text-h5-semibold text-primary md:inline">btd</span></div>
          {NAV.map(({ page, label, Glyph, Active }) => {
            // The current page's icon is filled, as in Plane's and the Mac's own sidebars.
            const current = route.page === page && !route.project;
            const Icon = current ? Active : Glyph;
            return <a key={page} href={`#${page}`} aria-current={current ? 'page' : undefined} title={label}
              className={`btd-nav-link flex items-center gap-2.5 rounded-md px-2.5 text-body-sm-medium ${current ? 'text-primary' : 'text-secondary hover:bg-layer-transparent-hover'}`}>
              <Icon className="size-4 shrink-0" aria-hidden /><span className="hidden md:inline">{label}</span>
            </a>;
          })}
          {/* Plane's Projects section: each opens its work items. */}
          {feed && feed.projects.some((p) => !p.archived_on) && (
            <div className="mt-5 hidden flex-col gap-1 pt-4 md:flex" aria-label="Projects">
              <span className="px-2 pb-1 text-caption-sm-medium text-tertiary">Projects</span>
              {feed.projects.filter((p) => !p.archived_on).map((p) => {
                const own = feed.items.filter((i) => i.project_id === p.id && !i.parent_id);
                const closed = own.filter((i) => ['completed', 'cancelled'].includes(feed.states.find((s) => s.id === i.state_id)?.group ?? '')).length;
                const open = own.length - closed;
                const done = own.length ? Math.round((closed / own.length) * 100) : 0;
                return (
                  <a key={p.id} href={`#project/${p.id}`} aria-current={route.project === p.id ? 'page' : undefined}
                    className={`btd-nav-link flex items-center gap-2.5 rounded-md px-2.5 text-body-xs-medium ${route.project === p.id ? 'text-primary' : 'text-secondary hover:bg-layer-transparent-hover'}`}>
                    <span className="grid size-4 place-items-center"><span className="size-2 rounded-full" style={{ background: p.color }} /></span>
                    <span className="truncate">{p.name}</span>
                    <span className="ml-auto flex items-center gap-1.5 text-caption-md-regular text-tertiary" title={`${open} open · ${done}% done`}>{open}<PieGauge value={done} size={13} label={`${done}% done`} /></span>
                  </a>
                );
              })}
            </div>
          )}
          <span className="flex-1" />
          <div className="btd-timer hidden md:block"><Timer timer={timer} feed={feed} items={items} /></div>
          <div className="md:hidden"><Timer timer={timer} feed={feed} items={items} compact /></div>
        </nav>
        <main className="flex min-w-0 flex-1 flex-col">
          <PageBanner update={update.status} />
          {/* One workspace panel for every page, beside the sidebar, as in Linear. */}
          <div className="btd-workspace min-h-0 flex-1">
          {/* Keyed by page, so a switch fades the new page in; the page on load just appears. */}
          <div key={pageKey} className="btd-page h-full" data-enter={switched || undefined}>
          {route.page === 'calendar' ? (feed ? <CalendarPage feed={feed} items={items} api={api} open={route.item} onOpen={(item) => go({ page: 'calendar', item })} /> : loading)
            : route.page === 'items' ? (feed ? <ItemsPage feed={feed} store={items} api={api} layout={layout} open={route.item} project={route.project} onOpen={(item) => go({ page: 'items', item })}
                onLayout={(next) => { setLayout(next); localStorage.setItem('btd.items.layout', next); }} /> : loading)
            : route.page === 'dashboard' ? (feed ? <Dashboard store={store} feed={feed} items={items} api={api} open={route.item} onOpen={(item) => go({ page: 'dashboard', item })} go={(hash) => { location.hash = hash; }} /> : loading)
            : route.page === 'screentime' ? <ScreenPage api={api} onReport={setReport} />
            : route.page === 'agents' ? <AgentsPage store={agents} api={api} route={route.agent ?? { profile: null, session: null }} onOpen={(profile, session) => go({ page: 'agents', item: null, agent: { profile, session } })} />
            : <SettingsPage store={store} items={items} />}
          </div>
          </div>
        </main>
        {report && <ReportDialog store={store} date={report} onClose={() => setReport(null)} />}
        {update.status === 'available' && (
          <div role="status" className="btd-toast fixed bottom-4 right-4 z-40 px-4 py-2 text-body-sm-regular text-primary">
            Update ready. Finish or clear your draft; this page will refresh when idle.
          </div>
        )}
      </div>
    </TimerContext.Provider>
  );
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
  const banner = useBanner();
  if (banner) return <Banner key={banner.id} variant={banner.variant} label={banner.label}
    action={{ label: banner.action.label, onClick: () => void banner.action.run() }}
    secondary={banner.cancel && { label: banner.cancel.label, onClick: banner.cancel.run }} />;
  if (update === 'retry') return <Banner label="A new version of btd is ready. Reload this tab to use it." action={{ label: 'Reload Tab', onClick: () => location.reload() }} />;
  return null;
}
