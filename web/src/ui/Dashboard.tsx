/**
 * The dashboard, btd's home in the browser. It answers "what now?" without a click:
 * the add row, the day's figures, then the feed of work items ranked by what needs
 * attention (dashboard/feed.ts). Each figure filters the feed in place; a row's ring
 * finishes it, its title opens the item beside the feed, and an overdue row can be
 * moved to today. Health is a quiet status in the header that opens itself only when a
 * part is unhappy, since only then does it change what to do next.
 *
 * Rows differ from Work items on purpose: Work items shows an item's properties to
 * manage it; the dashboard says why the item is here.
 */
import { PageHeader } from './PageHeader';
import { useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { PlayFilled, CloseOutline } from '@makeplane/propel/icons';
import type { WorkItemFeed } from '@btd/shared/work-items';
import type { BtdClient, HealthPart } from '../api';
import type { Store } from '../store';
import type { ItemsStore } from './items/store';
import { localDay, ringAction, steppedState, PRIORITY_TITLES } from './items/model';
import { PriorityIcon, StateIcon } from './items/properties';
import { Peek } from './items/Peek';
import { showProject } from './items/ItemsPage';
import { TimerContext } from './timer/context';
import { Button, IconButton, Metric, Select, usePresence } from './primitives';
import { LoadingDots, PieGauge } from './geist';
import { TaskInput } from './items/TaskInput';
import { FEED_TITLES, makeFeed, rank, readOpened, reason, sections, type Entry } from './dashboard/feed';
import { useItemMenu } from './items/item-menu';
import { DashboardAside } from './dashboard/Aside';
import { menu, usePageMenu } from './menu/ContextMenu';
import { groups, type MenuEntries } from './menu/model';

/** Each part's status as a Pie Gauge: full when working, half to watch, an empty red ring when down. */
const GAUGE: Record<HealthPart['status'], { value: number; color: string; word: string }> = {
  ok: { value: 100, color: 'var(--geist-green-900)', word: 'Working' }, warn: { value: 50, color: 'var(--geist-amber-900)', word: 'Needs attention' },
  bad: { value: 0, color: 'var(--geist-red-900)', word: 'Down' }, unknown: { value: 0, color: 'var(--geist-gray-700)', word: 'Unknown' },
};

/** What the feed shows: the ranked focus list, or one figure's items. */
type View = 'focus' | 'overdue' | 'today' | 'doing' | 'week';
const VIEWS: Record<Exclude<View, 'focus'>, { title: string; test: (e: Entry) => boolean; params: Record<string, string> }> = {
  overdue: { title: 'Overdue', test: (e) => e.days !== null && e.days < 0, params: { due: 'overdue' } },
  today: { title: 'Due today', test: (e) => e.days === 0, params: { due: 'today' } },
  doing: { title: 'In progress', test: (e) => e.started, params: { state: 'started' } },
  week: { title: 'Next 7 days', test: (e) => e.days !== null && e.days >= 1 && e.days <= 7, params: { due: 'week' } },
};

type Props = { store: Store; feed: WorkItemFeed; items: ItemsStore; api: () => BtdClient; open: string | null; onOpen: (id: string | null) => void; go: (hash: string) => void;
  onReport: (date: string) => void };

export function Dashboard({ store, feed, items, api, open, onOpen, go, onReport }: Props) {
  const today = localDay();
  // The open work item stays a moment after it closes, so the inspector can leave.
  const peek = usePresence(open && feed.items.some((i) => i.id === open) ? open : null);
  const [view, setView] = useState<View>('focus');
  const [more, setMore] = useState(false);
  // Opening an item is attention: the ranking reads the openings again when one opens.
  const ranked = useMemo(() => rank(feed, today, readOpened()), [feed, today, open]);
  const focus = useMemo(() => makeFeed(ranked), [ranked]);
  const count = (v: Exclude<View, 'focus'>) => ranked.filter(VIEWS[v].test).length;
  const overdue = count('overdue'), dueToday = count('today'), doing = count('doing'), week = count('week');
  const pick = (next: View) => { setView((v) => v === next ? 'focus' : next); setMore(false); };
  const inItems = (params: Record<string, string>, projectId: string | null = null) => {
    showProject(projectId);
    const query = new URLSearchParams(params).toString();
    // The filters ride in the query; the hash change then switches page.
    history.replaceState(history.state, '', `${location.pathname}${query ? `?${query}` : ''}${location.hash}`);
    go('#tasks/views/board');
  };
  const showMenu = (v: Exclude<View, 'focus'>): MenuEntries => groups(
    [{ label: view === v ? 'Back to Focus' : `Show ${VIEWS[v].title}`, run: () => pick(v) }],
    [{ label: 'Open in Work Items', run: () => inItems(VIEWS[v].params) }]);
  // The page's blank space: add, choose what the feed shows, or go to every work item.
  usePageMenu(() => groups(
    [{ label: 'Add a Work Item', keys: 'C', run: () => document.querySelector<HTMLInputElement>('input[aria-label="Add a work item"]')?.focus() }],
    [{ kind: 'submenu', label: 'Show', detail: view === 'focus' ? 'Focus' : VIEWS[view].title, items: [
      { label: 'Focus', selected: view === 'focus', run: () => setView('focus') },
      ...(Object.keys(VIEWS) as Exclude<View, 'focus'>[]).map((v) => ({ label: VIEWS[v].title, selected: view === v, run: () => { setView(v); setMore(false); } })),
    ] },
    { label: 'All Work Items', run: () => inItems({}) }],
    [{ label: 'Refresh', run: () => items.refresh() }],
  ));

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* The header spans the feed and the column beside it, as Calendar's spans its columns. */}
      <PageHeader title="Dashboard" context={new Date(today + 'T12:00:00').toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}>
        <HealthStatus store={store} go={go} />
      </PageHeader>
      <div className="flex min-h-0 flex-1">
      <div className="min-w-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-4xl space-y-5 p-4 md:p-6">
          <HealthAlert store={store} go={go} />
          <AddBox feed={feed} items={items} />

          <section aria-label="Today's figures" className="btd-metrics grid-cols-2 md:grid-cols-4">
            <Metric label="Overdue" value={overdue} detail={overdue ? 'Needs a new date' : 'All clear'} tone={overdue ? 'text-danger-primary' : undefined}
              selected={view === 'overdue'} onClick={() => pick('overdue')} onContextMenu={menu(() => showMenu('overdue'))} />
            <Metric label="Due today" value={dueToday} detail={dueToday ? 'Finish or move' : 'Nothing today'} tone={dueToday ? 'text-icon-warning-primary' : undefined}
              selected={view === 'today'} onClick={() => pick('today')} onContextMenu={menu(() => showMenu('today'))} />
            <Metric label="In progress" value={doing} detail={doing ? 'Started' : 'Nothing started'} selected={view === 'doing'} onClick={() => pick('doing')} onContextMenu={menu(() => showMenu('doing'))} />
            <Metric label="Next 7 days" value={week} detail={week ? 'Coming up' : 'Quiet week'} selected={view === 'week'} onClick={() => pick('week')} onContextMenu={menu(() => showMenu('week'))} />
          </section>

          <section aria-label="Work items to look at" className="btd-panel overflow-hidden">
            <header className="flex min-h-11 items-center gap-2 border-b border-subtle px-4 py-2">
              {view === 'focus'
                ? <h2 className="text-body-sm-medium text-primary">Focus</h2>
                : <>
                    <h2 className="text-body-sm-medium text-primary">{VIEWS[view].title}</h2>
                    <span className="text-body-xs-medium text-tertiary">{count(view)}</span>
                    <IconButton label="Back to Focus" onClick={() => setView('focus')} className="size-6"><CloseOutline className="size-3.5" /></IconButton>
                  </>}
              <span className="flex-1" />
              <button type="button" onClick={() => inItems(view === 'focus' ? {} : VIEWS[view].params)} className="text-caption-sm-medium text-secondary hover:text-primary">
                {view === 'focus' ? 'All work items' : 'Open in Work items'}</button>
            </header>
            {view === 'focus' ? <>
              {sections(more ? [...focus.entries, ...focus.remaining] : focus.entries).map((section) => (
                <div key={section.group} role="group" aria-label={FEED_TITLES[section.group]}>
                  <h3 className="btd-feed-heading"><span>{FEED_TITLES[section.group]}</span><span className="text-tertiary">{section.entries.length}</span></h3>
                  {section.entries.map((entry) => <FeedRow key={entry.item.id} entry={entry} feed={feed} items={items} today={today} active={open === entry.item.id} onOpen={onOpen} />)}
                </div>
              ))}
              {!focus.entries.length && <p className="px-4 py-8 text-center text-body-sm-regular text-secondary">Nothing needs you. Add a work item above, or plan ahead in Work items.</p>}
              {focus.remaining.length > 0 && (
                <button type="button" onClick={() => setMore((m) => !m)} className="btd-feed-more">{more ? 'Show fewer' : `Show ${focus.remaining.length} more`}</button>
              )}
            </> : <>
              {ranked.filter(VIEWS[view].test).map((entry) => <FeedRow key={entry.item.id} entry={entry} feed={feed} items={items} today={today} active={open === entry.item.id} onOpen={onOpen} />)}
              {!count(view) && <p className="px-4 py-8 text-center text-body-sm-regular text-secondary">Nothing {VIEWS[view].title.toLowerCase()}.</p>}
            </>}
          </section>
        </div>
      </div>
      {/* The day at a glance, until a work item takes the third panel. */}
      {!peek.value && <DashboardAside store={store} feed={feed} api={api} today={today} onReport={onReport} inItems={inItems} />}
      {peek.value && (
        <div className="btd-inspector-scrim fixed inset-0 z-20 flex justify-end bg-black/40 xl:static xl:z-auto xl:bg-transparent" data-leaving={peek.leaving || undefined}
          onClick={(e) => { if (e.target === e.currentTarget) onOpen(null); }}>
          <Peek id={peek.value} feed={feed} store={items} api={api} onClose={() => onOpen(null)} onOpen={onOpen} />
        </div>
      )}
      </div>
    </div>
  );
}

