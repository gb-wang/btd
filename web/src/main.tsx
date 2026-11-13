/**
 * btd in the browser. The store holds the session, health and projects; the React shell
 * (ui/App.tsx) draws everything.
 */
import { createRoot } from 'react-dom/client';
import { Store } from './store';
import { startUpdates } from './updates';
import { App } from './ui/App';
import { updates } from './ui/updateState';
import { turnsInFlight } from './ui/agents/store';

const store = new Store();
const root = document.getElementById('app');
if (!root) throw new Error('The app root is missing.');
createRoot(root).render(<App store={store} />);

// Installed on the iPhone, btd stays readable offline (public/sw.js). Builds only.
if (process.env.NODE_ENV === 'production' && 'serviceWorker' in navigator) {
  void navigator.serviceWorker.register('/sw.js').catch(() => {});
  let signedIn = !!store.current.session;
  store.subscribe((state) => {
    if (signedIn && !state.session) navigator.serviceWorker.controller?.postMessage('signed-out');
    signedIn = !!state.session;
  });
}

// A turn streaming from a Hermes bot is work in progress too: the reload waits for it.
startUpdates({ busy: () => store.busy || turnsInFlight.count > 0, changed: (state) => updates.set(state) });
