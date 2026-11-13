/**
 * Settings › Agents: where Hermes is and the key for each bot. Keys and the dashboard
 * token are write only; the page says whether one is set and how it ends. A check asks
 * Hermes to answer for every bot so a wrong key shows here, not in the chat.
 */
import { useEffect, useState, type FormEvent } from 'react';
import { AGENT_COLORS, type AgentsSettings, type AgentsStatus } from '@btd/shared/agents';
import type { Store } from '../../store';
import { Badge, CopyButton } from '../geist';
import { confirmAction } from '../banners';
import { Button, Group, Input, Note, Row, message } from './parts';

export function AgentsSettingsPage({ store }: { store: Store }) {
  const [settings, setSettings] = useState<AgentsSettings | null>(null);
  const [status, setStatus] = useState<AgentsStatus | null>(null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  useEffect(() => { store.api.agentsSettings().then(setSettings).catch((e) => setError(message(e))); }, [store]);
  const save = async (run: () => Promise<AgentsSettings>) => { try { setSettings(await run()); setError(null); return true; } catch (e) { setError(message(e)); return false; } };
  const check = async () => { setChecking(true); try { setStatus(await store.api.agentsStatus()); } catch (e) { setError(message(e)); } finally { setChecking(false); } };
  if (!settings) return <p className="text-body-sm-regular text-secondary">{error ?? 'Loading…'}</p>;
  const tunnel = 'ssh -N -L 8642:127.0.0.1:8642 -L 9119:127.0.0.1:9119 Oracle';
  return (<>
    {error && <Note text={error} tone="error" />}
    <Group title="Hermes" action={<Button onClick={() => void check()} busy={checking}>Check connection</Button>}>
      <TextField label="API server" help="Where Hermes's API server listens. It binds to the Hermes host's loopback, so from another machine reach it through a tunnel or a private network." field={settings.apiUrl} placeholder="http://127.0.0.1:8642" onSave={(v) => save(() => store.api.setAgentsConnection({ apiUrl: v }))} />
      <TextField label="Dashboard" help="Hermes's web dashboard (`hermes dashboard`). It serves the kanban board, memory files, SOUL.md, skills and the schedule." field={settings.dashboardUrl} placeholder="http://127.0.0.1:9119" onSave={(v) => save(() => store.api.setAgentsConnection({ dashboardUrl: v }))} />
      <SecretField label="Dashboard session token" help="`HERMES_DASHBOARD_SESSION_TOKEN` in the Hermes host's `~/.hermes/.env`; restart the dashboard after setting it. Without it the chat works and the panel's Tasks, Memory and schedule say so." set={settings.dashboardToken.set} preview={settings.dashboardToken.preview} source={settings.dashboardToken.source}
        onSave={(v) => save(() => store.api.setAgentsConnection({ dashboardToken: v }))} />
      <Row wide label="Media directories" help="Replies point at files with `MEDIA:/path`. Only files under these directories on the Hermes host are served, through the dashboard." badge={settings.mediaRoots.source === 'server' ? 'from server.env' : null}>
        <RootsField value={settings.mediaRoots.value} onSave={(roots) => save(() => store.api.setAgentsConnection({ mediaRoots: roots.length ? roots : null }))} />
      </Row>
      <Row wide label="From another machine" help="btd's server and Hermes usually run on different hosts. A tunnel from the btd host to the Hermes host keeps both Hermes ports on loopback:">
        <div className="flex flex-wrap items-center gap-2"><code className="rounded bg-layer-2 px-2 py-1 font-mono text-caption-sm-regular">{tunnel}</code><CopyButton value={tunnel} /></div>
      </Row>
    </Group>
    {status && <Group title="Connection check">
      <Row label="Dashboard"><span className="text-body-sm-regular">{!status.dashboardUrl ? 'Not set' : status.dashboard?.authenticated ? <Badge>Connected</Badge> : <span className="text-danger-primary">{status.dashboard?.error ?? 'Not reachable'}</span>}</span></Row>
      {status.profiles.map((p) => <Row key={p.name} label={p.label} help={p.name}>
        <span className="text-body-sm-regular">{!p.api ? 'No key' : p.api.ok ? <><Badge>Answers</Badge> {p.api.model && <span className="text-secondary">as {p.api.model}</span>}</> : <span className="text-danger-primary">{p.api.error}</span>}</span></Row>)}
    </Group>}
    <Group title="Bots" action={<Button onClick={() => setAdding(true)}>Add bot</Button>}>
      <p className="btd-settings-help px-4 pt-3">One bot per Hermes profile. The default profile answers at the API server's root; every other at `/p/&lt;profile&gt;/`. Each needs its own `API_SERVER_KEY` from that profile's `.env`.</p>
      {adding && <ProfileForm onCancel={() => setAdding(false)} onSave={async (input) => { if (await save(() => store.api.setAgentProfile(input))) setAdding(false); }} taken={settings.profiles.map((p) => p.name)} />}
      {settings.profiles.length === 0 && !adding && <p className="btd-settings-help px-4 pb-3">No bots yet. Add the `default` profile first.</p>}
      {settings.profiles.map((p) => <ProfileRow key={p.name} profile={p} onSave={(input) => save(() => store.api.setAgentProfile({ name: p.name, ...input }))}
        onRemove={async () => { if (await confirmAction({ label: <>Forget {p.label} and its key? Nothing changes on the Hermes host.</>, confirm: 'Forget' })) await save(() => store.api.removeAgentProfile(p.name)); }} />)}
    </Group>
  </>);
}

function TextField({ label, help, field, placeholder, onSave }: { label: string; help: string; field: { value: string; source: 'settings' | 'server' | null }; placeholder: string; onSave: (value: string | null) => Promise<boolean> }) {
  const [value, setValue] = useState(field.source ? field.value : '');
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => { setValue(field.source ? field.value : ''); }, [field.value, field.source]);
  const commit = async () => { if ((value.trim() || '') === (field.source ? field.value : '')) return; setNote('Saving…'); setNote(await onSave(value.trim() || null) ? 'Saved' : 'Not saved'); setTimeout(() => setNote(null), 2400); };
  return <Row label={label} help={help} badge={field.source === 'server' ? 'from server.env' : null}><Note text={note} tone={note === 'Not saved' ? 'error' : 'ok'} />
    <Input className="w-72" spellCheck={false} value={value} placeholder={field.source ? field.value : placeholder} onChange={(e) => setValue(e.target.value)} onBlur={() => void commit()} onKeyDown={(e) => { if (e.key === 'Enter') void commit(); }} /></Row>;
}
function SecretField({ label, help, set, preview, source, onSave }: { label: string; help: string; set: boolean; preview: string | null; source: 'settings' | 'server' | null; onSave: (value: string | null) => Promise<boolean> }) {
  const [value, setValue] = useState('');
  const [note, setNote] = useState<string | null>(null);
  const commit = async (next: string | null) => { setNote('Saving…'); const ok = await onSave(next); setNote(ok ? 'Saved' : 'Not saved'); if (ok) setValue(''); setTimeout(() => setNote(null), 2400); };
  return <Row label={label} help={help} badge={source === 'server' ? 'from server.env' : null}><Note text={note} tone={note === 'Not saved' ? 'error' : 'ok'} />
    <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (value.trim()) void commit(value.trim()); }}>
      <Input type="password" autoComplete="off" spellCheck={false} className="w-64" value={value} onChange={(e) => setValue(e.target.value)} placeholder={set ? `Set · ends ${preview?.slice(1)}` : 'Not set'} />
      <Button type="submit" disabled={!value.trim()}>Save</Button>
      {source === 'settings' && <Button tone="quiet" onClick={() => void commit(null)}>Remove</Button>}
    </form></Row>;
}
function RootsField({ value, onSave }: { value: string[]; onSave: (roots: string[]) => Promise<boolean> }) {
  const [text, setText] = useState(value.join('\n'));
  useEffect(() => { setText(value.join('\n')); }, [value.join('\n')]); // eslint-disable-line react-hooks/exhaustive-deps
  return <textarea className="btd-field btd-textarea w-full font-mono text-caption-md-regular" rows={2} spellCheck={false} value={text} placeholder={'/home/ubuntu/.hermes'} onChange={(e) => setText(e.target.value)}
    onBlur={() => { const roots = text.split('\n').map((s) => s.trim()).filter(Boolean); if (roots.join('\n') !== value.join('\n')) void onSave(roots); }} aria-label="Media directories, one per line" />;
}

