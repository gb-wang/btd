/**
 * The Agents tab: the owner's rakazo instance, framed through btd's rakazo front in btd's skin
 * (server/src/rakazo, docs/RAKAZO.md). rakazo keeps its own routes, sign-in and state; btd keeps
 * only the route the frame last reported, so the tab reopens where it was. Rakazo's settings open
 * in btd › Settings › Agents instead of over the chat (web/src/ui/settings/RakazoSettings.tsx).
 */
import { useEffect, useRef, useState } from 'react';
import { rakazoFrameUrl, rakazoRoute, rakazoSettingsRoute, withoutRakazoSettings, type RakazoStatus } from '@btd/shared/rakazo';
import type { BtdClient } from '../../api';
import { Button, EmptyState } from '../primitives';
import { Banner } from '../geist';
import { rakazoNotificationsOn, showNotification } from '../../notifications';

export const RAKAZO_ROUTE_KEY = 'btd.rakazo.route';
const ROUTE_KEY = RAKAZO_ROUTE_KEY;
const DISMISS_KEY = 'btd.rakazo.newer-dismissed';
const read = (key: string) => { try { return localStorage.getItem(key); } catch { return null; } };
const write = (key: string, value: string) => { try { localStorage.setItem(key, value); } catch { /* a private window */ } };

const known = new WeakMap<BtdClient, RakazoStatus>();
const asking = new WeakMap<BtdClient, Promise<RakazoStatus>>();
/**
 * Asks btd where rakazo is, once at a time per client, and remembers the answer for the tab.
 * The app asks right after sign-in, so Agents opens on a known address; the first answer also
 * warms the connection to the front.
 */
export function loadRakazoStatus(client: BtdClient): Promise<RakazoStatus> {
  const pending = asking.get(client);
  if (pending) return pending;
  const promise = client.rakazoStatus().then((status) => {
    const first = !known.has(client);
    known.set(client, status);
    if (first && status.url && typeof document !== 'undefined') {
      const link = Object.assign(document.createElement('link'), { rel: 'preconnect', href: new URL(status.url).origin });
      document.head.append(link);
    }
    return status;
  }).finally(() => asking.delete(client));
  asking.set(client, promise);
  return promise;
}

/**
 * The rakazo status: the last known answer at once, then a fresh one behind it. `undefined` while
 * nothing is known yet, null when the route itself failed.
 */
export function useRakazoStatus(api: () => BtdClient): [RakazoStatus | null | undefined, () => void] {
  const [status, setStatus] = useState<RakazoStatus | null | undefined>(() => known.get(api()));
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    const client = api();
    loadRakazoStatus(client).then((s) => { if (live) setStatus(s); }, () => { if (live) setStatus(known.get(client) ?? null); });
    return () => { live = false; };
  }, [api, attempt]);
  return [status, () => { setStatus(undefined); setAttempt((n) => n + 1); }];
}

/** btd › Settings › Agents at one of rakazo's settings sections. */
export function openRakazoSettings(section: string, space: string | null = null) {
  const next = new URLSearchParams({ settings: 'agents', section });
  if (space) next.set('space', space);
  history.replaceState(history.state, '', `${location.pathname}?${next}${location.hash}`);
  location.hash = '#settings';
}

/** The frame's page title as the header's context: rakazo's own name is dropped, so a chat reads as itself. */
export function rakazoContext(title: string, instance: string | null): string | null {
  const names = ['rakazo', instance ?? ''].filter(Boolean).map((n) => n.toLowerCase());
  const parts = title.split(/\s+[-–—|·]\s+/).map((p) => p.trim()).filter((p) => p && !names.includes(p.toLowerCase()));
  return parts.join(' · ') || null;
}

/**
 * A notification rakazo raised inside the frame. Rakazo uses the web's Notification API, which
 * the shells' web views lack, so skin.js stands in for it and posts each one to btd.
 */
export function rakazoNotification(data: unknown): { id: string; title: string; body: string } | null {
  if (!data || typeof data !== 'object' || (data as { source?: unknown }).source !== 'btd-rakazo') return null;
  const n = (data as { notification?: unknown }).notification as { id?: unknown; title?: unknown; body?: unknown } | undefined;
  if (!n || typeof n.id !== 'string' || typeof n.title !== 'string') return null;
  return { id: n.id.slice(0, 100), title: n.title.slice(0, 200), body: typeof n.body === 'string' ? n.body.slice(0, 1000) : '' };
}

