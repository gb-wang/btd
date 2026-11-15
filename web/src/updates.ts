import { BUILD, type BuildInfo } from '../../shared/lib/buildInfo';

export type { BuildInfo };
export const WEB_BUILD: BuildInfo = BUILD;
export type UpdateState = { server: BuildInfo | null; status: 'checking' | 'current' | 'available' | 'offline' | 'retry' };

export function isBuildInfo(value: unknown): value is BuildInfo {
  if (!value || typeof value !== 'object') return false;
  const info = value as BuildInfo;
  return typeof info.version === 'string' && typeof info.buildId === 'string' && info.buildId.length > 0
    && Number.isSafeInteger(info.buildNumber) && info.buildNumber >= 0
    && (info.revision === null || typeof info.revision === 'string' && /^[0-9a-f]{40}$/.test(info.revision)) && typeof info.dirty === 'boolean'
    && (info.builtAt === null || typeof info.builtAt === 'string');
}

/** Also reload on rollbacks. Build identity, rather than numeric ordering, is authoritative. */
export function needsUpdate(local: BuildInfo, remote: BuildInfo): boolean {
  return local.buildId !== 'development' && remote.buildId !== 'development'
    && (local.revision !== remote.revision || local.buildId !== remote.buildId);
}

/**
 * Asks the service worker (public/sw.js) to fetch the server's build whole. True when it has, or
 * when no worker controls the page, so a plain reload reaches the server.
 */
export async function workerHasBuild(timeoutMs = 120_000): Promise<boolean> {
  const worker = typeof navigator !== 'undefined' ? navigator.serviceWorker?.controller : null;
  if (!worker) return true;
  return new Promise<boolean>((done) => {
    const channel = new MessageChannel();
    const timer = setTimeout(() => done(false), timeoutMs);
    channel.port1.onmessage = (event) => { clearTimeout(timer); done(!!(event.data as { ok?: boolean })?.ok); };
    worker.postMessage({ type: 'update' }, [channel.port2]);
  });
}

export function startUpdates(options: { busy: () => boolean; changed: (state: UpdateState) => void; intervalMs?: number }) {
  let state: UpdateState = { server: null, status: 'checking' };
  let checking = false;
  let reloading = false;
  const drafts = new Set<HTMLInputElement | HTMLTextAreaElement | HTMLElement>();
  const guardKey = 'btd.update.attempt';
  const notify = () => options.changed(state);
  const hasDraft = () => {
    for (const field of drafts) {
      if (!field.isConnected && !field.closest('.btd-capture-wrap')) { drafts.delete(field); continue; }
      const value = field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement ? field.value : field.textContent;
      if (value?.trim()) return true;
      drafts.delete(field);
    }
    return false;
  };
  const input = (event: Event) => {
    const field = event.target;
    if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement || field instanceof HTMLElement && field.isContentEditable) drafts.add(field);
  };
  document.addEventListener('input', input, true);
  let preparing = false;
  async function reload(): Promise<void> {
    if (!state.server || reloading || preparing || options.busy() || hasDraft() || document.visibilityState !== 'visible') return;
    // The service worker serves the UI from its cache, so it fetches the new build whole first;
    // if that fails (offline), the next check tries again.
    preparing = true;
    const ready = await workerHasBuild().finally(() => { preparing = false; });
    if (!ready) { state = { ...state, status: 'retry' }; notify(); return; }
    // A stale proxy must not trap the tab in an endless reload loop.
    try {
      if (sessionStorage.getItem(guardKey) === state.server.buildId) { state = { ...state, status: 'retry' }; notify(); return; }
      sessionStorage.setItem(guardKey, state.server.buildId);
    } catch { state = { ...state, status: 'retry' }; notify(); return; }
    reloading = true;
    window.location.reload();
  }
  async function check(): Promise<void> {
    if (checking || reloading) return;
    checking = true;
    try {
      const response = await fetch('/api/version', { cache: 'no-store', signal: AbortSignal.timeout(10000) });
      if (!response.ok) throw new Error('Version check unavailable');
      const server: unknown = await response.json();
      if (!isBuildInfo(server)) throw new Error('Invalid build information');
      state = { server, status: needsUpdate(WEB_BUILD, server) ? 'available' : 'current' };
      if (state.status === 'current') { try { sessionStorage.removeItem(guardKey); } catch {} }
      notify();
      if (state.status === 'available') await reload();
    } catch { state = { ...state, status: 'offline' }; notify(); }
    finally { checking = false; }
  }
  const activated = () => { if (document.visibilityState === 'visible') void check(); };
  window.addEventListener('focus', activated);
  window.addEventListener('online', activated);
  document.addEventListener('visibilitychange', activated);
  const timer = setInterval(() => void check(), options.intervalMs ?? 60000);
  void check();
  return { check, reload, get current() { return state; }, stop() {
    clearInterval(timer); document.removeEventListener('input', input, true);
    window.removeEventListener('focus', activated); window.removeEventListener('online', activated);
    document.removeEventListener('visibilitychange', activated);
  } };
}
