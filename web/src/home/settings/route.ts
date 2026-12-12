/**
 * Where the new shell's Settings opens. `/#settings/<area>/<page>`; a bare `#settings` with an old
 * `?settings=&section=` query (saved links, mail's Connect Gmail) maps through the old page's own rules.
 *
 * Five areas, seventeen pages (there were eight and twenty six). Every old address still lands: MOVED names its new
 * page and, when two pages became one, the group to bring into view.
 */
import { settingsTarget } from './SettingsPage';

export type Tab = { value: string; label: string };
/** `also`: pages with an address but no word in the tab row. */
export type Area = { id: string; label: string; tabs: Tab[]; also?: string[] };

export const SETTINGS: Area[] = [
  { id: 'mail', label: 'Mail', tabs: [{ value: 'mail', label: 'Inbox' }, { value: 'writing', label: 'Writing' }, { value: 'folders', label: 'Folders' }, { value: 'account', label: 'Account' }] },
  { id: 'calendar', label: 'Calendar', tabs: [{ value: 'view', label: 'View' }, { value: 'google', label: 'Google' }, { value: 'booking', label: 'Booking links' }] },
  { id: 'projects', label: 'Projects & time', tabs: [{ value: 'projects', label: 'Projects' }, { value: 'tasks', label: 'Tasks' }, { value: 'rules', label: 'Time rules' }, { value: 'recorder', label: 'Recording' }] },
  { id: 'connections', label: 'Connections', tabs: [{ value: 'overview', label: 'Overview' }, { value: 'tokens', label: 'Apps & agents' }, { value: 'data', label: 'Data' }], also: ['docs'] },
  { id: 'general', label: 'General', tabs: [{ value: 'account', label: 'Account' }, { value: 'device', label: 'This device' }, { value: 'shortcuts', label: 'Shortcuts' }] },
];

/** Old address to [area, page, group to show]. `area/*` covers the rest of an area that is gone. */
const MOVED: Record<string, [string, string, string?]> = {
  'calendar/': ['calendar', 'google'],
  'mail/gmail': ['mail', 'account'], 'mail/signature': ['mail', 'writing'], 'mail/inbox': ['mail', 'mail'],
  'mail/reading': ['mail', 'mail', 'Reading'], 'mail/blocked': ['mail', 'account', 'Blocked senders'], 'mail/keyboard': ['general', 'shortcuts'],
  'views/tasks': ['projects', 'tasks'], 'views/timer': ['projects', 'tasks', 'Timer'], 'views/screen': ['projects', 'recorder', 'Screen time'], 'views/*': ['calendar', 'view'],
  'calendar/timezone': ['calendar', 'view', 'Days'],
  'connections/agents': ['connections', 'tokens', 'Connect an agent'],
  'general/notifications': ['general', 'device'], 'general/downloads': ['general', 'device', 'Downloads'],
  'data/export': ['connections', 'data', 'Export data'], 'data/*': ['connections', 'data'],
  'about/*': ['general', 'account', 'Version'],
};

