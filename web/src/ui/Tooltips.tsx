/**
 * Tooltips for every `title` in btd (docs/DESIGN.md#tooltips). The browser's own tooltip is slow,
 * unstyled and sits under the pointer; this one is Geist's tooltip material, beside the element.
 * While hovered or focused, an element's `title` moves aside so the browser does not show it too,
 * and comes back when the tooltip hides. Text cut off by `truncate` or a line clamp shows in full.
 * The sidebar's rail puts tips to the right of its icons; everything else goes below, or above
 * when there is no room.
 */
import { useEffect, useState } from 'react';

const DELAY = 450;
/** Once a tip has shown, the next one within this window shows at once, as Geist's do. */
const WARM = 600;
const GAP = 6;

type Tip = { text: string; x: number; y: number; side: 'right' | 'bottom' | 'top' };
const stash = new WeakMap<Element, string>();

/** The text a hovered element should show, and the element that owns it. */
export function tipOf(target: EventTarget | null): { owner: Element; text: string } | null {
  if (!(target instanceof Element) || target.closest('[data-no-tip], [role=menu], [role=listbox]')) return null;
  const owner = target.closest('[title], [data-btd-tip]');
  if (owner) {
    const text = owner.getAttribute('title') ?? stash.get(owner) ?? '';
    if (text.trim()) return { owner, text };
  }
  // Truncated text shows in full.
  const cut = target.closest('.truncate, .line-clamp-2');
  if (cut instanceof HTMLElement && (cut.scrollWidth > cut.clientWidth + 1 || cut.scrollHeight > cut.clientHeight + 1)) {
    const text = cut.textContent?.trim();
    if (text) return { owner: cut, text };
  }
  return null;
}

function place(owner: Element, text: string): Tip {
  const box = owner.getBoundingClientRect();
  if (owner.closest('.btd-main-nav[data-rail]')) return { text, side: 'right', x: box.right + GAP + 4, y: box.top + box.height / 2 };
  const below = box.bottom + GAP + 28 < window.innerHeight;
  return { text, side: below ? 'bottom' : 'top', x: box.left + box.width / 2, y: below ? box.bottom + GAP : box.top - GAP };
}

export function Tooltips() {
  const [tip, setTip] = useState<Tip | null>(null);
  useEffect(() => {
    let owner: Element | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let hiddenAt = 0;
    // A tap focuses what it touches; that focus is not a reason to show a tip.
    let tapped = false;
    const restore = () => {
      if (owner && stash.has(owner)) {
        if (!owner.hasAttribute('title')) owner.setAttribute('title', stash.get(owner)!);
        owner.removeAttribute('data-btd-tip');
        stash.delete(owner);
      }
    };
    const hide = () => {
      clearTimeout(timer);
      if (owner) { restore(); owner = null; setTip((t) => { if (t) hiddenAt = Date.now(); return null; }); }
    };
    const show = (target: EventTarget | null, now = false) => {
      const found = tipOf(target);
      if (found?.owner === owner) return;
      hide();
      if (!found) return;
      owner = found.owner;
      // The browser shows `title` on its own; hold it aside while ours shows.
      if (owner.hasAttribute('title')) { stash.set(owner, owner.getAttribute('title')!); owner.removeAttribute('title'); owner.setAttribute('data-btd-tip', ''); }
      const reveal = () => { if (owner === found.owner && owner.isConnected) setTip(place(owner, found.text)); };
      if (now || Date.now() - hiddenAt < WARM) reveal(); else timer = setTimeout(reveal, DELAY);
    };
    const over = (e: PointerEvent) => { if (e.pointerType !== 'touch') show(e.target); };
    const out = (e: PointerEvent) => { if (owner && !(e.relatedTarget instanceof Node && owner.contains(e.relatedTarget))) hide(); };
    const focus = (e: FocusEvent) => { if (tapped) { tapped = false; return; } if (e.target instanceof Element && e.target.matches(':focus-visible')) show(e.target, true); };
    const down = (e: PointerEvent) => { tapped = e.pointerType === 'touch'; };
    const key = () => { tapped = false; };
    document.addEventListener('pointerover', over);
    document.addEventListener('pointerout', out);
    document.addEventListener('focusin', focus);
    document.addEventListener('focusout', hide);
    document.addEventListener('pointerdown', hide, true);
    document.addEventListener('keydown', hide, true);
    document.addEventListener('contextmenu', hide, true);
    window.addEventListener('scroll', hide, true);
    window.addEventListener('blur', hide);
    document.addEventListener('pointerdown', down, true);
    document.addEventListener('keydown', key, true);
    return () => {
      hide();
      document.removeEventListener('pointerover', over);
      document.removeEventListener('pointerout', out);
      document.removeEventListener('focusin', focus);
      document.removeEventListener('focusout', hide);
      document.removeEventListener('pointerdown', hide, true);
      document.removeEventListener('keydown', hide, true);
      document.removeEventListener('contextmenu', hide, true);
      window.removeEventListener('scroll', hide, true);
      window.removeEventListener('blur', hide);
      document.removeEventListener('pointerdown', down, true);
      document.removeEventListener('keydown', key, true);
    };
  }, []);
  if (!tip) return null;
  return <div role="tooltip" className="btd-tooltip" data-side={tip.side} ref={clamp} style={{ left: tip.x, top: tip.y }}>{tip.text}</div>;
}

/** Keeps a tip inside the window after it has its size. */
function clamp(node: HTMLDivElement | null) {
  if (!node) return;
  const box = node.getBoundingClientRect();
  const shift = box.left < 8 ? 8 - box.left : box.right > window.innerWidth - 8 ? window.innerWidth - 8 - box.right : 0;
  if (shift) node.style.translate = `${shift}px 0`;
}
