/**
 * Work items, laid out as Plane lays them out (apps/web/components/issues/issue-layouts):
 * a header with the breadcrumb, layout, display options and Add work item; a list grouped
 * by state or priority with a + on every group header and sub-items nested under their
 * parent; or a board of columns. The detail panel opens beside them.
 */
import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { Menu, MenuTrigger, MenuContent, MenuItem, MenuCheckboxItem, MenuSeparator } from '@makeplane/propel/components/menu';
import { AddOutline, ListLayoutOutline, BoardLayoutOutline, SearchOutline, ChevronDownOutline, ChevronRightOutline, SubWorkItemsOutline, DisplayOutline } from '@makeplane/propel/icons';
import type { StateGroup, WorkItem, WorkItemFeed } from '@btd/shared/work-items';
import type { BtdClient } from '../../api';
import type { ItemsStore } from './store';
import { DEFAULT_FILTERS, DUE_TITLES, GROUP_ORDER, GROUP_TITLES, PRIORITY_TITLES, dropPatch, groupItems, localDay, sortOrderBetween, type DueFacet, type Facets, type Filters, type Group, type GroupBy } from './model';
import { FilterBar, Kbd, readFilter, useSearchParams, type FilterParam } from '../geist';
import { useShortcut } from '../shortcuts';
import { PRIORITIES, type Priority } from '@btd/shared/work-items';
import { DateMenu, DateRangeMenu, PriorityIcon, PriorityMenu, StateIcon, StateMenu, isClosed } from './properties';
import { StateGroupIcon } from '@makeplane/propel/icons';
import { Peek } from './Peek';
import { PageHeader } from '../PageHeader';
import { capturedItem, parseCapture } from './capture';
import { CAPTURE_KINDS, CaptureMarks, SYNTAX_HINT } from './TaskInput';
import { moveRow } from './motion';
import { CreateDialog } from './CreateDialog';
import { Button, EmptyState, SearchField, SegmentedControl, usePresence } from '../primitives';
import { useItemMenu } from './item-menu';
import { menu, usePageMenu } from '../menu/ContextMenu';
import { groups as menuGroups } from '../menu/model';

export type Layout = 'list' | 'board';
type Props = { feed: WorkItemFeed; store: ItemsStore; api: () => BtdClient; layout: Layout; onLayout: (layout: Layout) => void; open: string | null; onOpen: (id: string | null) => void;
  /** A project chosen in the sidebar. */
  project?: string | null };

const FILTERS_KEY = 'btd.items.filters.v2';
function savedFilters(): { filters: Filters; groupBy: GroupBy } {
  try { const value = JSON.parse(localStorage.getItem(FILTERS_KEY) ?? 'null'); if (value?.filters) return { filters: { ...DEFAULT_FILTERS, ...value.filters, search: '' }, groupBy: value.groupBy ?? 'state' }; }
  catch { /* A broken saved value falls back to the defaults. */ }
  return { filters: DEFAULT_FILTERS, groupBy: 'state' };
}

/** Sets the saved project choice, for links that should land on one project (or, with null, on every project). */
export function showProject(projectId: string | null) {
  try { const saved = savedFilters(); localStorage.setItem(FILTERS_KEY, JSON.stringify({ ...saved, filters: { ...saved.filters, projectId } })); }
  catch { /* Without storage there is no saved choice to set. */ }
}

