/**
 * Settings › Connections › Agents & MCP: how an agent connects over MCP (docs/MCP.md), with
 * setup lines to paste and every tool the server offers, grouped by the scope it needs.
 */
import { useEffect, useState } from 'react';
import type { McpTool } from '../../api';
import type { Store } from '../../store';
import { Badge } from '../../ui/geist';
import { EmptyState } from '../../ui/primitives';
import { Button, CopyButton, Fold, Group, Note, Row, message } from './parts';
import { Snippets, mcpUrlOf } from './Tokens';

export function AgentsMcp({ store, onCreate }: { store: Store; onCreate: () => void }) {
  const [data, setData] = useState<{ url: string; tools: McpTool[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { store.api.mcpTools().then(setData).catch((e) => setError(message(e))); }, [store]);
  const url = mcpUrlOf(store);
  const groups = new Map<string, McpTool[]>();
  for (const t of data?.tools ?? []) groups.set(t.scope, [...groups.get(t.scope) ?? [], t]);
  return <>
    <Group title="Connect an agent">
      <Row label="MCP address" help="Agents connect here over streamable HTTP with an access token.">
        <code className="min-w-0 break-all font-mono text-caption-sm-regular text-primary">{url}</code><CopyButton value={url} />
      </Row>
      <Row wide label="Setup" help="Replace `<token>` with a token, or create one: its setup lines are then filled in for you.">
        <Button tone="primary" onClick={onCreate}>Create a token for an agent</Button>
        <Snippets mcpUrl={url} token="<token>" />
      </Row>
    </Group>
    <Fold label="Tools an agent can use" count={data?.tools.length}>
      <Note text={error} tone="error" />
      {!data ? (!error && <EmptyState title="Loading tools…" loading />) : [...groups].map(([scope, tools]) => <section key={scope} className="btd-tool-group" aria-label={`Tools needing ${scope}`}>
        <h4 className="font-mono text-caption-sm-medium text-tertiary">{scope} · {tools.length}</h4>
        <ul className="space-y-2">{tools.map((t) => <li key={t.name} className="btd-tool">
          <p className="flex flex-wrap items-center gap-1.5"><code className="font-mono text-caption-sm-medium text-primary">{t.name}</code>
            {t.readOnly && <Badge>Read only</Badge>}{t.destructive && <span className="btd-badge text-danger-primary">Destructive</span>}</p>
          <p className="text-caption-sm-regular text-secondary">{t.description || t.title}</p>
        </li>)}</ul>
      </section>)}
    </Fold>
    <p className="set-more"><a href="#settings/connections/docs">API reference</a></p>
  </>;
}
