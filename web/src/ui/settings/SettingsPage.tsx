/** Settings grouped by intent; categories and sibling tabs survive refresh in the URL. */
import { useEffect, useRef, useState, useSyncExternalStore, type ComponentType } from 'react';
import { AgentOutline, BriefsOutline, CalendarOutline, InfoOutline, KeyOutline, TimeTrackingOutline, UserCircleOutline } from '@makeplane/propel/icons';
import { AgentsSettingsPage } from './Agents';
import type { Store } from '../../store';
import { daysLeft, SESSION_DAYS } from '../../session';
import { WEB_BUILD, type BuildInfo } from '../../updates';
import { updates } from '../updateState';
import type { ItemsStore } from '../items/store';
import { Button, Group, Row } from './parts';
import { RecorderSettingsPage } from './Recorder';
import { Tokens } from './Tokens';
import { ShortcutSettings } from './Shortcuts';
import { DownloadSettings } from './Downloads';
import { ExportSettings } from './Export';
import { NotificationSettings } from './Notifications';
import { PARAMS_EVENT, PieGauge, Tabs, useSearchParams } from '../geist';
import { PageHeader } from '../PageHeader';
import { SearchField, Select, useSwitched } from '../primitives';
import { ApiDocs } from './ApiDocs';
import { ProjectsSettings } from './Projects';
import { BookingLinks } from './BookingLinks';
import { BriefSettings, CalendarSettings, DayReports } from './Server';
import { RakazoSettingsFrame, rakazoTab, useRakazoReady, useRakazoSections } from './RakazoSettings';

type Category = 'general' | 'projects' | 'calendar' | 'reports' | 'agents' | 'access' | 'about';
const CATEGORIES: { id: Category; Glyph: ComponentType<{ className?: string; 'aria-hidden'?: boolean }>; label: string; detail: string; keywords: string; tabs: { value: string; label: string }[] }[] = [
  { id: 'general', Glyph: UserCircleOutline, label: 'General', detail: 'Your account, browser session, notifications, downloads and keyboard preferences.', keywords: 'account sign out session notifications reminders due date work items rakazo messages alerts downloads folder save files shortcuts keyboard capture search export backup zip data download', tabs: [{ value: 'account', label: 'Account' }, { value: 'notifications', label: 'Notifications' }, { value: 'downloads', label: 'Downloads' }, { value: 'export', label: 'Export data' }, { value: 'shortcuts', label: 'Keyboard shortcuts' }] },
  { id: 'projects', Glyph: TimeTrackingOutline, label: 'Projects & time', detail: 'Organize work into projects and choose where recorded time belongs.', keywords: 'projects color rename archive rules attribution screen time mac recorder recording window titles websites accessibility', tabs: [{ value: 'projects', label: 'Projects' }, { value: 'rules', label: 'Time attribution' }, { value: 'recorder', label: 'Mac recorder' }] },
  { id: 'calendar', Glyph: CalendarOutline, label: 'Calendar', detail: 'Connect Google Calendar, choose which calendars appear in your day, and share booking links.', keywords: 'google oauth connection client secret events sync calendars booking links availability schedule calendly share', tabs: [{ value: 'google', label: 'Google Calendar' }, { value: 'booking', label: 'Booking links' }] },
  { id: 'reports', Glyph: BriefsOutline, label: 'Reports & brief', detail: 'Redar writes the day report and the Daily Brief; open them, ask redar to write both now and give redar access.', keywords: 'redar rakazo token generate webhook open daily reports day report weather morning brief daily brief pages', tabs: [{ value: 'reports', label: 'Day reports' }, { value: 'brief', label: 'Daily Brief' }] },
  { id: 'agents', Glyph: AgentOutline, label: 'Agents', detail: 'Rakazo\'s own settings, and the instance btd shows.', keywords: 'rakazo agents bots chat instance build skin models approvals vault memory voice usage organization', tabs: [] },
  { id: 'access', Glyph: KeyOutline, label: 'Access & API', detail: 'Manage access for your devices and scripts, and explore the API.', keywords: 'security tokens scopes devices mac iphone api docs endpoints', tabs: [{ value: 'tokens', label: 'Access tokens' }, { value: 'docs', label: 'API reference' }] },
  { id: 'about', Glyph: InfoOutline, label: 'About', detail: 'Check the app version, updates and service health.', keywords: 'version builds health updates server status', tabs: [] },
];
const STORAGE = 'btd.settings.category';
const LEGACY: Record<string, [Category, string]> = { account: ['general', 'account'], shortcuts: ['general', 'shortcuts'], security: ['access', 'tokens'], docs: ['access', 'docs'], projects: ['projects', 'projects'], reports: ['reports', 'reports'], calendar: ['calendar', 'google'], brief: ['reports', 'brief'], about: ['about', ''] };

