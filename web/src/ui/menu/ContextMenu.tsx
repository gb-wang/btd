/**
 * The one context menu (docs/DESIGN.md#context-menus). A surface passes `onContextMenu={menu(() =>
 * entries)}` for what it draws; the page registers what a right-click on its blank space offers with
 * `usePageMenu`. Anything else falls back here: a text field gets Undo, Cut, Copy, Paste and Select
 * All, a link gets Open and Copy, selected text gets Copy. The browser's menu never shows.
 * Shift+F10 and the menu key open it at the focused element; on touch, holding a finger still does.
 */
import { Fragment, useEffect, useRef, useSyncExternalStore, type MouseEvent as ReactMouseEvent } from 'react';
import { Menu, MenuCheckboxItem, MenuContent, MenuGroup, MenuItem, MenuLabel, MenuSeparator, MenuSubmenu, MenuSubmenuContent, MenuSubmenuTrigger } from '@makeplane/propel/components/menu';
import { showError } from '../banners';
import { copyText, editMenu, groups, linkMenu, metaKeys, selectedText, textFieldOf, tidy, type MenuEntries, type MenuEntry } from './model';

type Open = { id: number; x: number; y: number; entries: MenuEntry[] };
let current: Open | null = null;
let next = 1;
const listeners = new Set<() => void>();
const emit = () => { for (const l of listeners) l(); };
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

/** Where a menu opens: the pointer, or the bottom left of the focused element when a key opened it. */
function pointOf(event: Pick<MouseEvent, 'clientX' | 'clientY' | 'target'>) {
  if (event.clientX || event.clientY || !(event.target instanceof Element)) return { x: event.clientX, y: event.clientY };
  const box = event.target.getBoundingClientRect();
  return { x: box.left + 8, y: box.bottom };
}

/** Opens the menu with these entries; nothing opens when none apply. */
export function openContextMenu(event: Pick<MouseEvent, 'clientX' | 'clientY' | 'target'>, entries: MenuEntries) {
  const tidied = tidy(entries);
  current = tidied.length ? { id: next++, ...pointOf(event), entries: tidied } : null;
  emit();
}
export function closeContextMenu() { if (current) { current = null; emit(); } }
export const openMenuEntries = () => current?.entries ?? null;

/** Copy for text selected inside the element right-clicked, ahead of its own entries. */
function selectionEntries(within: Element | null): MenuEntries {
  const text = selectedText();
  const node = document.getSelection()?.anchorNode;
  if (!text || (within && node && !within.contains(node))) return [];
  return [{ label: 'Copy', keys: metaKeys('C'), run: () => copyText(text) }];
}

/**
 * The handler for a surface's own menu. A text field inside it keeps the edit menu, and text
 * selected inside it adds Copy first.
 */
export function menu(build: (event: ReactMouseEvent) => MenuEntries) {
  return (event: ReactMouseEvent) => {
    if (textFieldOf(event.target)) return;
    event.preventDefault();
    event.stopPropagation();
    openContextMenu(event.nativeEvent, groups(selectionEntries(event.currentTarget as Element), build(event)));
  };
}

type Builder = { current: () => MenuEntries };
const pages: Builder[] = [];
let tail: Builder | null = null;

/** What a right-click on the page's blank space offers, while the page is shown. The newest page wins. */
export function usePageMenu(build: () => MenuEntries) {
  const ref = useRef(build);
  ref.current = build;
  useEffect(() => { const b: Builder = { current: () => ref.current() }; pages.push(b); return () => { pages.splice(pages.indexOf(b), 1); }; }, []);
}
/** The entries every page ends with (the sidebar, reload); the app sets them once. */
export function useMenuTail(build: () => MenuEntries) {
  const ref = useRef(build);
  ref.current = build;
  useEffect(() => { const b: Builder = { current: () => ref.current() }; tail = b; return () => { if (tail === b) tail = null; }; }, []);
}
/** A function the app gives selected text to, e.g. to add it as a work item. */
let selectionExtras: ((text: string) => MenuEntries) | null = null;
export function useSelectionMenu(build: (text: string) => MenuEntries) {
  const ref = useRef(build);
  ref.current = build;
  useEffect(() => { const f = (text: string) => ref.current(text); selectionExtras = f; return () => { if (selectionExtras === f) selectionExtras = null; }; }, []);
}

