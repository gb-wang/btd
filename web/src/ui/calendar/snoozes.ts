/**
 * Reminders the owner dismissed or snoozed, kept in the browser (reminders.ts). A dismissed
 * reminder is left out of the schedule the shell holds; a snoozed one comes back as its own
 * reminder, `snooze:<id>`, at the new time. The Mac's and iPhone's notifications can snooze too:
 * the shell sends `btd:reminder-snoozed` (shell/src-tauri/src/notify.rs), which lands here, so the
 * next schedule keeps it. Entries older than a day are dropped.
 */
import type { Reminder } from '../../notifications';

const KEY = 'btd.reminders.v1';
const KEEP = 86_400_000;
type Saved = { dismissed: Record<string, number>; snoozed: Reminder[] };

let saved: Saved = read();
const listeners = new Set<() => void>();
function read(): Saved {
  try { const value = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Saved | null; if (value?.dismissed && Array.isArray(value.snoozed)) return value; } catch { /* Fresh. */ }
  return { dismissed: {}, snoozed: [] };
}
function write(next: Saved, now = Date.now()) {
  saved = { dismissed: Object.fromEntries(Object.entries(next.dismissed).filter(([, at]) => at > now - KEEP)), snoozed: next.snoozed.filter((r) => r.at > now - KEEP) };
  try { localStorage.setItem(KEY, JSON.stringify(saved)); } catch { /* Kept for this visit. */ }
  for (const l of listeners) l();
}

export const snoozes = {
  subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
  snapshot: () => saved,
  /** No more of this reminder: not shown, not scheduled. */
  dismiss(id: string, now = Date.now()) { write({ dismissed: { ...saved.dismissed, [id]: now }, snoozed: saved.snoozed.filter((r) => r.id !== id) }, now); },
  /** Again `minutes` from now, as `snooze:<id>`. */
  snooze(reminder: Reminder, minutes: number, now = Date.now()) {
    const id = original(reminder.id);
    const again: Reminder = { ...reminder, id: `snooze:${id}`, at: now + minutes * 60_000 };
    write({ dismissed: { ...saved.dismissed, [id]: now }, snoozed: [...saved.snoozed.filter((r) => r.id !== again.id), again] }, now);
  },
  reset() { write({ dismissed: {}, snoozed: [] }); },
};
const original = (id: string) => id.replace(/^(snooze:)+/, '');

/** The schedule less what was dismissed, with what was snoozed. */
export function applySnoozes(reminders: Reminder[], state: Saved, now: number): Reminder[] {
  const kept = reminders.filter((r) => !state.dismissed[r.id]);
  const back = state.snoozed.filter((r) => r.at > now && !state.dismissed[r.id]);
  return [...kept.filter((r) => !back.some((b) => b.id === r.id)), ...back].sort((a, b) => a.at - b.at);
}

// A snooze chosen on a system notification.
if (typeof window !== 'undefined') window.addEventListener('btd:reminder-snoozed', (event) => {
  const detail = (event as CustomEvent<{ id?: string; title?: string; body?: string; hash?: string; minutes?: number }>).detail;
  if (!detail?.id || !detail.minutes) return;
  snoozes.snooze({ id: detail.id, title: detail.title ?? 'Reminder', body: detail.body ?? '', hash: detail.hash, at: 0 }, detail.minutes);
});
