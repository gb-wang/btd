/**
 * Security & API: access tokens for the Mac and iPhone apps and scripts. Passwords only
 * sign in here, in the browser; everything else uses a token made on this page. A
 * token's secret is shown once, right after it is created.
 */
import { useEffect, useRef, useState } from 'react';
import { confirmAction } from '../banners';
import { Badge, CopyButton } from '../geist';
import type { AccessToken } from '../../api';
import type { Store } from '../../store';
import { Button, Group, Input, Note, Row, message } from './parts';
import { CheckBox } from '../primitives';

const EXPIRY = [{ label: '30 days', value: 30 }, { label: '90 days', value: 90 }, { label: '1 year', value: 365 }, { label: 'Never', value: null }] as const;
const date = (value: string | null) => value ? new Date(value).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : '—';

export function Tokens({ store }: { store: Store }) {
  const [tokens, setTokens] = useState<AccessToken[] | null>(null);
  const [scopes, setScopes] = useState<{ name: string; description: string }[]>([]);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [name, setName] = useState('');
  const [expiry, setExpiry] = useState<30 | 90 | 365 | null>(365);
  const [created, setCreated] = useState<{ name: string; token: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [creating, setCreating] = useState(false);
  const createButton = useRef<HTMLButtonElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  useEffect(() => { if (creating) nameInput.current?.focus(); }, [creating]);
  const closeCreate = () => { setCreating(false); createButton.current?.focus(); };
  const load = () => store.api.tokens().then(setTokens).catch((e) => setError(message(e)));
  useEffect(() => {
    void load();
    store.api.tokenScopes().then((list) => { setScopes(list); setChosen(new Set(list.map((s) => s.name))); }).catch((e) => setError(message(e)));
  }, [store]);
  const preset = (pick: ((scope: string) => boolean) | null) => setChosen(new Set(scopes.map((s) => s.name).filter((s) => !pick || pick(s))));

  const revoke = async (token: AccessToken) => {
    if (!await confirmAction({ variant: 'error', label: token.current ? 'Revoke this browser session? You will be signed out.' : `Revoke “${token.name}”? Apps using it stop syncing.`, confirm: token.current ? 'Revoke and Sign Out' : 'Revoke Token' })) return;
    try { await store.api.revokeToken(token.id); if (token.current) await store.signOut(); else await load(); }
    catch (e) { setError(message(e)); }
  };
  const create = async () => {
    setError(null);
    if (!name.trim() || !chosen.size) { setError('Name the token and choose at least one scope.'); return; }
    setBusy(true);
    try {
      const token = await store.api.createToken({ name: name.trim(), scopes: [...chosen], expiresInDays: expiry });
      setCreated({ name: token.name, token: token.token }); setName(''); closeCreate(); await load();
    } catch (e) { setError(message(e)); }
    finally { setBusy(false); }
  };

  return (<>
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p className="text-body-sm-regular text-secondary">Manage access for your devices and scripts.</p>
      <Button ref={createButton} tone={creating ? 'secondary' : 'primary'} aria-expanded={creating} aria-controls="btd-create-token-panel"
        disabled={busy} onClick={() => { if (creating) closeCreate(); else { setError(null); setCreating(true); } }}>
        {creating ? 'Hide creation form' : 'Create token'}
      </Button>
    </div>


    {created && (
      <div role="status" className="space-y-2 rounded-lg border border-accent-strong bg-accent-subtle p-4">
        <p className="text-body-sm-medium text-primary">"{created.name}" is ready. Copy it now: it is not shown again.</p>
        <div className="flex gap-2">
          <Input autoFocus readOnly value={created.token} aria-label="New token" className="flex-1 font-mono" onFocus={(e) => e.currentTarget.select()} />
          <CopyButton value={created.token} />
        </div>
        <p className="text-caption-sm-regular text-secondary">On the Mac or iPhone: Settings → Sign in, enter {location.origin} and paste this token. Scripts send it as <code>Authorization: Bearer &lt;token&gt;</code>.</p>
        <Button tone="quiet" onClick={() => setCreated(null)}>Done</Button>
      </div>
    )}

    <Note text={error} tone="error" />
    {creating && (
      <form id="btd-create-token-panel" aria-label="Create access token" onSubmit={(e) => { e.preventDefault(); void create(); }}>
        <Group title="Create access token" action={<Button tone="quiet" disabled={busy} onClick={closeCreate}>Cancel</Button>}>
          <Row wide label="Name" htmlFor="btd-token-name">
            <Input ref={nameInput} id="btd-token-name" className="w-full" maxLength={80} placeholder='Token name, e.g. "MacBook Air", "iPhone", "Raycast"' value={name} onChange={(e) => setName(e.target.value)} />
          </Row>
          <Row wide label="Scopes" help="Presets fill these in; each can be changed.">
            <div className="flex flex-wrap gap-1">
              <Button tone="quiet" onClick={() => preset((s) => s !== 'recorder')}>Mac or iPhone app</Button>
              <Button tone="quiet" onClick={() => preset((s) => s.endsWith(':read'))}>Read only</Button>
              <Button tone="quiet" onClick={() => preset((s) => s.startsWith('tasks:'))}>Work items and timer</Button>
              <Button tone="quiet" onClick={() => preset((s) => s === 'recorder')}>Mac recorder</Button>
            </div>
            <div className="grid w-full gap-2 md:grid-cols-2">
              {scopes.map((scope) => (
                <label key={scope.name} className="btd-choicebox">
                  <CheckBox checked={chosen.has(scope.name)} onChange={(on) => setChosen((c) => { const n = new Set(c); if (on) n.add(scope.name); else n.delete(scope.name); return n; })} />
                  <span><code className="font-mono text-caption-sm-medium text-primary">{scope.name}</code><span className="block text-caption-sm-regular text-secondary">{scope.description}</span></span>
                </label>
              ))}
            </div>
          </Row>
          <Row label="Expires">
            <select aria-label="Expires" value={String(expiry)} onChange={(e) => setExpiry(e.target.value === 'null' ? null : Number(e.target.value) as 30 | 90 | 365)}
              className="btd-field">
              {EXPIRY.map((e) => <option key={String(e.value)} value={String(e.value)}>{e.label}</option>)}
            </select>
            <Button tone="primary" type="submit" busy={busy}>Create token</Button>
          </Row>
        </Group>
      </form>
    )}
    <Group title={`Access tokens${tokens ? ` · ${tokens.length}` : ''}`}>
      {!tokens ? <Row label="Loading tokens…" /> : !tokens.length ? <Row label="No access tokens yet" help="Create a token above to connect a device or script." /> : (
        <div className="btd-table-wrap">
          <table className="btd-table btd-token-table">
            <thead><tr><th scope="col">Name</th><th scope="col">Token</th><th scope="col">Created</th><th scope="col">Last used</th><th scope="col">Expires</th><th scope="col">Scopes</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>
              {tokens.map((token) => {
                const named = token.scopes.filter((s) => s !== 'all');
                // Every scope but the recorder's is everything a person or app uses.
                const all = token.scopes.includes('all') || (scopes.length > 0 && scopes.every((s) => s.name === 'recorder' || token.scopes.includes(s.name)));
                return (
                  <tr key={token.id}>
                    <th scope="row"><span className="flex flex-wrap items-center gap-1.5">{token.name}
                      {token.current && <Badge>This browser</Badge>}{token.kind === 'session' && <Badge>Web session</Badge>}</span></th>
                    <td className="font-mono text-secondary">{token.preview}</td>
                    <td className="text-secondary">{date(token.createdAt)}</td>
                    <td className="text-secondary">{token.lastUsedAt ? date(token.lastUsedAt) : 'Never'}</td>
                    <td className="text-secondary">{token.expiresAt ? date(token.expiresAt) : 'Never'}</td>
                    <td title={all ? undefined : named.join(', ')}>
                      {all ? 'All scopes' : named.length <= 3 ? <span className="flex flex-wrap gap-1">{named.map((s) => <code key={s} className="rounded bg-layer-2 px-1 font-mono text-caption-sm-regular text-secondary">{s}</code>)}</span>
                        : `${named.length} scopes`}
                    </td>
                    <td className="btd-num"><Button tone="quiet" onClick={() => void revoke(token)}>{token.current ? 'Sign out' : 'Revoke'}</Button></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Group>
  </>);
}
