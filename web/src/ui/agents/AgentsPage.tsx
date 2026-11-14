/**
 * Agents: the owner's self-hosted rakazo, framed through btd's rakazo front in btd's skin
 * (server/src/rakazo, docs/RAKAZO.md). Rakazo is the whole product here: bots, chats,
 * routines, memory, computers and its own sign-in. btd only says where it is.
 */
import type { BtdClient } from '../../api';
import { Button, EmptyState } from '../primitives';
import { RakazoTab, useRakazoStatus } from './RakazoTab';

export function AgentsPage({ api }: { api: () => BtdClient }) {
  const [rakazo, retry] = useRakazoStatus(api);
  if (rakazo === undefined) return <EmptyState title="Opening Agents…" loading />;
  if (rakazo === null) return <EmptyState title="Agents could not be loaded" action={<Button tone="primary" onClick={retry}>Try again</Button>}>btd's server did not say where rakazo is.</EmptyState>;
  if (!rakazo.configured || !rakazo.url) return <EmptyState title="Rakazo is not set up" action={<a href="/?settings=agents#settings" className="btd-button btd-button-primary">Open Settings</a>}>
    Agents is your self-hosted rakazo. Enter its address in Settings › Agents.
  </EmptyState>;
  return <RakazoTab status={rakazo} onRetry={retry} />;
}
