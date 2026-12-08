/**
 * One editor for New, Reply, Reply all and Forward (cards/20.md 3 and 4, card 27): address chips
 * with suggestions from people you mailed, rich text on Tiptap (Editor.tsx), files by picker, drag
 * or paste, a signature, the original under "Show quoted text" (sent as a blockquote), a Gmail
 * draft saved after a few idle seconds and on close, Send (held 10 s on the server) and Send later.
 * A panel at the bottom right on wide screens (replies sit inline under the thread), full screen on a phone.
 */
import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import type { BtdClient as Api } from '../../api';
import { Button, Input } from '../primitives';
import { UploadChips, type UploadChip } from './Attachments';
import { MODE_TITLE, parseAddresses, sendLaterPresets, toAddress, type ComposeMode, type DraftFields } from './composeModel';
import { RichEditor } from './Editor';
import { RemindItems } from './Triage';
import { RECONNECT, mailAction, sender, type DraftInput, type MailAttachment, type MailContact, type MailUpload } from './model';
import { OVER_LIMIT, htmlToText, messageHtml, overLimit, pastedAddresses, suggestKey, textToHtml } from './rich';

/** html: the written part as HTML (a reopened draft); files: originals a forward or a draft keeps; uploads: files already uploaded. */
export type ComposeState = { mode: ComposeMode; fields: DraftFields; draftId?: string; html?: string; anchor?: string
  files?: { messageId: string; attachment: MailAttachment }[]; uploads?: MailUpload[] };
const IDLE_MS = 2500;
const SUGGEST_MS = 150;
const message = (e: unknown) => e instanceof Error ? e.message : String(e);
const local = (iso: string) => new Date(iso).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
let serial = 0;

function Recipients({ api, label, value, onChange, autoFocus }: { api: Api; label: string; value: string[]; onChange: (next: string[]) => void; autoFocus?: boolean }) {
  const [text, setText] = useState('');
  const [found, setFound] = useState<MailContact[]>([]);
  const [index, setIndex] = useState(0);
  const commit = (raw: string, keep = '') => { const add = parseAddresses(raw).map((a) => a.text); if (add.length) onChange([...value, ...add]); setText(keep); };
  useEffect(() => {
    const q = text.trim(); if (!q) { setFound([]); return; }
    let live = true;
    const t = setTimeout(() => api.mailContacts(q).then((list) => { if (live) { setFound(list.slice(0, 8)); setIndex(0); } }, () => {}), SUGGEST_MS);
    return () => { live = false; clearTimeout(t); };
  }, [text]);
  const pick = (c: MailContact) => { onChange([...value, sender({ name: c.name ?? undefined, email: c.email })]); setText(''); setFound([]); };
  const list = `suggest-${label}`;
  return <div className="btd-mail-recipients">
    <span className="btd-mail-field-label">{label}</span>
    {value.map((a, i) => <span key={`${a}-${i}`} className="btd-mail-chip" data-invalid={!parseAddresses(a)[0]?.valid || undefined}>
      {a}<button type="button" aria-label={`Remove ${a}`} onClick={() => onChange(value.filter((_, j) => j !== i))}>×</button></span>)}
    <span className="btd-mail-suggest-anchor">
      <input aria-label={label} value={text} autoFocus={autoFocus} type="text" inputMode="email" autoComplete="off" role="combobox"
        aria-expanded={found.length > 0} aria-controls={found.length ? list : undefined} aria-activedescendant={found.length ? `${list}-${index}` : undefined}
        onChange={(e) => { const v = e.target.value; const at = Math.max(v.lastIndexOf(','), v.lastIndexOf(';')); if (at >= 0) commit(v.slice(0, at), v.slice(at + 1).trimStart()); else setText(v); }}
        onBlur={() => { commit(text); setFound([]); }}
        onPaste={(e) => { const add = pastedAddresses(e.clipboardData.getData('text') ?? ''); if (add) { e.preventDefault(); onChange([...value, ...add]); setText(''); } }}
        onKeyDown={(e) => {
          const k = found.length ? suggestKey(e.key, index, found.length) : null;
          if (k) { e.preventDefault(); e.stopPropagation(); if (k.pick) pick(found[k.index]!); else if (k.close) setFound([]); else setIndex(k.index); }
          else if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey && text.trim()) { e.preventDefault(); commit(text); }
          else if (e.key === 'Backspace' && !text && value.length) onChange(value.slice(0, -1));
        }} />
      {found.length > 0 && <ul id={list} role="listbox" aria-label="Suggestions" className="btd-popover btd-mail-suggest">
        {found.map((c, i) => <li key={c.email} id={`${list}-${i}`} role="option" aria-selected={i === index} className="btd-mail-menu-item"
          onMouseDown={(e) => { e.preventDefault(); pick(c); }}>
          <span className="truncate text-primary">{c.name ?? c.email}</span>{c.name && <span className="truncate text-tertiary">{c.email}</span>}</li>)}
      </ul>}
    </span>
  </div>;
}

