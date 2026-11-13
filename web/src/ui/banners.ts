/**
 * The page's one Geist Project Banner: operation errors that need resolving and
 * confirmations of destructive actions (docs/DESIGN.md#banner). Only one shows at a
 * time; a confirmation waits ahead of an error, and the newest error replaces an older one.
 */
import { useSyncExternalStore, type ReactNode } from 'react';
import type { BannerVariant } from './geist';

export type BannerState = { id: number; variant: BannerVariant; label: ReactNode;
  action: { label: string; run: () => void | Promise<unknown> }; cancel?: { label: string; run: () => void } };

let confirmation: BannerState | null = null;
let error: BannerState | null = null;
let next = 1;
const listeners = new Set<() => void>();
const emit = () => { for (const l of listeners) l(); };

export const currentBanner = () => confirmation ?? error;
export function useBanner(): BannerState | null {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, currentBanner, currentBanner);
}

/** An operation failed: say what and offer the action that fixes it (often Retry). */
export function showError(label: ReactNode, action: { label: string; run: () => void | Promise<unknown> }) {
  const id = next++;
  error = { id, variant: 'error', label, action: { label: action.label, run: async () => { await action.run(); if (error?.id === id) { error = null; emit(); } } } };
  emit();
}
export function clearError() { if (error) { error = null; emit(); } }

/**
 * Asks before a destructive action. Resolves true when the person confirms, false on
 * Cancel or when another confirmation replaces it.
 */
export function confirmAction({ label, confirm, variant = 'warning' }: { label: ReactNode; confirm: string; variant?: BannerVariant }): Promise<boolean> {
  return new Promise((resolve) => {
    const previous = confirmation;
    const id = next++;
    const done = (value: boolean) => { if (confirmation?.id === id) { confirmation = null; emit(); } resolve(value); };
    confirmation = { id, variant, label, action: { label: confirm, run: () => done(true) }, cancel: { label: 'Cancel', run: () => done(false) } };
    previous?.cancel?.run();
    emit();
  });
}
