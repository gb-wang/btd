/**
 * Connections › Access tokens: apps and agents (named tokens) and browser sessions, each
 * row with Edit, Activity and Revoke in view at every width. Scopes are a None, Read,
 * Read and write matrix; a token's secret is shown once, with MCP setup lines filled in.
 */
import { useEffect, useRef, useState } from 'react';
import { confirmAction } from '../../ui/banners';
import { Badge } from '../../ui/geist';
import type { AccessToken, TokenActivity } from '../../api';
import type { Store } from '../../store';
import { Button, CopyButton, Group, Input, Note, Row, Toggle, message } from './parts';
import { EmptyState, SegmentedControl, Select } from '../../ui/primitives';
import { AREAS, EMPTY, LEVELS, PRESETS, SEND_WARNING, editScopes, fromScopes, relative, snippets, toScopes, tokenSummary, type Level, type Matrix } from './tokenScopes';

type Days = 30 | 90 | 365 | null;
const EXPIRY: { label: string; value: string }[] = [{ label: '30 days', value: '30' }, { label: '90 days', value: '90' }, { label: '1 year', value: '365' }, { label: 'Never', value: 'null' }];
const days = (v: string): Days => v === 'null' ? null : Number(v) as Days;
/** The MCP address from the endpoint this web app already talks to, so it keeps the scheme the browser uses. */
export const mcpUrlOf = (store: Store) => store.api.url('api/mcp');

export function ScopeMatrix({ value, onChange }: { value: Matrix; onChange: (next: Matrix) => void }) {
  return <div className="btd-scope-matrix">
    {AREAS.map((a) => <div key={a.id} className="btd-scope-row">
      <span className="text-body-sm-medium text-primary">{a.label}</span>
      <SegmentedControl<Level> label={`${a.label} access`} value={value[a.id]} options={a.levels ?? LEVELS} onChange={(level) => onChange({ ...value, [a.id]: level })} />
    </div>)}
    {value.settings === 'write' && <p className="text-caption-sm-regular text-icon-warning-primary">Can create, edit and revoke tokens.</p>}
    <div className="btd-scope-row">
      <span className="text-body-sm-medium text-primary">Send mail as you</span>
      <Toggle label="Send mail as you" checked={value.send} onChange={(send) => onChange({ ...value, send })} />
    </div>
    {value.send && <p role="note" className="text-caption-sm-regular text-icon-warning-primary">{SEND_WARNING}</p>}
    <div className="btd-scope-row">
      <span className="text-body-sm-medium text-primary">Recording app upload only</span>
      <Toggle label="Recording app upload only" checked={value.recorder} onChange={(recorder) => onChange({ ...value, recorder })} />
    </div>
  </div>;
}

function Presets({ onPick }: { onPick: (m: Matrix) => void }) {
  return <div className="flex flex-wrap gap-1" role="group" aria-label="Presets">
    {PRESETS.map((p) => <Button key={p.id} tone="quiet" onClick={() => onPick(p.matrix)}>{p.label}</Button>)}
  </div>;
}

export function Snippets({ mcpUrl, token }: { mcpUrl: string; token: string }) {
  return <div className="space-y-3">{snippets(mcpUrl, token).map((s) => <div key={s.id} className="space-y-1">
    <p className="text-caption-sm-medium text-secondary">{s.label}</p>
    <div className="btd-snippet"><pre className="font-mono text-caption-sm-regular">{s.text}</pre><CopyButton value={s.text} /></div>
  </div>)}</div>;
}