/** Every setting by name, for the search: [words on the row or its group, area, page, other words people use for it]. */
export const INDEX: [string, string, string, string?][] = [
  ['Gatekeeper', 'mail', 'mail', 'new senders screen block'], ['Waiting on a reply', 'mail', 'mail', 'follow up days'], ['Group by sender', 'mail', 'mail', 'threads'],
  ['After archiving', 'mail', 'mail', 'next conversation'], ['Mailbox history', 'mail', 'mail', 'older mail import backfill'],
  ['Designed mail colors', 'mail', 'mail', 'dark html reading'], ['Images', 'mail', 'mail', 'remote pictures reading'],
  ['Signature', 'mail', 'writing', 'sign off'], ['Reply bar', 'mail', 'writing', 'reply all'], ['Undo send', 'mail', 'writing', 'outbox hold seconds'],
  ['Folders', 'mail', 'folders', 'labels'], ['Gmail', 'mail', 'account', 'sync address last sync'], ['Blocked senders', 'mail', 'account', 'unblock'],
  ['Opens in', 'calendar', 'view', 'month week day'], ['Show Google Tasks', 'calendar', 'view'], ['Project for Calendar tasks', 'calendar', 'view'],
  ['Calendar sets', 'calendar', 'view', 'visible calendars'], ['Extra time zones', 'calendar', 'view', 'world clock'], ['Time zone', 'calendar', 'view', 'timezone today days'],
  ['Sunrise and sunset', 'calendar', 'view', 'place location'], ['Connection', 'calendar', 'google', 'google calendar oauth client connect disconnect secret'],
  ['Reminders', 'calendar', 'google', 'notify before events'], ['Calendars', 'calendar', 'google', 'colour show hide new'], ['Import and export', 'calendar', 'google', 'ics file'],
  ['Booking links', 'calendar', 'booking', 'availability schedule share calendly meet'],
  ['Projects', 'projects', 'projects', 'rename color archive identifier add'], ['Quick add goes to', 'projects', 'tasks', 'default project'],
  ['Saved filters', 'projects', 'tasks', 'group tasks by completed subtasks'], ['Timer', 'projects', 'tasks', 'timer project'],
  ['Attribution rules', 'projects', 'rules', 'time attribution site app title repo'], ['Recording', 'projects', 'recorder', 'recording app record screen time idle mac'],
  ['What is recorded', 'projects', 'recorder', 'window titles websites'], ['Never record', 'projects', 'recorder', 'exclude private apps'],
  ['Screen time', 'projects', 'recorder', 'period color by activities'],
  ['Connected services', 'connections', 'overview', 'status google gmail mac'], ['Access tokens', 'connections', 'tokens', 'api key scopes revoke expiry'],
  ['Connect an agent', 'connections', 'tokens', 'agents & mcp claude'], ['Browser sessions', 'connections', 'tokens', 'sign out others security'],
  ['API reference', 'connections', 'docs', 'endpoints docs'], ['What btd holds', 'connections', 'data', 'overview database size counts storage'],
  ['Export data', 'connections', 'data', 'backup zip download'],
  ['Account', 'general', 'account', 'signed in server'], ['Sign out', 'general', 'account', 'session log out'], ['Version', 'general', 'account', 'about build updates'],
  ['Health', 'general', 'account', 'status server'], ['Notifications', 'general', 'device', 'alerts this device'],
  ['Notify before a work item is due', 'general', 'device', 'due reminders'], ['Downloads', 'general', 'device', 'folder save files'],
  ['Keyboard shortcuts', 'general', 'shortcuts', 'keys change'], ['Single key shortcuts', 'general', 'shortcuts', 'j k e z'],
];

const areaOf = (id: string) => SETTINGS.find((a) => a.id === id)!;
/** "Mail · Inbox": where a page sits. */
export const placeOf = (area: string, page: string) => [areaOf(area).label, areaOf(area).tabs.find((t) => t.value === page)?.label].filter(Boolean).join(' · ');

/** Settings whose name starts with the words, then names with the words inside, then what else people call them. */
export function findSettings(text: string) {
  const q = text.trim().toLowerCase(); if (!q) return [];
  const rank = ([label, area, page, more = '']: (typeof INDEX)[number]) => {
    const name = label.toLowerCase();
    return name.startsWith(q) ? 0 : name.includes(q) ? 1 : more.includes(q) ? 2 : placeOf(area, page).toLowerCase().includes(q) ? 3 : 9;
  };
  return INDEX.map((row) => ({ row, r: rank(row) })).filter((x) => x.r < 9).sort((a, b) => a.r - b.r).map(({ row: [label, area, page] }) => ({ label, area, page }));
}

/** Card 51: only `#settings` and `#settings/...` are Settings addresses; `#mail` and the rest belong to other slots. */
export const isSettingsHash = (hash: string) => /^#\/?settings(\/|$)/.test(hash);
/** `#settings` alone, with no old query: on a phone this is the list of areas. */
export const isSettingsIndex = (hash: string, search = '') => /^#\/?settings\/?$/.test(hash) && !new URLSearchParams(search).get('settings');

/** [area, page] and, for an old address whose page joined another one, the group to bring into view. A bare `#settings` is Mail. */
export function settingsAddress(hash: string, search = ''): [string, string, string?] {
  const [, cat, sec] = hash.replace(/^#\/?/, '').split('/');
  const query = new URLSearchParams(search);
  const [c, s] = cat ? [cat, sec ?? ''] : settingsTarget(query.get('settings'), query.get('section'), ['mail', '']);
  const moved = MOVED[`${c}/${s ?? ''}`] ?? MOVED[`${c}/*`];
  if (moved) return moved;
  const area = SETTINGS.find((x) => x.id === c) ?? SETTINGS[0]!;
  return [area.id, area.tabs.find((t) => t.value === s)?.value ?? area.also?.find((p) => p === s) ?? area.tabs[0]!.value];
}

export const settingsHash = (category: string, tab: string) => `#settings/${category}${tab ? `/${tab}` : ''}`;
