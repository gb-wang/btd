/**
 * Card 49: the Mail category of the new shell's Settings, as A5's sections: Mail (gatekeeper, waiting days, group by
 * sender, after archiving), Reading (designed mail colors, images), Writing (signature, reply bar, undo send),
 * Keyboard (single key shortcuts), Account (Gmail, Sync now, the other categories), and Blocked senders from
 * GET /api/v1/mail/senders?status=blocked. Every change saves at once through the shell's act(): a toast names it,
 * and its Undo or z puts the old value back. Server values round trip; browser ones live in prefs.ts, htmlPrefs()
 * and the mail page's group key.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { BtdClient } from '../../api';
import type { MailStatus } from '../../ui/mail/model';
import { MailFolders, Backfill } from './MailFolders';
import { RichEditor } from '../../ui/mail/Editor';
import { htmlPrefs, setHtmlPrefs } from '../../ui/mail/html';
import { Button, Group, Note, Row, Toggle, message } from './parts';
import { Select } from '../../ui/primitives';
import { useHome } from '../context';
import { usePrefs, writePrefs, type Prefs } from '../prefs';
import { SETTINGS, settingsHash } from './route';
import { blockedSenders, getSettings, putSettings, type BlockedSender, type ServerSettings } from './mailApi';

const DAYS = [1, 2, 3, 5, 7, 14];
const HOLDS = [5, 10, 20, 30];
const GROUP_KEY = 'btd.mail.group.v1', GROUP_EVENT = 'btd:mail-group';
const onOff = (v: boolean) => (v ? 'on' : 'off');
const days = (d: number) => `${d} day${d === 1 ? '' : 's'}`;
const AFTER: Record<Prefs['afterArchive'], string> = { next: 'Next conversation', list: 'Back to the list' };
const REPLY: Record<Prefs['replyDefault'], string> = { reply: 'Reply', all: 'Reply all' };
const COLORS = { dark: 'Dark', original: 'Original' } as const;
const IMAGES = { ask: 'Ask first', show: 'Always show' } as const;

type Fail = (e: unknown) => void;
type Act = ReturnType<typeof useHome>['act'];

export function MailSettings({ api, tab }: { api: BtdClient; tab: string }) {
  const { act } = useHome();
  const [note, setNote] = useState<string | null>(null);
  const fail: Fail = (e) => setNote(message(e));
  const view = tab === 'reading' ? <Reading act={act} />
    : tab === 'writing' ? <Writing api={api} act={act} fail={fail} />
    : tab === 'keyboard' ? <Keyboard act={act} />
    : tab === 'account' ? <Account api={api} act={act} fail={fail} />
    : tab === 'blocked' ? <Blocked api={api} act={act} fail={fail} />
    : tab === 'folders' ? <MailFolders api={api} /> : <><MailSection api={api} act={act} fail={fail} /><Backfill api={api} /></>;
  return <>{view}<Note text={note} tone="error" /></>;
}

/** A value kept in localStorage, read again when its event fires (also after an undo from elsewhere). */
function useStored<T>(read: () => T, event: string): T {
  const [value, setValue] = useState(read);
  useEffect(() => { const f = () => setValue(read()); addEventListener(event, f); return () => removeEventListener(event, f); }, [event]);
  return value;
}
const readGroup = () => localStorage.getItem(GROUP_KEY) === '1';
const setGroup = (on: boolean) => { localStorage.setItem(GROUP_KEY, on ? '1' : '0'); dispatchEvent(new Event(GROUP_EVENT)); };

/** A browser pref change with its undo. */
function local<T>(act: Act, label: string, was: T, set: (v: T) => void, value: T) {
  void act(label, async () => { set(value); return async () => set(was); });
}

/** The server's mail settings; save(label, change) puts the change and undo puts the changed keys back. */
function useServer(api: BtdClient, fail: Fail, act: Act) {
  const [value, setValue] = useState<ServerSettings | null>(null);
  const cur = useRef<ServerSettings | null>(null);
  const keep = useCallback((s: ServerSettings) => { cur.current = s; setValue(s); }, []);
  useEffect(() => { getSettings(api).then(keep, fail); }, [api]);
  const save = (label: string, change: Partial<ServerSettings>) => {
    const was = cur.current; if (!was) return;
    const back = Object.fromEntries(Object.keys(change).map((k) => [k, was[k as keyof ServerSettings]])) as Partial<ServerSettings>;
    keep({ ...was, ...change });
    void act(label, async () => {
      keep(await putSettings(api, { ...cur.current!, ...change }));
      return async () => keep(await putSettings(api, { ...cur.current!, ...back }));
    });
  };
  return [value, save] as const;
}

