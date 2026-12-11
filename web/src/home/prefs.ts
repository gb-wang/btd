/**
 * Browser prefs of the new shell (GOAL-mail2 contract, card 49). One JSON object in localStorage under
 * `btd.prefs.v1`; a bad or missing field falls back to its default. Designed mail colors and images stay in
 * ui/mail/html.ts htmlPrefs(). Writes notify this tab (PREFS_EVENT) and other tabs (the storage event).
 */
import { useSyncExternalStore } from 'react';

export type Prefs = {
  /** After Archive (or Done) in a thread: open the next thread, or go back to the list. */
  afterArchive: 'next' | 'list'
  /** What the Reply button and r do when several people are on the thread. */
  replyDefault: 'reply' | 'all'
  /** Single key shortcuts (j, k, e, s, z, 1 to 9 and the rest); modifier shortcuts always work. */
  singleKeys: boolean
};

export const PREFS_KEY = 'btd.prefs.v1';
export const PREFS_EVENT = 'btd:prefs';
export const DEFAULT_PREFS: Prefs = Object.freeze({ afterArchive: 'next', replyDefault: 'reply', singleKeys: true });

let cache: { raw: string | null; prefs: Prefs } | null = null;

/** The stored prefs, each field checked; the same object until the stored JSON changes. */
export function readPrefs(): Prefs {
  let raw: string | null = null;
  try { raw = localStorage.getItem(PREFS_KEY); } catch { /* storage off: defaults */ }
  if (cache && cache.raw === raw) return cache.prefs;
  let got: Partial<Record<keyof Prefs, unknown>> = {};
  try { const v = raw ? JSON.parse(raw) : {}; if (v && typeof v === 'object') got = v; } catch { /* bad JSON: defaults */ }
  const prefs: Prefs = {
    afterArchive: got.afterArchive === 'list' || got.afterArchive === 'next' ? got.afterArchive : DEFAULT_PREFS.afterArchive,
    replyDefault: got.replyDefault === 'all' || got.replyDefault === 'reply' ? got.replyDefault : DEFAULT_PREFS.replyDefault,
    singleKeys: typeof got.singleKeys === 'boolean' ? got.singleKeys : DEFAULT_PREFS.singleKeys,
  };
  cache = { raw, prefs };
  return prefs;
}

/** Merge change into the stored prefs, save, tell listeners, and return the new prefs. */
export function writePrefs(change: Partial<Prefs>): Prefs {
  const next = { ...readPrefs(), ...change };
  try { localStorage.setItem(PREFS_KEY, JSON.stringify(next)); } catch { /* storage off: this page only */ cache = { raw: null, prefs: next }; }
  window.dispatchEvent(new Event(PREFS_EVENT));
  return readPrefs();
}

/** Call fn on every prefs change, in this tab or another; returns the unsubscribe. */
export function subscribePrefs(fn: () => void): () => void {
  const storage = (e: StorageEvent) => { if (e.key === PREFS_KEY || e.key === null) fn(); };
  window.addEventListener(PREFS_EVENT, fn);
  window.addEventListener('storage', storage);
  return () => { window.removeEventListener(PREFS_EVENT, fn); window.removeEventListener('storage', storage); };
}

/** The current prefs in a React component; re-renders on change. */
export function usePrefs(): Prefs {
  return useSyncExternalStore(subscribePrefs, readPrefs, () => DEFAULT_PREFS);
}

// Keep page-owned values at their original addresses so both shells share edits.
type ViewKey = 'home.cal.mode' | 'calendar.gtasks' | 'calendar.project' | 'add.project' | 'items.filters.v2' | 'items.layout'
  | 'screen.period' | 'screen.color' | 'screen.activities' | 'timer.project';

export function migrateViews() {
  try {
    if (localStorage.getItem('btd.views.migrated.v1')) return;
    const mode = localStorage.getItem('btd.calendar.mode');
    if (mode && !localStorage.getItem('btd.home.cal.mode')) localStorage.setItem('btd.home.cal.mode', mode);
    for (const key of ['sidebar.v1', 'sidebar.v2', 'tabbar.v1', 'dashboard.opened']) localStorage.removeItem('btd.' + key);
    localStorage.setItem('btd.views.migrated.v1', '1');
  } catch { /* Storage unavailable. Leave migration retryable. */ }
}
if (typeof location !== 'undefined' && location.pathname === '/') migrateViews();

export function viewValue(key: ViewKey) {
  try { return localStorage.getItem('btd.' + key); } catch { return null; }
}

export function saveView(key: ViewKey, value: string) {
  localStorage.setItem('btd.' + key, value);
  window.dispatchEvent(new Event(PREFS_EVENT));
}

export function useView(key: ViewKey, fallback: string) {
  return useSyncExternalStore(subscribeViews, () => viewValue(key) ?? fallback, () => fallback);
}
function subscribeViews(fn: () => void) {
  window.addEventListener('storage', fn);
  window.addEventListener(PREFS_EVENT, fn);
  return () => { window.removeEventListener('storage', fn); window.removeEventListener(PREFS_EVENT, fn); };
}

type ProjectChoice = { id: string; archived_on: string | null };
export function quickAddProject(projects: readonly ProjectChoice[], preferred = viewValue('add.project')) {
  const open = projects.filter(p => !p.archived_on);
  return (open.find(p => p.id === preferred) ?? open[0])?.id ?? null;
}

export function savedTaskFilters(raw = viewValue('items.filters.v2')) {
  try {
    const value = JSON.parse(raw ?? '{}');
    return { ...value, filters: { ...value?.filters } };
  } catch { return { filters: {} }; }
}
