/**
 * The calendar grid changing what it shows. Next and previous push: the old page leaves by one
 * side while the new one arrives from the other, as one strip. A two-finger swipe drags the page
 * with the fingers first (dragPage), and the push carries on from where they left it; a swipe
 * that stops short settles back (releasePage). A change of view morphs: the part of one view that
 * the other shows grows or shrinks into place while the rest fades. Month to Week grows the
 * selected week's row into the week; Month to Day grows the selected day's cell; Week to Day
 * widens that day's header and all-day cell. The reverse runs the same way back.
 *
 * The push moves a still copy of the old page and the real new one (transforms and opacity only),
 * so it runs in every browser and in the Mac shell. The morph is a View Transition on the
 * document, since Chrome aborts a grid-scoped one whose outgoing named part leaves the page (as
 * Month's row does for Week); without View Transitions the new view eases in alone. Under reduced
 * motion, or when the grid is hidden (a phone), the change is simply applied.
 */
import { flushSync } from 'react-dom';
import type { CalendarMode } from './model';

export type PageMotion = 'next' | 'prev' | 'in' | 'out';
export type ViewState = { mode: CalendarMode; day: string; first: string };
type Scope = { startViewTransition?: (update: () => void) => ViewTransition };

const ZOOM: Record<CalendarMode, number> = { day: 0, fiveDay: 1, week: 2, month: 3 };
/** How the grid moves from one view to another, or null when it shows the same days. */
export function pageMotion(from: { mode: CalendarMode; first: string }, to: { mode: CalendarMode; first: string }): PageMotion | null {
  if (from.mode !== to.mode) return ZOOM[to.mode] > ZOOM[from.mode] ? 'out' : 'in';
  return from.first === to.first ? null : to.first > from.first ? 'next' : 'prev';
}

/** The names the morphing parts share across the two views; their CSS is in components.css. */
const MORPH = ['btd-calendar-morph', 'btd-calendar-morph-2'] as const;
/** The parts of `mode` that become `other`, in MORPH order. */
export function morphParts(root: ParentNode, mode: CalendarMode, other: CalendarMode, day: string): (HTMLElement | null)[] {
  const at = (selector: string) => root.querySelector<HTMLElement>(selector);
  if (mode === 'month') {
    const cell = at(`[data-grid-day="${day}"]`);
    return [other === 'week' || other === 'fiveDay' ? cell?.closest<HTMLElement>('.btd-month-row') ?? null : cell];
  }
  if (other === 'month') return [at('.btd-time-grid')];
  return [at(`[data-head-day="${day}"]`), at(`[data-allday-day="${day}"]`)];
}

const EASE = 'cubic-bezier(0.23, 1, 0.32, 1)';
const PUSH_EASE = 'cubic-bezier(0.32, 0.72, 0, 1)';
const PUSH_MS = 360;
const FALLBACK: Record<'in' | 'out', Keyframe[]> = {
  out: [{ scale: '1.02', opacity: 0 }, { scale: '1', opacity: 1 }],
  in: [{ scale: '0.98', opacity: 0 }, { scale: '1', opacity: 1 }],
};
let running: ViewTransition | null = null;
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** How far sideways, in px, the page has been dragged. */
const dragged = (surface: HTMLElement) => parseFloat(surface.style.translate) || 0;
/** A swipe under way: the page follows the fingers by `dx` px (positive towards the next page). */
export function dragPage(surface: HTMLElement | null, dx: number) {
  if (!surface || push || calm()) return;
  surface.style.translate = `${-dx}px 0`;
}
/** A swipe that stopped short of turning the page: it settles back. */
export function releasePage(surface: HTMLElement | null) {
  if (!surface) return;
  const x = dragged(surface);
  surface.style.removeProperty('translate');
  if (x) surface.animate([{ translate: `${x}px 0` }, { translate: '0 0' }], { duration: 200, easing: EASE });
}

let push: { ghost: HTMLElement; animations: Animation[]; at: number } | null = null;
function endPush() {
  if (!push) return;
  const { ghost, animations } = push;
  push = null;
  for (const animation of animations) animation.cancel();
  ghost.remove();
}
/** Next (1) or previous (-1): a still copy of the old page leaves as the new page follows it in. */
function pushPage(surface: HTMLElement, direction: 1 | -1, apply: () => void) {
  // Turning again straight away (held arrow keys) is instant, so the grid keeps up.
  const hurried = !!push && performance.now() - push.at < 180;
  endPush();
  const x = dragged(surface);
  surface.style.removeProperty('translate');
  const host = surface.parentElement;
  if (hurried || !host) { apply(); return; }
  const ghost = surface.cloneNode(true) as HTMLElement;
  ghost.inert = true;
  ghost.setAttribute('aria-hidden', 'true');
  ghost.style.cssText = 'position:absolute;inset:0;pointer-events:none;';
  const scrollers = '.overflow-y-auto';
  const tops = [...surface.querySelectorAll(scrollers)].map((node) => node.scrollTop);
  host.append(ghost);
  ghost.querySelectorAll(scrollers).forEach((node, i) => { node.scrollTop = tops[i] ?? 0; });
  flushSync(apply);
  const width = surface.offsetWidth, timing = { duration: PUSH_MS, easing: PUSH_EASE };
  const animations = [
    ghost.animate([{ translate: `${x}px 0`, opacity: 1 }, { translate: `${-direction * width}px 0`, opacity: 0.3 }], { ...timing, fill: 'forwards' }),
    surface.animate([{ translate: `${direction * width + x}px 0` }, { translate: '0 0' }], timing),
  ];
  const mine = push = { ghost, animations, at: performance.now() };
  void animations[0]!.finished.then(() => { if (push === mine) endPush(); }, () => {});
}

export function turnPage(surface: HTMLElement | null, from: ViewState, to: ViewState, apply: () => void) {
  const motion = pageMotion(from, to);
  if (!motion || !surface || !surface.getClientRects().length || calm()) { if (surface) surface.style.removeProperty('translate'); endPush(); apply(); return; }
  if (motion === 'next' || motion === 'prev') { pushPage(surface, motion === 'next' ? 1 : -1, apply); return; }
  endPush();
  surface.style.removeProperty('translate');
  const start = (document as unknown as Scope).startViewTransition?.bind(document);
  if (!start) {
    flushSync(apply);
    surface.animate(FALLBACK[motion], { duration: 280, easing: EASE });
    return;
  }
  // A second change while one runs finishes the first at once.
  running?.skipTransition();
  const target = document.documentElement;
  const named: HTMLElement[] = [];
  const name = (parts: (HTMLElement | null)[]) => parts.forEach((part, i) => { if (part) { part.style.viewTransitionName = MORPH[i]!; named.push(part); } });
  const unname = () => { for (const part of named.splice(0)) part.style.removeProperty('view-transition-name'); };
  target.dataset.btdPage = motion;
  // The surface is always named: the grid's own snapshot then stays still, and the morphing parts nest inside it.
  surface.style.viewTransitionName = 'btd-calendar-page';
  name(morphParts(surface, from.mode, to.mode, from.day));
  const transition = running = start(() => {
    unname();
    flushSync(apply);
    name(morphParts(surface, to.mode, from.mode, to.day));
  });
  void transition.finished.finally(() => {
    unname();
    if (running !== transition) return;
    running = null;
    delete target.dataset.btdPage;
    surface.style.removeProperty('view-transition-name');
  });
}
