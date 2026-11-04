/**
 * Settings: a category rail beside one page of grouped rows.
 *
 * You: Account, Security & API (access tokens) and API docs. Server: AI day
 * reports, Calendar (the Google client and connection) and Morning brief,
 * which used to live in config/server.env. About: versions and health.
 *
 * The session is kept in the browser for thirty days, so Account says when
 * it runs out and offers a way to end it early.
 */
import { el, mount } from '../dom';
import { tokensPanel, aiPanel } from './security';
import { apiDocsView } from './apidocs';
import { briefPage, calendarPage, settingGroup, settingRow } from './serversettings';
import { projectsPage } from './projects';
import type { Store } from '../store';
import { daysLeft, SESSION_DAYS } from '../session';
import { WEB_BUILD, type UpdateState } from '../updates';

let updates: UpdateState = { server: null, status: 'checking' };
export function setUpdateState(state: UpdateState): void {
  updates = state;
  const server = document.getElementById('btd-server-build');
  if (server) server.textContent = state.server ? formatBuild(state.server) : 'Unavailable';
  const status = document.getElementById('btd-update-status');
  if (status) status.textContent = updateLabel();
}
const formatBuild = (info: typeof WEB_BUILD) => `v${info.version} · build ${info.buildNumber} · ${info.revision?.slice(0, 8) ?? info.buildId}${info.dirty ? ' (modified)' : ''}`;
const updateLabel = () => ({ checking: 'Checking for updates', current: 'Up to date. Checks every minute and when this tab opens.',
  available: 'Update ready. Refreshing when idle with no draft.', offline: 'Update check unavailable. Retrying automatically.',
  retry: 'Update ready. Reload this tab when you are ready.' })[updates.status];

type Category = 'account' | 'security' | 'docs' | 'projects' | 'reports' | 'calendar' | 'brief' | 'about';
const CATEGORIES: { group: string; items: { id: Category; label: string; detail: string }[] }[] = [
  { group: 'You', items: [
    { id: 'account', label: 'Account', detail: 'Who is signed in, to which server, and for how long.' },
    { id: 'security', label: 'Security & API', detail: 'Access tokens for the Mac, the iPhone and scripts. Each secret is shown once.' },
    { id: 'docs', label: 'API docs', detail: 'Every route, its scope and an example, from the server\'s OpenAPI document.' },
  ] },
  { group: 'Time', items: [
    { id: 'projects', label: 'Projects & rules', detail: 'Tags that collect time, the rules that send screen time to them, and rules suggested from what you assign by hand.' },
  ] },
  { group: 'Server', items: [
    { id: 'reports', label: 'AI day reports', detail: 'The key and monthly cap for each day\'s screen-time report.' },
    { id: 'calendar', label: 'Calendar', detail: 'Google Calendar, read only. The server holds the access so every device shows the same events.' },
    { id: 'brief', label: 'Morning brief', detail: 'Weather, news and your feeds, written each morning and shown beside the day in Calendar.' },
  ] },
  { group: 'About', items: [
    { id: 'about', label: 'Version & health', detail: 'Builds, update checks and the state of each part of the server.' },
  ] },
];
const STORAGE = 'btd.settings.category';
const remembered = (): Category => {
  try { const value = localStorage.getItem(STORAGE) as Category | null; if (value && CATEGORIES.some((g) => g.items.some((i) => i.id === value))) return value; } catch {}
  return 'account';
};
let category: Category = remembered();
// Pages that load from the server or hold form input survive the re-renders a
// task refresh causes; a new session builds them again.
const pages = new Map<string, HTMLElement>();

