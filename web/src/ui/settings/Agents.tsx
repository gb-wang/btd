/**
 * Settings › Agents › Instance: the rakazo instance the Agents tab shows. The owner enters only its
 * address; where btd shows it defaults to `agents.` under btd's domain, which keeps rakazo
 * signed in inside btd. Saved values win over RAKAZO_URL and RAKAZO_PUBLIC_URL in
 * config/server.env and apply at once (docs/RAKAZO.md).
 */
import { useEffect, useState } from 'react';
import type { RakazoStatus } from '@btd/shared/rakazo';
import type { Store } from '../../store';
import { Badge } from '../geist';
import { Button, Group, Note, Row, message } from './parts';
import { Field, useFields } from './Server';

/** `20261111172034` as a date and time a person reads. */
const buildTime = (build: string | null) => build ? new Date(Date.UTC(+build.slice(0, 4), +build.slice(4, 6) - 1, +build.slice(6, 8), +build.slice(8, 10), +build.slice(10, 12))).toLocaleString() : 'Unknown';

export function AgentsSettingsPage({ store }: { store: Store }) {
  const [status, setStatus] = useState<RakazoStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const check = async () => { setChecking(true); try { setStatus(await store.api.rakazoStatus()); setError(null); } catch (e) { setError(message(e)); } finally { setChecking(false); } };
  const { fields, save, error: fieldError } = useFields(store, 'rakazo', () => void check());
  useEffect(() => { void check(); }, [store]); // eslint-disable-line react-hooks/exhaustive-deps
  return (<>
    {(error || fieldError) && <Note text={error ?? fieldError} tone="error" />}
    <Group title="Rakazo">
      <Field field={fields?.get('url')} save={save} />
      <Field field={fields?.get('publicUrl')} save={save} />
    </Group>
    {status?.configured && <Group title="Connection" action={<Button onClick={() => void check()} busy={checking}>Check again</Button>}>
      <Row label="Instance" help="The rakazo the Agents tab shows." badge={status.reachable ? 'Answering' : 'Not answering'}><span className="text-body-sm-regular text-primary">{status.instance}</span></Row>
      <Row label="Shown at" help="btd serves rakazo here, in btd's skin, and the Agents tab frames it. In production this port must be open: see docs/RAKAZO.md."><span className="text-body-sm-regular text-primary">{status.url}</span></Row>
      <Row label="Web build" help="The instance's own build; the tab always runs it.">
        <span className="text-body-sm-regular text-primary">{buildTime(status.build)}</span>{status.newer && <Badge>Newer than the skin's check</Badge>}</Row>
      <Row label="Skin checked against" help="After updating rakazo, run scripts/rakazo-skin-check.ts with --pin.">
        <span className="text-body-sm-regular text-primary">{status.verified.version} · {buildTime(status.verified.build)}</span></Row>
      {status.error && <Note text={status.error} tone="error" />}
    </Group>}
  </>);
}