function MailSection({ api, act, fail }: { api: BtdClient; act: Act; fail: Fail }) {
  const [server, save] = useServer(api, fail, act);
  const prefs = usePrefs();
  const grouped = useStored(readGroup, GROUP_EVENT);
  if (!server) return <Group title="Mail"><Row label="Loading" /></Group>;
  const options = DAYS.includes(server.waitingDays) ? DAYS : [...DAYS, server.waitingDays].sort((a, b) => a - b);
  return <Group title="Mail">
    <Row label="Gatekeeper" help="First time senders wait in New senders until you allow or block them.">
      <Toggle label="Gatekeeper" checked={server.gatekeeper} onChange={(gatekeeper) => save(`Gatekeeper: ${onOff(gatekeeper)}`, { gatekeeper })} /></Row>
    <Row label="Waiting on a reply" htmlFor="set-waiting" help="Mail you sent shows as waiting when nobody answered after this long.">
      <Select id="set-waiting" aria-label="Waiting on a reply" value={String(server.waitingDays)}
        onChange={(e) => save(`Waiting on a reply: ${days(Number(e.target.value))}`, { waitingDays: Number(e.target.value) })}>
        {options.map((d) => <option key={d} value={d}>{days(d)}</option>)}
      </Select></Row>
    <Row label="Group by sender" help="Several threads from one sender show as one row in the list.">
      <Toggle label="Group by sender" checked={grouped} onChange={(on) => local(act, `Group by sender: ${onOff(on)}`, grouped, setGroup, on)} /></Row>
    <Row label="After archiving" htmlFor="set-after" help="Where you land when you archive the open thread.">
      <Select id="set-after" aria-label="After archiving" value={prefs.afterArchive}
        onChange={(e) => { const v = e.target.value as Prefs['afterArchive']; local(act, `After archiving: ${AFTER[v].toLowerCase()}`, prefs.afterArchive, (afterArchive) => writePrefs({ afterArchive }), v); }}>
        {Object.entries(AFTER).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </Select></Row>
  </Group>;
}

function Reading({ act }: { act: Act }) {
  const html = useStored(htmlPrefs, 'btd:mail-prefs');
  return <Group title="Reading">
    <Row label="Designed mail colors" htmlFor="set-colors" help="Dark fits designed mail to the dark theme; Original keeps the sender's colors. One thread can switch from More.">
      <Select id="set-colors" aria-label="Designed mail colors" value={html.colors}
        onChange={(e) => { const v = e.target.value as keyof typeof COLORS; local(act, `Designed mail colors: ${COLORS[v].toLowerCase()}`, html.colors, (colors) => setHtmlPrefs({ colors }), v); }}>
        {Object.entries(COLORS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </Select></Row>
    <Row label="Images" htmlFor="set-images" help="Images load through btd, never straight from the sender.">
      <Select id="set-images" aria-label="Images" value={html.images}
        onChange={(e) => { const v = e.target.value as keyof typeof IMAGES; local(act, `Images: ${IMAGES[v].toLowerCase()}`, html.images, (images) => setHtmlPrefs({ images }), v); }}>
        {Object.entries(IMAGES).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </Select></Row>
  </Group>;
}

function Writing({ api, act, fail }: { api: BtdClient; act: Act; fail: Fail }) {
  const [server, save] = useServer(api, fail, act);
  const prefs = usePrefs();
  return <>
    <Signature api={api} act={act} fail={fail} />
    <Group title="Writing">
      <Row label="Reply bar" htmlFor="set-reply" help="What Reply does when several people are on the thread.">
        <Select id="set-reply" aria-label="Reply bar" value={prefs.replyDefault}
          onChange={(e) => { const v = e.target.value as Prefs['replyDefault']; local(act, `Reply bar: ${REPLY[v].toLowerCase()}`, prefs.replyDefault, (replyDefault) => writePrefs({ replyDefault }), v); }}>
          {Object.entries(REPLY).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </Select></Row>
      <Row label="Undo send" htmlFor="set-hold" help="How long sent mail waits in the outbox, so you can take it back.">
        {server ? <Select id="set-hold" aria-label="Undo send" value={String(server.undoSendSeconds)}
          onChange={(e) => save(`Undo send: ${e.target.value} seconds`, { undoSendSeconds: Number(e.target.value) })}>
          {HOLDS.map((s) => <option key={s} value={s}>{s} seconds</option>)}
        </Select> : <span className="text-body-sm-regular text-secondary">Loading</span>}</Row>
    </Group>
  </>;
}

/** The signature saves a moment after typing stops (and when leaving); undo puts the old text back in the editor. */
function Signature({ api, act, fail }: { api: BtdClient; act: Act; fail: Fail }) {
  const [shown, setShown] = useState<{ html: string; n: number } | null>(null);
  const saved = useRef(''), pending = useRef<string | null>(null), timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => { api.mailSignature().then((s) => { saved.current = s.html; setShown({ html: s.html, n: 0 }); }, fail); }, [api]);
  const flush = useCallback(() => {
    clearTimeout(timer.current);
    const html = pending.current; pending.current = null;
    if (html === null || html === saved.current) return;
    const was = saved.current; saved.current = html;
    void act('Signature saved', async () => {
      await api.mailSetSignature(html);
      return async () => { await api.mailSetSignature(was); saved.current = was; setShown((s) => ({ html: was, n: (s?.n ?? 0) + 1 })); };
    });
  }, [api, act]);
  useEffect(() => flush, [flush]);
  const change = (html: string) => { pending.current = html; clearTimeout(timer.current); timer.current = setTimeout(flush, 800); };
  if (!shown) return <Group title="Signature"><Row label="Loading" /></Group>;
  return <Group title="Signature">
    <Row wide label="Added to new mail and above the quoted text of replies" help="Select text to format it. It saves as you type.">
      <div className="set-editor"><RichEditor key={shown.n} initial={shown.html} label="Signature text" barOpen={false} onChange={change} /></div>
    </Row>
  </Group>;
}

function Keyboard({ act }: { act: Act }) {
  const prefs = usePrefs();
  return <Group title="Keyboard">
    <Row label="Single key shortcuts" help="j, k, e, z, m, the , key and the rest. ⌘K, ⌘↵ and Esc always work.">
      <Toggle label="Single key shortcuts" checked={prefs.singleKeys}
        onChange={(on) => local(act, `Single key shortcuts: ${onOff(on)}`, prefs.singleKeys, (singleKeys) => writePrefs({ singleKeys }), on)} /></Row>
  </Group>;
}

function Account({ api, act, fail }: { api: BtdClient; act: Act; fail: Fail }) {
  const [status, setStatus] = useState<MailStatus | null>(null);
  useEffect(() => { api.mailStatus().then(setStatus, fail); }, [api]);
  const sync = () => void act('Synced', async () => { await api.mailSync(); setStatus(await api.mailStatus()); });
  return <>
    <Group title="Gmail">
      <Row label="Account" help={status?.needsReconnect ? 'btd can read but not change mail. Reconnect Gmail under Connections.' : undefined}>
        <span className="text-body-sm-regular text-secondary">{!status ? 'Checking' : status.connected ? status.email : 'Not connected'}</span></Row>
      {status?.connected && <Row label="Last sync" help={status.syncing ? 'Syncing now' : status.syncedAt ? new Date(status.syncedAt).toLocaleString() : 'Not yet'}>
        <Button onClick={sync}>Sync now</Button></Row>}
      {status?.connected && <Row label="Threads"><span className="text-body-sm-regular text-secondary">{status.threads} · {status.unread} unread</span></Row>}
      {(status?.error || status?.lastError) && <Row label="Last error" help={status.error ?? status.lastError?.message ?? ''} />}
    </Group>
    <Group title="Other settings">
      <ul className="set-links">
        {SETTINGS.filter((c) => c.id !== 'mail').map((c) => <li key={c.id}><a href={settingsHash(c.id, c.tabs[0]?.value ?? '')}>{c.label}</a></li>)}
      </ul>
    </Group>
  </>;
}

function Blocked({ api, act, fail }: { api: BtdClient; act: Act; fail: Fail }) {
  const [rows, setRows] = useState<BlockedSender[] | null>(null);
  const load = useCallback(() => blockedSenders(api).then(setRows, fail), [api]);
  useEffect(() => { void load(); }, [load]);
  const unblock = (email: string) => void act(`Unblocked ${email}`, async () => {
    await api.mailSender(email, 'allowed'); await load();
    return async () => { await api.mailSender(email, 'blocked'); await load(); };
  });
  return <Group title="Blocked senders">
    {!rows ? <Row label="Loading" /> : !rows.length ? <Row label="No blocked senders" help="Block a sender from a thread; their mail skips the inbox and nothing is deleted." />
      : rows.map((r) => <Row key={r.email} label={r.name ?? r.email} help={r.name ? r.email : undefined}>
        <Button aria-label={`Unblock ${r.email}`} onClick={() => unblock(r.email)}>Unblock</Button></Row>)}
  </Group>;
}