export function ItemsPage({ feed, store, api, layout, onLayout, open, onOpen, project: pinned }: Props) {
  const [{ filters, groupBy }, setView] = useState(savedFilters);
  // The open work item stays a moment after it closes, so the inspector can leave.
  const peek = usePresence(open && feed.items.some((i) => i.id === open) ? open : null);
  const [creating, setCreating] = useState(false);
  // Phones: search is an icon that opens the field across the header; an active search keeps it open.
  const [searchOpen, setSearchOpen] = useState(false);
  const update = (patch: Partial<Filters>, by = groupBy) => {
    const next = { filters: { ...filters, ...patch }, groupBy: by };
    setView(next);
    localStorage.setItem(FILTERS_KEY, JSON.stringify(next));
  };
  useEffect(() => { if (pinned !== undefined && pinned !== filters.projectId) update({ projectId: pinned }); }, [pinned]);
  // An item opened from elsewhere shows over its own project's list, never over another's.
  const openProject = open ? feed.items.find((i) => i.id === open)?.project_id : undefined;
  useEffect(() => { if (openProject && filters.projectId && filters.projectId !== openProject) update({ projectId: openProject }); }, [openProject]);
  // A project that no longer exists is no filter.
  const projectId = filters.projectId && feed.projects.some((p) => p.id === filters.projectId) ? filters.projectId : null;
  const effective = { ...filters, projectId };
  const [params, setParams] = useSearchParams();
  const filterParams = useMemo(() => itemFilters(feed), [feed]);
  const facets: Facets = {
    groups: readFilter(params, { key: 'state' }) as StateGroup[], priorities: readFilter(params, { key: 'priority' }) as Priority[],
    labels: readFilter(params, { key: 'label' }), due: readFilter(params, { key: 'due' }) as DueFacet[],
  };
  const faceted = facets.groups.length + facets.priorities.length + facets.labels.length + facets.due.length > 0;
  const groups = useMemo(() => groupItems(feed, effective, groupBy, facets, localDay()),
    [feed, effective.projectId, effective.showClosed, effective.showSubItems, effective.search, groupBy, params.toString()]);
  useShortcut('newItem', () => { if (feed.projects.some((p) => !p.archived_on)) setCreating(true); });
  const project = feed.projects.find((p) => p.id === projectId);
  const openProjects = feed.projects.filter((p) => !p.archived_on);
  const total = groups.reduce((n, g) => n + g.items.length, 0);
  const defaultProject = projectId ?? openProjects[0]?.id ?? null;
  const clearable = !!filters.search.trim() || faceted;
  const searching = searchOpen || !!filters.search;
  const closeSearch = () => { setSearchOpen(false); update({ search: '' }); };
  useEffect(() => { if (searchOpen) document.querySelector<HTMLInputElement>('.btd-items-pane .btd-page-header input[aria-label="Search work items"]')?.focus(); }, [searchOpen]);
  useEffect(() => {
    if (!searching) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !matchMedia('(min-width: 768px)').matches && (e.target as Element | null)?.closest?.('.btd-page-header')) closeSearch();
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [searching, filters, groupBy]);
  // The list's blank space: add, and the Display menu's choices.
  usePageMenu(() => menuGroups(
    [{ label: 'New Work Item', keys: 'N', disabled: !openProjects.length, run: () => setCreating(true) }],
    [
      { kind: 'submenu', label: 'Layout', detail: layout === 'list' ? 'List' : 'Board', items: [
        { label: 'List', selected: layout === 'list', run: () => onLayout('list') }, { label: 'Board', selected: layout === 'board', run: () => onLayout('board') }] },
      { kind: 'submenu', label: 'Group By', items: (['state', 'priority', 'none'] as const).map((by) => ({ label: by === 'none' ? 'No Grouping' : by === 'state' ? 'State' : 'Priority', selected: groupBy === by, run: () => update({}, by) })) },
      { kind: 'check', label: 'Show Completed and Cancelled', checked: filters.showClosed, run: (showClosed) => update({ showClosed }) },
      { kind: 'check', label: 'Show Sub-work Items as Rows', checked: filters.showSubItems, run: (showSubItems) => update({ showSubItems }) },
    ],
    [clearable && { label: 'Clear Search and Filters', run: () => { update({ search: '' }); const next = new URLSearchParams(params); for (const k of ['state', 'priority', 'label', 'due']) next.delete(k); setParams(next); } }],
  ));

  return (
    <div className="flex h-full min-h-0">
      <section className="btd-items-pane flex min-w-0 flex-1 flex-col">
        {/* Breadcrumb: the page, then the project to pick, as in Plane's header. */}
        <PageHeader title="Work items" className={searching ? 'is-searching' : ''} context={<span className="inline-flex items-center gap-2">
          <Menu>
            <MenuTrigger render={<button type="button" className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md px-1.5 py-1 text-body-sm-medium text-primary hover:bg-layer-transparent-hover">
              {project && <span className="size-2 rounded-full" style={{ background: project.color }} />}{project ? project.name : 'All projects'}<ChevronDownOutline className="size-3.5 text-tertiary" /></button>} />
            <MenuContent>
              <MenuItem label="All projects" selected={!projectId} onClick={() => update({ projectId: null })} />
              {openProjects.map((p) => <MenuItem key={p.id} label={p.name} secondaryText={p.identifier} selected={p.id === projectId} onClick={() => update({ projectId: p.id })}
                icon={<span className="size-2 rounded-full" style={{ background: p.color }} />} />)}
            </MenuContent>
          </Menu>
          <span className="hidden rounded-md bg-layer-2 px-1.5 text-caption-md-medium text-tertiary sm:inline">{total}</span>
        </span>}>
          <SearchField label="Search work items" value={filters.search} onChange={(search) => update({ search })} />
          <SegmentedControl label="Layout" value={layout} onChange={onLayout} options={[{ value: 'list', label: 'List', icon: <ListLayoutOutline className="size-4" /> }, { value: 'board', label: 'Board', icon: <BoardLayoutOutline className="size-4" /> }]} />
          <Menu>
            <MenuTrigger render={<Button aria-label="Display">
              <DisplayOutline className="size-3.5" /><span className="btd-wide-label hidden sm:inline">Display</span></Button>} />
            <MenuContent align="end">
              <MenuItem label="List" selected={layout === 'list'} onClick={() => onLayout('list')} />
              <MenuItem label="Board" selected={layout === 'board'} onClick={() => onLayout('board')} />
              <MenuSeparator />
              {(['state', 'priority', 'none'] as const).map((by) => <MenuItem key={by} label={by === 'none' ? 'No grouping' : `Group by ${by}`} selected={groupBy === by} onClick={() => update({}, by)} />)}
              <MenuSeparator />
              <MenuCheckboxItem label="Show completed and cancelled" checked={filters.showClosed} onCheckedChange={(showClosed) => update({ showClosed })} />
              <MenuCheckboxItem label="Show sub-work items as rows" checked={filters.showSubItems} onCheckedChange={(showSubItems) => update({ showSubItems })} />
            </MenuContent>
          </Menu>
          <Button tone="primary" aria-label="Add work item" disabled={!openProjects.length} onClick={() => setCreating(true)}>
            <AddOutline className="size-3.5" /><span className="btd-wide-label hidden sm:inline">Add work item</span></Button>
          {/* Phone only (mobile.css): the search icon, and the close button while the field is open. */}
          <Button className="btd-search-toggle" aria-label="Search work items" onClick={() => setSearchOpen(true)}><SearchOutline className="size-4" /></Button>
          <Button className="btd-search-close" aria-label="Close search" onClick={closeSearch}>Cancel</Button>
        </PageHeader>

        <FilterBar filters={filterParams} label="Work item filters" />
        {feed.projects.length === 0 ? (
          <EmptyState title="No projects yet" action={<a href="?settings=projects&section=projects#settings" className="btd-button btd-button-secondary">Open Projects settings</a>}>
            Work items live in projects. Add one in Settings › Projects &amp; time to get started.
          </EmptyState>
        ) : total === 0 && (filters.search.trim() || faceted) ? (
          <EmptyState title="No matching work items" action={<Button onClick={() => { update({ search: '' }); const next = new URLSearchParams(params); for (const k of ['state', 'priority', 'label', 'due']) next.delete(k); setParams(next); }}>Clear search and filters</Button>}>
            Try another title or work item key, or remove a filter.
          </EmptyState>
        ) : layout === 'list'
          ? <ListLayout groups={groups} feed={feed} store={store} defaultProject={defaultProject} open={open} onOpen={onOpen} nest={!filters.showSubItems} />
          : <BoardLayout groups={groups} feed={feed} store={store} defaultProject={defaultProject} open={open} onOpen={onOpen} />}
        {/* Phone only (mobile.css): Add work item floats above the tab bar. */}
        <Button tone="primary" className="btd-fab" aria-label="Add work item" disabled={!openProjects.length} onClick={() => setCreating(true)}><AddOutline className="size-6" /></Button>
      </section>
      {peek.value && (
        <div className="btd-inspector-scrim fixed inset-0 z-20 flex justify-end bg-black/40 xl:static xl:z-auto xl:bg-transparent" data-leaving={peek.leaving || undefined}><Peek id={peek.value} feed={feed} store={store} api={api} onClose={() => onOpen(null)} onOpen={onOpen} /></div>
      )}
      {creating && <CreateDialog feed={feed} store={store} projectId={defaultProject} onClose={() => setCreating(false)} onCreated={(id) => onOpen(id)} />}
    </div>
  );
}

