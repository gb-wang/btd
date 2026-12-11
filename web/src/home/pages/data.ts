/**
 * What the new shell's pages share (card 37): one Store and one ItemsStore for the signed-in session,
 * made on first use, so pages and MailReader need no props from the shell.
 */
import { useEffect, useSyncExternalStore } from 'react';
import { Store } from '../../store';
import { ItemsStore } from '../../ui/items/store';

let store: Store | undefined;
let shared: { store: Store; items: ItemsStore; token?: string } | undefined;
export function pageData() {
  store ??= new Store();
  const token = store.current.session?.token;
  if (!shared || shared.token !== token) {
    const sessionStore = store;
    shared = { store, token, items: new ItemsStore(() => sessionStore.api) };
  }
  return shared;
}
/** The work item feed, kept fresh while a page shows. */
export function useFeed() {
  const { items } = pageData();
  const feed = useSyncExternalStore(items.subscribe, items.snapshot).feed;
  useEffect(() => {
    void items.refresh();
    const stop = new AbortController(); void items.follow(stop.signal);
    return () => stop.abort();
  }, [items]);
  return feed;
}
