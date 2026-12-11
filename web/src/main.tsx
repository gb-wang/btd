import { createRoot } from 'react-dom/client';
import { pageData } from './home/pages/data';
import { startUpdates } from './updates';
import { PanelEntry } from './home/PanelEntry';
import { Home } from './home/Home';
import { canonicalHash } from './home/routes';
import { ContextMenuHost } from './ui/menu/ContextMenu';
import { Tooltips } from './ui/Tooltips';
import { updates } from './ui/updateState';

const { store } = pageData();
const root = document.getElementById('app');
if (!root) throw new Error('The app root is missing.');
const app = createRoot(root);
function render() {
  const hash = canonicalHash(location.hash);
  if (hash !== location.hash) history.replaceState(history.state, '', location.pathname + location.search + hash);
  app.render(<>{hash === '#menubar' ? <PanelEntry store={store} /> : <Home store={store} />}<ContextMenuHost /><Tooltips /></>);
}
window.addEventListener('hashchange', render);
render();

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