/** The filter bar's filters: state group, priority, label (by name across projects) and due date. */
function itemFilters(feed: WorkItemFeed): FilterParam[] {
  const labels = [...new Map(feed.labels.map((l) => [l.name.trim().toLowerCase(), l.name.trim()])).entries()].sort((a, b) => a[1].localeCompare(b[1]));
  return [
    { key: 'state', name: 'State', type: 'multi-select', options: GROUP_ORDER.map((g) => ({ value: g, label: GROUP_TITLES[g], icon: <StateGroupIcon stateGroup={g} size="sm" /> })) },
    { key: 'priority', name: 'Priority', type: 'multi-select', options: PRIORITIES.map((p) => ({ value: p, label: PRIORITY_TITLES[p], icon: <PriorityIcon priority={p} /> })) },
    ...(labels.length ? [{ key: 'label', name: 'Label', type: 'multi-select' as const, options: labels.map(([value, label]) => ({ value, label })) }] : []),
    { key: 'due', name: 'Due', type: 'multi-select', options: (Object.keys(DUE_TITLES) as DueFacet[]).map((d) => ({ value: d, label: DUE_TITLES[d] })), suggestion: ['overdue'] },
  ];
}

type LayoutProps = { groups: Group[]; feed: WorkItemFeed; store: ItemsStore; defaultProject: string | null; open: string | null; onOpen: (id: string) => void };

