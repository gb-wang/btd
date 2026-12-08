/**
 * btd in the browser. The store holds the session, health and projects. `/` draws the new home
 * (home/Home.tsx); `/raw` and `/#menubar` draw the old React shell (ui/App.tsx), and an old App hash at `/`
 * moves to `/raw#<same>` first (home/routes.ts).
 */
import { createRoot } from 'react-dom/client';
import { Store } from './store';
import { startUpdates } from './updates';
import { App } from './ui/App';
import { Home } from './home/Home';
import { entry } from './home/routes';
import { ContextMenuHost } from './ui/menu/ContextMenu';
import { Tooltips } from './ui/Tooltips';
import { updates } from './ui/updateState';

const store = new Store();
const root = document.getElementById('app');
if (!root) throw new Error('The app root is missing.');
const where = entry(location.pathname, location.hash, location.search);
if (where.kind === 'redirect') history.replaceState(history.state, '', where.to);
// One context menu and one tooltip layer serve every page, the sign-in included.
createRoot(root).render(<>{where.kind === 'home' ? <Home store={store} /> : <App store={store} />}<ContextMenuHost /><Tooltips /></>);

// Installed on the iPhone, btd stays readable offline (public/sw.js). Builds only.
if (process.env.NODE_ENV === 'production' && 'serviceWorker' in navigator) {
  void navigator.serviceWorker.register('/sw.js').catch(() => {});
  let signedIn = !!store.current.session;
  store.subscribe((state) => {
    if (signedIn && !state.session) navigator.serviceWorker.controller?.postMessage('signed-out');
    signedIn = !!state.session;
  });
}

startUpdates({ busy: () => store.busy, changed: (state) => updates.set(state) });
