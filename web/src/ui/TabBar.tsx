/**
 * btd on a phone: a tab bar of icons at the bottom in place of the sidebar, as iOS apps have; in
 * the iOS shell UIKit draws it, in Liquid Glass, from what this posts. Up to four
 * pages sit in it, the owner's choice (tabLayout.ts); More opens a sheet with the other pages, the
 * projects and the timer, and its Edit arranges the tabs. Below 768px only; wider screens keep
 * the sidebar (DESIGN.md, One frame).
 */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ComponentType } from 'react';
import { WorkItemsOutline, WorkItemsFilled, DashboardsOutline, DashboardsFilled, MonitorOutline, MonitorFilled, SettingsOutline, SettingsFilled, CalendarLayoutOutline, CalendarLayoutFilled, AgentOutline, AgentFilled, CloseOutline, ChevronUpOutline, ChevronDownOutline } from '@makeplane/propel/icons';
import type { WorkItemFeed } from '@btd/shared/work-items';
import type { ItemsStore } from './items/store';
import type { TimerStore } from './timer/store';
import { Timer } from './timer/Timer';
import { InstallHint } from './install';
import { TAB_PAGES, TABS_DEFAULT, TABS_MAX, addTab, moveTab, removeTab, resetTabs, useTabs, type TabPage } from './tabLayout';

type Glyph = ComponentType<{ className?: string; 'aria-hidden'?: boolean }>;
const PAGES: Record<TabPage, { label: string; Glyph: Glyph; Active: Glyph }> = {
  dashboard: { label: 'Dashboard', Glyph: DashboardsOutline, Active: DashboardsFilled },
  calendar: { label: 'Calendar', Glyph: CalendarLayoutOutline, Active: CalendarLayoutFilled },
  items: { label: 'Work items', Glyph: WorkItemsOutline, Active: WorkItemsFilled },
  screentime: { label: 'Screen time', Glyph: MonitorOutline, Active: MonitorFilled },
  agents: { label: 'Agents', Glyph: AgentOutline, Active: AgentFilled },
  settings: { label: 'Settings', Glyph: SettingsOutline, Active: SettingsFilled },
};

/** btd's iOS shell draws the tab bar natively (shell/src-tauri/gen/apple/Sources/btd-shell/NativeTabs.swift). */
type NativeTabs = { postMessage: (state: unknown) => void };
const nativeTabs = (): NativeTabs | null => (window as { webkit?: { messageHandlers?: { btdTabs?: NativeTabs } } }).webkit?.messageHandlers?.btdTabs ?? null;
const PHONE = '(max-width: 767px)';

export function TabBar({ page, project, feed, items, timer }: { page: string; project?: string; feed: WorkItemFeed | null; items: ItemsStore; timer: TimerStore }) {
  const [open, setOpen] = useState(false);
  const tabs = useTabs();
  const running = useSyncExternalStore(timer.subscribe, () => timer.snapshot().state?.active?.status ?? null);
  const native = useNative();
  // Leaving for a page closes the sheet.
  useEffect(() => { setOpen(false); }, [page, project]);
  const more = !tabs.includes(page as TabPage) || !!project;
  // The native bar shows what this one would: the tabs, which is current, the timer's dot.
  useEffect(() => {
    if (!native) return;
    native.post({ visible: native.phone, tabs: tabs.map((id) => ({ page: id, label: PAGES[id].label })), selected: open || more ? 'more' : page, timer: running });
  }, [native, tabs, page, more, open, running]);
  useEffect(() => {
    if (!native) return;
    const more = () => setOpen(true);
    window.addEventListener('btd:more', more);
    return () => window.removeEventListener('btd:more', more);
  }, [native]);
  return <>
    {!native && <nav aria-label="Main" className="btd-tabbar md:hidden">
      {tabs.map((id) => {
        const { label, Glyph, Active } = PAGES[id];
        const current = page === id && !project;
        const Icon = current ? Active : Glyph;
        return <a key={id} href={`#${id}`} aria-current={current ? 'page' : undefined} aria-label={label} title={label} className="btd-tab">
          <Icon className="btd-tab-icon" aria-hidden />
        </a>;
      })}
      <button type="button" className="btd-tab" aria-label="More" title="More" aria-haspopup="dialog" aria-expanded={open} data-current={more || undefined} onClick={() => setOpen(true)}>
        <span className="btd-tab-more" aria-hidden><i /><i /><i /></span>
        {running && <span className="btd-tab-badge" data-paused={running === 'paused' || undefined}><span className="sr-only">Timer {running}</span></span>}
      </button>
    </nav>}
    {open && <MoreSheet page={page} project={project} tabs={tabs} feed={feed} items={items} timer={timer} onClose={() => setOpen(false)} />}
  </>;
}

/** The iOS shell's bar, while this page runs in it: on a phone's width, and hidden when signed out. */
function useNative() {
  const [handler, setHandler] = useState(nativeTabs);
  const [phone, setPhone] = useState(() => matchMedia(PHONE).matches);
  useEffect(() => {
    const found = () => setHandler(nativeTabs);
    const media = matchMedia(PHONE);
    const changed = () => setPhone(media.matches);
    window.addEventListener('btd:native-tabs', found);
    media.addEventListener('change', changed);
    return () => { window.removeEventListener('btd:native-tabs', found); media.removeEventListener('change', changed); };
  }, []);
  useEffect(() => {
    if (!handler) return;
    document.documentElement.dataset.nativeTabs = '';
    return () => { delete document.documentElement.dataset.nativeTabs; handler.postMessage({ visible: false }); };
  }, [handler]);
  return useMemo(() => handler && { phone, post: (state: unknown) => handler.postMessage(state) }, [handler, phone]);
}

