/**
 * The Agents tab: the owner's rakazo instance, framed through btd's rakazo front in btd's skin
 * (server/src/rakazo, docs/RAKAZO.md). rakazo keeps its own routes, sign-in and state; btd keeps
 * only the route the frame last reported, so the tab reopens where it was.
 */
import { useEffect, useRef, useState } from 'react';
import { rakazoFrameUrl, rakazoRoute, type RakazoStatus } from '@btd/shared/rakazo';
import type { BtdClient } from '../../api';
import { Button, EmptyState } from '../primitives';
import { Banner } from '../geist';

const ROUTE_KEY = 'btd.rakazo.route';
const DISMISS_KEY = 'btd.rakazo.newer-dismissed';
const read = (key: string) => { try { return localStorage.getItem(key); } catch { return null; } };
const write = (key: string, value: string) => { try { localStorage.setItem(key, value); } catch { /* a private window */ } };

/** Loads the rakazo status; `undefined` while loading, null when the route itself failed. */
export function useRakazoStatus(api: () => BtdClient): [RakazoStatus | null | undefined, () => void] {
  const [status, setStatus] = useState<RakazoStatus | null | undefined>(undefined);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    api().rakazoStatus().then((s) => { if (live) setStatus(s); }, () => { if (live) setStatus(null); });
    return () => { live = false; };
  }, [api, attempt]);
  return [status, () => { setStatus(undefined); setAttempt((n) => n + 1); }];
}

export function RakazoTab({ status, onRetry }: { status: RakazoStatus; onRetry: () => void }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const front = status.url!;
  // The first address is decided once: later routes come from the frame itself and must not reload it.
  const [src] = useState(() => rakazoFrameUrl(front, read(ROUTE_KEY)));
  const [dismissed, setDismissed] = useState(() => read(DISMISS_KEY) === status.build);
  useEffect(() => {
    const origin = new URL(front).origin;
    const onMessage = (event: MessageEvent) => {
      const own = frame.current?.contentWindow;
      if (event.origin !== origin || !own || event.source !== own) return;
      const route = rakazoRoute(event.data);
      if (route) write(ROUTE_KEY, route.path);
    };
    addEventListener('message', onMessage);
    return () => removeEventListener('message', onMessage);
  }, [front]);

  if (!status.reachable) return <EmptyState title={`${status.instance ?? 'rakazo'} is not answering`}
    action={<Button tone="primary" onClick={onRetry}>Try again</Button>}>{status.error ?? 'The instance did not answer.'} The tab opens as soon as it does.</EmptyState>;
  return <div className="btd-rakazo">
    {status.newer && !dismissed && <Banner variant="gray" label={<>{status.instance} runs a newer rakazo than {status.verified.version}, the release btd's skin was checked against. Run the skin check after updating (docs/RAKAZO.md).</>}
      action={{ label: 'Dismiss', onClick: () => { if (status.build) write(DISMISS_KEY, status.build); setDismissed(true); } }} />}
    <iframe ref={frame} className="btd-rakazo-frame" src={src} title="Agents (rakazo)"
      // rakazo's voice chat, calls, dictation, screen sharing and copy buttons need these inside a frame.
      allow="microphone; camera; display-capture; clipboard-read; clipboard-write; fullscreen; autoplay; screen-wake-lock" />
  </div>;
}
