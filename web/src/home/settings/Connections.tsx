/**
 * Settings › Connections › Overview: one status card per connected service. Each card makes
 * its own request and shows its own failure, so one broken service does not hide the rest.
 */
import { useEffect, useState, type ReactNode } from 'react';
import type { AccessToken, GoogleStatus } from '../../api';
import type { Store } from '../../store';
import { Button, message } from './parts';
import { relative, VIA } from './tokenScopes';
import { mcpUrlOf } from './Tokens';
import { gmailNotice } from '../../ui/mail/model';

type Load<T> = { data?: T; error?: string };
function useLoad<T>(run: () => Promise<T>, deps: unknown[]): Load<T> {
  const [state, setState] = useState<Load<T>>({});
  useEffect(() => { run().then((data) => setState({ data }), (e) => setState({ error: message(e) })); }, deps);
  return state;
}

function Card<T>({ title, load, state, detail, action, onOpen }: { title: string; load: Load<T>; state: (d: T) => { word: string; ok: boolean }
  detail: (d: T) => ReactNode; action: string; onOpen: () => void }) {
  const s = load.data !== undefined ? state(load.data) : null;
  return <section className="btd-panel btd-connection-card" aria-label={title}>
    <header className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="text-body-sm-medium text-primary">{title}</h3>
      {s ? <span className={`text-caption-sm-medium ${s.ok ? 'text-success-primary' : 'text-tertiary'}`}>{s.word}</span>
        : load.error ? <span className="text-caption-sm-medium text-danger-primary">Unavailable</span> : null}
    </header>
    <div className="min-h-10 text-caption-sm-regular text-secondary">
      {load.error ? <p role="alert" className="text-danger-primary">Could not check: {load.error}</p> : load.data === undefined ? <p>Checking…</p> : detail(load.data)}
    </div>
    <Button tone="quiet" onClick={onOpen}>{action}</Button>
  </section>;
}

export function Connections({ store, open }: { store: Store; open: (category: string, section: string, group?: string) => void }) {
  const google = useLoad<GoogleStatus>(() => store.api.googleStatus(), [store]);
  const devices = useLoad(() => store.api.screenTimeDevices(), [store]);
  const tokens = useLoad<AccessToken[]>(() => store.api.tokens().then((l) => l.filter((t) => t.kind === 'token')), [store]);
  const mcp = useLoad(() => store.api.mcpTools(), [store]);
  const mail = useLoad(() => store.api.mailStatus(), [store]);
  /** Card 23: Connected only when Google granted the calendar; Open Mail whenever Gmail is connected and can change mail. */
  const calendarOn = (g: GoogleStatus) => g.connected && (g.calendar?.granted ?? true);
  const mailOn = !!mail.data?.connected && !mail.data.needsReconnect;
  const latest = (list: AccessToken[]) => list.filter((t) => t.lastUsedAt).sort((a, b) => Date.parse(b.lastUsedAt!) - Date.parse(a.lastUsedAt!))[0];
  const viaMcp = (tokens.data ?? []).filter((t) => t.lastUsedVia === 'mcp');
  return <div className="space-y-4">
    <p className="text-body-sm-regular text-secondary">Every service connected to btd, and whether it is working.</p>
    <div className="btd-connection-grid">
      <Card title="Google Calendar" load={google} action="Google settings" onOpen={() => open('calendar', 'google')}
        state={(g) => ({ word: calendarOn(g) ? 'Connected' : 'Not connected', ok: calendarOn(g) })}
        detail={(g) => <>{g.email && <p>{g.email}</p>}<p>{calendarOn(g) ? `Last sync ${relative(g.syncedAt)}` : g.connected ? 'Google is linked for Gmail only. Connect Google Calendar to show your calendars.'
          : g.configured ? 'Connect your Google account to show its calendars.' : 'Not set up on this server yet.'}</p>
          {g.error && <p className="text-danger-primary">{g.error}</p>}</>} />
      <Card title="Mail" load={mail} action={mailOn ? 'Open Mail' : 'Google settings'}
        onOpen={() => { if (mailOn) location.hash = '#mail'; else open('calendar', 'google'); }}
        state={(m) => m.syncing ? { word: 'Syncing', ok: true } : gmailNotice(m).paused ? { word: 'Paused', ok: false } : m.error ? { word: 'Error', ok: false } : m.connected ? { word: 'Connected', ok: true } : { word: 'Not connected', ok: false }}
        detail={(m) => { const n = gmailNotice(m); return m.connected ? <>{m.email && <p>{m.email}</p>}<p>{n.progress ?? (m.syncedAt ? `Last sync ${relative(m.syncedAt)}` : 'Not synced yet')} · {m.threads} threads, {m.unread} unread</p>
          {n.paused && <p className="text-tertiary">{n.paused}</p>}
          {n.problem && <p className={n.problem.quiet ? 'text-tertiary' : 'text-danger-primary'}>{n.problem.text}</p>}
          {n.detail && <p className="text-tertiary">{n.detail}</p>}{m.needsReconnect && <p className="text-icon-warning-primary">Reconnect Gmail to archive, label and send.</p>}</> : <p>Connect Gmail on the Google page to read, archive and send mail from btd.</p>; }} />
      <Card title="Recording app" load={devices} action="Recording settings" onOpen={() => open('projects', 'recorder')}
        state={(d) => d.some((x) => x.lastUploadAt) ? { word: 'Connected', ok: true } : { word: 'No uploads yet', ok: false }}
        detail={(d) => { const newest = d.map((x) => x.lastUploadAt).filter(Boolean).sort().at(-1) ?? null;
          return <><p>{d.length} {d.length === 1 ? 'Mac' : 'Macs'}</p><p>{newest ? `Last upload ${relative(newest)}` : 'Nothing uploaded yet.'}</p></>; }} />
      <Card title="Apps and agents" load={tokens} action="See tokens" onOpen={() => open('connections', 'tokens')}
        state={(l) => latest(l) ? { word: 'Connected', ok: true } : { word: 'Never used', ok: false }}
        detail={(l) => { const t = latest(l);
          return <><p>{l.length} {l.length === 1 ? 'token' : 'tokens'}</p><p>{t ? `${t.name} used ${relative(t.lastUsedAt)}${t.lastUsedVia ? ` via ${VIA[t.lastUsedVia]}` : ''}` : 'No token has been used yet.'}</p></>; }} />
      <Card title="MCP" load={mcp} action="Connect an agent" onOpen={() => open('connections', 'tokens', 'Connect an agent')}
        state={() => viaMcp.length ? { word: 'Connected', ok: true } : { word: 'Never used', ok: false }}
        detail={(m) => <><p className="break-all font-mono">{mcpUrlOf(store)}</p><p>{m.tools.length} tools{viaMcp.length ? ` · ${viaMcp.length} ${viaMcp.length === 1 ? 'token' : 'tokens'} used it` : ''}</p></>} />
    </div>
  </div>;
}