export function settingsView(store: Store): HTMLElement {
  const content = el('div', { class: 'btd-settings-page' });
  const rail = el('nav', { class: 'btd-settings-rail', 'aria-label': 'Settings' });
  const select = (next: Category) => {
    category = next;
    try { localStorage.setItem(STORAGE, next); } catch {}
    for (const button of rail.querySelectorAll<HTMLButtonElement>('button')) {
      const active = button.dataset.category === next;
      button.classList.toggle('is-active', active);
      if (active) button.setAttribute('aria-current', 'page'); else button.removeAttribute('aria-current');
    }
    const item = CATEGORIES.flatMap((g) => g.items).find((i) => i.id === next)!;
    mount(content, el('header', { class: 'btd-settings-heading' }, [el('h2', { text: item.label }), el('p', { text: item.detail })]), page(store, next, select));
  };
  for (const group of CATEGORIES) {
    rail.append(el('div', { class: 'btd-settings-group' }, [
      el('span', { class: 'btd-settings-group-label', text: group.group }),
      ...group.items.map((item) => el('button', { type: 'button', class: 'btd-settings-item', 'data-category': item.id, text: item.label, onclick: () => select(item.id) })),
    ]));
  }
  const root = el('div', { class: 'btd-main' }, [
    el('div', { class: 'btd-header' }, [el('h1', { text: 'Settings' })]),
    el('div', { class: 'btd-settings' }, [rail, content]),
  ]);
  select(category);
  return root;
}

function page(store: Store, which: Category, select: (next: Category) => void): HTMLElement {
  if (which === 'account') return accountPage(store);
  if (which === 'about') return aboutPage(store);
  const key = `${which}|${store.current.session?.token ?? ''}`;
  let value = pages.get(key);
  if (!value) {
    for (const old of [...pages.keys()]) if (old.startsWith(which + '|')) pages.delete(old);
    value = which === 'security' ? tokensPanel(store)
      : which === 'projects' ? projectsPage(store)
      : which === 'docs' ? apiDocsView(store, () => select('security'))
      : which === 'reports' ? aiPanel(store)
      : which === 'calendar' ? calendarPage(store)
      : briefPage(store);
    pages.set(key, value);
  }
  return value;
}

function accountPage(store: Store): HTMLElement {
  const session = store.current.session;
  return el('div', { class: 'btd-settings-stack' }, [
    settingGroup(null, [
      settingRow('Signed in as', null, el('span', { class: 'btd-setting-value', text: session?.name ?? 'The owner' })),
      settingRow('Server', null, el('span', { class: 'btd-setting-value btd-mono', text: session?.endpoint ?? 'Not set' })),
      settingRow('Session', `Browser sessions last ${SESSION_DAYS} days. Apps use access tokens instead.`,
        el('span', { class: 'btd-setting-value', text: session ? `${daysLeft(session)} days left` : `Ends after ${SESSION_DAYS} days` })),
    ]),
    settingGroup(null, [
      settingRow('Refresh tasks', 'Reload every task from the server now.', el('button', { class: 'btd-button', type: 'button', text: 'Refresh', onclick: () => store.refresh() })),
      settingRow('Sign out', 'Ends this browser session. Apps stay signed in with their own tokens.',
        el('button', { class: 'btd-button', type: 'button', text: 'Sign out', onclick: () => store.signOut() })),
    ]),
  ]);
}

function aboutPage(store: Store): HTMLElement {
  const health = store.current.health;
  const check = el('button', { class: 'btd-button', type: 'button', text: 'Check now', onclick: () => store.refreshHealth() });
  return el('div', { class: 'btd-settings-stack' }, [
    settingGroup('Version', [
      settingRow('Web build', null, el('span', { class: 'btd-setting-value btd-mono', text: formatBuild(WEB_BUILD) })),
      settingRow('Server build', null, el('span', { id: 'btd-server-build', class: 'btd-setting-value btd-mono', text: updates.server ? formatBuild(updates.server) : 'Checking' })),
      settingRow('Updates', null, el('span', { id: 'btd-update-status', class: 'btd-setting-value', text: updateLabel() })),
    ]),
    settingGroup('Health', health?.parts.length
      ? health.parts.map((part) => settingRow(part.name, part.detail || null, el('span', { class: `btd-status-pill is-${part.status}` }, [el('span', { class: 'btd-health-dot' }), part.status])))
      : [settingRow('No health reading yet', null, null)], check),
  ]);
}