/** The fallback for a right-click no surface took. */
export function fallbackEntries(target: EventTarget | null): MenuEntries {
  const field = textFieldOf(target);
  if (field) return editMenu(field);
  const link = target instanceof Element ? target.closest('a[href]') : null;
  if (link instanceof HTMLAnchorElement && !link.getAttribute('href')!.startsWith('#')) return linkMenu(link);
  const text = selectedText();
  const page = pages.at(-1)?.current() ?? [];
  const end = tail?.current() ?? [];
  if (text) return groups([{ label: 'Copy', keys: metaKeys('C'), run: () => copyText(text) }], selectionExtras?.(text) ?? [], page, end);
  return groups(page, end);
}

function onContextMenu(event: MouseEvent) {
  if (event.defaultPrevented) return;
  // A propel menu or popover already open handles its own clicks.
  if (event.target instanceof Element && event.target.closest('[role=menu]')) { event.preventDefault(); return; }
  event.preventDefault();
  openContextMenu(event, fallbackEntries(event.target));
}

/**
 * Touch has no right-click, so holding a finger still opens the same menu: it dispatches a contextmenu
 * at the finger and the surface or fallback above handles it. Text fields keep the system's own press.
 * The native contextmenu Android sends after and the click on lifting are swallowed. The lift's
 * touchend is cancelled too, so the browser sends no compatibility mousedown: the menu's outside
 * press check would take that mousedown, which lands outside the menu, and close it on lift.
 */
const HOLD_MS = 500, SLOP_PX = 10;
let press: { id: number; x: number; y: number; timer: ReturnType<typeof setTimeout> } | null = null;
let swallowMenu = false, swallowClick = false, held = false;
const cancelPress = () => { if (press) { clearTimeout(press.timer); press = null; } };

function onPointerDown(event: PointerEvent) {
  swallowMenu = swallowClick = held = false;
  // A second finger means a pinch, not a hold.
  if (press) { cancelPress(); return; }
  const target = event.target;
  if (event.pointerType !== 'touch' || !(target instanceof Element) || textFieldOf(target)) return;
  const { pointerId: id, clientX: x, clientY: y } = event;
  press = { id, x, y, timer: setTimeout(() => {
    press = null;
    target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y }));
    swallowMenu = swallowClick = held = true;
  }, HOLD_MS) };
}
function onPointerMove(event: PointerEvent) {
  if (press?.id === event.pointerId && Math.hypot(event.clientX - press.x, event.clientY - press.y) > SLOP_PX) cancelPress();
}
function onPointerEnd(event: PointerEvent) { if (press?.id === event.pointerId) cancelPress(); }
function onTouchContextMenu(event: MouseEvent) {
  // The system's own long-press menu came first: let it through once, but not the click after it.
  if (press) { cancelPress(); swallowClick = true; return; }
  if (swallowMenu) { swallowMenu = false; event.preventDefault(); event.stopPropagation(); }
}
function onTouchEnd(event: TouchEvent) {
  if (held && !event.touches.length) { held = false; if (event.cancelable) event.preventDefault(); }
}
function onClickAfterPress(event: MouseEvent) {
  if (swallowClick) { swallowClick = false; event.preventDefault(); event.stopPropagation(); }
}
const touchListeners = [['pointerdown', onPointerDown], ['pointermove', onPointerMove], ['pointerup', onPointerEnd], ['pointercancel', onPointerEnd],
  ['contextmenu', onTouchContextMenu], ['touchend', onTouchEnd], ['click', onClickAfterPress]] as const;

