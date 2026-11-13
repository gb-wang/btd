import { flushSync } from 'react-dom';

const NAME = 'btd-moving-row';
const rowOf = (id: string) => document.querySelector<HTMLElement>(`[data-item-id="${CSS.escape(id)}"]`);

type Scope = { startViewTransition?: (update: () => void) => ViewTransition };

/**
 * Applies a change that can move a work item to another group, and lets that one row
 * glide there. The transition is scoped to the list or board, so only it is captured,
 * and only the moving row is named, so the rest snaps. Without scoped View Transitions
 * or under reduced motion the change is simply applied.
 */
export function moveRow(id: string, apply: () => void) {
  const from = typeof document === 'undefined' ? null : rowOf(id);
  const scope = from?.closest('.btd-motion-scope') as (Element & Scope) | null | undefined;
  if (!from || !scope?.startViewTransition || matchMedia('(prefers-reduced-motion: reduce)').matches) { apply(); return; }
  from.style.viewTransitionName = NAME;
  const transition = scope.startViewTransition(() => {
    from.style.removeProperty('view-transition-name');
    flushSync(apply);
    const to = rowOf(id);
    if (to) to.style.viewTransitionName = NAME;
  });
  void transition.finished.finally(() => rowOf(id)?.style.removeProperty('view-transition-name'));
}
