/** The update checker's last answer, for the notice and Settings › Version & health. */
import type { UpdateState } from '../updates';

let state: UpdateState = { server: null, status: 'checking' };
const listeners = new Set<() => void>();
export const updates = {
  set(next: UpdateState) { state = next; for (const l of listeners) l(); },
  subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
  snapshot: () => state,
};