export function SettingsPage({ store, items }: { store: Store; items: ItemsStore }) {
  const [params, setParams] = useSearchParams();
  const [initial] = useState(() => {
    try { const saved = localStorage.getItem(STORAGE) ?? 'account'; return LEGACY[saved] ?? [saved as Category, '']; } catch { return ['general', 'account'] as const; }
  });
  const candidate = params.get('settings') ?? initial[0];
  const item = CATEGORIES.find((i) => i.id === candidate) ?? CATEGORIES[0]!;
  const section = params.get('section') ?? initial[1];
  // Agents' tabs are rakazo's settings sections, as its live nav reports them, then the instance.
  const rakazo = useRakazoReady(store);
  const rakazoSections = useRakazoSections();
  const tabs = item.id === 'agents'
    ? [...(rakazo ? rakazoSections.map((s) => ({ value: s.id, label: s.label })) : []), { value: 'instance', label: 'Instance' }]
    : item.tabs;
  const tab = tabs.find((t) => t.value === rakazoTab(section))?.value ?? tabs[0]?.value ?? '';
  const framed = item.id === 'agents' && tab !== 'instance' && rakazo;
  const current = tabs.length > 1 ? tabs.find((t) => t.value === tab) ?? null : null;
  const asking = item.id === 'agents' && rakazo === undefined;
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
  const content = item.id === 'general' ? (tab === 'shortcuts' ? <ShortcutSettings /> : tab === 'downloads' ? <DownloadSettings /> : tab === 'export' ? <ExportSettings store={store} /> : tab === 'notifications' ? <NotificationSettings store={store} /> : <Account store={store} items={items} />)
    : item.id === 'projects' ? (tab === 'recorder' ? <RecorderSettingsPage store={store} /> : <ProjectsSettings store={store} items={items} view={tab === 'rules' ? 'rules' : 'projects'} />)
    : item.id === 'calendar' ? (tab === 'booking' ? <BookingLinks store={store} /> : <CalendarSettings store={store} />)
    : item.id === 'reports' ? (tab === 'brief' ? <BriefSettings store={store} /> : <DayReports store={store} />)
    : item.id === 'agents' ? (framed ? <RakazoSettingsFrame front={framed.url!} section={section === 'space' ? 'space' : tab} space={params.get('space')}
        onSection={(next, space) => { if (next !== section || (space ?? null) !== params.get('space')) select('agents', next, space); }} /> : <AgentsSettingsPage store={store} />)
    : item.id === 'access' ? (tab === 'docs' ? <ApiDocs store={store} onSecurity={() => select('access', 'tokens')} /> : <Tokens store={store} />)
    : <About store={store} />;
  // One frame for every rakazo section, kept across sections, so a section opens without a reload.
  const body = asking ? null : framed ? content
    : <div key={`${item.id}|${tab}|${store.current.session?.token ?? ''}`} className="btd-section space-y-6" data-enter={switchedTab || undefined}>{content}</div>;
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
          <div className="btd-settings-content-inner" data-frame={framed ? '' : undefined}>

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
