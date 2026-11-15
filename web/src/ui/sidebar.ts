/**
 * The sidebar's shape, the owner's choice: a width they drag, or folded to the icon rail.
 * Every page uses the same shape; it is kept in this browser and survives a reload.
 */
import { useSyncExternalStore } from 'react';

export const SIDEBAR_DEFAULT = 220;
export const SIDEBAR_MIN = 180;
export const SIDEBAR_MAX = 360;
/** Dragging the edge this far in folds the sidebar to its rail. */
export const SIDEBAR_FOLD = 140;

export type SidebarShape = { width: number; collapsed: boolean };
const STORAGE = 'btd.sidebar.v1';
export const clampWidth = (width: number) => Math.round(Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, width)));

function load(): SidebarShape {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE) ?? 'null') as Partial<SidebarShape> | null;
    return { width: clampWidth(typeof saved?.width === 'number' ? saved.width : SIDEBAR_DEFAULT), collapsed: saved?.collapsed === true };
  } catch { return { width: SIDEBAR_DEFAULT, collapsed: false }; }
}
let shape: SidebarShape = typeof localStorage === 'undefined' ? { width: SIDEBAR_DEFAULT, collapsed: false } : load();
const listeners = new Set<() => void>();

export function setSidebar(next: Partial<SidebarShape>) {
  const merged = { ...shape, ...next, ...(next.width === undefined ? {} : { width: clampWidth(next.width) }) };
  if (merged.width === shape.width && merged.collapsed === shape.collapsed) return;
  shape = merged;
  try { localStorage.setItem(STORAGE, JSON.stringify(shape)); } catch { /* A private window keeps it for the tab. */ }
  for (const l of listeners) l();
}
export const toggleSidebar = () => setSidebar({ collapsed: !shape.collapsed });
export const sidebarShape = () => shape;
export function useSidebar(): SidebarShape {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => shape, () => shape);
}
