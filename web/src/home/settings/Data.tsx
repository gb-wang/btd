/**
 * Settings › Data › Overview: what btd holds, from GET /api/v1/data/summary. Counts and dates
 * only; nothing of the content is read here.
 */
import { useEffect, useState } from 'react';
import type { DataSummary } from '../../api';
import type { Store } from '../../store';
import { EmptyState } from '../../ui/primitives';
import { Group, Note, message } from './parts';
import { relative } from './tokenScopes';

const mark = (on: boolean) => <span className={on ? 'text-success-primary' : 'text-tertiary'} aria-label={on ? 'Yes' : 'No'}>{on ? '✓' : '—'}</span>;

export function DataOverview({ store }: { store: Store }) {
  const [data, setData] = useState<DataSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { store.api.dataSummary().then(setData).catch((e) => setError(message(e))); }, [store]);
  return <>
    <Note text={error} tone="error" />
    <Group title="What btd holds">
      {!data ? (!error && <EmptyState title="Counting…" loading />) : <div className="btd-data-wrap">
        <table className="btd-table btd-data-table">
          <thead><tr><th scope="col">Kind</th><th scope="col" className="btd-num">Count</th><th scope="col" className="btd-num">API</th><th scope="col" className="btd-num">MCP</th></tr></thead>
          <tbody>{data.kinds.map((k) => <tr key={k.kind}>
            <th scope="row"><span className="block text-primary">{k.label}</span>
              <span className="block text-caption-sm-regular text-tertiary">{k.newest ? `Newest ${relative(k.newest)}` : k.count === 0 ? 'Empty' : null}</span></th>
            <td className="btd-num">{k.count.toLocaleString('en-US')}</td><td className="btd-num">{mark(k.api)}</td><td className="btd-num">{mark(k.mcp)}</td>
          </tr>)}</tbody>
        </table>
        <p className="px-4 pb-3 text-caption-sm-regular text-secondary">Database size {(data.databaseBytes / 1048576).toFixed(1)} MB. Old brief and page rows are kept and still in Export.</p>
      </div>}
    </Group>
  </>;
}