export function Tokens({ store, preset, onPresetUsed }: { store: Store; preset?: string | null; onPresetUsed?: () => void }) {
  const [tokens, setTokens] = useState<AccessToken[] | null>(null);
  const [matrix, setMatrix] = useState<Matrix>(EMPTY);
  const [name, setName] = useState('');
  const [expiry, setExpiry] = useState('90');
  const [created, setCreated] = useState<{ name: string; token: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [creating, setCreating] = useState(false);
  const [open, setOpen] = useState<{ id: string; panel: 'edit' | 'activity' } | null>(null);
  const createButton = useRef<HTMLButtonElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  useEffect(() => { if (creating) nameInput.current?.focus(); }, [creating]);
  const closeCreate = () => { setCreating(false); createButton.current?.focus(); };
  const load = () => store.api.tokens().then(setTokens).catch((e) => setError(message(e)));
  useEffect(() => { void load(); }, [store]);
  useEffect(() => {
    const p = PRESETS.find((x) => x.id === preset);
    if (p) { setMatrix(p.matrix); setCreating(true); onPresetUsed?.(); }
  }, [preset]);
  const scopes = toScopes(matrix);

  const revoke = async (token: AccessToken) => {
    if (!await confirmAction({ variant: 'error', label: token.current ? 'Revoke this browser session? You will be signed out.' : `Revoke “${token.name}”? Apps using it stop syncing.`, confirm: token.current ? 'Revoke and Sign Out' : 'Revoke Token' })) return;
    try { await store.api.revokeToken(token.id); if (token.current) await store.signOut(); else await load(); }
    catch (e) { setError(message(e)); }
  };
  const signOutOthers = async () => {
    if (!await confirmAction({ variant: 'error', label: 'Sign out every other browser? This one stays signed in.', confirm: 'Sign Out Others' })) return;
    try { await store.api.revokeSessions(); await load(); } catch (e) { setError(message(e)); }
  };
  const create = async () => {
    setError(null);
    if (!name.trim()) { setError('Name the token.'); return; }
    setBusy(true);
    try {
      const token = await store.api.createToken({ name: name.trim(), scopes, expiresInDays: days(expiry) });
      setCreated({ name: token.name, token: token.token }); setName(''); setMatrix(EMPTY); closeCreate(); await load();
    } catch (e) { setError(message(e)); }
    finally { setBusy(false); }
  };
  const named = tokens?.filter((t) => t.kind === 'token') ?? [];
  const sessions = tokens?.filter((t) => t.kind === 'session') ?? [];
  const row = (t: AccessToken) => <TokenRow key={t.id} token={t} store={store} open={open?.id === t.id ? open.panel : null}
    onOpen={(panel) => setOpen(panel && { id: t.id, panel })} onRevoke={() => void revoke(t)} onSaved={() => { setOpen(null); void load(); }} />;

  return (<>
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p className="text-body-sm-regular text-secondary">Tokens let apps, scripts and agents use btd. Each sees only what its scopes allow.</p>
      <Button ref={createButton} tone={creating ? 'secondary' : 'primary'} aria-expanded={creating} aria-controls="btd-create-token-panel"
        disabled={busy} onClick={() => { if (creating) closeCreate(); else { setError(null); setCreating(true); } }}>
        {creating ? 'Hide creation form' : 'Create token'}
      </Button>
    </div>

    {created && (
      <div role="status" className="space-y-3 rounded-lg border border-accent-strong bg-accent-subtle p-4">
        <p className="text-body-sm-medium text-primary">"{created.name}" is ready. Copy it now: it is not shown again.</p>
        <div className="flex gap-2">
          <Input autoFocus readOnly value={created.token} aria-label="New token" className="min-w-0 flex-1 font-mono" onFocus={(e) => e.currentTarget.select()} />
          <CopyButton value={created.token} />
        </div>
        <Snippets mcpUrl={mcpUrlOf(store)} token={created.token} />
        <p className="text-caption-sm-regular text-secondary">On the Mac or iPhone: Settings → Sign in, enter {location.origin} and paste this token.</p>
        <Button tone="quiet" onClick={() => setCreated(null)}>Done</Button>
      </div>
    )}

    <Note text={error} tone="error" />
    {creating && (
      <form id="btd-create-token-panel" aria-label="Create access token" onSubmit={(e) => { e.preventDefault(); void create(); }}>
        <Group title="Create access token" action={<Button tone="quiet" disabled={busy} onClick={closeCreate}>Cancel</Button>}>
          <Row wide label="Name" htmlFor="btd-token-name">
            <Input ref={nameInput} id="btd-token-name" className="w-full" maxLength={80} placeholder='e.g. "Claude Code", "iPhone", "Raycast"' value={name} onChange={(e) => setName(e.target.value)} />
          </Row>
          <Row wide label="Access" help="Every kind starts at None. A preset fills the choices in; each can be changed.">
            <Presets onPick={setMatrix} />
            <ScopeMatrix value={matrix} onChange={setMatrix} />
          </Row>
          <Row label="Expires">
            <Select aria-label="Expires" value={expiry} onChange={(e) => setExpiry(e.target.value)}>
              {EXPIRY.map((e) => <option key={e.value} value={e.value}>{e.label}</option>)}
            </Select>
            <Button tone="primary" type="submit" busy={busy} disabled={!scopes.length}>Create token</Button>
          </Row>
        </Group>
      </form>
    )}
    <Group title={`Apps and agents${tokens ? ` · ${named.length}` : ''}`}>
      {!tokens ? <Row label="Loading tokens…" /> : !named.length ? <Row label="No access tokens yet" help="Create a token above to connect an app, script or agent." />
        : <ul className="btd-token-list" aria-label="Apps and agents">{named.map(row)}</ul>}
    </Group>
    <Group title={`Browser sessions${tokens ? ` · ${sessions.length}` : ''}`}
      action={<Button tone="quiet" disabled={sessions.length < 2} onClick={() => void signOutOthers()}>Sign out other browsers</Button>}>
      {!tokens ? <Row label="Loading sessions…" /> : <ul className="btd-token-list" aria-label="Browser sessions">{sessions.map(row)}</ul>}
    </Group>
  </>);
}

function TokenRow({ token, store, open, onOpen, onRevoke, onSaved }: { token: AccessToken; store: Store; open: 'edit' | 'activity' | null
  onOpen: (panel: 'edit' | 'activity' | null) => void; onRevoke: () => void; onSaved: () => void }) {
  const s = tokenSummary(token);
  const toggle = (panel: 'edit' | 'activity') => onOpen(open === panel ? null : panel);
  return <li className="btd-token-row">
    <div className="btd-token-main">
      <p className="flex flex-wrap items-center gap-1.5 text-body-sm-medium text-primary">{token.name}
        {token.current && <Badge>This browser</Badge>}{s.expiresSoon && <Badge>Expires soon</Badge>}
        {s.hint && <code className={`font-mono text-caption-sm-regular ${token.hint ? 'text-secondary' : 'text-tertiary'}`}>{s.hint}</code>}</p>
      {token.kind === 'token' && <p className="text-caption-sm-regular text-secondary">{s.scopes}</p>}
      <p className="text-caption-sm-regular text-tertiary">{s.lastUsed} · {s.expiry}</p>
    </div>
    <div className="btd-token-actions">
      {token.kind === 'token' && <Button tone="quiet" aria-expanded={open === 'edit'} onClick={() => toggle('edit')}>Edit</Button>}
      <Button tone="quiet" aria-expanded={open === 'activity'} onClick={() => toggle('activity')}>Activity</Button>
      <Button tone="danger" className="btd-token-revoke" aria-label={`${token.current ? 'Sign out' : 'Revoke'} ${token.name}`} onClick={onRevoke}>{token.current ? 'Sign out' : 'Revoke'}</Button>
    </div>
    {open === 'edit' && <EditToken token={token} store={store} onDone={onSaved} onCancel={() => onOpen(null)} />}
    {open === 'activity' && <Activity token={token} store={store} />}
  </li>;
}

function EditToken({ token, store, onDone, onCancel }: { token: AccessToken; store: Store; onDone: () => void; onCancel: () => void }) {
  const [name, setName] = useState(token.name);
  const [matrix, setMatrix] = useState(() => fromScopes(token.scopes));
  const [expiry, setExpiry] = useState('keep');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const scopes = toScopes(matrix);
  const save = async () => {
    setBusy(true); setError(null);
    try {
      const changed = editScopes(token.scopes, matrix);
      await store.api.updateToken({ id: token.id, name: name.trim(), ...changed ? { scopes: changed } : {}, ...expiry === 'keep' ? {} : { expiresInDays: days(expiry) } });
      onDone();
    } catch (e) { setError(message(e)); } finally { setBusy(false); }
  };
  return <form className="btd-token-panel space-y-3" aria-label={`Edit ${token.name}`} onSubmit={(e) => { e.preventDefault(); void save(); }}>
    <label className="block space-y-1 text-body-sm-medium text-primary">Name
      <Input className="w-full" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} /></label>
    <Presets onPick={setMatrix} />
    <ScopeMatrix value={matrix} onChange={setMatrix} />
    <label className="flex flex-wrap items-center gap-2 text-body-sm-medium text-primary">Expires
      <Select value={expiry} onChange={(e) => setExpiry(e.target.value)}>
        <option value="keep">Keep current</option>
        {EXPIRY.map((e) => <option key={e.value} value={e.value}>{e.label} from now</option>)}
      </Select></label>
    <Note text={error} tone="error" />
    <div className="flex flex-wrap gap-2">
      <Button tone="primary" type="submit" busy={busy} disabled={!scopes.length || !name.trim()}>Save changes</Button>
      <Button tone="quiet" onClick={onCancel}>Cancel</Button>
    </div>
  </form>;
}

function Activity({ token, store }: { token: AccessToken; store: Store }) {
  const [items, setItems] = useState<TokenActivity[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { store.api.tokenActivity(token.id).then(setItems).catch((e) => setError(message(e))); }, [token.id]);
  return <div className="btd-token-panel" aria-label={`Activity of ${token.name}`} role="region">
    {error ? <Note text={error} tone="error" /> : !items ? <EmptyState title="Loading activity…" loading />
      : !items.length ? <EmptyState title="No changes made with this token yet. Reads are not logged." />
      : <ul className="space-y-1">{items.map((a, i) => <li key={i} className="flex flex-wrap items-baseline gap-x-3 text-caption-sm-regular">
        <span className="w-20 shrink-0 text-tertiary" title={a.at}>{relative(a.at)}</span>
        <code className="min-w-0 break-all font-mono text-primary">{a.action}</code>
        <span className={a.status >= 200 && a.status < 300 ? 'text-success-primary' : 'text-danger-primary'}>{a.status}</span>
      </li>)}</ul>}
  </div>;
}
