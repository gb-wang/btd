/**
 * btd in the browser: a management dashboard.
 *
 * Above the tasks sits the health board: one line per part of the system,
 * each with its state and a number. Below it is the work itself, captured
 * in one line of the same grammar every other client speaks.
 *
 * The client is thin on purpose (D3). It fetches, it writes, it shows. The
 * full local copy and the offline queue live in the native apps.
 */
import { el, mount } from './dom';
import { Store, parseRoute } from './store';
import { dashboardView } from './views/dashboard';
import { loginView } from './views/login';
import { screenTimeView } from './views/screentime';
import { settingsView } from './views/settings';
import { tagChips, tasksView, todayLabel } from './views/tasks';
import { countTasks } from './tasks';
import { startUpdates } from './updates';
import { setUpdateState } from './views/settings';

const store = new Store();
const app = document.getElementById('app');
if (!app) throw new Error('The app root is missing.');
const root = app;

function sidebar(now: Date): HTMLElement {
  const state = store.current;
  const counts = countTasks(state.tasks, now);

  const nav = el('nav', { class: 'btd-nav' });
  const items: { route: typeof state.route; label: string; glyph: string; count: number | null }[] = [
    { route: 'dashboard', label: 'Dashboard', glyph: '◉', count: null },
    { route: 'tasks', label: 'Tasks', glyph: '☰', count: counts.open },
    { route: 'screentime', label: 'Screen time', glyph: '◐', count: null },
    { route: 'settings', label: 'Settings', glyph: '⚙', count: null },
  ];
  for (const item of items) {
    nav.append(el('button', {
      class: `btd-nav-item${state.route === item.route ? ' is-active' : ''}`,
      type: 'button',
      onclick: () => {
        store.navigate(item.route);
      },
    }, [
      el('span', { class: 'btd-nav-glyph', 'aria-hidden': 'true', text: item.glyph }),
      el('span', { text: item.label }),
      item.count !== null ? el('span', { class: 'btd-nav-count', text: String(item.count) }) : null,
    ]));
  }

  return el('aside', { class: 'btd-sidebar' }, [
    el('div', { class: 'btd-nav-card btd-glass' }, [
      el('h1', { class: 'btd-wordmark', text: 'btd' }),
      el('p', { class: 'btd-date', text: todayLabel(now) }),
      nav,
    ]),
    el('div', { class: 'btd-glass', style: 'padding:12px;border-radius:20px' }, [tagChips(store)]),
  ]);
}

function toastNode(): HTMLElement | null {
  const toast = store.current.toast;
  if (!toast) return null;
  return el('div', { class: 'btd-toast' }, [el('span', { text: toast.message })]);
}

function render(): void {
  const focused = document.activeElement;
  const now = new Date();
  const state = store.current;

  if (!state.session) {
    document.querySelectorAll('.btd-toast:not(#btd-update)').forEach((node) => node.remove());
    mount(root, loginView(store));
    if (focused instanceof HTMLElement && focused.isConnected) focused.focus();
    return;
  }

  const { route, taskMode: mode } = state;
  const main = route === 'dashboard'
    ? dashboardView(store, now)
    : route === 'tasks'
      ? tasksView(store, now, mode)
      : route === 'screentime'
        ? screenTimeView(store, now)
        : settingsView(store);

  const shell = el('div', { class: 'btd-shell' }, [sidebar(now), main]);
  mount(root, shell);
  if (focused instanceof HTMLElement && focused.isConnected) focused.focus();
  const toast = toastNode();
  document.querySelectorAll('.btd-toast:not(#btd-update)').forEach((node) => node.remove());
  if (toast) document.body.append(toast);
}

// Store is the route owner. The address bar is its browser adapter.
const initial = parseRoute(window.location.hash);
store.navigate(initial.route, initial.taskMode);
store.subscribe((state) => {
  const hash = `#${state.route}${state.route === 'tasks' ? `/${state.taskMode}` : ''}`;
  if (window.location.hash !== hash) window.location.hash = hash;
  render();
});
window.addEventListener('hashchange', () => {
  const { route, taskMode } = parseRoute(window.location.hash);
  store.navigate(route, taskMode);
});

render();
if (store.current.session) {
  void store.refresh();
  void store.refreshHealth();
}

startUpdates({ busy: () => store.busy, changed: (state) => {
  setUpdateState(state);
  let banner = document.getElementById('btd-update');
  if (state.status !== 'available' && state.status !== 'retry') { banner?.remove(); return; }
  if (!banner) {
    banner = el('div', { id: 'btd-update', class: 'btd-toast', role: 'status', 'aria-live': 'polite' });
    document.body.append(banner);
  }
  banner.textContent = state.status === 'retry'
    ? 'Update ready. Reload this tab when you are ready.'
    : 'Update ready. Finish or clear your draft; this page will refresh when idle.';
} });
