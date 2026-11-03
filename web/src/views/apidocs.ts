/**
 * API Docs: every route the server serves, read live from /api/openapi.json.
 * Each route opens to its scope, parameters, body schema and a curl example.
 */
import type { OpenApiDocument, OpenApiOperation } from '../api';
import { el, mount } from '../dom';
import type { Store } from '../store';

export function apiDocsView(store: Store, onSecurity: () => void): HTMLElement {
  const list = el('div', { class: 'btd-docs-list' }, [el('div', { class: 'btd-muted', text: 'Loading the API…' })]);
  const filter = el('input', { class: 'btd-input btd-docs-filter', type: 'search', placeholder: 'Filter endpoints…' }) as HTMLInputElement;
  const base = el('code', { class: 'btd-docs-base' });
  const root = el('div', { class: 'btd-docs' }, [
    el('h2', { class: 'btd-docs-title', text: 'API Docs' }),
    el('p', { class: 'btd-muted' }, [
      'The btd REST API, generated live from the server\'s OpenAPI spec. Authenticate with an access token from ',
      el('a', { href: '#settings', text: 'Security & API', onclick: (event: Event) => { event.preventDefault(); onSecurity(); } }),
      ' using an ', el('code', { text: 'Authorization: Bearer <token>' }), ' header.',
    ]),
    el('div', { class: 'btd-docs-bar' }, [base, el('a', { href: `${store.api.baseUrl.replace(/\/$/, '')}/api/openapi.json`, target: '_blank', rel: 'noopener', text: 'OpenAPI JSON ↗' }),
      el('div', { class: 'btd-header-spacer' }), filter]),
    list,
  ]);

  let doc: OpenApiDocument | null = null;
  const render = () => {
    if (!doc) return;
    const needle = filter.value.trim().toLowerCase();
    const groups = new Map<string, { method: string; path: string; op: OpenApiOperation }[]>();
    for (const [path, methods] of Object.entries(doc.paths)) {
      for (const [method, op] of Object.entries(methods)) {
        if (needle && !`${method} ${path} ${op.summary} ${op['x-btd-scope'] ?? ''}`.toLowerCase().includes(needle)) continue;
        const tag = op.tags[0] ?? 'Other';
        groups.set(tag, [...(groups.get(tag) ?? []), { method: method.toUpperCase(), path, op }]);
      }
    }
    if (!groups.size) { mount(list, el('div', { class: 'btd-muted', text: 'No endpoint matches.' })); return; }
    mount(list, ...[...groups].map(([tag, routes]) => el('section', {}, [
      el('h3', { class: 'btd-docs-group' }, [tag + ' ', el('span', { class: 'btd-muted', text: String(routes.length) })]),
      ...routes.map((route) => endpoint(route.method, route.path, route.op)),
    ])));
  };
  const endpoint = (method: string, path: string, op: OpenApiOperation) => {
    const url = (doc?.servers[0]?.url ?? '').replace(/\/$/, '') + path;
    const query = op.parameters.filter((p) => p.in === 'query');
    const example = query.length ? '?' + query.filter((p) => p.required).map((p) => `${p.name}=${encodeURIComponent(p.example ?? '…')}`).join('&') : '';
    const body = op.requestBody ? Object.entries(op.requestBody.content)[0] : null;
    const scope = op['x-btd-scope'];
    const curl = [`curl ${method === 'GET' ? '' : '-X POST '}'${url}${example.length > 1 ? example : ''}'`,
      scope === null ? null : `  -H 'Authorization: Bearer $BTD_TOKEN'`,
      body ? `  -H 'Content-Type: ${body[0]}'` : null, body && body[0] === 'application/json' ? `  -d '{…}'` : body ? `  --data-binary @file` : null,
    ].filter(Boolean).join(' \\\n');
    return el('details', { class: 'btd-endpoint' }, [
      el('summary', {}, [
        el('span', { class: `btd-method is-${method.toLowerCase()}`, text: method }),
        el('code', { class: 'btd-endpoint-path', text: path }),
        el('span', { class: 'btd-muted', text: op.summary }),
      ]),
      el('div', { class: 'btd-endpoint-body' }, [
        el('p', {}, [el('strong', { text: 'Access ' }), scope === null ? 'Public, no token.' : scope === 'any' ? 'Any valid token.' : el('code', { text: scope })]),
        op.parameters.length ? el('table', { class: 'btd-table' }, [el('tbody', {}, op.parameters.map((p) => el('tr', {}, [
          el('td', {}, [el('code', { text: p.name }), p.required ? el('span', { class: 'btd-muted', text: ' required' }) : null]),
          el('td', { class: 'btd-muted', text: `${p.in}${p.description ? ' · ' + p.description : ''}` }),
        ])))]) : null,
        body ? el('div', {}, [el('strong', { text: `Body (${body[0]})` }), el('pre', { class: 'btd-code', text: JSON.stringify(body[1].schema, null, 2) })]) : null,
        el('strong', { text: 'Example' }),
        el('pre', { class: 'btd-code', text: curl }),
      ]),
    ]);
  };
  filter.addEventListener('input', render);
  void store.api.openApi().then((value) => {
    doc = value;
    base.textContent = (value.servers[0]?.url ?? '') + '/api';
    render();
  }).catch((error) => mount(list, el('div', { class: 'btd-empty', text: error instanceof Error ? error.message : String(error) })));
  return root;
}
