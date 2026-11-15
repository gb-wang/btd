/**
 * The calendar grid changing what it shows. Next and previous slide the old page out and the
 * new one in from the side it comes from. A change of view morphs: the part of one view that
 * the other shows grows or shrinks into place while the rest fades. Month to Week grows the
 * selected week's row into the week; Month to Day grows the selected day's cell; Week to Day
 * widens that day's header and all-day cell. The reverse runs the same way back.
 *
 * Both views move at once through a View Transition: a page turn scoped to the grid where the
 * browser has it, a morph always the document's, since Chrome aborts a grid-scoped transition
 * whose outgoing named part leaves the page (as Month's row does for Week). Without either the
 * new view eases in alone. Under reduced motion,
 * or when the grid is hidden (a phone), the change is simply applied.
 */
import { flushSync } from 'react-dom';
import type { CalendarMode } from './model';

export type PageMotion = 'next' | 'prev' | 'in' | 'out';
export type ViewState = { mode: CalendarMode; day: string; first: string };
type Scope = { startViewTransition?: (update: () => void) => ViewTransition };

const ZOOM: Record<CalendarMode, number> = { day: 0, week: 1, month: 2 };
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
    return [other === 'week' ? cell?.closest<HTMLElement>('.btd-month-row') ?? null : cell];
  }
  if (other === 'month') return [at('.btd-time-grid')];
  return [at(`[data-head-day="${day}"]`), at(`[data-allday-day="${day}"]`)];
}

const EASE = 'cubic-bezier(0.23, 1, 0.32, 1)';
const FALLBACK: Record<PageMotion, Keyframe[]> = {
  next: [{ translate: '24px 0', opacity: 0 }, { translate: '0 0', opacity: 1 }],
  prev: [{ translate: '-24px 0', opacity: 0 }, { translate: '0 0', opacity: 1 }],
  out: [{ scale: '1.02', opacity: 0 }, { scale: '1', opacity: 1 }],
  in: [{ scale: '0.98', opacity: 0 }, { scale: '1', opacity: 1 }],
};
let running: ViewTransition | null = null;

export function turnPage(surface: HTMLElement | null, from: ViewState, to: ViewState, apply: () => void) {
  const motion = pageMotion(from, to);
  if (!motion || !surface || !surface.getClientRects().length || matchMedia('(prefers-reduced-motion: reduce)').matches) { apply(); return; }
  const turning = motion === 'next' || motion === 'prev';
  const grid = surface.closest<HTMLElement>('.btd-calendar-grid');
  const scope: (Element & Scope) | null = turning && grid && (grid as Element & Scope).startViewTransition ? grid
    : (document as unknown as Scope).startViewTransition ? document.documentElement : null;
  if (!scope) {
    flushSync(apply);
    surface.animate(FALLBACK[motion], { duration: 280, easing: EASE });
    return;
  }
  // A second change while one runs finishes the first at once, so held arrow keys keep up.
  running?.skipTransition();
  const target = scope as HTMLElement;
  const named: HTMLElement[] = [];
  const name = (parts: (HTMLElement | null)[]) => parts.forEach((part, i) => { if (part) { part.style.viewTransitionName = MORPH[i]!; named.push(part); } });
  const unname = () => { for (const part of named.splice(0)) part.style.removeProperty('view-transition-name'); };
  target.dataset.btdPage = motion;
  // The surface is always named: the grid's own snapshot then stays still, and the morphing parts nest inside it.
  surface.style.viewTransitionName = 'btd-calendar-page';
  if (!turning) name(morphParts(surface, from.mode, to.mode, from.day));
  const start = scope === document.documentElement ? (document as unknown as Required<Scope>).startViewTransition.bind(document) : scope.startViewTransition!.bind(scope);
  const transition = running = start(() => {
    unname();
    flushSync(apply);
    if (!turning) name(morphParts(surface, to.mode, from.mode, to.day));
  });
  void transition.finished.finally(() => {
    unname();
    if (running !== transition) return;
    running = null;
    delete target.dataset.btdPage;
    surface.style.removeProperty('view-transition-name');
  });
}
