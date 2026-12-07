/**
 * One editor for New, Reply, Reply all and Forward (cards/20.md 3 and 4): address chips with a
 * check, a plain text body with the original under "Show quoted text", a Gmail draft saved after
 * a few idle seconds and on close, Send (held 10 s on the server) and Send later.
 * A panel at the bottom right on wide screens, full screen on a phone.
 */
import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import type { BtdClient as Api } from '../../api';
import { Button, Input, Textarea } from '../primitives';
import { MODE_TITLE, parseAddresses, sendLaterPresets, toAddress, type ComposeMode, type DraftFields } from './composeModel';
import { RECONNECT, mailAction, type DraftInput } from './model';

export type ComposeState = { mode: ComposeMode; fields: DraftFields; draftId?: string };
const IDLE_MS = 2500;
const message = (e: unknown) => e instanceof Error ? e.message : String(e);
const local = (iso: string) => new Date(iso).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

function Recipients({ label, value, onChange, autoFocus }: { label: string; value: string[]; onChange: (next: string[]) => void; autoFocus?: boolean }) {
  const [text, setText] = useState('');
  const commit = (raw: string, keep = '') => { const add = parseAddresses(raw).map((a) => a.text); if (add.length) onChange([...value, ...add]); setText(keep); };
  return <div className="btd-mail-recipients">
    <span className="btd-mail-field-label">{label}</span>
    {value.map((a, i) => <span key={`${a}-${i}`} className="btd-mail-chip" data-invalid={!parseAddresses(a)[0]?.valid || undefined}>
      {a}<button type="button" aria-label={`Remove ${a}`} onClick={() => onChange(value.filter((_, j) => j !== i))}>×</button></span>)}
    <input aria-label={label} value={text} autoFocus={autoFocus} type="text" inputMode="email" autoComplete="email"
      onChange={(e) => { const v = e.target.value; const at = Math.max(v.lastIndexOf(','), v.lastIndexOf(';')); if (at >= 0) commit(v.slice(0, at), v.slice(at + 1).trimStart()); else setText(v); }}
      onBlur={() => commit(text)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey && text.trim()) { e.preventDefault(); commit(text); }
        else if (e.key === 'Backspace' && !text && value.length) onChange(value.slice(0, -1));
      }} />
  </div>;
}

