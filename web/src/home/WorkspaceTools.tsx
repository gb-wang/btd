import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { Dashboard } from '../ui/Dashboard';
import { ItemsPage, type Layout } from '../ui/items/ItemsPage';
import { CalendarPage } from '../ui/calendar/CalendarPage';
import { ScreenPage } from '../ui/screen/ScreenPage';
import { MailPage } from '../ui/mail/MailPage';
import { ReportDialog } from '../ui/report/ReportDialog';
import { ShortcutHelp } from '../ui/ShortcutHelp';
import { InstallHint } from '../ui/install';
import { isDefault, useShortcut, useShortcutMap, type ShortcutId } from '../ui/shortcuts';
import { useSelectionMenu } from '../ui/menu/ContextMenu';
import { showError, useBanner } from '../ui/banners';
import { Banner } from '../ui/geist';
import { updates } from '../ui/updateState';
import { pageData, useFeed } from './pages/data';
import { quickAddProject, readPrefs, saveView, useView } from './prefs';
import { useHome } from './context';

export const TOOLS = {
  '#home/agenda': 'Focus and agenda',
  '#tasks/views/board': 'Task board and saved filters',
  '#calendar/views/planner': 'Time blocks and availability',
  '#screen/history': 'Screen activity history',
  '#mail/views/drafts': 'Mail drafts',
  '#mail/views/scheduled': 'Scheduled mail and outbox',
} as const;

export function WorkspaceTools({ address }: { address: keyof typeof TOOLS }) {
  const { items, store } = pageData();
  const feed = useFeed();
  const api = useCallback(() => store.api, [store]);
  const [open, onOpen] = useState<string | null>(null);
  const layout = useView('items.layout', 'list') === 'list' ? 'list' : 'board';
  const onLayout = (next: Layout) => saveView('items.layout', next);
  const [report, onReport] = useState<string | null>(null);
  if (!feed) return <p role="status">Loading workspace…</p>;
  const common = { items, feed, api, open, onOpen };
  return <section className="workspace-tools" aria-label={TOOLS[address]}>
    <a href={address.split('/')[0]}>Back</a>
    {address === '#home/agenda' && <Dashboard {...common} store={store} go={hash => { location.hash = hash; }} onReport={onReport} />}
    {address === '#tasks/views/board' && <ItemsPage {...common} store={items} layout={layout} onLayout={onLayout} />}
    {address === '#calendar/views/planner' && <CalendarPage {...common} />}
    {address === '#screen/history' && <ScreenPage api={api} onReport={onReport} />}
    {address.startsWith('#mail/views/') && <MailPage {...common} store={store} initialFolder={address.endsWith('/drafts') ? 'drafts' : 'scheduled'} />}
    {report && <ReportDialog store={store} date={report} onClose={() => onReport(null)} />}
  </section>;
}

function usePageShortcut(id: ShortcutId, destination: string) {
  useShortcutMap();
  const enabled = readPrefs().singleKeys && (Object.hasOwn(TOOLS, location.hash) || !isDefault(id));
  useShortcut(enabled ? id : null, () => { location.hash = destination; });
}

export function ShellActions() {
  const { feed } = useHome();
  const { items } = pageData();
  useEffect(() => {
    items.onError = message => showError('Could not save: ' + message, { label: 'Reload tasks', run: () => items.refresh() });
    return () => { items.onError = () => {}; };
  }, [items]);
  const project = useView('add.project', '');
  const [help, setHelp] = useState(false);
  const banner = useBanner();
  const update = useSyncExternalStore(updates.subscribe, updates.snapshot);
  useShortcut('shortcutHelp', () => setHelp(value => !value));
  usePageShortcut('goCalendar', 'calendar');
  usePageShortcut('goItems', 'tasks');
  usePageShortcut('goDashboard', 'home');
  usePageShortcut('goScreenTime', 'screen');
  usePageShortcut('goMail', 'mail');
  useSelectionMenu(text => {
    const id = feed && quickAddProject(feed.projects, project);
    return id ? [{ label: 'Add as Work Item', run: async () => {
      const item = await items.create({ project_id: id, name: text.replace(/\s+/g, ' ').trim().slice(0, 255) });
      if (item) location.hash = '#tasks/' + item.id;
    } }] : [];
  });
  return <><InstallHint banner />{update.status === 'available' && <p role="status">Update ready. This page will refresh when idle.</p>}{help && <ShortcutHelp onClose={() => setHelp(false)} />}
    {banner ? <Banner variant={banner.variant} label={banner.label} action={{ label: banner.action.label, onClick: () => void banner.action.run() }}
      secondary={banner.cancel && { label: banner.cancel.label, onClick: banner.cancel.run }} /> : update.status === 'retry' &&
      <Banner label="A new version is ready." action={{ label: 'Reload', onClick: () => location.reload() }} />}</>;
}