const run = (action: () => void | Promise<unknown>) => {
  try { void Promise.resolve(action()).catch((e) => showError(<>That did not work: {e instanceof Error ? e.message : String(e)}</>, { label: 'Dismiss', run: () => {} })); }
  catch (e) { showError(<>That did not work: {e instanceof Error ? e.message : String(e)}</>, { label: 'Dismiss', run: () => {} }); }
};

function Keys({ keys }: { keys?: string }) {
  return keys ? <span className="btd-menu-keys" aria-hidden>{keys}</span> : null;
}

function Rows({ entries }: { entries: MenuEntry[] }) {
  // Separators split the menu into groups; a heading names the group it starts.
  const sections: MenuEntry[][] = [[]];
  for (const entry of entries) entry.kind === 'separator' ? sections.push([]) : sections.at(-1)!.push(entry);
  return <>{sections.map((section, i) => {
    const [first, ...rest] = section;
    const rows = (list: MenuEntry[]) => list.map((entry, j) => <Row key={j} entry={entry} />);
    return <Fragment key={i}>
      {i > 0 && <MenuSeparator />}
      {first?.kind === 'heading' ? <MenuGroup><MenuLabel>{first.label}</MenuLabel>{rows(rest)}</MenuGroup> : rows(section)}
    </Fragment>;
  })}</>;
}

function Row({ entry }: { entry: MenuEntry }) {
  switch (entry.kind) {
    case 'separator': return <MenuSeparator />;
    case 'heading': return <MenuLabel>{entry.label}</MenuLabel>;
    case 'check': return <MenuCheckboxItem label={entry.label} icon={entry.icon} checked={entry.checked} disabled={entry.disabled}
      onCheckedChange={(checked) => run(() => entry.run(checked))} />;
    case 'submenu': return <MenuSubmenu>
      <MenuSubmenuTrigger label={entry.label} icon={entry.icon} disabled={entry.disabled} trailing={entry.detail ? <span className="btd-menu-keys">{entry.detail}</span> : undefined} />
      {/* tidy() has already dropped what did not apply. */}
      <MenuSubmenuContent><Rows entries={entry.items as MenuEntry[]} /></MenuSubmenuContent>
    </MenuSubmenu>;
    default: return <MenuItem label={entry.label} icon={entry.icon} disabled={entry.disabled} selected={entry.selected} secondaryText={entry.detail}
      variant={entry.danger ? 'danger' : 'neutral'} trailing={<Keys keys={entry.keys} />} onClick={() => run(entry.run)} />;
  }
}

/** Mount once at the root: draws the open menu and takes every right-click. */
export function ContextMenuHost() {
  const open = useSyncExternalStore(subscribe, () => current, () => null);
  useEffect(() => {
    document.addEventListener('contextmenu', onContextMenu);
    for (const [type, listener] of touchListeners) document.addEventListener(type, listener as EventListener, true);
    // A page change, resize or scroll elsewhere leaves the menu pointing at nothing.
    const close = () => closeContextMenu();
    window.addEventListener('hashchange', close); window.addEventListener('resize', close); window.addEventListener('blur', close);
    return () => {
      document.removeEventListener('contextmenu', onContextMenu);
      for (const [type, listener] of touchListeners) document.removeEventListener(type, listener as EventListener, true);
      cancelPress(); swallowMenu = swallowClick = held = false;
      window.removeEventListener('hashchange', close); window.removeEventListener('resize', close); window.removeEventListener('blur', close);
    };
  }, []);
  if (!open) return null;
  const anchor = { getBoundingClientRect: () => DOMRect.fromRect({ x: open.x, y: open.y, width: 0, height: 0 }) };
  return <Menu key={open.id} open modal={false} onOpenChange={(value) => { if (!value && current?.id === open.id) closeContextMenu(); }}>
    <MenuContent anchor={anchor} side="bottom" align="start" sideOffset={2} positionMethod="fixed" aria-label="Context menu">
      <Rows entries={open.entries} />
    </MenuContent>
  </Menu>;
}