export function Compose({ api, state, blocked, onClose, onSent, onScheduled }: { api: Api; state: ComposeState; blocked: boolean; onClose: () => void
  onSent: (sent: { outboxId: string; sendAt: string }, reopen: ComposeState) => void; onScheduled: (sendAt: string) => void }) {
  const [f, setF] = useState<DraftFields>(state.fields);
  const [showCc, setShowCc] = useState(state.fields.cc.length > 0 || state.fields.bcc.length > 0);
  const [showQuote, setShowQuote] = useState(state.mode === 'forward');
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [later, setLater] = useState(false);
  const [pick, setPick] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const draftId = useRef(state.draftId);
  const dirty = useRef(false);
  const chain = useRef<Promise<unknown>>(Promise.resolve());
  const current = useRef(f); current.current = f;

  const input = (x: DraftFields): DraftInput => ({ id: draftId.current, threadId: x.threadId, replyTo: x.replyTo, to: x.to.map(toAddress), cc: x.cc.map(toAddress), bcc: x.bcc.map(toAddress),
    subject: x.subject, body: x.quote ? `${x.body}\n\n${x.quote}` : x.body });
  const empty = (x: DraftFields) => !x.to.length && !x.cc.length && !x.bcc.length && !x.subject.trim() && !x.body.trim();
  /** Saves the latest fields once any earlier save is done, so a draft is never created twice. */
  const save = (force = false): Promise<string | undefined> => {
    const run = chain.current.then(async () => {
      if ((!dirty.current && !force) || blocked || empty(current.current)) return draftId.current;
      dirty.current = false;
      const d = await api.mailSaveDraft(input(current.current));
      draftId.current = d.id; setSaved(new Date().toISOString());
      return d.id;
    });
    chain.current = run.catch(() => {});
    return run;
  };
  const change = (next: Partial<DraftFields>) => { dirty.current = true; setF((x) => ({ ...x, ...next })); };
  useEffect(() => { if (!dirty.current) return; const t = setTimeout(() => void save().catch((e) => setError(message(e))), IDLE_MS); return () => clearTimeout(t); }, [f]);

  const close = async () => { try { await save(); } catch (e) { setError(message(e)); return; } onClose(); };
  const discard = async () => {
    // Asked inside the editor: on a phone it covers the page and its banner.
    if ((draftId.current || !empty(f)) && !confirming) { setConfirming(true); return; }
    try { await chain.current; if (draftId.current) await api.mailDeleteDraft(draftId.current); onClose(); } catch (e) { setError(message(e)); }
  };
  const send = async (sendAt?: string) => {
    const all = [...f.to, ...f.cc, ...f.bcc];
    const bad = all.filter((a) => !parseAddresses(a)[0]?.valid);
    if (!all.length) { setError('Add at least one recipient.'); return; }
    if (bad.length) { setError(`Check ${bad.join(', ')}.`); return; }
    setBusy(true); setError(null);
    try {
      const id = await save(true);
      const fields = input(f);
      const sent = await api.mailSend({ ...fields, id: undefined, draftId: id, ...(sendAt ? { sendAt } : {}) });
      if (sendAt) onScheduled(sent.sendAt ?? sendAt); else onSent(sent, { mode: state.mode, fields: f, draftId: id });
      onClose();
    } catch (e) { setError(message(e)); } finally { setBusy(false); }
  };
  const key = (e: ReactKeyboardEvent) => {
    const action = mailAction(e.nativeEvent, true);
    if (action === 'send') { e.preventDefault(); e.stopPropagation(); if (!blocked && !busy) void send(); }
    else if (action === 'close') { e.preventDefault(); e.stopPropagation(); if (later) setLater(false); else void close(); }
  };
  const title = MODE_TITLE[state.mode];
  const tip = blocked ? RECONNECT : undefined;
  return <section role="dialog" aria-modal="false" aria-label={title} className="btd-mail-compose" onKeyDown={key}>
    <header className="btd-mail-compose-bar">
      <h2 className="text-body-sm-medium text-primary flex-1">{title}</h2>
      {saved && <span className="text-caption-sm-regular text-tertiary" role="status">Draft saved</span>}
      <Button tone="quiet" onClick={() => void close()} aria-label="Close and keep the draft">Close</Button>
    </header>
    <div className="btd-mail-compose-body">
      <Recipients label="To" value={f.to} onChange={(to) => change({ to })} autoFocus={state.mode !== 'reply' && state.mode !== 'replyAll'} />
      {showCc ? <>
        <Recipients label="Cc" value={f.cc} onChange={(cc) => change({ cc })} />
        <Recipients label="Bcc" value={f.bcc} onChange={(bcc) => change({ bcc })} />
      </> : <Button tone="quiet" className="self-start" onClick={() => setShowCc(true)}>Cc and Bcc</Button>}
      <Input aria-label="Subject" placeholder="Subject" value={f.subject} onChange={(e) => change({ subject: e.target.value })} />
      <Textarea aria-label="Message" className="btd-mail-compose-text" value={f.body} autoFocus={state.mode === 'reply' || state.mode === 'replyAll'}
        onChange={(e) => change({ body: e.target.value })} />
      {f.quote && <>
        <Button tone="quiet" className="self-start" aria-expanded={showQuote} onClick={() => setShowQuote((s) => !s)}>{showQuote ? 'Hide quoted text' : 'Show quoted text'}</Button>
        {showQuote && <Textarea aria-label="Quoted text" className="btd-mail-compose-text" value={f.quote} onChange={(e) => change({ quote: e.target.value })} />}
      </>}
      {error && <p role="alert" className="text-caption-sm-regular text-danger-primary">{error}</p>}
    </div>
    <footer className="btd-mail-compose-bar">
      <Button tone="primary" busy={busy} disabled={blocked} title={tip} onClick={() => void send()}>Send</Button>
      <span className="btd-mail-menu-anchor">
        <Button disabled={blocked} title={tip} aria-haspopup="menu" aria-expanded={later} onClick={() => setLater((l) => !l)}>Send later</Button>
        {later && <div role="menu" aria-label="Send later" className="btd-popover btd-mail-menu" data-up="">
          {sendLaterPresets(new Date()).map((p) => <button key={p.id} type="button" role="menuitem" className="btd-mail-menu-item" onClick={() => { setLater(false); void send(p.at); }}>
            <span>{p.label}</span><span className="text-tertiary">{local(p.at)}</span></button>)}
          <div className="btd-mail-menu-pick">
            <input type="datetime-local" aria-label="Send at" className="btd-field" value={pick} onChange={(e) => setPick(e.target.value)} />
            <Button disabled={!pick || Date.parse(pick) <= Date.now()} onClick={() => { setLater(false); void send(new Date(pick).toISOString()); }}>Schedule</Button>
          </div>
        </div>}
      </span>
      <span className="flex-1" />
      {confirming ? <>
        <span className="text-caption-sm-regular text-secondary" role="alert">Discard this draft?</span>
        <Button tone="quiet" onClick={() => setConfirming(false)}>Keep</Button>
        <Button tone="danger" onClick={() => void discard()}>Discard draft</Button>
      </> : <Button tone="quiet" onClick={() => void discard()}>Discard</Button>}
    </footer>
  </section>;
}
