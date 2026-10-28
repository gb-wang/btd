/**
 * Settings: the server, the session and the account.
 *
 * The session is kept in the browser for thirty days, so this panel says
 * when it runs out and offers a way to end it early.
 */
import { el, panel } from '../dom';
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

export function settingsView(store: Store): HTMLElement {
  const root = el('div', { class: 'btd-main' });
  const state = store.current;
  const session = state.session;

  root.append(el('div', { class: 'btd-header btd-glass' }, [
    el('h1', { text: 'Settings' }),
  ]));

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
    healthBody.append(el('div', { class: 'btd-muted', text: 'No health reading yet.' }));
  }

  return root;
}

function row(label: string, value: string): HTMLElement {
  return el('tr', {}, [
    el('td', { class: 'is-strong', text: label }),
    el('td', { text: value }),
  ]);
}
