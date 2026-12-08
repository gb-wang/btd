/**
 * Card 44: the Mail category of the new shell's Settings, on the existing mail routes only: Gmail's state, the
 * signature (the composer's own editor), gatekeeper and waiting days, and blocked senders with Unblock. Blocked
 * senders come from the Blocked folder, so a sender whose mail is all gone from it is not listed.
 */
import { useCallback, useEffect, useState } from 'react';
import type { BtdClient } from '../../api';
import type { InboxRow, MailSettings as Prefs, MailStatus } from '../../ui/mail/model';
import { RichEditor } from '../../ui/mail/Editor';
import { Button, Group, Note, Row, Toggle, message } from '../../ui/settings/parts';
import { Select } from '../../ui/primitives';

const DAYS = [1, 2, 3, 5, 7, 14];

export function MailSettings({ api, tab }: { api: BtdClient; tab: string }) {
  const [note, setNote] = useState<{ text: string; tone?: 'ok' | 'error' } | null>(null);
  const fail = (e: unknown) => setNote({ text: message(e), tone: 'error' });
  const view = tab === 'signature' ? <Signature api={api} say={setNote} fail={fail} />
    : tab === 'inbox' ? <Inbox api={api} fail={fail} />
    : tab === 'blocked' ? <Blocked api={api} say={setNote} fail={fail} />
    : <Gmail api={api} fail={fail} />;
  return <>{view}<Note text={note?.text ?? null} tone={note?.tone} /></>;
}

type Say = (n: { text: string; tone?: 'ok' | 'error' }) => void;

function Gmail({ api, fail }: { api: BtdClient; fail: (e: unknown) => void }) {
  const [status, setStatus] = useState<MailStatus | null>(null);
  useEffect(() => { api.mailStatus().then(setStatus, fail); }, [api]);
  return <Group title="Gmail">
    <Row label="Account" help={status?.needsReconnect ? 'btd can read but not change mail. Reconnect Gmail under Connections.' : undefined}>
      <span className="text-body-sm-regular text-secondary">{!status ? 'Checking' : status.connected ? status.email : 'Not connected'}</span></Row>
    {status?.connected && <Row label="Last sync"><span className="text-body-sm-regular text-secondary">{status.syncing ? 'Syncing now' : status.syncedAt ? new Date(status.syncedAt).toLocaleString() : 'Not yet'}</span></Row>}
    {status?.connected && <Row label="Threads"><span className="text-body-sm-regular text-secondary">{status.threads} · {status.unread} unread</span></Row>}
    {(status?.error || status?.lastError) && <Row label="Last error" help={status.error ?? status.lastError?.message ?? ''} />}
    <Row label="Connection" help="Connect, reconnect or disconnect Gmail."><a className="btd-button btd-button-secondary" href="#settings/connections/overview">Open Connections</a></Row>
  </Group>;
}

function Signature({ api, say, fail }: { api: BtdClient; say: Say; fail: (e: unknown) => void }) {
  const [saved, setSaved] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  useEffect(() => { api.mailSignature().then((s) => { setSaved(s.html); setDraft(s.html); }, fail); }, [api]);
  if (saved === null) return <Group title="Signature"><Row label="Loading" /></Group>;
  return <Group title="Signature" action={<Button tone="primary" disabled={draft === saved}
    onClick={() => void api.mailSetSignature(draft).then((s) => { setSaved(s.html); say({ text: 'Signature saved', tone: 'ok' }); }, fail)}>Save signature</Button>}>
    <Row wide label="Added to new mail and above the quoted text of replies" help="Select text to format it.">
      <div className="set-editor"><RichEditor initial={saved} label="Signature text" barOpen={false} onChange={setDraft} /></div>
    </Row>
  </Group>;
}

function Inbox({ api, fail }: { api: BtdClient; fail: (e: unknown) => void }) {
  const [prefs, setPrefs] = useState<Prefs | null>(null);
  useEffect(() => { api.mailSettings().then(setPrefs, fail); }, [api]);
  const save = (change: Partial<Prefs>) => { if (!prefs) return; const next = { ...prefs, ...change }; setPrefs(next); api.mailSetSettings(next).then(setPrefs, fail); };
  if (!prefs) return <Group title="Inbox"><Row label="Loading" /></Group>;
  const days = DAYS.includes(prefs.waitingDays) ? DAYS : [...DAYS, prefs.waitingDays].sort((a, b) => a - b);
  return <Group title="Inbox">
    <Row label="Gatekeeper" help="First time senders wait in New senders until you allow or block them.">
      <Toggle label="Gatekeeper" checked={prefs.gatekeeper} onChange={(gatekeeper) => save({ gatekeeper })} /></Row>
    <Row label="Waiting on reply after" htmlFor="set-waiting" help="Mail you sent shows as waiting when nobody answered after this long.">
      <Select id="set-waiting" aria-label="Waiting on reply after" value={String(prefs.waitingDays)} onChange={(e) => save({ waitingDays: Number(e.target.value) })}>
        {days.map((d) => <option key={d} value={d}>{d} day{d === 1 ? '' : 's'}</option>)}
      </Select></Row>
  </Group>;
}

function Blocked({ api, say, fail }: { api: BtdClient; say: Say; fail: (e: unknown) => void }) {
  const [rows, setRows] = useState<InboxRow[] | null>(null);
  const load = useCallback(() => api.mailFolder('blocked').then(setRows, fail), [api]);
  useEffect(() => { void load(); }, [load]);
  const senders = [...new Map((rows ?? []).map((r) => [r.from.email.toLowerCase(), r])).values()];
  const unblock = (email: string) => api.mailSender(email, 'allowed')
    .then((r) => { say({ text: `Unblocked ${email}. ${r.restored.length} thread${r.restored.length === 1 ? '' : 's'} back in the inbox.`, tone: 'ok' }); return load(); }, fail);
  return <Group title="Blocked senders">
    {!rows ? <Row label="Loading" /> : !senders.length ? <Row label="No blocked senders" help="Block a sender from a thread; their mail skips the inbox and nothing is deleted." />
      : senders.map((r) => <Row key={r.from.email} label={r.from.name ?? r.from.email} help={r.from.name ? r.from.email : undefined}>
        <Button aria-label={`Unblock ${r.from.email}`} onClick={() => void unblock(r.from.email)}>Unblock</Button></Row>)}
  </Group>;
}