/** One feed row: the ring, the title, and why it is here; actions show on hover and focus. */
function FeedRow({ entry, feed, items, today, active, onOpen }: { entry: Entry; feed: WorkItemFeed; items: ItemsStore; today: string; active: boolean; onOpen: (id: string) => void }) {
  const { item, days } = entry;
  const timer = useContext(TimerContext);
  const timing = useSyncExternalStore(timer?.subscribe ?? noop, () => timer?.snapshot().state?.active?.itemId ?? null);
  const state = feed.states.find((s) => s.id === item.state_id);
  const project = feed.projects.find((p) => p.id === item.project_id);
  const tone = days !== null && days < 0 ? 'text-danger-primary' : days === 0 ? 'text-icon-warning-primary' : 'text-secondary';
  const itemMenu = useItemMenu(feed, items, onOpen);
  return (
    <div className="btd-feed-row" data-active={active || undefined} data-item-id={item.id} onContextMenu={itemMenu(item)}>
      <button type="button" aria-label={`${ringAction(state)} ${item.key}`} title={ringAction(state)} className="btd-feed-ring"
        onClick={() => { const s = steppedState(item, feed.states); if (s) void items.update(item.id, { state_id: s }); }}><StateIcon state={state} /></button>
      <button type="button" onClick={() => onOpen(item.id)} className="btd-feed-main" aria-describedby={`why-${item.id}`}>
        <span className="btd-feed-title">{item.name}</span>
        <span id={`why-${item.id}`} className="btd-feed-why">
          <span className={tone}>{reason(entry, today)}</span>
          {item.priority !== 'none' && item.priority !== 'low' && <span className="inline-flex items-center gap-1" title={PRIORITY_TITLES[item.priority]}><PriorityIcon priority={item.priority} /><span className="sr-only">{PRIORITY_TITLES[item.priority]} priority</span></span>}
          {project && <span className="inline-flex min-w-0 items-center gap-1.5"><span className="size-1.5 shrink-0 rounded-full" style={{ background: project.color }} aria-hidden /><span className="truncate">{project.name}</span></span>}
          <span className="font-code text-tertiary">{item.key}</span>
          {timing === item.id && <span className="text-icon-warning-primary">Timer running</span>}
        </span>
      </button>
      <span className="btd-feed-actions">
        {days !== null && days < 0 && <Button tone="quiet" onClick={() => void items.update(item.id, { target_date: today })}>Move to today</Button>}
        {timer && project && timing !== item.id && <IconButton label={`Start timer on ${item.key}`} onClick={() => void timer.start(project.identifier, item.id, '')}><PlayFilled className="size-3.5" /></IconButton>}
      </span>
    </div>
  );
}
const noop = () => () => {};