function GroupIcon({ group }: { group: Group }) {
  if (group.state) return <StateIcon state={group.state} />;
  if (group.priority) return <PriorityIcon priority={group.priority} />;
  return (GROUP_ORDER as readonly string[]).includes(group.id) ? <StateGroupIcon stateGroup={group.id as StateGroup} size="md" /> : null;
}

function ListLayout({ groups, feed, store, defaultProject, open, onOpen, nest }: LayoutProps & { nest: boolean }) {
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [adding, setAdding] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const groupMenu = (group: Group) => menu(() => {
    const shut = collapsed.has(group.id);
    return menuGroups(
      [defaultProject && { label: `Add to ${group.title}`, run: () => { setCollapsed((c) => { const n = new Set(c); n.delete(group.id); return n; }); setAdding(group.id); } }],
      [{ label: shut ? 'Expand Group' : 'Collapse Group', run: () => setCollapsed((c) => { const n = new Set(c); if (shut) n.delete(group.id); else n.add(group.id); return n; }) },
        { label: 'Collapse Other Groups', disabled: groups.length < 2, run: () => setCollapsed(new Set(groups.filter((g) => g.id !== group.id).map((g) => g.id))) },
        { label: 'Expand All Groups', disabled: !collapsed.size, run: () => setCollapsed(new Set()) }],
    );
  });
  const children = useMemo(() => {
    const map = new Map<string, WorkItem[]>();
    for (const i of feed.items) if (i.parent_id) map.set(i.parent_id, [...map.get(i.parent_id) ?? [], i]);
    for (const list of map.values()) list.sort((a, b) => a.sort_order - b.sort_order);
    return map;
  }, [feed.items]);
  const rows = (item: WorkItem, depth: number): React.ReactNode[] => {
    const subs = nest ? children.get(item.id) ?? [] : [];
    const isOpen = expanded.has(item.id);
    return [
      <ListRow key={item.id} item={item} feed={feed} store={store} active={open === item.id} onOpen={onOpen} depth={depth}
        expand={subs.length ? { open: isOpen, toggle: () => setExpanded((s) => { const n = new Set(s); if (isOpen) n.delete(item.id); else n.add(item.id); return n; }) } : null} />,
      ...(isOpen ? subs.flatMap((s) => rows(s, depth + 1)) : []),
    ];
  };
  return (
    <div className="btd-item-list btd-motion-scope flex-1 overflow-y-auto">
      {groups.map((group) => {
        const shut = collapsed.has(group.id);
        return (
          <section key={group.id} aria-label={group.title}>
            {/* Plane's group header: icon, title, count, then +. */}
            <div onContextMenu={groupMenu(group)} className="btd-item-group-header sticky top-0 z-10 flex min-h-11 items-center gap-2 border-b border-subtle bg-surface-1 py-2 pl-3 pr-3 md:pl-5">
              <GroupIcon group={group} />
              <button type="button" aria-expanded={!shut} onClick={() => setCollapsed((c) => { const n = new Set(c); if (shut) n.delete(group.id); else n.add(group.id); return n; })}
                className="flex min-w-0 flex-1 items-center gap-1 text-left outline-none">
                <span className="truncate text-body-sm-medium text-primary">{group.title}</span>
                <span className="pl-2 text-body-xs-medium text-tertiary">{group.items.length}</span>
              </button>
              <button type="button" aria-label={`Add to ${group.title}`} onClick={() => { setCollapsed((c) => { const n = new Set(c); n.delete(group.id); return n; }); setAdding(group.id); }}
                className="grid size-6 place-items-center rounded-md text-tertiary hover:bg-layer-transparent-hover hover:text-secondary"><AddOutline className="size-4" /></button>
            </div>
            {!shut && (<>
              {/* With nesting on, the grouping leaves sub-items out; they open under their parent. */}
              {group.items.flatMap((item) => rows(item, 0))}
              <QuickAdd group={group} feed={feed} store={store} defaultProject={defaultProject} adding={adding === group.id} setAdding={(on) => setAdding(on ? group.id : null)} />
            </>)}
          </section>
        );
      })}
    </div>
  );
}

