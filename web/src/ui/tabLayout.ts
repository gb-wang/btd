/**
 * Which pages the phone's tab bar holds, in order, the owner's choice; the rest sit in More.
 * It is a phone's arrangement, so it is kept in this browser (or the iOS shell), like the
 * sidebar's shape. Up to four tabs, then More; at least one.
 */
import { useSyncExternalStore } from 'react';

export const TAB_PAGES = ['dashboard', 'calendar', 'items', 'screentime', 'agents', 'settings'] as const;
export type TabPage = typeof TAB_PAGES[number];
export const TABS_MAX = 4;
export const TABS_DEFAULT: TabPage[] = ['dashboard', 'calendar', 'items', 'screentime'];
const STORAGE = 'btd.tabbar.v1';

const isPage = (value: unknown): value is TabPage => TAB_PAGES.includes(value as TabPage);

/** Known pages only, each once, at most four; nothing usable gives the default. */
export function normalTabs(value: unknown): TabPage[] {
  const tabs = Array.isArray(value) ? [...new Set(value.filter(isPage))].slice(0, TABS_MAX) : [];
  return tabs.length ? tabs : [...TABS_DEFAULT];
}

export function loadTabs(): TabPage[] {
  try { return normalTabs(JSON.parse(localStorage.getItem(STORAGE) ?? 'null')); } catch { return [...TABS_DEFAULT]; }
}

let tabs: TabPage[] = typeof localStorage === 'undefined' ? [...TABS_DEFAULT] : loadTabs();
const listeners = new Set<() => void>();

export function setTabs(next: readonly TabPage[]) {
  const normal = normalTabs(next);
  if (normal.join() === tabs.join()) return;
  tabs = normal;
  try { localStorage.setItem(STORAGE, JSON.stringify(tabs)); } catch { /* A private window keeps it for the tab. */ }
  for (const l of listeners) l();
}
export const currentTabs = () => tabs;

/** Into the tab bar, at its end, while there is room. */
export const addTab = (page: TabPage) => { if (!tabs.includes(page) && tabs.length < TABS_MAX) setTabs([...tabs, page]); };
/** Out to More; the last tab stays. */
export const removeTab = (page: TabPage) => { if (tabs.length > 1) setTabs(tabs.filter((p) => p !== page)); };
/** One place earlier (-1) or later (+1) in the tab bar. */
export function moveTab(page: TabPage, by: -1 | 1) {
  const from = tabs.indexOf(page), to = from + by;
  if (from < 0 || to < 0 || to >= tabs.length) return;
  const next = [...tabs];
  [next[from], next[to]] = [next[to]!, next[from]!];
  setTabs(next);
}
export const resetTabs = () => setTabs(TABS_DEFAULT);

export function useTabs(): TabPage[] {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => tabs, () => tabs);
}