export function Compose({ api, state, blocked, onClose, onSent, onScheduled, signature = '', inline, calm = false }: { api: Api; state: ComposeState; blocked: boolean; onClose: () => void
  onSent: (sent: { outboxId: string; sendAt: string }, reopen: ComposeState) => void; onScheduled: (sendAt: string) => void; signature?: string; inline?: boolean
  /** Card 47 (the new shell's reader): one Cc Bcc toggle, and a reply's subject behind the mode menu (Edit subject). */
  calm?: boolean }) {
  const [f, setF] = useState<DraftFields>(state.fields);
  const [html, setHtml] = useState(() => state.html ?? textToHtml(state.fields.body));
  const [withSig, setWithSig] = useState(!state.draftId);
  const [chips, setChips] = useState<UploadChip[]>(() => [
    ...(state.files ?? []).map((k) => ({ key: `k${serial++}`, name: k.attachment.name, size: k.attachment.size, kept: true, id: k.attachment.id, messageId: k.messageId })),
    ...(state.uploads ?? []).map((u) => ({ key: `u${serial++}`, name: u.name, size: u.size, id: u.id, type: u.type }))]);
  const [bar, setBar] = useState(false);
  const [showCc, setShowCc] = useState(state.fields.cc.length > 0 || state.fields.bcc.length > 0);
  const [showQuote, setShowQuote] = useState(state.mode === 'forward');
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [later, setLater] = useState(false);
  const [remindAt, setRemindAt] = useState<string | null>(null);
  const [pick, setPick] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const replying = state.mode === 'reply' || state.mode === 'replyAll';
  const [subjectOpen, setSubjectOpen] = useState(!calm || !replying);
  const [modeMenu, setModeMenu] = useState(false);
  const draftId = useRef(state.draftId);
  const dirty = useRef(false);
  const chain = useRef<Promise<unknown>>(Promise.resolve());
  const picker = useRef<HTMLInputElement>(null);
  const current = useRef({ f, html, withSig, chips }); current.current = { f, html, withSig, chips };
  const sig = withSig ? signature : null;

  type Now = typeof current.current;
  const full = (x: Now) => messageHtml({ body: x.html, signature: x.withSig ? signature : null, quote: x.f.quote });
  const input = (x: Now): DraftInput => {
    const all = full(x);
    const kept = x.chips.filter((c) => c.kept && c.id) as (UploadChip & { messageId: string; id: string })[];
    return { id: draftId.current, threadId: x.f.threadId, replyTo: x.f.replyTo, to: x.f.to.map(toAddress), cc: x.f.cc.map(toAddress), bcc: x.f.bcc.map(toAddress),
      subject: x.f.subject, body: htmlToText(all), html: all, attachments: x.chips.filter((c) => !c.kept && c.id).map((c) => c.id!),
      forwardAttachments: kept.map((c) => ({ messageId: c.messageId, attId: c.id })) };
  };
  const empty = (x: Now) => !x.f.to.length && !x.f.cc.length && !x.f.bcc.length && !x.f.subject.trim() && !htmlToText(x.html).trim() && !x.chips.some((c) => c.id);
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
  const touch = () => { dirty.current = true; setF((x) => ({ ...x })); };
  useEffect(() => { if (!dirty.current) return; const t = setTimeout(() => void save().catch((e) => setError(message(e))), IDLE_MS); return () => clearTimeout(t); }, [f, html, withSig, chips]);

  const setChip = (key: string, p: Partial<UploadChip>) => setChips((list) => list.map((c) => c.key === key ? { ...c, ...p } : c));
  /** Each file uploads at once; one that would put the message over 25 MB stays as an error chip and is never sent. */
  const attach = (files: File[]) => {
    let sizes = current.current.chips.filter((c) => !c.error).map((c) => c.size);
    const add: UploadChip[] = [];
    for (const file of files) {
      const key = `u${serial++}`;
      if (overLimit(sizes, file.size)) { add.push({ key, name: file.name, size: file.size, error: OVER_LIMIT }); continue; }
      sizes = [...sizes, file.size];
      add.push({ key, name: file.name, size: file.size, progress: 0 });
      api.mailUpload(file, (p) => setChip(key, { progress: p })).then((up) => {
        if (!current.current.chips.some((c) => c.key === key)) { void api.mailDeleteUpload(up.id).catch(() => {}); return; }
        setChip(key, { id: up.id, progress: 1 }); touch();
      }, (e) => setChip(key, { error: message(e) }));
    }
    setChips((list) => [...list, ...add]);
  };
  const remove = (c: UploadChip) => {
    setChips((list) => list.filter((x) => x.key !== c.key)); touch();
    if (c.id && !c.kept) void api.mailDeleteUpload(c.id).catch((e) => setError(message(e)));
  };

  const close = async () => { try { await save(); } catch (e) { setError(message(e)); return; } onClose(); };
  const discard = async () => {
    // Asked inside the editor: on a phone it covers the page and its banner.
    if ((draftId.current || !empty(current.current)) && !confirming) { setConfirming(true); return; }
    try { await chain.current; if (draftId.current) await api.mailDeleteDraft(draftId.current); onClose(); } catch (e) { setError(message(e)); }
  };
  const send = async (sendAt?: string) => {
    const all = [...f.to, ...f.cc, ...f.bcc];
    const bad = all.filter((a) => !parseAddresses(a)[0]?.valid);
    if (!all.length) { setError('Add at least one recipient.'); return; }
    if (bad.length) { setError(`Check ${bad.join(', ')}.`); return; }
    if (chips.some((c) => !c.error && !c.id)) { setError('Wait until the files finish uploading.'); return; }
    if (chips.some((c) => c.error)) { setError('Remove the files marked in red first.'); return; }
    setBusy(true); setError(null);
    try {
      const id = await save(true);
      const fields = input(current.current);
      const sent = await api.mailSend({ ...fields, id: undefined, draftId: id, ...(sendAt ? { sendAt } : {}), ...(remindAt ? { remindAt } : {}) });
      const now = current.current;
      if (sendAt) onScheduled(sent.sendAt ?? sendAt);
      else onSent(sent, { mode: state.mode, fields: { ...now.f, quote: '' }, draftId: id, html: full(now), anchor: state.anchor,
        files: now.chips.filter((c) => c.kept && c.id).map((c) => ({ messageId: (c as UploadChip & { messageId: string }).messageId, attachment: { id: c.id!, name: c.name, type: '', size: c.size, inline: false, cid: null } })),
        uploads: now.chips.filter((c) => !c.kept && c.id).map((c) => ({ id: c.id!, name: c.name, type: '', size: c.size })) });
      onClose();
    } catch (e) { setError(message(e)); } finally { setBusy(false); }
  };
  const key = (e: ReactKeyboardEvent) => {
    const action = mailAction(e.nativeEvent, true);
    if (action === 'send') { e.preventDefault(); e.stopPropagation(); if (!blocked && !busy) void send(); }
    else if (action === 'close') {
      e.preventDefault(); e.stopPropagation();
      // Escape leaves the text first (card 27 7); from anywhere else in the editor it closes and keeps the draft.
      if (later) setLater(false);
      else if (e.target instanceof HTMLElement && e.target.closest('.ProseMirror')) { e.target.blur(); (e.currentTarget as HTMLElement).focus(); }
      else void close();
    }
  };
  const title = MODE_TITLE[state.mode];
  const tip = blocked ? RECONNECT : undefined;
  return <section role="dialog" aria-modal="false" aria-label={title} className="btd-mail-compose" data-inline={inline ? '' : undefined} tabIndex={-1} onKeyDown={key}>
    <header className="btd-mail-compose-bar">
      {calm && replying ? <span className="btd-mail-menu-anchor flex-1">
        <h2 className="text-body-sm-medium text-primary"><button type="button" className="btd-mail-mode" aria-label={`Mode: ${title}`} aria-haspopup="menu" aria-expanded={modeMenu} onClick={() => setModeMenu((o) => !o)}>
          {title}<svg aria-hidden="true" viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M4 6l4 4 4-4" /></svg></button></h2>
        {modeMenu && <div role="menu" aria-label="Reply options" className="btd-popover btd-mail-menu" onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setModeMenu(false); } }}>
          <button type="button" role="menuitem" autoFocus className="btd-mail-menu-item" onClick={() => { setModeMenu(false); setSubjectOpen(true); }}>Edit subject</button></div>}
      </span> : <h2 className="text-body-sm-medium text-primary flex-1">{title}</h2>}
      {saved && <span className="text-caption-sm-regular text-tertiary" role="status">Draft saved</span>}
      <Button tone="quiet" onClick={() => void close()} aria-label="Close and keep the draft">Close</Button>
    </header>
    <div className="btd-mail-compose-body">
      <Recipients api={api} label="To" value={f.to} onChange={(to) => change({ to })} autoFocus={state.mode === 'new' || state.mode === 'forward'} />
      {calm && <Button tone="quiet" className="self-start" aria-pressed={showCc} onClick={() => setShowCc((c) => !c)}>Cc Bcc</Button>}
      {showCc ? <>
        <Recipients api={api} label="Cc" value={f.cc} onChange={(cc) => change({ cc })} />
        <Recipients api={api} label="Bcc" value={f.bcc} onChange={(bcc) => change({ bcc })} />
      </> : !calm && <Button tone="quiet" className="self-start" onClick={() => setShowCc(true)}>Cc and Bcc</Button>}
      {subjectOpen && <Input aria-label="Subject" placeholder="Subject" value={f.subject} onChange={(e) => change({ subject: e.target.value })} />}
      <RichEditor initial={html} label="Message" barOpen={bar} autoFocus={state.mode === 'reply' || state.mode === 'replyAll'}
        onChange={(next) => { dirty.current = true; setHtml(next); }} onFiles={attach} />
      <UploadChips items={chips} onRemove={remove} />
      {signature && <div className="btd-mail-signature">
        <button type="button" role="switch" aria-checked={withSig} className="btd-mail-switch" onClick={() => { dirty.current = true; setWithSig((w) => !w); }}>Signature</button>
        {sig && <p className="btd-mail-text text-secondary"><span aria-hidden>-- </span>{'\n'}{htmlToText(sig)}</p>}
      </div>}
      {f.quote && <>
        <Button tone="quiet" className="self-start" aria-expanded={showQuote} onClick={() => setShowQuote((s) => !s)}>{showQuote ? 'Hide quoted text' : 'Show quoted text'}</Button>
        {showQuote && <blockquote aria-label="Quoted text" className="btd-mail-text btd-mail-quote">{f.quote}</blockquote>}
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
          <p className="btd-mail-menu-title">Remind me if no reply</p>
          <RemindItems onPick={(at) => { setLater(false); setRemindAt(at); }} />
        </div>}
      </span>
      {remindAt && <span className="text-caption-sm-regular text-tertiary">{`Reminder ${local(remindAt)}`}
        <Button tone="quiet" aria-label="Cancel reminder" onClick={() => setRemindAt(null)}>Cancel</Button></span>}
      <Button tone="quiet" aria-label="Formatting" title="Formatting" aria-expanded={bar} onClick={() => setBar((b) => !b)}>Aa</Button>
      <Button tone="quiet" aria-label="Attach files" title="Attach files" onClick={() => picker.current?.click()}>{/* card 42: an icon, not the paperclip emoji */}<svg aria-hidden="true" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M13.5 7.5 8 13a3.5 3.5 0 0 1-5-5l5.8-5.8a2.3 2.3 0 0 1 3.3 3.3L6.3 11.3a1.2 1.2 0 0 1-1.7-1.7L10 4.3" /></svg></Button>
      <input ref={picker} type="file" multiple hidden onChange={(e) => { const list = [...(e.target.files ?? [])]; e.target.value = ''; if (list.length) attach(list); }} />
      <span className="flex-1" />
      {confirming ? <>
        <span className="text-caption-sm-regular text-secondary" role="alert">Discard this draft?</span>
        <Button tone="quiet" onClick={() => setConfirming(false)}>Keep</Button>
        <Button tone="danger" onClick={() => void discard()}>Discard draft</Button>
      </> : <Button tone="quiet" onClick={() => void discard()}>Discard</Button>}
    </footer>
  </section>;
}