/**
 * A row's properties: Plane's pill chips, with start and due merged when both are set.
 * Each sits in a fixed-width column so state, priority and dates line up down the list.
 */
function Properties({ item, feed, store, columns = false }: { item: WorkItem; feed: WorkItemFeed; store: ItemsStore; columns?: boolean }) {
  const closed = isClosed(item, feed.states);
  // On a card the chips just wrap; in the list each gets its column.
  const col = (cls: string) => columns ? `flex shrink-0 ${cls}` : '';
  return (
    <div className={columns ? 'flex shrink-0 items-center gap-1' : 'flex flex-wrap items-center gap-1'} onClick={(e) => e.stopPropagation()}>
      {(columns || item.sub_issues_count > 0) && <span className={col('w-10 justify-end')}>
        {item.sub_issues_count > 0 && <span className="inline-flex h-6 items-center gap-1 rounded-md border border-transparent bg-layer-2 px-1.5 text-body-xs-regular text-secondary" title="Sub-work items">
          <SubWorkItemsOutline className="size-3.5" />{item.sub_issues_count}</span>}</span>}
      <span className={col('w-32 min-w-0')}>
        <StateMenu item={item} states={feed.states} onChange={(state_id) => moveRow(item.id, () => void store.update(item.id, { state_id }))} /></span>
      {/* Unset properties fade until the row is hovered or focused, as in Linear. */}
      <span className={`btd-prop ${col('w-8 justify-center')}`} data-empty={item.priority === 'none' || undefined}>
        <PriorityMenu item={item} onChange={(priority) => moveRow(item.id, () => void store.update(item.id, { priority }))} /></span>
      <span className={`btd-prop ${col('w-36 min-w-0 justify-end')}`} data-empty={(!item.start_date && !item.target_date) || undefined}>
      {item.start_date && item.target_date
        ? <DateRangeMenu start={item.start_date} target={item.target_date} closed={closed} onChange={(start_date, target_date) => moveRow(item.id, () => void store.update(item.id, { start_date, target_date }))} />
        : <DateMenu kind="target" value={item.target_date} closed={closed} onChange={(target_date) => moveRow(item.id, () => void store.update(item.id, { target_date }))} />}</span>
    </div>
  );
}