export function RakazoTab({ status, onRetry, onTitle }: { status: RakazoStatus; onRetry: () => void; onTitle?: (title: string) => void }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const front = status.url!;
  // The first address is decided once: later routes come from the frame itself and must not reload it.
  const [src] = useState(() => { const stored = read(ROUTE_KEY); return rakazoFrameUrl(front, stored && withoutRakazoSettings(stored)); });
  const [dismissed, setDismissed] = useState(() => read(DISMISS_KEY) === status.build);
  useEffect(() => {
    const origin = new URL(front).origin;
    const onMessage = (event: MessageEvent) => {
      const own = frame.current?.contentWindow;
      if (event.origin !== origin || !own || event.source !== own) return;
      const note = rakazoNotification(event.data);
      if (note) { if (rakazoNotificationsOn()) showNotification({ id: `rakazo:${note.id}`, title: note.title, body: note.body, hash: '#agents' }); return; }
      const route = rakazoRoute(event.data);
      if (!route) return;
      onTitle?.(route.title);
      const settings = rakazoSettingsRoute(route.path);
      if (settings.kind !== 'section') { write(ROUTE_KEY, route.path); return; }
      // Rakazo's gear, menus and links to its settings open btd's Settings › Agents at that section.
      write(ROUTE_KEY, withoutRakazoSettings(route.path));
      openRakazoSettings(settings.section, settings.space);
    };
    // A click on one of rakazo's notifications runs rakazo's own handler, which opens that chat.
    const onClick = (event: Event) => {
      const id = (event as CustomEvent<{ id?: string }>).detail?.id;
      if (id?.startsWith('rakazo:')) frame.current?.contentWindow?.postMessage({ source: 'btd', notificationClick: id.slice('rakazo:'.length) }, origin);
    };
    addEventListener('message', onMessage);
    addEventListener('btd:notification-click', onClick);
    return () => { removeEventListener('message', onMessage); removeEventListener('btd:notification-click', onClick); };
  }, [front, onTitle]);

  // The Mac shell saves downloads without asking (Settings › General › Downloads), so say where one went.
  const [saved, setSaved] = useState<{ text: string; at: number } | null>(null);
  useEffect(() => {
    const heard = (event: Event) => {
      const { name, folder, ok } = (event as CustomEvent<{ name?: string; folder?: string; ok?: boolean }>).detail ?? {};
      const where = (folder ?? '').replace(/^\/Users\/[^/]+/, '~');
      setSaved({ text: ok ? `Saved ${name || 'the file'} to ${where || 'Downloads'}` : `Could not save ${name || 'the file'}`, at: Date.now() });
    };
    addEventListener('btd:downloaded', heard);
    return () => removeEventListener('btd:downloaded', heard);
  }, []);
  useEffect(() => { if (!saved) return; const timer = setTimeout(() => setSaved(null), 4000); return () => clearTimeout(timer); }, [saved]);

  if (!status.reachable) return <EmptyState title={`${status.instance ?? 'rakazo'} is not answering`}
    action={<Button tone="primary" onClick={onRetry}>Try again</Button>}>{status.error ?? 'The instance did not answer.'} The tab opens as soon as it does.</EmptyState>;
  return <div className="btd-rakazo">
    {status.newer && !dismissed && <Banner variant="gray" label={<>{status.instance} runs a newer rakazo than {status.verified.version}, the release btd's skin was checked against. Run the skin check after updating (docs/RAKAZO.md).</>}
      action={{ label: 'Dismiss', onClick: () => { if (status.build) write(DISMISS_KEY, status.build); setDismissed(true); } }} />}
    <iframe ref={frame} className="btd-rakazo-frame" src={src} title="Agents (rakazo)"
      // rakazo's voice chat, calls, dictation, screen sharing and copy buttons need these inside a frame.
      allow="microphone; camera; display-capture; clipboard-read; clipboard-write; fullscreen; autoplay; screen-wake-lock" />
    {saved && <p key={saved.at} role="status" className="btd-rakazo-saved">{saved.text}</p>}
  </div>;
}
