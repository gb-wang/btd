/**
 * The Mac menu bar panel: the shell opens `?panel#menubar` in a small window under its
 * menu bar icon (shell/src-tauri, docs/adr/0004-stable-recorder.md). The timer, then the
 * calendar's side column. The page has no bridge into the shell; it asks the shell for
 * things through btd-shell:// links, which the shell intercepts and never loads.
 */
import { useEffect } from 'react';
import type { WorkItemFeed } from '@btd/shared/work-items';
import type { BtdClient } from '../api';
import type { ItemsStore } from './items/store';
import type { TimerStore } from './timer/store';
import { CalendarColumn } from './calendar/CalendarPage';
import { Timer } from './timer/Timer';
import { CalendarLayoutOutline, DashboardsOutline, MonitorOutline, SettingsOutline, WorkItemsOutline, TimeTrackingOutline } from '@makeplane/propel/icons';
import { Button, IconButton } from './primitives';

/** Whether this page is the shell's menu bar panel rather than a browser tab. */
export const IN_PANEL = typeof location !== 'undefined' && new URLSearchParams(location.search).has('panel');
// The shell's panel window is transparent, so the page draws its own rounded edge.
if (IN_PANEL) document.documentElement.classList.add('btd-in-panel');

/** Shows btd's main window at `hash`, or, outside the shell, simply goes there. */
export function openInMain(hash: string) {
  if (IN_PANEL) location.href = `btd-shell://open?hash=${encodeURIComponent(hash)}`;
  else location.hash = hash;
}

export function MenuBarPanel({ feed, items, api, timer }: { feed: WorkItemFeed | null; items: ItemsStore; api: () => BtdClient; timer: TimerStore }) {
  useEffect(() => {
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape' && IN_PANEL && !event.defaultPrevented) location.href = 'btd-shell://hide'; };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);
  const today = new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
  return (
    <div className="btd-menubar">
      <header className="btd-menubar-header">
        <img src="/icon.svg" alt="" className="size-5 rounded" />
        <span className="min-w-0 flex-1 truncate text-body-sm-medium text-primary">{today}</span>
        <Button tone="quiet" onClick={() => openInMain('#dashboard')}>Open btd</Button>
      </header>
      <div className="btd-menubar-timer"><Timer timer={timer} feed={feed} items={items} /></div>
      <div className="btd-menubar-calendar">
        {feed ? <CalendarColumn feed={feed} items={items} api={api} onOpen={(id) => openInMain(`#calendar/${id}`)} />
          : <p className="p-4 text-body-sm-regular text-secondary">Loading…</p>}
      </div>
      <nav aria-label="btd" className="btd-menubar-footer">
        <IconButton label="Calendar" onClick={() => openInMain('#calendar')}><CalendarLayoutOutline /></IconButton>
        <IconButton label="Work items" onClick={() => openInMain('#items')}><WorkItemsOutline /></IconButton>
        <IconButton label="Dashboard" onClick={() => openInMain('#dashboard')}><DashboardsOutline /></IconButton>
        <IconButton label="Screen time" onClick={() => openInMain('#screentime')}><MonitorOutline /></IconButton>
        <span className="flex-1" />
        {IN_PANEL && <IconButton label="btd Recorder" onClick={() => { location.href = 'btd-shell://recorder'; }}><TimeTrackingOutline /></IconButton>}
        <IconButton label="Settings" onClick={() => openInMain('#settings')}><SettingsOutline /></IconButton>
      </nav>
    </div>
  );
}