function ListRow({ item, feed, store, active, onOpen, depth, expand }: { item: WorkItem; feed: WorkItemFeed; store: ItemsStore; active: boolean; onOpen: (id: string) => void;
  depth: number; expand: { open: boolean; toggle: () => void } | null }) {
  const itemMenu = useItemMenu(feed, store, onOpen);
  return (
    <div role="button" tabIndex={0} data-item-id={item.id} onContextMenu={itemMenu(item)} data-fresh={store.isFresh(item.id) || undefined} onClick={() => onOpen(item.id)} onKeyDown={(e) => { if (e.key === 'Enter' && e.target === e.currentTarget) onOpen(item.id); }}
      className={`btd-item-list-row group relative flex min-h-11 cursor-pointer flex-col gap-2 border-b py-2.5 pl-3 pr-3 outline-none transition-colors md:flex-row md:items-center md:gap-3 md:pl-5 ${active ? 'border-accent-strong bg-layer-transparent-hover' : 'border-subtle hover:bg-layer-transparent-hover focus-visible:bg-layer-transparent-hover'}`}>
      <div className="flex min-w-0 flex-1 items-center gap-1" style={{ paddingLeft: depth * 20 }}>
        <span className="min-w-16 shrink-0 whitespace-nowrap font-code text-caption-md-medium text-tertiary">{item.key}</span>
        <span className="grid size-4 shrink-0 place-items-center">
          {expand && <button type="button" aria-label={expand.open ? 'Hide sub-work items' : 'Show sub-work items'} aria-expanded={expand.open}
            onClick={(e) => { e.stopPropagation(); expand.toggle(); }} className="grid size-4 place-items-center rounded-sm text-placeholder hover:text-tertiary">
            <ChevronRightOutline className={`size-4 transition-transform ${expand.open ? 'rotate-90' : ''}`} /></button>}
        </span>
        <span className="min-w-0 truncate text-body-xs-medium text-primary">{item.name}</span>
      </div>
      <Properties item={item} feed={feed} store={store} columns />
    </div>
  );
}

/** Adds an item to this group: in its state or priority, in the filtered project. */
function QuickAdd({ group, feed, store, defaultProject, compact, adding, setAdding }: { group: Group; feed: WorkItemFeed; store: ItemsStore; defaultProject: string | null; compact?: boolean;
  adding?: boolean; setAdding?: (on: boolean) => void }) {
  const [ownAdding, setOwnAdding] = useState(false);
  const isAdding = adding ?? ownAdding, set = setAdding ?? setOwnAdding;
  const [name, setName] = useState('');
  const [scroll, setScroll] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { if (isAdding) input.current?.focus(); }, [isAdding]);
  const baseProject = group.state?.project_id ?? defaultProject;
  // The btd syntax works here as in the calendar's task input: +project ~state !priority #label @due ^start.
  const capture = useMemo(() => parseCapture(name, { projects: feed.projects, states: feed.states, labels: feed.labels, defaultProject: baseProject, today: localDay() }),
    [name, feed, baseProject]);
  if (!baseProject) return null;
  const projectId = capture.projectId ?? baseProject;
  const sync = () => setScroll(input.current?.scrollLeft ?? 0);
  const submit = async () => {
    if (!name.trim()) { set(false); return; }
    const item = capturedItem(capture, { projectId: baseProject, stateId: group.state?.id, priority: group.priority,
      stateGroup: group.state?.group ?? (GROUP_ORDER.includes(group.id as StateGroup) ? group.id as StateGroup : undefined) }, feed.states);
    if (!item) return;
    // A repeating line makes one work item per date, each due that day.
    let ok = true;
    for (const date of capture.series ?? [null]) ok = !!await store.create(date ? { ...item, target_date: date } : item) && ok;
    if (ok) { setName(''); setScroll(0); }
  };
  if (!isAdding) {
    return (
      <button type="button" onClick={() => set(true)} className={`btd-item-draft-trigger ${compact ? 'is-compact' : ''}`}>
        <AddOutline className="size-3.5" />New work item
      </button>
    );
  }
  const identifier = feed.projects.find((p) => p.id === projectId)?.identifier;
  const resolved = capture.tokens.filter((t) => t.ok);
  return (
    <form onSubmit={(e) => { e.preventDefault(); void submit(); }} className={`btd-item-draft ${compact ? 'is-compact' : ''}`}>
      {!compact && <span className="btd-item-draft-key">{identifier}</span>}
      {!compact && <GroupIcon group={group} />}
      <span className="btd-item-draft-field">
        <span className="btd-item-draft-marks" aria-hidden><CaptureMarks text={name} tokens={capture.tokens} scroll={scroll} /></span>
        <input ref={input} aria-label={`New work item in ${group.title}`} placeholder={compact ? `New in ${identifier}` : 'Work item title'} value={name}
          aria-description={`Optional: ${SYNTAX_HINT}`} spellCheck={false}
          onChange={(e) => { setName(e.target.value); requestAnimationFrame(sync); }} onScroll={sync} onSelect={sync} enterKeyHint="done"
          onBlur={() => { if (!name.trim()) set(false); }} onKeyDown={(e) => { if (e.key === 'Escape') { setName(''); set(false); } }} />
      </span>
      {!compact && (resolved.length
        ? <span className="btd-item-draft-hint" aria-live="polite">{resolved.map((t, i) => <span key={i} className="btd-chip"><span className="btd-chip-kind">{CAPTURE_KINDS[t.kind]}</span>{t.display}</span>)}</span>
        : <span className="btd-item-draft-hint" aria-hidden>{name ? <><Kbd small>Enter</Kbd> to add</> : <code>{SYNTAX_HINT}</code>}</span>)}
    </form>
  );
}

