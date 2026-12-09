/**
 * Quiet Geist shared helpers (DESIGN.md v1.2, HANDOFF.md):
 * - Clip-path selection washes (`SHAPES`, `place`) using offsetLeft/offsetTop so entrance transforms never skew measurement.
 * - Pointer/keyboard input mode helper (`isKeyInput`).
 */

export const IND_OX = 16;
export const IND_OY = 8; // must match .ind { inset: -8px -16px }

export type WashShape = 'word' | 'rail' | 'mini' | 'cell' | 'cellPhone' | 'day';

export const SHAPES: Record<WashShape, (e: HTMLElement) => [number, number, number, number, number]> = {
  word: (e) => [e.offsetLeft - 10, e.offsetTop - 4, e.offsetWidth + 20, e.offsetHeight + 8, 10],
  rail: (e) => [e.offsetLeft - 10, e.offsetTop, e.offsetWidth + 20, e.offsetHeight, 10],
  mini: (e) => [e.offsetLeft + (e.offsetWidth - 28) / 2, e.offsetTop + (e.offsetHeight - 28) / 2, 28, 28, 10],
  cell: (e) => [e.offsetLeft - 8, e.offsetTop + 4, e.offsetWidth, e.offsetHeight - 8, 14],
  cellPhone: (e) => [e.offsetLeft + 3, e.offsetTop + 4, e.offsetWidth - 6, e.offsetHeight - 8, 10],
  day: (e) => [e.offsetLeft - 8, e.offsetTop - 4, e.offsetWidth - 4, e.offsetHeight - 2, 10],
};

export function place(ind: HTMLElement | null, el: HTMLElement | null, how: WashShape = 'word'): void {
  if (!ind || !el) {
    if (ind) ind.style.opacity = '0';
    return;
  }
  const [x, y, w, h, r] = SHAPES[how](el);
  const W = ind.offsetWidth;
  const H = ind.offsetHeight;
  const l = x + IND_OX;
  const t = y + IND_OY;
  ind.style.clipPath = `inset(${t.toFixed(1)}px ${(W - l - w).toFixed(1)}px ${(H - t - h).toFixed(1)}px ${l.toFixed(1)}px round ${r}px)`;
  ind.style.opacity = '1';
  if (!('ready' in ind.dataset) && typeof requestAnimationFrame !== 'undefined') {
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (ind.isConnected) ind.dataset.ready = '';
    }));
  }
}

export function isKeyInput(node?: Element | null): boolean {
  const root = node?.closest('.btd-home') ?? (typeof document !== 'undefined' ? document.querySelector('.btd-home') : null);
  return root?.getAttribute('data-input') === 'key';
}
