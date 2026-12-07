/**
 * Mail: pigeon's inbox (same owner, web/src/inbox at 52ae6a6) inside btd, in btd's Geist parts.
 * Sections Pinned, People, Newsletters and Notifications; a thread opens beside the list, or full
 * screen on a phone. Done (with undo) and pin are btd's own state: Gmail is only read.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { WorkItemFeed } from '@btd/shared/work-items';
import type { Store } from '../../store';
import type { ItemsStore } from '../items/store';
import { PageHeader } from '../PageHeader';
import { Badge } from '../geist';
import { Button, EmptyState, SearchField, Select } from '../primitives';
import { flatRows, formatTime, gmailUrl, linkParts, mailAction, sections, taskDescription, without,
  type InboxResponse, type InboxRow, type MailStatus, type ThreadResponse } from './model';

const message = (e: unknown) => e instanceof Error ? e.message : String(e);
const COLLAPSE_MS = 200;
type Toast = { text: string; undo?: () => void; href?: string; link?: string };
const typing = (t: EventTarget | null) => t instanceof HTMLElement && !!t.closest('input,textarea,select,[contenteditable=true],[role=dialog],[role=menu]');
const CONNECT = '?settings=connections&section=overview#settings';

export function MailPage({ store, feed, items, open, onOpen }: { store: Store; feed: WorkItemFeed | null; items: ItemsStore; open: string | null; onOpen: (id: string | null) => void }) {
  const api = store.api;
  const [status, setStatus] = useState<MailStatus | null>(null);
  const [inbox, setInbox] = useState<InboxResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [focusId, setFocusId] = useState<string | null>(null);
  const [leaving, setLeaving] = useState<Set<string>>(new Set());
  const [syncing, setSyncing] = useState(false);
  const [toast, setToast] = useState<Toast | null>(null);
  const [project, setProject] = useState('');
  const rows = useRef(new Map<string, HTMLDivElement>());
  const search = useRef<HTMLDivElement>(null);
  const query = useRef(q); query.current = q;

  const load = useCallback(async () => {
    try {
      const next = await api.mailStatus(); setStatus(next);
      if (next.connected && !next.error) { setInbox(await api.mailInbox(query.current)); setError(null); }
    } catch (e) { setError(message(e)); }
  }, [api]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { if (!status?.connected) return; const t = setTimeout(() => void load(), 250); return () => clearTimeout(t); }, [q]);
  // The server's change stream and coming back to the tab refetch, like the other pages.
  useEffect(() => {
    const again = () => void load();
    addEventListener('btd:dirty', again); addEventListener('focus', again);
    return () => { removeEventListener('btd:dirty', again); removeEventListener('focus', again); };
  }, [load]);
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 6000); return () => clearTimeout(t); }, [toast]);

  const projects = feed?.projects.filter((p) => !p.archived_on) ?? [];
  const target = projects.find((p) => p.id === project) ?? projects[0];
  const list = inbox ? flatRows(inbox, collapsed).filter((r) => !leaving.has(r.id)) : [];
  const all = inbox ? flatRows(inbox) : [];
  const current = (focusId && list.find((r) => r.id === focusId)) || null;
  const openRow = all.find((r) => r.id === open) ?? null;

  const focusRow = (id: string) => { setFocusId(id); rows.current.get(id)?.focus(); };
  const move = (step: number) => {
    if (!list.length) return;
    const at = list.findIndex((r) => r.id === (document.activeElement?.getAttribute('data-id') ?? focusId));
    focusRow(list[at < 0 ? (step > 0 ? 0 : list.length - 1) : Math.min(list.length - 1, Math.max(0, at + step))]!.id);
  };
  const done = (row: InboxRow) => {
    if (leaving.has(row.id)) return;
    const at = list.findIndex((r) => r.id === row.id);
    const next = list[at + 1] ?? list[at - 1];
    setLeaving((s) => new Set(s).add(row.id));
    if (open === row.id) onOpen(null);
    setTimeout(async () => {
      try {
        await api.mailDone(row.id);
        setInbox((i) => i && without(i, row.id));
        if (next) focusRow(next.id);
        setToast({ text: `Done: ${row.subject || '(no subject)'}`, undo: () => void api.mailUndone(row.id).then(load).catch((e) => setError(message(e))) });
      } catch (e) { setError(message(e)); }
      finally { setLeaving((s) => { const n = new Set(s); n.delete(row.id); return n; }); }
    }, COLLAPSE_MS);
  };
  const pin = async (row: InboxRow) => {
    try { await api.mailPin(row.from.email, !row.pinned); await load(); setToast({ text: `${row.pinned ? 'Unpinned' : 'Pinned'} ${row.from.name ?? row.from.email}` }); }
    catch (e) { setError(message(e)); }
  };
  const makeTask = async (row: InboxRow) => {
    if (!target) { setToast({ text: 'Add a project first to make tasks from mail.', href: '?settings=projects&section=projects#settings', link: 'Open Projects' }); return; }
    const item = await items.create({ project_id: target.id, name: row.subject || '(no subject)', description: taskDescription(row) });
    if (item) setToast({ text: `Task made in ${target.name}`, href: `#items/${item.id}`, link: 'Open task' });
  };
  const sync = async () => {
    setSyncing(true);
    try { await api.mailSync(); await load(); } catch (e) { setError(message(e)); } finally { setSyncing(false); }
  };

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const action = mailAction(e);
      if (!action || (typing(e.target) && action !== 'close')) return;
      const row = openRow ?? current ?? list[0];
      if (action === 'search') { e.preventDefault(); search.current?.querySelector('input')?.focus(); return; }
      if (action === 'close') { if (open) { e.preventDefault(); onOpen(null); if (open) setTimeout(() => focusRow(open)); } return; }
      e.preventDefault();
      if (action === 'next') move(1); else if (action === 'previous') move(-1);
      else if (!row) return;
      else if (action === 'open') onOpen(current?.id ?? row.id);
      else if (action === 'done') done(row);
      else if (action === 'pin') void pin(row);
      else if (action === 'task') void makeTask(row);
    };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  });

  const header = <PageHeader title="Mail" context={status?.email ? `${status.email}${status.syncedAt ? ` · synced ${formatTime(status.syncedAt)}` : ''}` : undefined}>
    {status?.connected && <div ref={search}><SearchField label="Search mail" value={q} onChange={setQ} /></div>}
    {status?.connected && <Button busy={syncing} onClick={() => void sync()}>Sync</Button>}
  </PageHeader>;

  if (!status) return <div className="btd-mail-page">{header}{error ? <EmptyState title="Mail is not available" action={<a className="btd-button btd-button-secondary" href={CONNECT}>Open Connections</a>}>{error}</EmptyState>
    : <EmptyState title="Loading mail…" loading />}</div>;
  if (!status.connected || status.error) return <div className="btd-mail-page">{header}
    <EmptyState title={status.error ? 'Reconnect Gmail' : 'Connect Gmail'}
      action={<a className="btd-button btd-button-primary" href={CONNECT}>{status.error ? 'Reconnect' : 'Connect Gmail'}</a>}>
      {status.error ? `${status.error} ` : ''}btd only reads your mail. It never sends, deletes or changes anything in Gmail.
    </EmptyState></div>;

  const groups = inbox ? sections(inbox) : [];
  const first = list[0]?.id;
  return <div className="btd-mail-page" data-open={open ? '' : undefined}>
    {header}
    {error && <p role="alert" className="btd-note px-4" data-tone="error">{error}</p>}
    <div className="btd-mail-layout">
      <div className="btd-mail-list">
        {!inbox ? <EmptyState title="Loading mail…" loading />
          : !groups.length ? <EmptyState title={q ? 'No matching mail' : 'All done'}>{q ? 'Try another sender, subject or word.' : 'Nothing waits in the inbox. New mail arrives with the next sync.'}</EmptyState>
          : groups.map((s) => <section key={s.key} className="btd-mail-section" aria-labelledby={`mail-${s.key}`}>
            <h2 id={`mail-${s.key}`}><button type="button" aria-expanded={!collapsed.has(s.key)} className="btd-mail-section-head"
              onClick={() => setCollapsed((c) => { const n = new Set(c); if (n.has(s.key)) n.delete(s.key); else n.add(s.key); return n; })}>
              {s.title}<span className="btd-mail-count">{s.count}</span></button></h2>
            {!collapsed.has(s.key) && <div role="listbox" aria-labelledby={`mail-${s.key}`}>
              {s.rows.map((r) => <div key={r.id} ref={(el) => { if (el) rows.current.set(r.id, el); else rows.current.delete(r.id); }}
                role="option" aria-selected={open === r.id} tabIndex={(focusId ?? first) === r.id ? 0 : -1} data-id={r.id}
                data-unread={r.unread || undefined} data-leaving={leaving.has(r.id) || undefined} className="btd-mail-row"
                onClick={() => { setFocusId(r.id); onOpen(r.id); }} onFocus={() => setFocusId(r.id)}>
                <span className="btd-mail-from">{r.unread && <span className="btd-mail-dot"><span className="sr-only">Unread</span></span>}
                  <span className="truncate">{r.from.name ?? r.from.email}</span>{r.count > 1 && <span className="btd-mail-count">{r.count}</span>}
                  {r.pinned && <Badge>Pinned</Badge>}</span>
                <time className="btd-mail-time" dateTime={r.time}>{formatTime(r.time)}</time>
                <span className="btd-mail-line"><span className="text-primary">{r.subject || '(no subject)'}</span> <span className="text-tertiary">{r.snippet}</span></span>
                <Button tone="quiet" className="btd-mail-done" aria-label={`Done: ${r.subject}`} onClick={(e) => { e.stopPropagation(); done(r); }}>Done</Button>
              </div>)}
            </div>}
          </section>)}
      </div>
      {open && <ThreadView store={store} id={open} row={openRow} projects={projects} project={target?.id ?? ''} onProject={setProject}
        onClose={() => onOpen(null)} onDone={() => openRow && done(openRow)} onPin={() => openRow && void pin(openRow)} onTask={() => openRow && void makeTask(openRow)} />}
    </div>
    {toast && <div role="status" className="btd-toast btd-mail-toast">
      <span>{toast.text}</span>
      {toast.undo && <Button tone="quiet" onClick={() => { toast.undo!(); setToast(null); }}>Undo</Button>}
      {toast.href && <a className="btd-button btd-button-quiet" href={toast.href}>{toast.link}</a>}
    </div>}
  </div>;
}

function ThreadView({ store, id, row, projects, project, onProject, onClose, onDone, onPin, onTask }: { store: Store; id: string; row: InboxRow | null
  projects: { id: string; name: string }[]; project: string; onProject: (id: string) => void; onClose: () => void; onDone: () => void; onPin: () => void; onTask: () => void }) {
  const [thread, setThread] = useState<ThreadResponse | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  useEffect(() => {
    let live = true; setThread(null); setFailed(null);
    store.api.mailThread(id).then((t) => live && setThread(t), (e) => live && setFailed(message(e)));
    return () => { live = false; };
  }, [id]);
  return <section className="btd-mail-thread" aria-label={thread?.subject ?? 'Message'}>
    <div className="btd-mail-thread-bar">
      <Button tone="quiet" onClick={onClose} aria-label="Close thread"><span className="btd-mail-back">Back</span><span className="btd-mail-close">Close</span></Button>
      <span className="flex-1" />
      {row && <Button tone="quiet" onClick={onDone}>Done</Button>}
      {row && <Button tone="quiet" onClick={onPin}>{row.pinned ? 'Unpin sender' : 'Pin sender'}</Button>}
    </div>
    <div className="btd-mail-thread-body">
      {failed && <p role="alert" className="text-danger-primary">This thread could not be loaded: {failed}</p>}
      {!thread && !failed && <EmptyState title="Loading thread…" loading />}
      {thread && <>
        <h2 className="text-h5-semibold text-primary">{thread.subject || '(no subject)'}</h2>
        <div className="flex flex-wrap items-center gap-2">
          {row && <Button tone="primary" onClick={onTask}>Make a task</Button>}
          {projects.length > 1 && <Select aria-label="Project for the task" value={project} onChange={(e) => onProject(e.target.value)}>
            {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select>}
          <a className="btd-button btd-button-quiet" href={gmailUrl(thread.id)} target="_blank" rel="noopener noreferrer">Open in Gmail ↗</a>
        </div>
        {thread.messages.map((m) => <article key={m.id} className="btd-mail-message">
          <p className="text-caption-sm-regular text-secondary"><span className="text-primary">{m.from.name ?? m.from.email}</span> · <time dateTime={m.date}>{formatTime(m.date)}</time></p>
          {/* Plain text only: no HTML is rendered and no image is loaded. */}
          <div className="btd-mail-text">{linkParts(m.bodyText).map((p, i) => p.href
            ? <a key={i} href={p.href} target="_blank" rel="noopener noreferrer">{p.text}</a> : <span key={i}>{p.text}</span>)}</div>
        </article>)}
      </>}
    </div>
  </section>;
}
