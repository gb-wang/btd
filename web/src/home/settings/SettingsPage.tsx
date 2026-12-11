/** Settings grouped by intent; categories and sibling tabs survive refresh in the URL. */
import { useEffect, useRef, useState, useSyncExternalStore, type ComponentType } from 'react';
import { CalendarOutline, InfoOutline, LinkOutline, StackLayersOutline, TimeTrackingOutline, UserCircleOutline } from '@makeplane/propel/icons';
import type { Store } from '../../store';
import { daysLeft, SESSION_DAYS } from '../../session';
import { WEB_BUILD, type BuildInfo } from '../../updates';
import { updates } from '../../ui/updateState';
import type { ItemsStore } from '../../ui/items/store';
import { Button, Group, Row } from './parts';
import { RecorderSettingsPage } from './Recorder';
import { Tokens } from './Tokens';
import { ShortcutSettings } from './Shortcuts';
import { DownloadSettings } from './Downloads';
import { ExportSettings } from './Export';
import { NotificationSettings } from './Notifications';
import { Connections } from './Connections';
import { AgentsMcp } from './Agents';
import { DataOverview } from './Data';
import { PARAMS_EVENT, PieGauge, Tabs, useSearchParams } from '../../ui/geist';
import { PageHeader } from '../../ui/PageHeader';
import { SearchField, Select, useSwitched } from '../../ui/primitives';
import { ApiDocs } from './ApiDocs';
import { ProjectsSettings } from './Projects';
import { BookingLinks } from './BookingLinks';
import { CalendarSettings, TimeZoneSetting } from './Server';

type Category = 'connections' | 'general' | 'projects' | 'calendar' | 'data' | 'about';
export const CATEGORIES: { id: Category; Glyph: ComponentType<{ className?: string; 'aria-hidden'?: boolean }>; label: string; detail: string; keywords: string; tabs: { value: string; label: string }[] }[] = [
  { id: 'connections', Glyph: LinkOutline, label: 'Connections', detail: 'Everything connected to btd: Google Calendar, the recording app, apps and agents with their tokens, and MCP.', keywords: 'connections status tokens token scopes revoke edit activity sessions browsers sign out devices mac iphone apps agent agents mcp claude api docs endpoints security', tabs: [{ value: 'overview', label: 'Overview' }, { value: 'tokens', label: 'Access tokens' }, { value: 'agents', label: 'Agents & MCP' }, { value: 'docs', label: 'API reference' }] },
  { id: 'general', Glyph: UserCircleOutline, label: 'General', detail: 'Your account, browser session, notifications, downloads and keyboard preferences.', keywords: 'account sign out session notifications reminders due date work items alerts downloads folder save files shortcuts keyboard capture search', tabs: [{ value: 'account', label: 'Account' }, { value: 'notifications', label: 'Notifications' }, { value: 'downloads', label: 'Downloads' }, { value: 'shortcuts', label: 'Keyboard shortcuts' }] },
  { id: 'projects', Glyph: TimeTrackingOutline, label: 'Projects & time', detail: 'Organize work into projects and choose where recorded time belongs.', keywords: 'projects color rename archive rules attribution screen time mac recorder recording app window titles websites accessibility', tabs: [{ value: 'projects', label: 'Projects' }, { value: 'rules', label: 'Time attribution' }, { value: 'recorder', label: 'Recording app' }] },
  { id: 'calendar', Glyph: CalendarOutline, label: 'Calendar', detail: 'Connect Google Calendar, choose which calendars appear in your day, set your time zone, and share booking links.', keywords: 'time zone timezone today google oauth connection client secret events sync calendars booking links availability schedule calendly share', tabs: [{ value: 'google', label: 'Google Calendar' }, { value: 'timezone', label: 'Time zone' }, { value: 'booking', label: 'Booking links' }] },
  { id: 'data', Glyph: StackLayersOutline, label: 'Data', detail: 'What btd holds, how much, and what the API and MCP can reach. Export everything as one zip.', keywords: 'data database overview counts size storage export backup zip download', tabs: [{ value: 'overview', label: 'Overview' }, { value: 'export', label: 'Export' }] },
  { id: 'about', Glyph: InfoOutline, label: 'About', detail: 'Check the app version, updates and service health.', keywords: 'version builds health updates server status', tabs: [] },
];
const STORAGE = 'btd.settings.category';
const LEGACY: Record<string, [Category, string]> = { account: ['general', 'account'], shortcuts: ['general', 'shortcuts'], security: ['connections', 'tokens'], access: ['connections', 'tokens'], docs: ['connections', 'docs'], projects: ['projects', 'projects'], calendar: ['calendar', 'google'], brief: ['calendar', 'timezone'], reports: ['calendar', 'timezone'], about: ['about', ''] };

