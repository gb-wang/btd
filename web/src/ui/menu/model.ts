/**
 * btd's context menus, as data (docs/DESIGN.md#context-menus). Each surface builds a list of
 * entries for what was right-clicked; the host (ContextMenu.tsx) draws them in Propel's menu.
 * The browser's own menu never shows: every right-click gets btd's menu, or none.
 */
import type { ReactNode } from 'react';

export type MenuAction = {
  kind?: 'action'; label: string; icon?: ReactNode;
  /** Keys shown at the row's end, e.g. "⌘C". Shown only; the shortcut itself lives elsewhere. */
  keys?: string;
  /** Muted text after the label, e.g. the current value. */
  detail?: string;
  danger?: boolean; disabled?: boolean;
  /** One of a single-select set: pass it on every row of the set. */
  selected?: boolean;
  run: () => void | Promise<unknown>;
};
/** A toggle that keeps the menu open, such as a label. */
export type MenuCheck = { kind: 'check'; label: string; icon?: ReactNode; checked: boolean; disabled?: boolean; run: (checked: boolean) => void };
export type MenuSubmenu = { kind: 'submenu'; label: string; icon?: ReactNode; detail?: string; disabled?: boolean; items: MenuEntries };
export type MenuSeparatorEntry = { kind: 'separator' };
export type MenuHeading = { kind: 'heading'; label: string };
export type MenuEntry = MenuAction | MenuCheck | MenuSubmenu | MenuSeparatorEntry | MenuHeading;
/** Builders may leave `false`, `null`, `undefined` or an empty string for an entry that does not apply. */
export type MenuEntries = (MenuEntry | false | null | undefined | '' | 0)[];

export const separator: MenuSeparatorEntry = { kind: 'separator' };
export const heading = (label: string): MenuHeading => ({ kind: 'heading', label });

/**
 * Drops entries that do not apply, empty submenus, and separators at either end or doubled, so
 * builders can list every group and let conditions fall away.
 */
export function tidy(entries: MenuEntries): MenuEntry[] {
  const out: MenuEntry[] = [];
  for (const entry of entries) {
    if (!entry) continue;
    if (entry.kind === 'submenu') {
      const items = tidy(entry.items);
      if (items.some((i) => i.kind !== 'heading')) out.push({ ...entry, items });
      continue;
    }
    if (entry.kind === 'separator' && (!out.length || out.at(-1)!.kind === 'separator')) continue;
    out.push(entry);
  }
  while (out.at(-1)?.kind === 'separator' || out.at(-1)?.kind === 'heading') out.pop();
  return out;
}

/** Joins groups of entries with one separator between non-empty groups. */
export const groups = (...lists: MenuEntries[]): MenuEntries => lists.flatMap((list, i) => i ? [separator, ...list] : list);

const MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
/** "⌘C" on a Mac, "Ctrl+C" elsewhere. */
export const metaKeys = (key: string, shift = false) => MAC ? `${shift ? '⇧' : ''}⌘${key}` : `Ctrl+${shift ? 'Shift+' : ''}${key}`;

/** Copies text, through the async clipboard where it is allowed and a hidden field where not. */
export async function copyText(text: string): Promise<void> {
  try { await navigator.clipboard.writeText(text); return; } catch { /* Not allowed here: fall back. */ }
  const field = document.createElement('textarea');
  field.value = text;
  field.setAttribute('readonly', '');
  field.style.cssText = 'position:fixed;opacity:0;pointer-events:none';
  document.body.append(field);
  field.select();
  try { document.execCommand('copy'); } finally { field.remove(); }
}

export type TextField = HTMLInputElement | HTMLTextAreaElement;
const TEXT_TYPES = new Set(['text', 'search', 'url', 'email', 'tel', 'password', 'number', '']);
/** The editable text field the right-click landed in, if any. */
export function textFieldOf(target: EventTarget | null): TextField | HTMLElement | null {
  if (!(target instanceof Element)) return null;
  const field = target.closest('input, textarea, [contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"]');
  if (field instanceof HTMLInputElement && !TEXT_TYPES.has(field.type)) return null;
  return field as TextField | HTMLElement | null;
}

/** Undo, Cut, Copy, Paste and Select All for a text field, each enabled only when it can act. */
export function editMenu(field: TextField | HTMLElement): MenuEntries {
  const isInput = field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement;
  const readOnly = isInput ? field.readOnly || field.disabled : false;
  const secret = field instanceof HTMLInputElement && field.type === 'password';
  const selected = isInput
    ? (field.selectionStart ?? 0) !== (field.selectionEnd ?? 0)
    : !!document.getSelection()?.toString();
  const selection = () => isInput ? field.value.slice(field.selectionStart ?? 0, field.selectionEnd ?? 0) : document.getSelection()?.toString() ?? '';
  const command = (name: string) => () => { field.focus(); document.execCommand(name); };
  const canPaste = !readOnly && typeof navigator !== 'undefined' && !!navigator.clipboard?.readText;
  return groups(
    [{ label: 'Undo', keys: metaKeys('Z'), disabled: readOnly, run: command('undo') },
      { label: 'Redo', keys: metaKeys('Z', true), disabled: readOnly, run: command('redo') }],
    [{ label: 'Cut', keys: metaKeys('X'), disabled: readOnly || secret || !selected, run: async () => { await copyText(selection()); field.focus(); document.execCommand('delete'); } },
      { label: 'Copy', keys: metaKeys('C'), disabled: secret || !selected, run: () => copyText(selection()) },
      { label: 'Paste', keys: metaKeys('V'), disabled: !canPaste, run: async () => {
        const text = await navigator.clipboard.readText().catch(() => null);
        if (text == null) return;
        field.focus();
        // insertText keeps the field's own undo history and fires its input event, so React sees it.
        if (!document.execCommand('insertText', false, text) && isInput) {
          const start = field.selectionStart ?? field.value.length, end = field.selectionEnd ?? start;
          field.setRangeText(text, start, end, 'end');
          field.dispatchEvent(new Event('input', { bubbles: true }));
        }
      } }],
    [{ label: 'Select All', keys: metaKeys('A'), run: () => { field.focus(); if (isInput) field.select(); else document.execCommand('selectAll'); } }],
  );
}

/** Text selected on the page, outside a field. */
export function selectedText(): string {
  const text = typeof document === 'undefined' ? '' : document.getSelection()?.toString() ?? '';
  return text.trim() ? text : '';
}

/** A link's menu: open it here or in a new tab, or copy its address. */
export function linkMenu(link: HTMLAnchorElement): MenuEntries {
  const href = link.href;
  const own = new URL(href, location.href).origin === location.origin;
  return [
    { label: own ? 'Open' : 'Open Link', run: () => { if (own && !link.target) link.click(); else window.open(href, '_blank', 'noopener'); } },
    !own || link.target ? null : { label: 'Open in New Tab', run: () => { window.open(href, '_blank', 'noopener'); } },
    { label: own ? 'Copy Link' : 'Copy Link Address', run: () => copyText(href) },
  ];
}

/** Day-precision helpers for the due-date submenu. */
export function plusDays(day: string, n: number): string {
  const d = new Date(day + 'T12:00:00');
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
/** The next Monday after `day`, which is what "next week" means for a due date. */
export const nextMonday = (day: string) => plusDays(day, ((8 - new Date(day + 'T12:00:00').getDay()) % 7) || 7);
