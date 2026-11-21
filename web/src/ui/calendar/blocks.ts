/**
 * Time blocks for work items: a work item dragged onto the Day, 5 Days or Week grid becomes a
 * Google Calendar event at that time, linked to the item through Google's private extended
 * property `btdItem` (server/src/google.ts). Its length is the one used last for that item, else
 * an hour; dragging the block's bottom edge changes it. The block names the item and starts the
 * project timer on it (EventPanel.tsx, CalendarPage.tsx).
 */
import type { WorkItem } from '@btd/shared/work-items';
import type { EventDraft } from '../../api';

export const BLOCK_MINUTES = 60;
const KEY = 'btd.calendar.blocks';

/** The block length last used for an item, in minutes. */
export function blockLength(itemId: string): number {
  try { const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, number>; const m = saved[itemId]; if (m && m >= 15 && m <= 720) return m; } catch { /* None saved. */ }
  return BLOCK_MINUTES;
}
export function rememberLength(itemId: string, minutes: number) {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, number>;
    saved[itemId] = minutes;
    // The 200 used last are enough.
    const kept = Object.fromEntries(Object.entries(saved).slice(-200));
    localStorage.setItem(KEY, JSON.stringify(kept));
  } catch { /* Not kept. */ }
}

/** The event for a block: the item's name, its key in the notes, and the link to it. `dayStart` is local midnight of the day. */
export function blockDraft(item: Pick<WorkItem, 'id' | 'key' | 'name'>, dayStart: Date, startMinute: number, minutes: number, calendarId: string): EventDraft {
  const start = new Date(dayStart.getTime() + startMinute * 60_000), end = new Date(start.getTime() + minutes * 60_000);
  return { calendarId, title: item.name, description: `Time for ${item.key}, from btd.`, allDay: false, start: start.toISOString(), end: end.toISOString(), item: item.id };
}

/** The data type a dragged work item carries. */
export const ITEM_DRAG = 'application/x-btd-item';
/** The item being dragged now, since a drag's data cannot be read until the drop. */
export const dragging = { id: null as string | null };
