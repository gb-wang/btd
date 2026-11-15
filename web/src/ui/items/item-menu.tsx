/**
 * A work item's context menu, the same wherever the item shows: the dashboard feed, the list and
 * the board, and the calendar (docs/DESIGN.md#context-menus). Open it, finish it, time it, set its
 * properties, copy it, or archive and delete it, without opening the item first.
 */
import { useContext, useSyncExternalStore } from 'react';
import { PRIORITIES, isClosedGroup, type WorkItem, type WorkItemFeed } from '@btd/shared/work-items';
import type { ItemsStore } from './store';
import type { TimerStore } from '../timer/store';
import { TimerContext } from '../timer/context';
import { PRIORITY_TITLES, localDay, orderedStates, toggledState } from './model';
import { PriorityIcon, StateIcon } from './properties';
import { moveRow } from './motion';
import { confirmAction } from '../banners';
import { copyText, groups, nextMonday, plusDays, type MenuEntries } from '../menu/model';
import { menu } from '../menu/ContextMenu';

export type ItemMenuContext = {
  feed: WorkItemFeed; store: ItemsStore; onOpen: (id: string) => void;
  timer?: TimerStore | null;
  /** The item the timer is running on. */
  timing?: string | null;
  today?: string;
};

const short = (day: string) => new Date(day + 'T12:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
export const itemLink = (id: string) => `${location.origin}${location.pathname}#items/${id}`;

export function itemMenu(item: WorkItem, { feed, store, onOpen, timer, timing, today = localDay() }: ItemMenuContext): MenuEntries {
  const states = orderedStates(feed.states.filter((s) => s.project_id === item.project_id));
  const state = states.find((s) => s.id === item.state_id);
  const closed = state ? isClosedGroup(state.group) : false;
  const project = feed.projects.find((p) => p.id === item.project_id);
  const labels = feed.labels.filter((l) => l.project_id === item.project_id);
  const toggled = toggledState(item, feed.states);
  const set = (patch: Parameters<ItemsStore['update']>[1]) => moveRow(item.id, () => void store.update(item.id, patch));
  const overdue = !closed && !!item.target_date && item.target_date < today;
  const due = (label: string, day: string | null): MenuEntries[number] => ({ label, detail: day ? short(day) : undefined, selected: item.target_date === day, run: () => set({ target_date: day }) });
  return groups(
    [{ label: 'Open', keys: 'Enter', run: () => onOpen(item.id) }],
    [
      toggled && { label: closed ? 'Reopen' : 'Mark Done', run: () => set({ state_id: toggled }) },
      overdue && { label: 'Move to Today', run: () => set({ target_date: today }) },
      timer && project && (timing === item.id
        ? { label: 'Stop Timer', run: () => timer.stop() }
        : { label: 'Start Timer', disabled: closed, run: () => timer.start(project.identifier, item.id, '') }),
    ],
    [
      { kind: 'submenu', label: 'State', detail: state?.name, items: states.map((s) => ({ label: s.name, icon: <StateIcon state={s} />, selected: s.id === item.state_id, run: () => set({ state_id: s.id }) })) },
      { kind: 'submenu', label: 'Priority', detail: PRIORITY_TITLES[item.priority], items: PRIORITIES.map((p) => ({ label: PRIORITY_TITLES[p], icon: <PriorityIcon priority={p} />, selected: item.priority === p, run: () => set({ priority: p }) })) },
      { kind: 'submenu', label: 'Due Date', detail: item.target_date ? short(item.target_date) : undefined, items: [
        due('Today', today), due('Tomorrow', plusDays(today, 1)), due('Next Week', nextMonday(today)),
        { kind: 'separator' },
        { label: 'No Due Date', disabled: !item.target_date, run: () => set({ target_date: null, ...(item.start_date ? { start_date: null } : {}) }) },
      ] },
      labels.length > 0 && { kind: 'submenu', label: 'Labels', detail: item.label_ids.length ? String(item.label_ids.length) : undefined, items: labels.map((l) => ({
        kind: 'check' as const, label: l.name, icon: <span className="size-2 rounded-full" style={{ background: l.color }} />, checked: item.label_ids.includes(l.id),
        // Read the item again: an earlier tick in this menu already changed it.
        run: (on: boolean) => { const now = store.current.feed?.items.find((i) => i.id === item.id) ?? item; void store.update(item.id, { label_ids: on ? [...new Set([...now.label_ids, l.id])] : now.label_ids.filter((x) => x !== l.id) }); },
      })) },
    ],
    [
      { label: 'Copy Link', run: () => copyText(itemLink(item.id)) },
      { label: 'Copy Key', detail: item.key, run: () => copyText(item.key) },
      { label: 'Copy Title', run: () => copyText(item.name) },
    ],
    [
      { label: 'Archive', disabled: !closed, detail: closed ? undefined : 'when done', run: () => store.archive(item.id) },
      { label: 'Delete', danger: true, run: async () => {
        if (await confirmAction({ variant: 'error', label: `Delete ${item.key}? Its sub-items stay, without a parent. This cannot be undone.`, confirm: 'Delete Work Item' })) await store.remove(item.id);
      } },
    ],
  );
}

const none = () => () => {};
/** `onContextMenu` for a work item's row, card or entry. */
export function useItemMenu(feed: WorkItemFeed, store: ItemsStore, onOpen: (id: string) => void) {
  const timer = useContext(TimerContext);
  const timing = useSyncExternalStore(timer?.subscribe ?? none, () => timer?.snapshot().state?.active?.itemId ?? null);
  return (item: WorkItem) => menu(() => itemMenu(item, { feed, store, onOpen, timer, timing }));
}
