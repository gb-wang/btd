/**
 * Keyboard shortcuts: one registry of actions with default keys, the person's own keys
 * kept in this browser, and a hook that runs an action on its key. Settings › Shortcuts
 * shows and changes them (docs/DESIGN.md#keyboard-input).
 */
import { useEffect, useRef, useSyncExternalStore } from 'react';

export type Combo = { key: string; meta?: boolean; shift?: boolean; alt?: boolean; ctrl?: boolean };
export type ShortcutId = 'toggleSidebar' | 'search' | 'capture' | 'newItem' | 'today' | 'previous' | 'next' | 'viewMonth' | 'viewWeek' | 'viewFiveDay' | 'viewDay' | 'newEvent' | 'joinMeeting' | 'shareAvailability' | 'shortcutHelp' | 'goCalendar' | 'goItems' | 'goDashboard' | 'goScreenTime' | 'goAgents' | 'startTimer';

export const SHORTCUTS: { id: ShortcutId; label: string; group: string; combo: Combo }[] = [
  { id: 'toggleSidebar', label: 'Fold or unfold the sidebar', group: 'Everywhere', combo: { key: '\\', meta: true } },
  { id: 'search', label: 'Search this page', group: 'Everywhere', combo: { key: 'k', meta: true } },
  { id: 'shortcutHelp', label: 'Show keyboard shortcuts', group: 'Everywhere', combo: { key: '?', shift: true } },
  { id: 'goCalendar', label: 'Go to Calendar', group: 'Everywhere', combo: { key: '1' } },
  { id: 'goItems', label: 'Go to Work items', group: 'Everywhere', combo: { key: '2' } },
  { id: 'goDashboard', label: 'Go to Dashboard', group: 'Everywhere', combo: { key: '3' } },
  { id: 'goScreenTime', label: 'Go to Screen time', group: 'Everywhere', combo: { key: '4' } },
  { id: 'goAgents', label: 'Go to Agents', group: 'Everywhere', combo: { key: '5' } },
  { id: 'startTimer', label: 'Start, pause or resume the project timer', group: 'Everywhere', combo: { key: 'p' } },
  { id: 'capture', label: 'Add a work item from the task input', group: 'Everywhere', combo: { key: 'c' } },
  { id: 'newItem', label: 'Open Create work item', group: 'Work items', combo: { key: 'n' } },
  { id: 'today', label: 'Go to today', group: 'Calendar and screen time', combo: { key: 't' } },
  { id: 'previous', label: 'Previous day, week or month', group: 'Calendar and screen time', combo: { key: 'ArrowLeft' } },
  { id: 'next', label: 'Next day, week or month', group: 'Calendar and screen time', combo: { key: 'ArrowRight' } },
  { id: 'viewMonth', label: 'Month view', group: 'Calendar and screen time', combo: { key: 'm' } },
  { id: 'viewWeek', label: 'Week view', group: 'Calendar and screen time', combo: { key: 'w' } },
  { id: 'viewFiveDay', label: 'Five-day view (Monday to Friday)', group: 'Calendar and screen time', combo: { key: 'x' } },
  { id: 'viewDay', label: 'Day view', group: 'Calendar and screen time', combo: { key: 'd' } },
  { id: 'newEvent', label: 'New event, typed as a sentence', group: 'Calendar and screen time', combo: { key: 'e' } },
  { id: 'joinMeeting', label: 'Join the meeting that is on or about to start', group: 'Calendar and screen time', combo: { key: 'j' } },
  { id: 'shareAvailability', label: 'Share availability: booking links and open times', group: 'Calendar and screen time', combo: { key: 's' } },
];

const STORAGE = 'btd.shortcuts.v1';
type Overrides = Partial<Record<ShortcutId, Combo>>;
function load(): Overrides {
  try { return JSON.parse(localStorage.getItem(STORAGE) ?? '{}') as Overrides; } catch { return {}; }
}
let overrides: Overrides = typeof localStorage === 'undefined' ? {} : load();
const listeners = new Set<() => void>();
const save = (next: Overrides) => {
  overrides = next;
  try { localStorage.setItem(STORAGE, JSON.stringify(next)); } catch { /* Private windows keep them for the tab. */ }
  for (const l of listeners) l();
};

export const shortcutKeys = (id: ShortcutId | null): Combo | null => id ? overrides[id] ?? SHORTCUTS.find((s) => s.id === id)!.combo : null;
export const isDefault = (id: ShortcutId) => !overrides[id];
export function setShortcut(id: ShortcutId, combo: Combo) { save({ ...overrides, [id]: combo }); }
export function resetShortcut(id: ShortcutId) { const { [id]: _, ...rest } = overrides; save(rest); }
export function resetAllShortcuts() { save({}); }
export function useShortcutMap(): Overrides {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => overrides, () => overrides);
}

export const sameCombo = (a: Combo, b: Combo) => a.key.toLowerCase() === b.key.toLowerCase() && !!a.meta === !!b.meta && !!a.shift === !!b.shift && !!a.alt === !!b.alt && !!a.ctrl === !!b.ctrl;
/** The action already on a combo, if any. */
export const conflictOf = (id: ShortcutId, combo: Combo) => SHORTCUTS.find((s) => s.id !== id && sameCombo(shortcutKeys(s.id)!, combo)) ?? null;

const MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
/** A keydown as a combo; ⌘ and Ctrl are the same "meta" so one setting works everywhere. */
export function comboOf(event: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey'>): Combo | null {
  if (['Meta', 'Control', 'Shift', 'Alt'].includes(event.key)) return null;
  const meta = MAC ? event.metaKey : event.ctrlKey;
  return { key: event.key.length === 1 ? event.key.toLowerCase() : event.key, meta: meta || undefined, shift: event.shiftKey || undefined, alt: event.altKey || undefined, ctrl: (MAC && event.ctrlKey) || undefined };
}

const typing = (target: EventTarget | null) => target instanceof HTMLElement && !!target.closest('input,textarea,select,[contenteditable=true],[role=dialog],[role=menu],[role=listbox]');

/**
 * Runs `action` on the shortcut's key. Plain keys never fire while typing in a field;
 * combos with ⌘ do. Arrow keys also wait while a control has focus.
 */
export function useShortcut(id: ShortcutId | null, action: () => void) {
  const run = useRef(action);
  run.current = action;
  useShortcutMap();
  useEffect(() => {
    if (!id) return;
    const key = (event: KeyboardEvent) => {
      const combo = shortcutKeys(id)!;
      const pressed = comboOf(event);
      if (!pressed || !sameCombo(combo, pressed)) return;
      if (!combo.meta && !combo.ctrl && typing(event.target)) return;
      if (combo.key.startsWith('Arrow') && event.target instanceof HTMLElement && event.target.closest('button,a')) return;
      event.preventDefault();
      run.current();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [id]);
}
