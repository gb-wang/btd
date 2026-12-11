/**
 * API docs: every route the server serves, read live from /api/openapi.json. Each route
 * opens to its scope, parameters, body schema and a curl example.
 */
import { useEffect, useMemo, useState } from 'react';
import type { OpenApiDocument, OpenApiOperation } from '../../api';
import type { Store } from '../../store';
import { message } from './parts';
import { EmptyState, SearchField } from '../../ui/primitives';

const METHOD: Record<string, string> = { GET: 'text-success-primary', POST: 'text-accent-primary' };

export function ApiDocs({ store, onSecurity }: { store: Store; onSecurity: () => void }) {
  const [doc, setDoc] = useState<OpenApiDocument | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState('');
  useEffect(() => { store.api.openApi().then(setDoc).catch((e) => setError(message(e))); }, [store]);
  const groups = useMemo(() => {
    const out = new Map<string, { method: string; path: string; op: OpenApiOperation }[]>();
    const needle = filter.trim().toLowerCase();
    for (const [path, methods] of Object.entries(doc?.paths ?? {})) for (const [method, op] of Object.entries(methods)) {
      if (needle && !`${method} ${path} ${op.summary} ${op['x-btd-scope'] ?? ''}`.toLowerCase().includes(needle)) continue;
      const tag = op.tags[0] ?? 'Other';
      out.set(tag, [...out.get(tag) ?? [], { method: method.toUpperCase(), path, op }]);
    }
    return out;
  }, [doc, filter]);
  const base = (doc?.servers[0]?.url ?? '').replace(/\/$/, '');
  return (
    <div className="space-y-4">
      <p className="text-body-sm-regular text-secondary">The btd REST API, generated from the server's OpenAPI document. Authenticate with an access token from{' '}
        <button type="button" className="text-accent-primary hover:underline" onClick={onSecurity}>Access tokens</button> using an <code>Authorization: Bearer &lt;token&gt;</code> header.</p>
      <div className="flex flex-wrap items-center gap-3">
        <code className="font-mono text-caption-sm-regular text-secondary">{base}/api</code>
        <a className="text-caption-sm-regular text-accent-primary" href={`${store.api.baseUrl.replace(/\/$/, '')}/api/openapi.json`} target="_blank" rel="noopener noreferrer">OpenAPI JSON <svg aria-hidden="true" className="inline" viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M6 3h7v7M13 3 4 12" /></svg></a>
        <span className="flex-1" />
        <SearchField label="Filter endpoints" value={filter} onChange={setFilter} />
      </div>
      {error ? <p role="alert" className="text-body-sm-regular text-danger-primary">{error}</p>
        : !doc ? <EmptyState title="Loading the API…" loading />
        : !groups.size ? <EmptyState title="No matching endpoints">Try another route, method or scope.</EmptyState>
        : [...groups].map(([tag, routes]) => (
          <section key={tag} className="space-y-1">
            <h3 className="text-caption-sm-medium text-tertiary">{tag} · {routes.length}</h3>
            {routes.map((r) => <Endpoint key={r.method + r.path} base={base} {...r} />)}
          </section>
        ))}
    </div>
  );
}

function Endpoint({ method, path, op, base }: { method: string; path: string; op: OpenApiOperation; base: string }) {
  const query = op.parameters.filter((p) => p.in === 'query');
  const example = query.some((p) => p.required) ? '?' + query.filter((p) => p.required).map((p) => `${p.name}=${encodeURIComponent(p.example ?? '…')}`).join('&') : '';
  const body = op.requestBody ? Object.entries(op.requestBody.content)[0] : null;
  const scope = op['x-btd-scope'];
  const curl = [`curl ${method === 'GET' ? '' : '-X POST '}'${base}${path}${example}'`, scope === null ? null : `  -H 'Authorization: Bearer $BTD_TOKEN'`,
    body ? `  -H 'Content-Type: ${body[0]}'` : null, body && body[0] === 'application/json' ? `  -d '{…}'` : body ? '  --data-binary @file' : null].filter(Boolean).join(' \\\n');
  return (
    <details className="btd-panel overflow-hidden">
      <summary className="flex cursor-pointer flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 text-body-sm-regular hover:bg-layer-1-hover">
        <span className={`w-10 font-mono text-caption-sm-medium ${METHOD[method] ?? 'text-secondary'}`}>{method}</span>
        <code className="min-w-0 break-all font-mono text-caption-sm-regular text-primary">{path}</code>
        <span className="min-w-0 truncate text-caption-sm-regular text-secondary">{op.summary}</span>
      </summary>
      <div className="space-y-2 border-t border-subtle px-3 py-3 text-body-sm-regular text-secondary">
        <p><span className="text-primary">Access </span>{scope === null ? 'Public, no token.' : scope === 'any' ? 'Any valid token.' : <code>{scope}</code>}</p>
        {op.parameters.length > 0 && (
          <table className="w-full text-caption-sm-regular"><tbody>
            {op.parameters.map((p) => <tr key={p.name}><td className="py-0.5 pr-3"><code className="text-primary">{p.name}</code>{p.required ? ' required' : ''}</td><td>{p.in}{p.description ? ` · ${p.description}` : ''}</td></tr>)}
          </tbody></table>
        )}
        {body && <><p className="text-primary">Body ({body[0]})</p><pre className="overflow-x-auto rounded-md bg-layer-2 p-3 font-mono text-caption-sm-regular">{JSON.stringify(body[1].schema, null, 2)}</pre></>}
        <p className="text-primary">Example</p>
        <pre className="overflow-x-auto rounded-md bg-layer-2 p-3 font-mono text-caption-sm-regular">{curl}</pre>
      </div>
    </details>
  );
}
