/**
 * The browser's copy of the work items: one feed from the server, brought up to date when the
 * server's change stream says something changed (after the first load, only the changed items
 * travel; see WorkItems.feed's `since`). Writes go straight to the server and the
 * reply replaces the item. A change is shown at once and put back if the server refuses,
 * as Plane does; there is no offline queue.
 */
import type { WorkItem, WorkItemFeed } from '@btd/shared/work-items';
import type { BtdClient } from '../../api';

export type ItemsState = { feed: WorkItemFeed | null; loading: boolean; error: string | null };
export type ItemPatch = Partial<Pick<WorkItem, 'project_id' | 'name' | 'description' | 'state_id' | 'priority' | 'label_ids' | 'parent_id' | 'start_date' | 'target_date' | 'sort_order'>>;

const message = (error: unknown) => error instanceof Error ? error.message : String(error);

/**
 * The feed with a delta applied: changed items replace or join, removed ones go, in the
 * server's order (project, sort order, sequence). Projects, states and labels come whole.
 * An unchanged feed keeps its items array, so nothing that depends on it redraws.
 */
export function merge(feed: WorkItemFeed, delta: WorkItemFeed, removed: string[]): WorkItemFeed {
  let items = feed.items;
  if (delta.items.length || removed.length) {
    const gone = new Set([...removed, ...delta.items.map((i) => i.id)]);
    items = [...feed.items.filter((i) => !gone.has(i.id)), ...delta.items]
      .sort((a, b) => a.project_id < b.project_id ? -1 : a.project_id > b.project_id ? 1 : a.sort_order - b.sort_order || a.sequence_id - b.sequence_id);
  }
  return { projects: delta.projects, states: delta.states, labels: delta.labels, items };
}

export class ItemsStore {
  private state: ItemsState = { feed: null, loading: false, error: null };
  private listeners = new Set<() => void>();
  private refreshing: Promise<void> | null = null;
  private again = false;
  /** Called with a message when a write is refused. */
  onError: (message: string) => void = () => {};

  constructor(private readonly api: () => BtdClient) {}

  private readonly created = new Set<string>();
  /** Whether this tab created the item a moment ago, so its row can enter instead of appear. */
  isFresh(id: string): boolean { return this.created.has(id); }

  get current(): ItemsState { return this.state; }
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  snapshot = () => this.state;
  private set(patch: Partial<ItemsState>) { this.state = { ...this.state, ...patch }; for (const l of this.listeners) l(); }

  /** Where the copy is up to on the server; null until a whole feed has arrived. */
  private cursor: string | null = null;

  /**
   * Brings the feed up to date: the whole feed the first time, then only the items changed
   * since the last answer. Calls made while one runs share it, and one more run follows.
   */
  refresh(): Promise<void> {
    if (this.refreshing) { this.again = true; return this.refreshing; }
    this.set({ loading: true });
    this.refreshing = (async () => {
      do {
        this.again = false;
        try {
          const since = this.state.feed ? this.cursor : null;
          const answer = await this.api().workItemChanges(since);
          const { cursor, full, removed, ...feed } = answer;
          this.cursor = cursor ?? null;
          this.set({ feed: full === false && this.state.feed ? merge(this.state.feed, feed, removed ?? []) : feed, error: null });
        }
        catch (error) { this.set({ error: message(error) }); }
      } while (this.again);
    })().finally(() => { this.refreshing = null; this.set({ loading: false }); });
    return this.refreshing;
  }

  /** Follows the server's change stream until `signal` aborts, reconnecting after a pause. */
  async follow(signal: AbortSignal): Promise<void> {
    while (!signal.aborted) {
      try { await this.api().listen(() => void this.refresh(), signal); }
      catch { /* Offline or signed out: try again shortly. */ }
      if (signal.aborted) return;
      await new Promise((resolve) => setTimeout(resolve, 5000));
      void this.refresh();
    }
  }

  private replace(item: WorkItem) {
    const feed = this.state.feed;
    if (!feed) return;
    const exists = feed.items.some((i) => i.id === item.id);
    this.set({ feed: { ...feed, items: exists ? feed.items.map((i) => i.id === item.id ? item : i) : [...feed.items, item] } });
  }

  async create(input: ItemPatch & { project_id: string; name: string }): Promise<WorkItem | null> {
    try {
      const { item } = await this.api().workItemWrite('create', { id: crypto.randomUUID(), ...input });
      this.created.add(item.id);
      setTimeout(() => this.created.delete(item.id), 1000);
      this.replace(item);
      // The parent's sub-item count comes from the server.
      if (item.parent_id) void this.refresh();
      return item;
    } catch (error) { this.onError(message(error)); return null; }
  }

  /** Shows the change at once; puts the item back if the server refuses. */
  async update(id: string, patch: ItemPatch): Promise<WorkItem | null> {
    const before = this.state.feed?.items.find((i) => i.id === id);
    if (before) this.replace({ ...before, ...patch });
    try {
      const { item } = await this.api().workItemWrite('update', { id, ...patch });
      this.replace(item);
      // A move to another project changes the key, the state and the sub-items' parent.
      if (patch.project_id) void this.refresh();
      return item;
    } catch (error) {
      if (before) this.replace(before);
      this.onError(message(error));
      return null;
    }
  }

  async archive(id: string): Promise<boolean> { return this.drop(id, () => this.api().workItemWrite('archive', { id })); }
  async remove(id: string): Promise<boolean> { return this.drop(id, () => this.api().deleteWorkItem(id)); }
  private async drop(id: string, run: () => Promise<unknown>): Promise<boolean> {
    try {
      await run();
      const feed = this.state.feed;
      if (feed) this.set({ feed: { ...feed, items: feed.items.filter((i) => i.id !== id) } });
      void this.refresh();
      return true;
    } catch (error) { this.onError(message(error)); return false; }
  }

  async createLabel(projectId: string, name: string) {
    try {
      const { label } = await this.api().labelWrite('create', { project_id: projectId, name });
      await this.refresh();
      return label;
    } catch (error) { this.onError(message(error)); return null; }
  }
}