function useHealth(store: Store) {
  const health = useSyncExternalStore(store.subscribe.bind(store), () => store.current).health;
  // The work items part only counts overdue items, which the Overdue figure already shows.
  const parts = (health?.parts ?? []).filter((p) => p.id !== 'tasks');
  const bad = parts.filter((p) => p.status === 'bad').length, warn = parts.filter((p) => p.status === 'warn').length, quiet = parts.filter((p) => p.status === 'unknown').length;
  const summary = bad ? `${bad} part${bad > 1 ? 's' : ''} down` : warn ? `${warn} part${warn > 1 ? 's' : ''} to watch` : quiet ? `${quiet} part${quiet > 1 ? 's' : ''} not reporting` : parts.length ? 'All parts healthy' : 'No answer';
  return { health, parts, bad, warn, summary };
}

/** The header's health status: one gauge and a word; it opens the parts. */
function HealthStatus({ store, go }: { store: Store; go: (hash: string) => void }) {
  const { health, parts, bad, warn, summary } = useHealth(store);
  const [shown, setShown] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  // Closes on Escape or a click elsewhere, as a popover does.
  useEffect(() => {
    if (!shown) return;
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setShown(false); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setShown(false); } };
    document.addEventListener('pointerdown', away); document.addEventListener('keydown', key, true);
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', key, true); };
  }, [shown]);
  if (!health) return <span className="text-caption-sm-regular text-secondary"><LoadingDots>Checking</LoadingDots></span>;
  return (
    <span ref={box} className="relative">
      <button type="button" aria-expanded={shown} onClick={() => setShown((s) => !s)}
        className="inline-flex h-8 items-center gap-2 rounded-md px-2 text-caption-sm-regular text-secondary hover:bg-layer-transparent-hover hover:text-primary">
        {parts.length > 0 && <PieGauge value={(parts.filter((p) => p.status === 'ok').length / parts.length) * 100} color={bad ? 'var(--geist-red-900)' : warn ? 'var(--geist-amber-900)' : 'var(--geist-green-900)'} />}
        {summary}
      </button>
      {shown && <div className="btd-health-popover" role="dialog" aria-label="Health"><HealthParts parts={parts} go={(h) => { setShown(false); go(h); }} /></div>}
    </span>
  );
}

