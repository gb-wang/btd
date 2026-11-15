/**
 * btd on a phone: a tab bar at the bottom in place of the sidebar, as iOS apps have. Four
 * pages sit in it; More opens a sheet with Agents, Settings, the projects and the timer.
 * Below 768px only; wider screens keep the sidebar (DESIGN.md, One frame).
 */
import { useEffect, useRef, useState, useSyncExternalStore, type ComponentType } from 'react';
import { WorkItemsOutline, WorkItemsFilled, DashboardsOutline, DashboardsFilled, MonitorOutline, MonitorFilled, SettingsOutline, CalendarLayoutOutline, CalendarLayoutFilled, AgentOutline, CloseOutline } from '@makeplane/propel/icons';
import type { WorkItemFeed } from '@btd/shared/work-items';
import type { ItemsStore } from './items/store';
import type { TimerStore } from './timer/store';
import { Timer } from './timer/Timer';
import { InstallHint } from './install';

type Glyph = ComponentType<{ className?: string; 'aria-hidden'?: boolean }>;
const TABS: { page: string; label: string; Glyph: Glyph; Active: Glyph }[] = [
  { page: 'dashboard', label: 'Dashboard', Glyph: DashboardsOutline, Active: DashboardsFilled },
  { page: 'calendar', label: 'Calendar', Glyph: CalendarLayoutOutline, Active: CalendarLayoutFilled },
  { page: 'items', label: 'Work items', Glyph: WorkItemsOutline, Active: WorkItemsFilled },
  { page: 'screentime', label: 'Screen time', Glyph: MonitorOutline, Active: MonitorFilled },
];
const MORE = ['agents', 'settings'];

export function TabBar({ page, project, feed, items, timer }: { page: string; project?: string; feed: WorkItemFeed | null; items: ItemsStore; timer: TimerStore }) {
  const [open, setOpen] = useState(false);
  const running = useSyncExternalStore(timer.subscribe, () => timer.snapshot().state?.active?.status ?? null);
  // Leaving for a page closes the sheet.
  useEffect(() => { setOpen(false); }, [page, project]);
  const more = MORE.includes(page) || !!project;
  return <>
    <nav aria-label="Main" className="btd-tabbar md:hidden">
      {TABS.map(({ page: id, label, Glyph, Active }) => {
        const current = page === id && !project;
        const Icon = current ? Active : Glyph;
        return <a key={id} href={`#${id}`} aria-current={current ? 'page' : undefined} className="btd-tab">
          <Icon className="btd-tab-icon" aria-hidden /><span>{label}</span>
        </a>;
      })}
      <button type="button" className="btd-tab" aria-haspopup="dialog" aria-expanded={open} data-current={more || undefined} onClick={() => setOpen(true)}>
        <span className="btd-tab-more" aria-hidden><i /><i /><i /></span>
        {running && <span className="btd-tab-badge" data-paused={running === 'paused' || undefined}><span className="sr-only">Timer {running}</span></span>}
        <span>More</span>
      </button>
    </nav>
    {open && <MoreSheet page={page} project={project} feed={feed} items={items} timer={timer} onClose={() => setOpen(false)} />}
  </>;
}

function MoreSheet({ page, project, feed, items, timer, onClose }: { page: string; project?: string; feed: WorkItemFeed | null; items: ItemsStore; timer: TimerStore; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = dialog.current; if (d && !d.open) d.showModal(); }, []);
  const projects = (feed?.projects ?? []).filter((p) => !p.archived_on);
  const links = [{ page: 'agents', label: 'Agents', Glyph: AgentOutline }, { page: 'settings', label: 'Settings', Glyph: SettingsOutline }];
  return <dialog ref={dialog} className="btd-sheet" aria-label="More" onClose={onClose}
    onClick={(e) => { if (e.target === e.currentTarget) dialog.current?.close(); }}>
    <div className="btd-sheet-body">
      <header className="btd-sheet-header">
        <h2>More</h2>
        <button type="button" className="btd-button btd-button-quiet btd-icon-button" aria-label="Close" onClick={() => dialog.current?.close()}><CloseOutline aria-hidden /></button>
      </header>
      <InstallHint />
      <div className="btd-sheet-timer"><Timer timer={timer} feed={feed} items={items} /></div>
      <div className="btd-sheet-list">
        {links.map(({ page: id, label, Glyph }) => <a key={id} href={`#${id}`} aria-current={page === id ? 'page' : undefined} className="btd-sheet-row">
          <Glyph className="size-4 text-secondary" aria-hidden />{label}</a>)}
      </div>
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
    </div>
  </dialog>;
}
