/**
 * #mail in the new shell (card 37, A5 in card 48): the folder is the title (Inbox opens the folder menu), then the
 * count, search, settings and Compose. Plain tabs filter the Inbox only. Rows carry no type tags; hover shows Archive
 * and Snooze; the avatar selects a row for the icon bulk bar. One quiet line names new senders waiting. On a phone
 * search is an icon, Compose floats at the bottom right, and a row swiped left archives, right snoozes. A row opens
 * MailReader in a drawer or a bottom sheet; toasts move to the top while it is open. e archives the focused row,
 * x selects it, z undoes the last change, Esc closes the reader or a menu.
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { HomeRow } from '@btd/shared/goals';
import { MailReader } from '../mail';
import { FOLDERS, type BulkAction, type InboxResponse, type InboxRow, type MailFolder } from '../../ui/mail/model';
import { draftFor, snoozePresets } from '../../ui/mail/composeModel';
import { Compose, type ComposeState } from '../../ui/mail/Compose';
import { composeDraft, holdSeconds } from '../../ui/mail/MailPage';
import { readPrefs } from '../prefs';
import { groupBySender, type DisplayRow } from '../../ui/mail/triageModel';
import { localDay } from '../../ui/items/model';
import { typingIn } from '../model';
import { isKeyInput } from '../quiet';
import { pageData } from './data';
import { Icon } from './icons';
import { MAIL_FILTERS, SEARCH_TIP, groupByDay, mailKind, matchesMail, urgencyOf, type MailFilter } from './model';
import { Avatar, Bars, useFilterWash, usePageEnter, useToast, useWide } from './parts';

const rowsOf = (i: InboxResponse) => [...i.pinned, ...i.people, ...i.newsletters, ...i.notifications];
const clock = (iso: string, today: string) => localDay(new Date(iso)) === today
  ? new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : new Date(iso).toLocaleDateString([], { month: 'short', day: 'numeric' });
const MENU: { id: MailFolder; label: string }[] = [FOLDERS[0]!, { id: 'new_senders', label: 'New senders' }, ...FOLDERS.slice(1)];
/** The group by sender switch keeps the Mail page's own key (MailPage GROUP_KEY). */
const GROUP_KEY = 'btd.mail.group.v1';
/** The single key shortcuts pref (GOAL-mail2 prefs contract, btd.prefs.v1); Esc always works. */
const singleKeys = () => readPrefs().singleKeys;
const ids = (r: DisplayRow) => r.members?.map((m) => m.id) ?? [r.id];

function subscribeHash(listener: () => void) {
  addEventListener('hashchange',listener);
  return () => removeEventListener('hashchange',listener);
}
const readHash = () => location.hash;