function MoreSheet({ page, project, tabs, feed, items, timer, onClose }: { page: string; project?: string; tabs: TabPage[]; feed: WorkItemFeed | null; items: ItemsStore; timer: TimerStore; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [editing, setEditing] = useState(false);
  useEffect(() => { const d = dialog.current; if (d && !d.open) d.showModal(); }, []);
  const projects = (feed?.projects ?? []).filter((p) => !p.archived_on);
  const links = TAB_PAGES.filter((id) => !tabs.includes(id));
  return <dialog ref={dialog} className="btd-sheet" aria-label="More" onClose={onClose}
    onClick={(e) => { if (e.target === e.currentTarget) dialog.current?.close(); }}>
    <div className="btd-sheet-body">
      <header className="btd-sheet-header">
        <h2>{editing ? 'Edit tab bar' : 'More'}</h2>
        <span className="flex items-center gap-1">
          <button type="button" className="btd-button btd-button-quiet" onClick={() => setEditing(!editing)}>{editing ? 'Done' : 'Edit'}</button>
          {!editing && <button type="button" className="btd-button btd-button-quiet btd-icon-button" aria-label="Close" onClick={() => dialog.current?.close()}><CloseOutline aria-hidden /></button>}
        </span>
      </header>
      {editing ? <EditTabs tabs={tabs} /> : <>
      <InstallHint />
      <div className="btd-sheet-timer"><Timer timer={timer} feed={feed} items={items} /></div>
      {links.length > 0 && <div className="btd-sheet-list">
        {links.map((id) => { const { label, Glyph } = PAGES[id]; return <a key={id} href={`#${id}`} aria-current={page === id ? 'page' : undefined} className="btd-sheet-row">
          <Glyph className="size-4 text-secondary" aria-hidden />{label}</a>; })}
      </div>}
      {projects.length > 0 && <>
        <h3 className="btd-sheet-label">Projects</h3>
        <div className="btd-sheet-list">
          {projects.map((p) => {
            const open = feed!.items.filter((i) => i.project_id === p.id && !i.parent_id && !['completed', 'cancelled'].includes(feed!.states.find((s) => s.id === i.state_id)?.group ?? '')).length;
            return <a key={p.id} href={`#project/${p.id}`} aria-current={project === p.id ? 'page' : undefined} className="btd-sheet-row">
              <span className="grid size-4 place-items-center"><span className="size-2 rounded-full" style={{ background: p.color }} /></span>
              <span className="min-w-0 flex-1 truncate">{p.name}</span><span className="text-caption-md-regular text-tertiary">{open}</span>
            </a>;
          })}
        </div>
      </>}
      </>}
    </div>
  </dialog>;
}

/** The tab bar's pages in order, then the rest; each moves between them or within the bar. */
function EditTabs({ tabs }: { tabs: TabPage[] }) {
  const rest = TAB_PAGES.filter((id) => !tabs.includes(id));
  const full = tabs.length >= TABS_MAX;
  const changed = tabs.join() !== TABS_DEFAULT.join();
  return <>
    <h3 className="btd-sheet-label">Tab bar · {tabs.length} of {TABS_MAX}</h3>
    <ol className="btd-sheet-list" aria-label="Tab bar">
      {tabs.map((id, index) => { const { label, Glyph } = PAGES[id]; return <li key={id} className="btd-sheet-row btd-sheet-edit">
        <Glyph className="size-4 text-secondary" aria-hidden /><span className="min-w-0 flex-1 truncate">{label}</span>
        <button type="button" className="btd-button btd-button-quiet btd-icon-button" aria-label={`Move ${label} earlier`} disabled={index === 0} onClick={() => moveTab(id, -1)}><ChevronUpOutline aria-hidden /></button>
        <button type="button" className="btd-button btd-button-quiet btd-icon-button" aria-label={`Move ${label} later`} disabled={index === tabs.length - 1} onClick={() => moveTab(id, 1)}><ChevronDownOutline aria-hidden /></button>
        <button type="button" className="btd-button btd-button-quiet" aria-label={`Move ${label} to More`} disabled={tabs.length === 1} onClick={() => removeTab(id)}>To More</button>
      </li>; })}
    </ol>
    {rest.length > 0 && <>
      <h3 className="btd-sheet-label">In More</h3>
      <ul className="btd-sheet-list" aria-label="In More">
        {rest.map((id) => { const { label, Glyph } = PAGES[id]; return <li key={id} className="btd-sheet-row btd-sheet-edit">
          <Glyph className="size-4 text-secondary" aria-hidden /><span className="min-w-0 flex-1 truncate">{label}</span>
          <button type="button" className="btd-button btd-button-quiet" aria-label={`Add ${label} to the tab bar`} disabled={full} onClick={() => addTab(id)}>To tab bar</button>
        </li>; })}
      </ul>
      {full && <p className="px-1 text-caption-md-regular text-tertiary">The tab bar holds {TABS_MAX}. Move one to More to make room.</p>}
    </>}
    {changed && <button type="button" className="btd-button btd-button-quiet self-start" onClick={resetTabs}>Restore default tabs</button>}
  </>;
}