type ProfileInput = { name: string; label?: string; description?: string; color?: string; key?: string | null };
function ProfileForm({ onSave, onCancel, taken }: { onSave: (input: ProfileInput) => Promise<void>; onCancel: () => void; taken: string[] }) {
  const [name, setName] = useState(taken.includes('default') ? '' : 'default');
  const [label, setLabel] = useState(''); const [description, setDescription] = useState(''); const [key, setKey] = useState('');
  const [color, setColor] = useState(AGENT_COLORS[taken.length % AGENT_COLORS.length]!);
  const valid = /^[a-z0-9][a-z0-9_-]{0,63}$/.test(name) && !taken.includes(name);
  const submit = (e: FormEvent) => { e.preventDefault(); if (!valid) return; void onSave({ name, ...(label.trim() ? { label: label.trim() } : {}), description: description.trim(), color, ...(key.trim() ? { key: key.trim() } : {}) }); };
  return <form className="btd-profile-form" onSubmit={submit}>
    <label>Profile<Input autoFocus value={name} onChange={(e) => setName(e.target.value.toLowerCase())} placeholder="default" spellCheck={false} aria-invalid={!!name && !valid} /></label>
    <label>Label<Input value={label} onChange={(e) => setLabel(e.target.value)} placeholder={name === 'default' ? 'Chief' : name ? name[0]!.toUpperCase() + name.slice(1) : 'Name'} /></label>
    <label>API key<Input type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} placeholder="API_SERVER_KEY from the profile's .env" spellCheck={false} /></label>
    <label className="btd-profile-wide">Role<Input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What this bot is for (optional; Hermes's own description is used when empty)" /></label>
    <ColorPicker value={color} onChange={setColor} />
    <div className="flex gap-2"><Button type="submit" tone="primary" disabled={!valid}>Add</Button><Button tone="quiet" onClick={onCancel}>Cancel</Button></div>
  </form>;
}
function ProfileRow({ profile, onSave, onRemove }: { profile: AgentsSettings['profiles'][number]; onSave: (input: Omit<ProfileInput, 'name'>) => Promise<boolean>; onRemove: () => Promise<void> }) {
  const [key, setKey] = useState('');
  const [label, setLabel] = useState(profile.label);
  const [description, setDescription] = useState(profile.description);
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => { setLabel(profile.label); setDescription(profile.description); }, [profile.label, profile.description]);
  const commit = async (input: Omit<ProfileInput, 'name'>) => { setNote('Saving…'); const ok = await onSave(input); setNote(ok ? 'Saved' : 'Not saved'); setTimeout(() => setNote(null), 2400); return ok; };
  return <div className="btd-settings-row is-wide btd-profile-row">
    <div className="btd-profile-head"><span className="btd-bot-mark" style={{ background: profile.color }} aria-hidden>{profile.label.slice(0, 1).toUpperCase()}</span>
      <div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-2"><span className="text-body-sm-medium">{profile.label}</span><code className="font-mono text-caption-sm-regular text-secondary">{profile.name}</code>
        {profile.keySource === 'server' && <Badge>key from server.env</Badge>}{!profile.hasKey && <Badge>no key</Badge>}</div></div>
      <Note text={note} tone={note === 'Not saved' ? 'error' : 'ok'} /><Button tone="quiet" onClick={() => void onRemove()}>Forget</Button></div>
    <div className="btd-profile-grid">
      <label>Label<Input value={label} onChange={(e) => setLabel(e.target.value)} onBlur={() => { if (label.trim() && label.trim() !== profile.label) void commit({ label: label.trim() }); }} /></label>
      <label>API key<form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (key.trim()) void commit({ key: key.trim() }).then((ok) => { if (ok) setKey(''); }); }}>
        <Input type="password" autoComplete="off" spellCheck={false} value={key} onChange={(e) => setKey(e.target.value)} placeholder={profile.keyPreview ? `Set · ends ${profile.keyPreview.slice(1)}` : 'Not set'} /><Button type="submit" disabled={!key.trim()}>Save</Button>
        {profile.keySource === 'settings' && <Button tone="quiet" onClick={() => void commit({ key: null })}>Remove</Button>}</form></label>
      <label className="btd-profile-wide">Role<Input value={description} onChange={(e) => setDescription(e.target.value)} onBlur={() => { if (description.trim() !== profile.description) void commit({ description: description.trim() }); }} placeholder="Hermes's own description is used when empty" /></label>
      <ColorPicker value={profile.color} onChange={(color) => void commit({ color })} />
    </div>
  </div>;
}
function ColorPicker({ value, onChange }: { value: string; onChange: (color: string) => void }) {
  return <div className="btd-color-picker" role="radiogroup" aria-label="Colour">{AGENT_COLORS.map((c) => <button key={c} type="button" role="radio" aria-checked={c.toLowerCase() === value.toLowerCase()} aria-label={c} style={{ background: c }} onClick={() => onChange(c)} />)}</div>;
}
