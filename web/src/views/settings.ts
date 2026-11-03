/**
 * Settings: General (the server, the session and the account), Security & API
 * (access tokens and the AI key) and API Docs.
 *
 * The session is kept in the browser for thirty days, so General says when
 * it runs out and offers a way to end it early.
 */
import { el, mount, panel } from '../dom';
import { securityView } from './security';
import { apiDocsView } from './apidocs';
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

type Tab = 'general' | 'security' | 'docs';
const TABS: { id: Tab; label: string }[] = [{ id: 'general', label: 'General' }, { id: 'security', label: 'Security & API' }, { id: 'docs', label: 'API Docs' }];
let tab: Tab = 'general';
// Security and API Docs load from the server and hold form input, so they
// survive the re-renders a task refresh causes; a new session builds them again.
const pages = new Map<string, HTMLElement>();

export function settingsView(store: Store): HTMLElement {
  const root = el('div', { class: 'btd-main' });
  const content = el('div', { class: 'btd-settings-stack' });
  const select = (next: Tab) => {
    tab = next;
    for (const button of tabs.querySelectorAll<HTMLButtonElement>('button')) button.classList.toggle('is-active', button.dataset.tab === next);
    mount(content, next === 'general' ? generalView(store) : cached(store, next));
  };
  const tabs = el('div', { class: 'btd-segmented', role: 'tablist' }, TABS.map((t) => el('button', {
    type: 'button', role: 'tab', 'data-tab': t.id, class: t.id === tab ? 'is-active' : null, text: t.label, onclick: () => select(t.id),
  })));
  root.append(el('div', { class: 'btd-header' }, [el('h1', { text: 'Settings' }), el('div', { class: 'btd-header-spacer' }), tabs]), content);
  select(tab);
  return root;
}

function cached(store: Store, which: 'security' | 'docs'): HTMLElement {
  const key = `${which}|${store.current.session?.token ?? ''}`;
  let page = pages.get(key);
  if (!page) {
    for (const old of [...pages.keys()]) if (old.startsWith(which + '|')) pages.delete(old);
    page = which === 'security' ? securityView(store) : apiDocsView(store, () => {
      const button = document.querySelector<HTMLButtonElement>('[data-tab="security"]');
      button?.click();
    });
    pages.set(key, page);
  }
  return page;
}

function generalView(store: Store): HTMLElement {
  const root = el('div', { class: 'btd-settings-stack' });
  const state = store.current;
  const session = state.session;

  const accountBody = el('div', { class: 'btd-panel-body has-padding' }, [
    el('table', { class: 'btd-table' }, [
      el('tbody', {}, [
        row('Signed in as', session?.name ?? 'The owner'),
        row('Server', session?.endpoint ?? 'Not set'),
        row('Session', session ? `${daysLeft(session)} days left` : `Ends after ${SESSION_DAYS} days`),
        row('Protocol', 'btd v1'),
      ]),
    ]),
    el('div', { class: 'btd-row', style: 'margin-top:16px' }, [
      el('button', {
        class: 'btd-button',
        type: 'button',
        text: 'Sign out',
        onclick: () => store.signOut(),
      }),
      el('button', {
        class: 'btd-button',
        type: 'button',
        text: 'Refresh tasks',
        onclick: () => store.refresh(),
      }),
    ]),
  ]);
  const { root: accountPanel } = panel('Account');
  accountPanel.append(accountBody);
  root.append(accountPanel);

  const { root: versionPanel } = panel('Version');
  versionPanel.append(el('div', { class: 'btd-panel-body has-padding' }, [
    el('table', { class: 'btd-table' }, [el('tbody', {}, [
      row('Web build', formatBuild(WEB_BUILD)),
      el('tr', {}, [el('td', { class: 'is-strong', text: 'Server build' }), el('td', { id: 'btd-server-build', text: updates.server ? formatBuild(updates.server) : 'Checking' })]),
    ])]),
    el('p', { id: 'btd-update-status', class: 'btd-muted', text: updateLabel() }),
  ]));
  root.append(versionPanel);

  const healthBody = el('div', { class: 'btd-panel-body has-padding' });
  const { root: healthPanelRoot } = panel('Health', {
    action: el('button', {
      class: 'btd-button is-quiet',
      type: 'button',
      text: 'Check now',
      onclick: () => store.refreshHealth(),
    }),
  });
  healthPanelRoot.append(healthBody);
  root.append(healthPanelRoot);

  if (state.health?.parts.length) {
    healthBody.append(el('table', { class: 'btd-table' }, [
      el('thead', {}, [el('tr', {}, [
        el('th', { text: 'Part' }),
        el('th', { text: 'State' }),
        el('th', { text: 'Detail' }),
      ])]),
      el('tbody', {}, state.health.parts.map((part) => el('tr', {}, [
        el('td', { class: 'is-strong', text: part.name }),
        el('td', { text: part.status }),
        el('td', { text: part.detail }),
      ]))),
    ]));
  } else {
    healthBody.append(el('div', { class: 'btd-muted', text: 'No health reading yet' }));
  }

  return root;
}

function row(label: string, value: string): HTMLElement {
  return el('tr', {}, [
    el('td', { class: 'is-strong', text: label }),
    el('td', { text: value }),
  ]);
}
