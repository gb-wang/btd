/**
 * The new btd home (GOAL-ui.md, Studio's A3): one screen, Geist, a top line, two quiet margins (pinned goals,
 * screen time) and one slot in the middle chosen by the hash. Each slot is its own file in slots/ so later
 * cards fill them without touching each other. The old UI lives on at /raw (routes.ts).
 */
import { useCallback, useEffect, useState, useSyncExternalStore, type ComponentType } from 'react';
import type { Store } from '../store';
import { Login } from '../ui/Login';
import { Background } from './Background';
import { entry, homeSlot, type Slot } from './routes';
import { HomeSlot } from './slots/HomeSlot';
import { MailSlot } from './slots/MailSlot';
import { TasksSlot } from './slots/TasksSlot';
import { GoalsSlot } from './slots/GoalsSlot';
import { ScreenSlot } from './slots/ScreenSlot';

const SLOT_VIEWS: Record<Slot, ComponentType> = { home: HomeSlot, mail: MailSlot, tasks: TasksSlot, goals: GoalsSlot, screen: ScreenSlot };

/** The slot named by the hash; an old App hash set later (a link, a Mac notification click) moves to /raw. */
function useSlot(): Slot {
  const [slot, setSlot] = useState(() => homeSlot(location.hash));
  useEffect(() => {
    const changed = () => {
      const where = entry(location.pathname, location.hash, location.search);
      if (where.kind === 'redirect') location.replace(where.to);
      else if (where.kind === 'raw') location.reload();
      else setSlot(homeSlot(location.hash));
    };
    window.addEventListener('hashchange', changed);
    return () => window.removeEventListener('hashchange', changed);
  }, []);
  return slot;
}

export function Home({ store }: { store: Store }) {
  const session = useSyncExternalStore(useCallback((f: () => void) => store.subscribe(f), [store]), () => store.current).session;
  const api = useCallback(() => store.api, [store]);
  const slot = useSlot();
  if (!session) return <Login store={store} />;
  const View = SLOT_VIEWS[slot];
  return (
    <div className="btd-home" data-view={slot}>
      <Background api={api} token={session.token} />
      <header className="home-top">
        <a href="#home" aria-label="btd home">btd</a>
        <nav aria-label="Top">
          <a href="#mail" aria-current={slot === 'mail' ? 'page' : undefined}>Mail</a>
          <a href="#tasks" aria-current={slot === 'tasks' ? 'page' : undefined}>Tasks</a>
          <a href="/raw" title="The full btd UI, as it was">raw</a>
        </nav>
      </header>
      <div className="home-stage">
        <aside className="home-side l" aria-label="Pinned goals"><a className="home-lab" href="#goals">Pinned goals</a></aside>
        <main className="home-col"><View key={slot} /></main>
        <aside className="home-side r" aria-label="Screen time"><a className="home-lab" href="#screen">Screen time</a></aside>
      </div>
    </div>
  );
}
