/**
 * Settings › Agents: the rakazo instance the Agents tab frames, read only. The connection is
 * the server's environment (RAKAZO_URL, RAKAZO_PORT, RAKAZO_PUBLIC_URL) and rakazo keeps its
 * own sign-in, so there is nothing secret to enter here (docs/RAKAZO.md).
 */
import { useEffect, useState } from 'react';
import type { RakazoStatus } from '@btd/shared/rakazo';
import type { Store } from '../../store';
import { Badge } from '../geist';
import { Button, Group, Note, Row, message } from './parts';

/** `20261111172034` as a date and time a person reads. */
const buildTime = (build: string | null) => build ? new Date(Date.UTC(+build.slice(0, 4), +build.slice(4, 6) - 1, +build.slice(6, 8), +build.slice(8, 10), +build.slice(10, 12))).toLocaleString() : 'Unknown';

export function AgentsSettingsPage({ store }: { store: Store }) {
  const [status, setStatus] = useState<RakazoStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const check = async () => { setChecking(true); try { setStatus(await store.api.rakazoStatus()); setError(null); } catch (e) { setError(message(e)); } finally { setChecking(false); } };
  useEffect(() => { void check(); }, [store]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!status) return <p className="text-body-sm-regular text-secondary">{error ?? 'Loading…'}</p>;
  return (<>
    {error && <Note text={error} tone="error" />}
    <Group title="Rakazo" action={<Button onClick={() => void check()} busy={checking}>Check again</Button>}>
      {!status.configured ? <Row label="Not set up" help="Set RAKAZO_URL, RAKAZO_PORT and RAKAZO_PUBLIC_URL in config/server.env and restart btd. RAKAZO_PUBLIC_URL must be a subdomain of btd's own domain, so the framed app keeps its sign-in." />
        : <>
          <Row label="Instance" help="The self-hosted rakazo the Agents tab shows." badge={status.reachable ? 'Answering' : 'Not answering'}><span className="text-body-sm-regular text-primary">{status.instance}</span></Row>
          <Row label="Front" help="Where btd frames it, in btd's skin."><span className="text-body-sm-regular text-primary">{status.url}</span></Row>
          <Row label="Web build" help="The instance's own build; the tab always runs it.">
            <span className="text-body-sm-regular text-primary">{buildTime(status.build)}</span>{status.newer && <Badge>Newer than the skin's check</Badge>}</Row>
          <Row label="Skin checked against" help="After updating the instance, run scripts/rakazo-skin-check.ts with --pin.">
            <span className="text-body-sm-regular text-primary">{status.verified.version} · {buildTime(status.verified.build)}</span></Row>
          {status.error && <Note text={status.error} tone="error" />}
        </>}
    </Group>
  </>);
}