function BoardLayout({ groups, feed, store, defaultProject, open, onOpen }: LayoutProps) {
  // The dragged item is kept in a ref as well as state: drag events can arrive before React redraws.
  const [dragging, setDraggingState] = useState<string | null>(null);
  const dragged = useRef<string | null>(null);
  const setDragging = (id: string | null) => { dragged.current = id; setDraggingState(id); };
  const [over, setOver] = useState<{ group: string; index: number } | null>(null);
  const itemMenu = useItemMenu(feed, store, onOpen);
  const drop = (group: Group, index: number) => {
    const item = feed.items.find((i) => i.id === dragged.current);
    setDragging(null); setOver(null);
    if (!item) return;
    const patch = dropPatch(group, item, feed);
    if (!patch) return;
    const rest = group.items.filter((i) => i.id !== item.id);
    void store.update(item.id, { ...patch, sort_order: sortOrderBetween(rest[index - 1], rest[index]) });
  };
  const target = (group: Group, index: number) => ({
    onDragOver: (e: DragEvent) => { if (dragged.current) { e.preventDefault(); e.stopPropagation(); setOver({ group: group.id, index }); } },
    onDrop: (e: DragEvent) => { e.preventDefault(); e.stopPropagation(); drop(group, index); },
  });
  return (
    <div className="btd-motion-scope flex flex-1 gap-5 overflow-x-auto bg-canvas p-5">
      {groups.map((group) => (
        <section key={group.id} aria-label={group.title} className="flex w-full shrink-0 flex-col md:w-[340px]" {...target(group, group.items.length)}>
          <div className="flex items-center gap-2 px-1 py-2">
            <GroupIcon group={group} />
            <span className="truncate text-body-sm-medium text-primary">{group.title}</span>
            <span className="text-body-xs-medium text-tertiary">{group.items.length}</span>
          </div>
          <div className="flex min-h-12 flex-1 flex-col gap-2 overflow-y-auto pb-2">
            {group.items.map((item, index) => (
              <div key={item.id} {...target(group, index)}>
                {over?.group === group.id && over.index === index && dragging !== item.id && <div className="mb-2 h-0.5 rounded bg-accent-primary" />}
                <article onContextMenu={itemMenu(item)} draggable onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', item.key); setDragging(item.id); }} onDragEnd={() => { setDragging(null); setOver(null); }}
                  role="button" tabIndex={0} data-item-id={item.id} data-fresh={store.isFresh(item.id) || undefined} onClick={() => onOpen(item.id)} onKeyDown={(e) => { if (e.key === 'Enter' && e.target === e.currentTarget) onOpen(item.id); }}
                  className={`btd-item-card cursor-pointer space-y-3 border outline-none ${open === item.id ? 'border-accent-strong' : 'border-subtle hover:border-strong'} ${dragging === item.id ? 'opacity-50' : ''}`}>
                  <div className="text-caption-md-medium text-tertiary">{item.key}</div>
                  <div className="line-clamp-2 text-body-xs-medium text-primary">{item.name}</div>
                  <Properties item={item} feed={feed} store={store} />
                </article>
              </div>
            ))}
            {over?.group === group.id && over.index === group.items.length && <div className="h-0.5 rounded bg-accent-primary" />}
            <QuickAdd group={group} feed={feed} store={store} defaultProject={defaultProject} compact />
          </div>
        </section>
      ))}
    </div>
  );
}