/** Only an unhappy part earns space in the page itself. */
function HealthAlert({ store, go }: { store: Store; go: (hash: string) => void }) {
  const { parts, bad, warn } = useHealth(store);
  const unhappy = parts.filter((p) => p.status === 'bad' || p.status === 'warn');
  if (!bad && !warn) return null;
  return <section aria-label="Health" className="btd-panel overflow-hidden"><HealthParts parts={unhappy} go={go} /></section>;
}

function HealthParts({ parts, go }: { parts: HealthPart[]; go: (hash: string) => void }) {
  return (
    <div className="divide-y divide-subtle">
      {parts.map((part) => (
        <button key={part.id} type="button" disabled={!part.action} onClick={() => part.action && go('#' + part.action.replace('/', '').replace('tasks', 'items'))}
          className="flex w-full items-start gap-2.5 px-4 py-2.5 text-left enabled:hover:bg-layer-1-hover">
          <span className="mt-0.5"><PieGauge value={GAUGE[part.status].value} color={GAUGE[part.status].color} label={GAUGE[part.status].word} /></span>
          <span className="min-w-0 flex-1"><span className="block text-body-sm-medium text-primary">{part.name}</span>
            <span className="block text-caption-sm-regular text-secondary">{part.detail}</span></span>
          {part.value && <span className="shrink-0 text-caption-sm-regular text-tertiary">{part.value}</span>}
        </button>
      ))}
    </div>
  );
}

/** The task input: a line with its syntax, into the remembered project. A refused add keeps the line. */
function AddBox({ feed, items }: { feed: WorkItemFeed; items: ItemsStore }) {
  const projects = feed.projects.filter((p) => !p.archived_on);
  const [projectId, setProjectId] = useState(() => localStorage.getItem('btd.add.project') ?? '');
  const project = projects.find((p) => p.id === projectId) ?? projects[0];
  if (!project) return <p className="rounded-lg border border-subtle px-4 py-3 text-body-sm-regular text-secondary"><a className="text-accent-primary hover:underline" href="?settings=projects&section=projects#settings">Add a project in Settings › Projects &amp; time</a> to add work items.</p>;
  return (
    <section aria-label="Add a work item">
      <TaskInput feed={feed} defaultProject={project.id} today={localDay()} label="Add a work item" placeholder="Add a work item, e.g. Review notes #design !high @fri"
        onCreate={async (c) => {
          if (c.projectId !== project.id) { setProjectId(c.projectId); localStorage.setItem('btd.add.project', c.projectId); }
          return !!await items.create({ project_id: c.projectId, name: c.name, target_date: c.targetDate, start_date: c.startDate,
            ...(c.stateId ? { state_id: c.stateId } : {}), ...(c.priority ? { priority: c.priority } : {}), ...(c.labelIds.length ? { label_ids: c.labelIds } : {}) });
        }}
        suffix={<Select aria-label="Default project" value={project.id} onChange={(e) => { setProjectId(e.target.value); localStorage.setItem('btd.add.project', e.target.value); }} className="btd-inline-select">
          {projects.map((p) => <option key={p.id} value={p.id}>{p.identifier}</option>)}
        </Select>} />
    </section>
  );
}
