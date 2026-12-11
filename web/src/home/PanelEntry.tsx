import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react';
import type { Store } from '../store';
import { Login } from '../ui/Login';
import { MenuBarPanel } from '../ui/MenuBarPanel';
import { ItemsStore } from '../ui/items/store';
import { TimerStore } from '../ui/timer/store';
import { TimerContext } from '../ui/timer/context';

export function PanelEntry({ store }: { store: Store }) {
  const session = useSyncExternalStore(useCallback((fn: () => void) => store.subscribe(fn), [store]), () => store.current.session);
  const api = useCallback(() => store.api, [store]);
  const items = useMemo(() => new ItemsStore(api), [api]);
  const timer = useMemo(() => new TimerStore(api), [api]);
  const feed = useSyncExternalStore(items.subscribe, items.snapshot).feed;
  // Load and follow the server while signed in; the timer refreshes with every change.
  useEffect(() => {
    if (!session) return;
    void items.refresh(); void timer.refresh(); void store.refreshHealth(); void store.refreshProjects();
    const stop = new AbortController();
    void items.follow(stop.signal);
    let seen = items.snapshot().feed;
    const off = items.subscribe(() => { const next = items.snapshot().feed; if (next !== seen) { seen = next; void timer.refresh(); } });
    // A hidden window skips the poll and catches up when it is shown again.
    const poll = setInterval(() => { if (document.visibilityState !== 'hidden') void timer.refresh(); }, 30_000);
    const focus = () => { void timer.refresh(); void items.refresh(); };
    const shown = () => { if (document.visibilityState === 'visible') void timer.refresh(); };
    window.addEventListener('focus', focus);
    document.addEventListener('visibilitychange', shown);
    return () => { stop.abort(); off(); clearInterval(poll); window.removeEventListener('focus', focus); document.removeEventListener('visibilitychange', shown); };
  }, [session?.token, items, timer, store]);

  if (!session) return <Login store={store} />;
  return <TimerContext.Provider value={timer}><MenuBarPanel feed={feed} items={items} api={api} timer={timer} /></TimerContext.Provider>;
}