export function MailList() {
  const { store } = pageData();
  const api = store.api;
  const [rows, setRows] = useState<InboxRow[] | null>(null);
  const [marks, setMarks] = useState<Map<string, HomeRow>>(new Map());
  const [folders, setFolders] = useState<Awaited<ReturnType<typeof api.mailFolders>> | null>(null);
  const previous = useRef('important');
  const hash = useSyncExternalStore(subscribeHash,readHash);
  const segment = hash.match(/^#\/?mail\/([\w-]+)$/)?.[1];
  const folderLink = segment && (folders?.some(f => f.slug === segment) || MENU.some(f => f.id === segment));
  const folder = folderLink ? segment! : segment ? previous.current : 'important';
  useEffect(() => { previous.current = folder; }, [folder]);
  const [waiting, setWaiting] = useState(0);
  const [filter, setFilter] = useState<MailFilter>('all');
  const [q, setQ] = useState('');
  const [searching, setSearching] = useState(false);
  const [menu, setMenu] = useState<'folders' | 'bulk' | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [writing, setWriting] = useState<ComposeState | null>(null);
  const [signature, setSignature] = useState('');
  const open = folders && segment && !folderLink ? segment : null;
  const setOpen = (id: string | null) => { location.hash = id ? '#mail/' + id : folder === 'important' ? '#mail' : '#mail/' + folder; };
  const draft = hash.match(/^#\/?mail\/draft\/([\w-]{1,128})$/)?.[1];
  useEffect(() => {
    if (!draft) return;
    let active = true;
    void api.mailDrafts().then(drafts => {
      if (!active) return;
      const match = drafts.find(d => d.id === draft);
      if (match) setWriting(composeDraft(match));
      else setError('Draft unavailable.');
    }).catch(() => { if (active) setError('Could not load the draft.'); });
    return () => { active = false; setWriting(null); };
  }, [draft, api]);
  const [error, setError] = useState<string | null>(null);
  const wide = useWide();
  const { toast, act, undo } = useToast();
  const today = localDay();
  const generation = useRef(0);
  const load = useCallback(async () => {
    const turn = ++generation.current;
    try {
      const legacy = MENU.some(f => f.id === folder);
      const [directory, contents, all] = await Promise.all([
        api.mailFolders(), folder === 'inbox' ? api.mailInbox() : api.mailFolder(folder),
        legacy ? api.mailFolder('all') : Promise.resolve([]),
      ]);
      if (turn !== generation.current) return;
      setFolders(directory);
      const hidden = new Set(all.filter(row => row.hidden).map(row => row.id));
      const entries = folder === 'inbox' ? rowsOf(contents as InboxResponse) : contents as InboxRow[];
      setRows(legacy ? entries.filter(row => !hidden.has(row.id)) : entries);
      if (folder === 'inbox') setWaiting((contents as InboxResponse).summary?.newSenders ?? 0);
      setError(null);
      const home = await api.home().catch(() => null);
      setMarks(new Map((home?.toRead ?? []).filter((r) => r.kind === 'mail').map((r) => [r.id, r])));
    } catch (e) { if (turn === generation.current) setError(e instanceof Error ? e.message : String(e)); }
  }, [api, folder]);
  const [syncing, setSyncing] = useState(false);
  useEffect(() => { void load(); }, [load]);
  // The first sync fills the inbox after the page opens: refresh every 2 s while it runs, and on focus.
  useEffect(() => {
    let live = true;
    const check = async () => { const st = await api.mailStatus().catch(() => null); if (!live) return;
      const busy = !!st?.syncing || (!!st?.connected && !st.syncedAt); setSyncing(busy); if (busy) { await load(); t = setTimeout(check, 2000); } else void load(); };
    let t = setTimeout(check, 0);
    const again = () => void load();
    addEventListener('focus', again); addEventListener('btd:dirty', again);
    return () => { live = false; clearTimeout(t); removeEventListener('focus', again); removeEventListener('btd:dirty', again); };
  }, [api, load]);
  const important = useMemo(() => new Set(marks.keys()), [marks]);
  const inbox = folder === 'inbox';
  const shown = useMemo(() => (rows ?? []).filter((r) => matchesMail(r, inbox ? filter : 'all', q, important)), [rows, inbox, filter, q, important]);
  const groups = useMemo(() => groupByDay(shown, today).map((g) => ({ ...g, rows: localStorage.getItem(GROUP_KEY) === '1' ? groupBySender(g.rows, new Set()) : g.rows as DisplayRow[] })), [shown, today]);
  const rootRef = useRef<HTMLElement>(null);
  const { navRef, indRef } = useFilterWash(`${folder}:${filter}`);
  usePageEnter(rootRef, `${folder}:${filter}:${rows !== null}`);
  const list = useRef<HTMLDivElement>(null);
  const go = (f: string) => {
    if (f === 'drafts' || f === 'scheduled') { location.hash = '#mail/views/' + f; return; }
    setMenu(null); setPicked(new Set()); if (f !== folder) setRows(null); location.hash = '#mail/' + f; };

  /** Every list change goes through the bulk route, so one undo token puts it back (z or the toast). */
  const run = (these: string[], action: BulkAction, text: string, params?: { until?: string }) => act(text, async () => {
    const r = await api.mailBulk(these, action, params); setPicked(new Set()); return () => api.mailBulkUndo(r.undo);
  }, load);
  const archive = (these: string[]) => run(these, 'done', these.length > 1 ? `Archived ${these.length}` : 'Archived');
  const snooze = (these: string[]) => { const p = snoozePresets(new Date())[0]!;
    return run(these, 'snooze', `Snoozed until ${p.label.toLowerCase()}`, { until: p.at }); };
  const pick = (r: DisplayRow) => setPicked((s) => { const n = new Set(s); for (const id of ids(r)) if (s.has(r.id)) n.delete(id); else n.add(id); return n; });
  const sel = [...picked];
  const anyUnread = (rows ?? []).some((r) => picked.has(r.id) && r.unread);
  const hold = useRef(10);
  const compose = async () => {
    setWriting({ mode: 'new', fields: draftFor('new', null, '') });
    setSignature((await api.mailSignature().catch(() => ({ html: '' }))).html);
    hold.current = holdSeconds(await api.mailSettings().catch(() => null));
  };

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (typingIn(e.target) || e.metaKey || e.ctrlKey || e.altKey || writing) return;
      if (e.key === 'Escape' && menu) { e.stopImmediatePropagation(); setMenu(null); return; }
      // Card 45: Escape first closes a menu, dialog or editor inside the reader.
      if (e.key === 'Escape' && open && document.querySelector('[data-drawer] :is([role=menu], [role=dialog])')) return;
      if (e.key === 'Escape' && open) { e.stopImmediatePropagation(); setOpen(null); return; }
      if (e.key === 'Escape' && picked.size) { setPicked(new Set()); return; }
      if (open || !singleKeys()) return;
      const at = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>('[data-row]');
      const r = at && groups.flatMap((g) => g.rows).find((x) => x.id === at.dataset.row);
      if (e.key === 'e' && r) { e.preventDefault(); void archive(ids(r)); }
      if (e.key === 'x' && r) { e.preventDefault(); pick(r); }
      if (e.key === 'z') { e.preventDefault(); void undo(); }
      if (e.key === 'j' || e.key === 'k') {
        const all = [...(list.current?.querySelectorAll<HTMLElement>('[data-row]') ?? [])], i = at ? all.indexOf(at) : -1;
        e.preventDefault(); all[Math.max(0, Math.min(all.length - 1, i + (e.key === 'j' ? 1 : -1)))]?.querySelector<HTMLElement>('.pr-open')?.focus();
      }
    };
    addEventListener('keydown', key, true);
    return () => removeEventListener('keydown', key, true);
  });

  // A finger drag on a row: it follows the finger; past a third of its width left archives, right snoozes.
  const drag = useRef<{ id: string; x: number; y: number; dx: number; on: boolean; el: HTMLElement } | null>(null);
  const swiped = useRef(false);
  const swipe = (r: DisplayRow) => ({
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => { if (e.pointerType === 'touch') drag.current = { id: r.id, x: e.clientX, y: e.clientY, dx: 0, on: false, el: e.currentTarget }; },
    onPointerMove: (e: React.PointerEvent<HTMLElement>) => {
      const d = drag.current; if (!d || d.id !== r.id) return;
      const dx = e.clientX - d.x, dy = e.clientY - d.y;
      if (!d.on) { if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) { drag.current = null; return; } if (Math.abs(dx) < 10) return; d.on = true; }
      d.dx = dx; d.el.style.translate = `${dx}px 0`; d.el.dataset.swipe = dx < 0 ? 'archive' : 'snooze';
    },
    onPointerUp: () => {
      const d = drag.current; drag.current = null; if (!d?.on) return;
      swiped.current = true; setTimeout(() => { swiped.current = false; }, 350);
      d.el.style.translate = ''; delete d.el.dataset.swipe;
      if (Math.abs(d.dx) > d.el.offsetWidth / 3) void (d.dx < 0 ? archive(ids(r)) : snooze(ids(r)));
    },
    onPointerCancel: () => { const d = drag.current; drag.current = null; if (d) { d.el.style.translate = ''; delete d.el.dataset.swipe; } },
  });
  const closeComposer = () => {
    if (draft) setOpen(null);
    setWriting(null);
  };
  const openRow = (id: string) => { if (!swiped.current) setOpen(id); };

  const title = folders?.find(f => f.slug === folder)?.name ?? MENU.find(f => f.id === folder)?.label ?? 'Important';
  const field = wide || searching || q;
  return (
    <section className="pg" data-page="mail" data-slot="mail" aria-label="All mail" ref={rootRef}>
      <nav className="mail-folder-rail" aria-label="Mail folders">
        {folders?.map(f => <a href={'#mail/' + f.slug} key={f.slug} aria-current={folder === f.slug ? 'page' : undefined}
          onClick={() => { setMenu(null); setPicked(new Set()); }}>{f.name} <span>{f.unread}</span></a>)}
      </nav>
      <header className="pg-head pg-mailhead">
        <h1><button type="button" className="pg-folder" aria-label={`Folder: ${title}`} aria-haspopup="menu" aria-expanded={menu === 'folders'}
          onClick={() => setMenu(menu === 'folders' ? null : 'folders')}>{title}<Icon name="down" /></button></h1>
        <span className="pg-count mono">{shown.length}</span>
        {menu === 'folders' && <div className="pg-menu" role="menu" aria-label="Folders">
          {folders?.map(f => <button key={f.slug} type="button" role="menuitem" aria-current={folder === f.slug || undefined}
            onClick={() => go(f.slug)}>{f.name} {f.unread}</button>)}
          {MENU.map((f) => <button key={f.id} type="button" role="menuitem" aria-current={f.id === folder || undefined} onClick={() => go(f.id)}>{f.label}</button>)}
        </div>}
        <span className="pg-tools">
          {field ? <input type="search" className="pg-search" aria-label="Search mail" placeholder="Search" title={SEARCH_TIP} value={q} autoFocus={!wide}
            onChange={(e) => setQ(e.target.value)} onBlur={() => { if (!q) setSearching(false); }} />
            : <button type="button" className="pg-icon" aria-label="Search" onClick={() => setSearching(true)}><Icon name="search" /></button>}
          <a className="pg-icon" href="#settings/mail" aria-label="Mail settings"><Icon name="settings" /></a>
          {wide && <button type="button" className="pg-compose" onClick={() => void compose()}><Icon name="compose" />Compose</button>}
        </span>
      </header>
      {inbox && <nav className="pg-filters pg-tabs" aria-label="Mail filters" ref={navRef}>
        {MAIL_FILTERS.map(([id, label]) => <button key={id} type="button" aria-pressed={filter === id}
          onClick={() => { const go = () => setFilter(id); 'startViewTransition' in document && !isKeyInput(rootRef.current) && !matchMedia('(prefers-reduced-motion: reduce)').matches ? (document as any).startViewTransition(go) : go(); }}>{label}</button>)}
        <i className="ind" aria-hidden="true" ref={indRef} />
      </nav>}
      {inbox && waiting > 0 && <p className="pg-gate">{waiting} new sender{waiting === 1 ? '' : 's'} waiting · <button type="button" onClick={() => go('new_senders')}>Review</button></p>}
      {picked.size > 0 && <div className="pg-bulk" role="toolbar" aria-label="Selected mail">
        <span className="pg-bulk-n">{picked.size} selected</span>
        <button type="button" className="pg-icon" aria-label="Archive" title="Archive" onClick={() => void archive(sel)}><Icon name="archive" /></button>
        <button type="button" className="pg-icon" aria-label="Snooze" title="Snooze" onClick={() => void snooze(sel)}><Icon name="snooze" /></button>
        <button type="button" className="pg-icon" aria-label={anyUnread ? 'Mark read' : 'Mark unread'} title={anyUnread ? 'Mark read' : 'Mark unread'}
          onClick={() => void run(sel, anyUnread ? 'read' : 'unread', anyUnread ? 'Marked read' : 'Marked unread')}><Icon name={anyUnread ? 'read' : 'unread'} /></button>
        <button type="button" className="pg-icon" aria-label="Trash" title="Trash" onClick={() => void run(sel, 'trash', 'Moved to Trash')}><Icon name="trash" /></button>
        <button type="button" className="pg-icon" aria-label="More" title="More" aria-haspopup="menu" aria-expanded={menu === 'bulk'} onClick={() => setMenu(menu === 'bulk' ? null : 'bulk')}><Icon name="more" /></button>
        {menu === 'bulk' && <div className="pg-menu pg-menu-bulk" role="menu" aria-label="More for selected mail">
          <button type="button" role="menuitem" onClick={() => { setMenu(null); void run(sel, 'star', 'Starred'); }}>Star</button>
          <button type="button" role="menuitem" onClick={() => { setMenu(null); void run(sel, 'aside', 'Set aside'); }}>Set aside</button>
        </div>}
        <span className="pg-bulk-end">
          <button type="button" onClick={() => setPicked(new Set(shown.map((r) => r.id)))}>Select all</button>
          <button type="button" onClick={() => setPicked(new Set())}>Clear</button>
        </span>
      </div>}
      {error && <p role="alert" className="pg-note">Mail is not available: {error}</p>}
      <div className="pg-list" ref={list}>
        {!rows && !error && <p className="pg-note">Loading mail…</p>}
        {rows && !groups.length && <p className="pg-note">{q ? 'No matching mail.' : syncing ? 'Syncing Gmail…' : 'Nothing here.'}</p>}
        {groups.map((g) => <section key={g.title} aria-labelledby={`day-${g.title}`}>
          <h2 id={`day-${g.title}`} className="pg-day">{g.title}</h2>
          {g.rows.map((r) => { const m = marks.get(r.id), on = picked.has(r.id), who = r.from.name ?? r.from.email;
            // Card 42 (axe): the row opens through its own button, named by its visible text; the actions are its siblings.
            return <div key={r.id} className="pr" data-row={r.id} data-kind={mailKind(r)} data-u={urgencyOf(r, today)} data-unread={r.unread || undefined}
              data-picked={on || undefined} onClick={() => openRow(r.id)} {...swipe(r)}>
              {/* axe: the name comes from its own (hidden) text, not an aria-label that differs from the avatar's letters. */}
              <button type="button" className="pr-pick" aria-pressed={on} onClick={(e) => { e.stopPropagation(); pick(r); }}>
                <span className="sr">Select: {r.subject || who}</span>
                {on ? <span className="pr-picked"><Icon name="check" size={14} /></span> : <Avatar name={who} />}</button>
              <button type="button" className="pr-open" onClick={(e) => { e.stopPropagation(); openRow(r.id); }}>
              <span className="pr-main">
                <span className="pr-top"><span className="pr-who">{who}</span>{r.members && <span className="pr-n mono">{r.members.length}</span>}
                  {r.unread && <span className="pr-dot"><span className="sr">Unread</span></span>}
                  <time className="pr-time mono" dateTime={r.time}>{clock(r.time, today)}</time></span>
                <span className="pr-sub">{r.subject || '(no subject)'} {folder === 'all' && <small>{[r.hidden && 'Hidden',r.archived && 'Archived',r.labelIds?.includes('SPAM') && 'Spam',r.labelIds?.includes('TRASH') && 'Trash'].filter(Boolean).join(' · ')}</small>}{folder === 'people' && r.archived && <small>Archived</small>}</span>
                <span className="pr-snip">{m?.reason ?? r.snippet}</span>
              </span>
              </button>
              {m && <Bars level={m.level} />}
              <span className="pr-acts" onClick={(e) => e.stopPropagation()}>
                <button type="button" aria-label={`Archive: ${r.subject}`} title="Archive" onClick={() => void archive(ids(r))}><Icon name="archive" /></button>
                <button type="button" aria-label={`Snooze: ${r.subject}`} title="Snooze" onClick={() => void snooze(ids(r))}><Icon name="snooze" /></button>
              </span>
            </div>; })}
        </section>)}
      </div>
      {!wide && !open && !picked.size && !writing && <button type="button" className="pg-fab" aria-label="Compose" onClick={() => void compose()}><Icon name="compose" size={20} /></button>}
      {writing && <Compose key={writing.draftId ?? 'new'} api={api} state={writing} blocked={false} signature={signature} calm onClose={() => { closeComposer(); void load(); }}
        onSent={(s, reopen) => { closeComposer(); void act('Sending', async () => async () => { await api.mailCancelSend(s.outboxId); setWriting(reopen); }, undefined,
          hold.current * 1000); }}
        onScheduled={(at) => { closeComposer(); void act(`Scheduled for ${new Date(at).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })}`, async () => {}); }} />}
      {open && <div className="pg-scrim" onClick={() => setOpen(null)}>
        <aside className="pg-drawer" data-drawer={wide ? 'side' : 'sheet'} role="dialog" aria-modal="true" aria-label="Mail thread" onClick={(e) => e.stopPropagation()}>
          <MailReader threadId={open} onClose={() => { setOpen(null); void load(); }} onLeft={(text, back) => void act(text, async () => back, load)} />
        </aside>
      </div>}
      <div className="pg-toasts" data-top={open ? '' : undefined}>{toast}</div>
    </section>
  );
}