/** The category and section an address opens; an old name in `?settings=` (access, brief, reports) maps like a saved one. */
export function settingsTarget(settings: string | null, section: string | null, initial: readonly [string, string]): [string, string] {
  if (settings === 'access' && (section === 'tokens' || section === 'docs')) return ['connections', section];
  if (settings === 'general' && section === 'export') return ['data', 'export'];
  const old = settings && !CATEGORIES.some((c) => c.id === settings) ? LEGACY[settings] : undefined;
  if (old) return [old[0], old[1]];
  return [settings ?? initial[0], section ?? initial[1]];
}

/** Where Settings opens from the saved category; nothing saved, or an unknown one, opens Connections. */
export function savedTarget(saved: string | null): [string, string] {
  if (saved && CATEGORIES.some((c) => c.id === saved)) return [saved, ''];
  return saved && LEGACY[saved] ? [...LEGACY[saved]] : ['connections', ''];
}

export function SettingsPage({ store, items }: { store: Store; items: ItemsStore }) {
  const [params, setParams] = useSearchParams();
  const [initial] = useState(() => { try { return savedTarget(localStorage.getItem(STORAGE)); } catch { return savedTarget(null); } });
  const [preset, setPreset] = useState<string | null>(null);
  const [candidate, section] = settingsTarget(params.get('settings'), params.get('section'), initial);
  const item = CATEGORIES.find((i) => i.id === candidate) ?? CATEGORIES[0]!;
  const tabs = item.tabs;
  const tab = tabs.find((t) => t.value === section)?.value ?? tabs[0]?.value ?? '';
  const current = tabs.length > 1 ? tabs.find((t) => t.value === tab) ?? null : null;
  const [search, setSearch] = useState('');
  const switchedCategory = useSwitched(item.id);
  // A section fades in when its tab changes; a new category fades in as a whole instead.
  const shown = useRef(item.id);
  const switchedTab = useSwitched(`${item.id}|${tab}`) && shown.current === item.id;
  useEffect(() => { shown.current = item.id; }, [item.id]);
  // The page and tab live in the address while Settings is open; leaving takes them out, so
  // they do not ride along on the other pages' links.
  useEffect(() => () => {
    const next = new URLSearchParams(location.search);
    if (!next.has('settings') && !next.has('section')) return;
    next.delete('settings'); next.delete('section');
    const query = next.toString();
    history.replaceState(history.state, '', `${location.pathname}${query ? `?${query}` : ''}${location.hash}`);
    window.dispatchEvent(new Event(PARAMS_EVENT));
  }, []);
  const select = (category: Category, section?: string, space?: string | null) => {
    const next = new URLSearchParams(params);
    next.set('settings', category);
    const destination = section ?? CATEGORIES.find((c) => c.id === category)!.tabs[0]?.value;
    if (destination) next.set('section', destination); else next.delete('section');
    if (!space) next.delete('space'); else next.set('space', space);
    setParams(next); localStorage.setItem(STORAGE, category);
  };
  const matches = CATEGORIES.filter((c) => `${c.label} ${c.detail} ${c.keywords}`.toLowerCase().includes(search.trim().toLowerCase()));
  const content = settingsContent({ store, items, category: item.id, tab, preset, setPreset, select: (c, t) => select(c as Category, t) });
  const body = <div key={`${item.id}|${tab}|${store.current.session?.token ?? ''}`} className="btd-section space-y-6" data-enter={switchedTab || undefined}>{content}</div>;
  return <div className="btd-settings-page">
    <div className="btd-settings-workspace">
      <PageHeader title="Settings" className="btd-settings-toolbar" context={current
        ? <>{item.label}<span aria-hidden className="btd-crumb-slash">/</span>{current.label}</> : item.label}>
        <SearchField label="Find a setting" value={search} onChange={setSearch} />
      </PageHeader>
      <div className="btd-settings-layout">
        <nav aria-label="Settings" className="btd-settings-nav">
          <label className="btd-settings-mobile-select">Category
            <Select aria-label="Settings category" value={item.id} onChange={(e) => select(e.target.value as Category)}>
              {CATEGORIES.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
            </Select>
          </label>
          <div className="btd-settings-destinations">
            {/* Categories only; a category's sections are tabs above its content, on every width. */}
            {matches.map((c) => <button key={c.id} type="button" aria-label={c.label} aria-current={item.id === c.id ? 'page' : undefined}
              onClick={() => { select(c.id); setSearch(''); }}>
              <c.Glyph className="btd-settings-destination-icon" aria-hidden /><span>{c.label}</span>
            </button>)}
            {!matches.length && <p className="btd-settings-no-results">No settings found. Try “tokens”, “calendar” or “shortcuts”.</p>}
          </div>
        </nav>
        <div className="btd-settings-content btd-section" key={item.id} data-enter={switchedCategory || undefined}>
          <div className="btd-settings-content-inner">

            {search && <div className="btd-settings-search-results" role="region" aria-label="Matching settings">
              <p>{matches.length ? 'Matching settings' : 'No matching settings'}</p>
              {matches.map((c) => <Button key={c.id} onClick={() => { select(c.id); setSearch(''); }}>{c.label}</Button>)}
            </div>}
            {tabs.length > 1 ? <Tabs className="btd-settings-tabs" label={`${item.label} sections`} value={tab} options={tabs} onChange={(next) => select(item.id, next)}>{body}</Tabs> : body}
          </div>
        </div>
      </div>
    </div>
  </div>;
}

/** One category's section, shared by this page and the new shell's Settings (card 44), so the two never drift apart. */
export function settingsContent({ store, items, category, tab, preset, setPreset, select }: { store: Store; items: ItemsStore; category: string; tab: string
  preset: string | null; setPreset: (preset: string | null) => void; select: (category: string, section?: string) => void }) {
  return category === 'general' ? (tab === 'shortcuts' ? <ShortcutSettings /> : tab === 'downloads' ? <DownloadSettings /> : tab === 'notifications' ? <NotificationSettings store={store} /> : <Account store={store} items={items} />)
    : category === 'projects' ? (tab === 'recorder' ? <RecorderSettingsPage store={store} /> : <ProjectsSettings store={store} items={items} view={tab === 'rules' ? 'rules' : 'projects'} />)
    : category === 'calendar' ? (tab === 'booking' ? <BookingLinks store={store} /> : tab === 'timezone' ? <TimeZoneSetting store={store} /> : <CalendarSettings store={store} />)
    : category === 'connections' ? (tab === 'docs' ? <ApiDocs store={store} onSecurity={() => select('connections', 'tokens')} />
      : tab === 'tokens' ? <Tokens store={store} preset={preset} onPresetUsed={() => setPreset(null)} />
      : tab === 'agents' ? <AgentsMcp store={store} onCreate={() => { setPreset('agent-read'); select('connections', 'tokens'); }} />
      : <Connections store={store} open={(c, section) => select(c, section)} />)
    : category === 'data' ? (tab === 'export' ? <ExportSettings store={store} /> : <DataOverview store={store} />)
    : <About store={store} />;
}

function Account({ store, items }: { store: Store; items: ItemsStore }) {
  const session = useSyncExternalStore(store.subscribe.bind(store), () => store.current).session;
  return (<>
    <Group title="Account">
      <Row label="Signed in as"><span className="text-body-sm-regular text-secondary">{session?.name ?? 'The owner'}</span></Row>
      <Row label="Server"><span className="font-mono text-caption-sm-regular text-secondary">{session?.endpoint ?? 'Not set'}</span></Row>
      <Row label="Session" help={`Browser sessions last ${SESSION_DAYS} days. Apps use access tokens instead.`}>
        <span className="text-body-sm-regular text-secondary">{session ? `${daysLeft(session)} days left` : `Ends after ${SESSION_DAYS} days`}</span></Row>
    </Group>
    <Group title="Session">
      <Row label="Refresh work items" help="Reload the work items from the server now."><Button onClick={() => void items.refresh()}>Refresh</Button></Row>
      <Row label="Sign out" help="Ends this browser session. Apps stay signed in with their own tokens."><Button onClick={() => void store.signOut()}>Sign out</Button></Row>
    </Group>
  </>);
}

export const formatBuild = (info: BuildInfo) => `v${info.version} · build ${info.buildNumber} · ${info.revision?.slice(0, 8) ?? info.buildId}${info.dirty ? ' (modified)' : ''}`;
export const updateLabel = (status: ReturnType<typeof updates.snapshot>['status']) => ({ checking: 'Checking for updates', current: 'Up to date. Checks every minute and when this tab opens.',
  available: 'Update ready. Refreshing when idle with no draft.', offline: 'Update check unavailable. Retrying automatically.',
  retry: 'Update ready. Reload this tab when you are ready.' })[status];

function About({ store }: { store: Store }) {
  const update = useSyncExternalStore(updates.subscribe, updates.snapshot);
  const health = useSyncExternalStore(store.subscribe.bind(store), () => store.current).health;
  const tone = { ok: 'text-success-primary', warn: 'text-icon-warning-primary', bad: 'text-danger-primary', unknown: 'text-tertiary' } as const;
  return (<>
    <Group title="Version">
      <Row label="Web build"><span className="font-mono text-caption-sm-regular text-secondary">{formatBuild(WEB_BUILD)}</span></Row>
      <Row label="Server build"><span className="font-mono text-caption-sm-regular text-secondary">{update.server ? formatBuild(update.server) : 'Checking'}</span></Row>
      <Row label="Updates"><span className="text-body-sm-regular text-secondary">{updateLabel(update.status)}</span></Row>
    </Group>
    <Group title="Health" action={<Button tone="quiet" onClick={() => void store.refreshHealth()}>Check now</Button>}>
      {health?.parts.length ? health.parts.map((part) => (
        <Row key={part.id} label={part.name} help={part.detail || undefined}>
          <span className={`inline-flex items-center gap-1.5 text-caption-sm-medium ${tone[part.status]}`}><PieGauge value={part.status === 'ok' ? 100 : part.status === 'warn' ? 50 : 0} label={`${part.name}: ${part.status}`} />{part.status}{part.value ? ` · ${part.value}` : ''}</span>
        </Row>
      )) : <Row label="No health reading yet" />}
    </Group>
  </>);
}
