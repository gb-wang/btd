/** What each Settings page shows. Areas and pages are named in route.ts and survive refresh in the URL. */
import { useSyncExternalStore } from 'react';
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
import { ApiDocs } from './ApiDocs';
import { ProjectsSettings } from './Projects';
import { BookingLinks } from './BookingLinks';
import { CalendarSettings, TimeZoneSetting } from './Server';
import { Views } from './Views';
import { MailSettings } from './MailSettings';

/** The area names Settings has had, so a saved address still resolves; route.ts sends each to its place today. */
const NAMES = ['connections', 'general', 'projects', 'calendar', 'data', 'about', 'mail', 'views'];
const LEGACY: Record<string, [string, string]> = { account: ['general', 'account'], shortcuts: ['general', 'shortcuts'], security: ['connections', 'tokens'], access: ['connections', 'tokens'], docs: ['connections', 'docs'], projects: ['projects', 'projects'], calendar: ['calendar', 'google'], brief: ['calendar', 'timezone'], reports: ['calendar', 'timezone'], about: ['about', ''] };

/** The category and section an address opens; an old name in `?settings=` (access, brief, reports) maps like a saved one. */
export function settingsTarget(settings: string | null, section: string | null, initial: readonly [string, string]): [string, string] {
  if (settings === 'access' && (section === 'tokens' || section === 'docs')) return ['connections', section];
  if (settings === 'general' && section === 'export') return ['data', 'export'];
  const old = settings && !NAMES.includes(settings) ? LEGACY[settings] : undefined;
  if (old) return [old[0], old[1]];
  return [settings ?? initial[0], section ?? initial[1]];
}

/** Where Settings opens from the saved category; nothing saved, or an unknown one, opens Connections. */
export function savedTarget(saved: string | null): [string, string] {
  if (saved && NAMES.includes(saved)) return [saved, ''];
  return saved && LEGACY[saved] ? [...LEGACY[saved]] : ['connections', ''];
}

/** One page of Settings. Pages that used to be two or three short ones simply follow each other. */
export function settingsContent({ store, items, category, tab, preset, setPreset, select }: { store: Store; items: ItemsStore; category: string; tab: string
  preset: string | null; setPreset: (preset: string | null) => void; select: (category: string, section?: string, group?: string) => void }) {
  switch (`${category}/${tab}`) {
    case 'mail/mail': return <><MailSettings api={store.api} tab="mail" /><MailSettings api={store.api} tab="reading" /></>;
    case 'mail/account': return <><MailSettings api={store.api} tab="account" /><MailSettings api={store.api} tab="blocked" /></>;
    case 'mail/writing': case 'mail/folders': return <MailSettings api={store.api} tab={tab} />;
    case 'calendar/view': return <><Views tab="calendar" /><TimeZoneSetting store={store} /></>;
    case 'calendar/google': return <CalendarSettings store={store} />;
    case 'calendar/booking': return <BookingLinks store={store} />;
    case 'projects/projects': return <ProjectsSettings store={store} items={items} view="projects" />;
    case 'projects/tasks': return <><Views tab="tasks" /><Views tab="timer" /></>;
    case 'projects/rules': return <ProjectsSettings store={store} items={items} view="rules" />;
    case 'projects/recorder': return <><RecorderSettingsPage store={store} /><Views tab="screen" /></>;
    case 'connections/overview': return <Connections store={store} open={select} />;
    case 'connections/tokens': return <><Tokens store={store} preset={preset} onPresetUsed={() => setPreset(null)} />
      <AgentsMcp store={store} onCreate={() => { setPreset('agent-read'); select('connections', 'tokens', 'Create access token'); }} /></>;
    case 'connections/docs': return <ApiDocs store={store} onSecurity={() => select('connections', 'tokens')} />;
    case 'connections/data': return <><DataOverview store={store} /><ExportSettings store={store} /></>;
    case 'general/device': return <><NotificationSettings store={store} /><DownloadSettings /></>;
    case 'general/shortcuts': return <><MailSettings api={store.api} tab="keyboard" /><ShortcutSettings /></>;
    default: return <><Account store={store} items={items} /><About store={store} /></>;
  }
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
          <span className={`inline-flex items-center gap-1.5 text-caption-sm-medium ${tone[part.status]}`}>{part.status}{part.value ? ` · ${part.value}` : ''}</span>
        </Row>
      )) : <Row label="No health reading yet" />}
    </Group>
  </>);
}
