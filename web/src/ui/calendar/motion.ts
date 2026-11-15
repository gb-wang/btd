/**
 * The calendar grid turning a page. Next and previous slide the old page out and the new one
 * in from the side it comes from; changing view zooms (Day, Week, Month go out, the reverse
 * goes in). Both pages move at once through a View Transition scoped to the grid where the
 * browser has it, else the whole document's; without either the new page eases in alone.
 * Under reduced motion, or when the grid is hidden (a phone), the change is simply applied.
 */
import { flushSync } from 'react-dom';
import type { CalendarMode } from './model';

export type PageMotion = 'next' | 'prev' | 'in' | 'out';
type Scope = { startViewTransition?: (update: () => void) => ViewTransition };

const ZOOM: Record<CalendarMode, number> = { day: 0, week: 1, month: 2 };
/** How the grid moves from one view to another, or null when it shows the same days. */
export function pageMotion(from: { mode: CalendarMode; first: string }, to: { mode: CalendarMode; first: string }): PageMotion | null {
  if (from.mode !== to.mode) return ZOOM[to.mode] > ZOOM[from.mode] ? 'out' : 'in';
  return from.first === to.first ? null : to.first > from.first ? 'next' : 'prev';
}

const EASE = 'cubic-bezier(0.23, 1, 0.32, 1)';
const FALLBACK: Record<PageMotion, Keyframe[]> = {
  next: [{ translate: '24px 0', opacity: 0 }, { translate: '0 0', opacity: 1 }],
  prev: [{ translate: '-24px 0', opacity: 0 }, { translate: '0 0', opacity: 1 }],
  out: [{ scale: '1.02', opacity: 0 }, { scale: '1', opacity: 1 }],
  in: [{ scale: '0.98', opacity: 0 }, { scale: '1', opacity: 1 }],
};
let running: ViewTransition | null = null;

export function turnPage(surface: HTMLElement | null, motion: PageMotion | null, apply: () => void) {
  if (!motion || !surface || !surface.getClientRects().length || matchMedia('(prefers-reduced-motion: reduce)').matches) { apply(); return; }
  const grid = surface.closest<HTMLElement>('.btd-calendar-grid');
  const scope: (Element & Scope) | null = grid && (grid as Element & Scope).startViewTransition ? grid
    : (document as unknown as Scope).startViewTransition ? document.documentElement : null;
  if (!scope) {
    flushSync(apply);
    surface.animate(FALLBACK[motion], { duration: 280, easing: EASE });
    return;
  }
  // A second turn while one runs finishes the first at once, so held arrow keys keep up.
  running?.skipTransition();
  const target = scope as HTMLElement;
  target.dataset.btdPage = motion;
  surface.style.viewTransitionName = 'btd-calendar-page';
  const start = scope === document.documentElement ? (document as unknown as Required<Scope>).startViewTransition.bind(document) : scope.startViewTransition!.bind(scope);
  const transition = running = start(() => flushSync(apply));
  void transition.finished.finally(() => {
    if (running !== transition) return;
    running = null;
    delete target.dataset.btdPage;
    surface.style.removeProperty('view-transition-name');
  });
}
