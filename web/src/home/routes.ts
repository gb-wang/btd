/**
 * Which UI a page address draws (GOAL-ui check 2). `/raw` keeps the whole old App with its hash routes
 * (ui/App.tsx parseHash). `/` is the new home shell with five slots. An old App hash at `/` moves to
 * `/raw#<same>`, so old links and the Mac shell's notification clicks keep working; `/#menubar` stays at
 * `/` because the Mac shell loads its menu bar panel from there.
 *
 * `#mail` and `#tasks` without a path are new slots (they replace those pages); with a path
 * (`#mail/<thread>`, `#tasks/<id>`) they are old deep links and go to /raw.
 */
export const SLOTS = ['home', 'mail', 'calendar', 'tasks', 'goals', 'screen', 'settings'] as const;
export type Slot = (typeof SLOTS)[number];

// Card 44: #settings is a slot of the new shell now; /raw#settings keeps the old page.
// #calendar is now a slot of the new shell too; #calendar/<id> deep links and /raw#calendar stay on /raw.
const OLD_PAGES = new Set(['dashboard', 'items', 'project', 'screentime']);
const OLD_WITH_PATH = new Set(['mail', 'tasks', 'calendar']);

const parts = (hash: string) => hash.replace(/^#\/?/, '').split('/');

/** `/raw…#<hash>` for an old App hash, else null. */
export function rawTarget(hash: string, search = ''): string | null {
  const [name = '', rest] = parts(hash);
  const old = OLD_PAGES.has(name) || (OLD_WITH_PATH.has(name) && !!rest);
  return old ? `/raw${search}${hash}` : null;
}

export function homeSlot(hash: string): Slot {
  const name = parts(hash)[0] as Slot;
  return SLOTS.includes(name) ? name : 'home';
}

export const isRawPath = (pathname: string) => pathname === '/raw' || pathname.startsWith('/raw/');

export type Entry = { kind: 'raw' } | { kind: 'home' } | { kind: 'redirect'; to: string };

export function entry(pathname: string, hash: string, search = ''): Entry {
  if (isRawPath(pathname) || parts(hash)[0] === 'menubar') return { kind: 'raw' };
  const to = rawTarget(hash, search);
  return to ? { kind: 'redirect', to } : { kind: 'home' };
}
