/**
 * Mail: pigeon's inbox (same owner, web/src/inbox at 52ae6a6) inside btd, in btd's Geist parts,
 * with Gmail's actions (cards/20.md): archive, read, star, labels, trash, snooze, folders, one
 * editor for new mail and replies, undo send and send later. A thread opens beside the list, or
 * full screen on a phone. Every change goes to Gmail through gmail.modify; a readonly grant reads
 * only and shows one Reconnect step. Card 27: files under each message with a preview layer, a
 * signature (set in the Display menu), replies inline under the thread on wide screens, older
 * messages folded behind one line and a details table per message. Card 29: triage like pigeon:
 * Due, New senders, No reply yet and Waiting sections, set aside, allow and block, follow up
 * reminders, due and steps, selection with a bulk bar, group by sender, the greeting, z and g keys.
 */
import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import type { WorkItem, WorkItemFeed } from '@btd/shared/work-items';
import type { Store } from '../../store';
import type { ItemsStore } from '../items/store';
import { PageHeader } from '../PageHeader';
import { Badge, Banner } from '../geist';
import { Button, EmptyState, SearchField, Select } from '../primitives';
import { FileChips, Preview, layerFiles } from './Attachments';
import { Compose, type ComposeState } from './Compose';
import { RichEditor } from './Editor';
import { chipsShown, type FileInfo } from './rich';
import { BulkBar, Details, Greeting, RemindItems, dueLabel, type BulkVerb } from './Triage';
import { goKey, groupBySender, pushUndo, rangeSel, toggleSel, triageSections, undoLast, type DisplayRow, type TriageKey, type UndoEntry } from './triageModel';
import { countdown, draftFor, snoozePresets, type ComposeMode } from './composeModel';
import { htmlPrefs, setHtmlPrefs, type HtmlPrefs } from './html';
import { MailHtml, PlainBody } from './MailHtml';
import { readPrefs } from '../../home/prefs';
import { FOLDERS, RECONNECT, othersOn, sender, formatTime, gmailUrl, mailAction, taskDescription, without,
  type BulkAction, type InboxResponse, type InboxRow, type MailDraft, type MailSettings, type MailMessage, type MailFolder, type MailLabel, type MailStatus, type OutboxItem, type ThreadResponse, gmailNotice } from './model';

const message = (e: unknown) => e instanceof Error ? e.message : String(e);
const COLLAPSE_MS = 200;
/** The server holds a send 10 s; the countdown runs on this device's clock so clock skew never hides Undo. */
type Toast = { text: string; undo?: () => void; href?: string; link?: string };
/** Card 50: the server holds sent mail undoSendSeconds (GET mail/settings, default 10); the countdown runs that long on the
 *  browser's clock, since the server's sendAt is on its own clock. */
export const holdSeconds = (s: unknown) => { const v = (s as { undoSendSeconds?: unknown } | null)?.undoSendSeconds; return typeof v === 'number' && v > 0 ? v : 10; };
type Sending = { outboxId: string; sendAt: string; reopen: ComposeState };
type Menu = { kind: 'labels' | 'snooze' | 'remind' | 'more' | 'todo'; row: InboxRow; bulk?: string[] } | { kind: 'display'; row?: undefined; bulk?: undefined };
const GROUP_KEY = 'btd.mail.group.v1';
const idsOf = (r: DisplayRow) => r.members?.map((m) => m.id) ?? [r.id];
const emailOf = (r: { groupKey?: string; from: { email: string } }) => (r.groupKey ?? r.from.email).toLowerCase();
const WIDE = '(min-width: 768px)';
const MENU_TITLE = { todo: 'To do', more: 'More actions', labels: 'Labels', display: 'Display', snooze: 'Snooze until', remind: 'Remind me if no reply' } as const;
const typing = (t: EventTarget | null) => t instanceof HTMLElement && !!t.closest('input,textarea,select,[contenteditable=true],[role=dialog],[role=menu]');
const CONNECT = '?settings=connections&section=overview#settings';
const GOOGLE = '?settings=calendar&section=google#settings';
const subjectOf = (r: { subject: string }) => r.subject || '(no subject)';
const local = (iso: string) => new Date(iso).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const patchInbox = (i: InboxResponse, id: string, p: Partial<InboxRow>): InboxResponse =>
  ({ ...i, pinned: i.pinned.map((r) => r.id === id ? { ...r, ...p } : r), people: i.people.map((r) => r.id === id ? { ...r, ...p } : r),
    newsletters: i.newsletters.map((r) => r.id === id ? { ...r, ...p } : r), notifications: i.notifications.map((r) => r.id === id ? { ...r, ...p } : r) });

/**
 * reader (card 37): only the open thread, its actions, the composer and the undo toast, for the new shell's
 * MailReader. Without it the page renders exactly as before.
 */
/** Card 42: onLeft takes the Undo of an action that closes the thread (archive, trash, snooze, set aside), for a host
 *  whose reader closes with it (the new shell); without it the page shows its own toast as before. */
export function composeDraft(d: MailDraft): ComposeState {
  return { mode: d.threadId ? 'reply' : 'new', draftId: d.id, html: d.html ?? undefined,
    files: d.messageId ? (d.attachments ?? []).map((attachment) => ({ messageId: d.messageId!, attachment })) : [],
    fields: { to: (d.to ?? []).map(sender), cc: (d.cc ?? []).map(sender), bcc: (d.bcc ?? []).map(sender), subject: d.subject ?? '', body: d.body ?? '', quote: '', threadId: d.threadId, replyTo: d.replyTo } };
}

export function MailPage({ store, feed, items, open, onOpen, initialFolder = 'inbox', reader = false, onLeft }: { store: Store; feed: WorkItemFeed | null; items: ItemsStore; open: string | null; onOpen: (id: string | null) => void; reader?: boolean; initialFolder?: MailFolder;
  onLeft?: (text: string, undo: () => Promise<unknown>) => void }) {
  const api = store.api;
  const [status, setStatus] = useState<MailStatus | null>(null);
  const [inbox, setInbox] = useState<InboxResponse | null>(null);
  const [folder, setFolder] = useState<MailFolder>(initialFolder);
  const [folderRows, setFolderRows] = useState<InboxRow[] | null>(null);
  const [drafts, setDrafts] = useState<MailDraft[] | null>(null);
  const [outbox, setOutbox] = useState<OutboxItem[] | null>(null);
  const [labels, setLabels] = useState<MailLabel[]>([]);
  const [thread, setThread] = useState<ThreadResponse | null>(null);
  const [threadError, setThreadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set(['waiting']));
  const [waitingRows, setWaitingRows] = useState<InboxRow[]>([]);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const anchor = useRef<string | null>(null);
  const [undos, setUndos] = useState<UndoEntry[]>([]);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [grouped, setGrouped] = useState(() => localStorage.getItem(GROUP_KEY) === '1');
  const [settings, setSettings] = useState<MailSettings | null>(null);
  const [confirmAll, setConfirmAll] = useState<string | null>(null);
  const goAt = useRef<number | null>(null);
  const [focusId, setFocusId] = useState<string | null>(null);
  const [leaving, setLeaving] = useState<Set<string>>(new Set());
  const [syncing, setSyncing] = useState(false);
  const [toast, setToast] = useState<Toast | null>(null);
  // Card 41: one entry per send still inside its 10 s, so each Undo cancels only its own send.
  const [sending, setSending] = useState<Sending[]>([]);
  const [now, setNow] = useState(Date.now());
  const [compose, setCompose] = useState<ComposeState | null>(null);
  const [menu, setMenu] = useState<Menu | null>(null);
  const [pick, setPick] = useState('');
  const [project, setProject] = useState('');
  /** Card 25: older messages of the open thread stay folded until clicked; the newest is open. */
  const [unfolded, setUnfolded] = useState<Set<string>>(new Set());
  const [prefs, setPrefs] = useState(htmlPrefs);
  const [signature, setSignature] = useState('');
  const [sigDraft, setSigDraft] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ files: FileInfo[]; index: number } | null>(null);
  const [details, setDetails] = useState<Set<string>>(new Set());
  const [wide, setWide] = useState(() => matchMedia(WIDE).matches);
  /** Card 45 (reader): the Due and Steps panel opens from More or the due pill (card 47). */
  const [taskOpen, setTaskOpen] = useState(false);
  /** Card 47 (reader): per thread colors from More over htmlPrefs(); whether the thread is marked important. */
  const [colorsHere, setColorsHere] = useState<'dark' | 'original' | null>(null);
  const [important, setImportant] = useState(false);
  const dueField = useRef<HTMLDivElement>(null);
  useEffect(() => { const m = matchMedia(WIDE); const on = () => setWide(m.matches); m.addEventListener?.('change', on); return () => m.removeEventListener?.('change', on); }, []);
  const setPref = (p: Partial<HtmlPrefs>) => { setHtmlPrefs(p); setPrefs(htmlPrefs()); };
  const rows = useRef(new Map<string, HTMLDivElement>());
  const search = useRef<HTMLDivElement>(null);
  const query = useRef(q); query.current = q;
  const folderNow = useRef(folder); folderNow.current = folder;
  const blocked = !!status?.needsReconnect;
  const tip = blocked ? RECONNECT : undefined;

  const loadFolder = useCallback(async (name: MailFolder) => {
    if (name === 'inbox') return;
    if (name === 'drafts') setDrafts(await api.mailDrafts());
    else if (name === 'scheduled') setOutbox(await api.mailOutbox());
    else setFolderRows(await api.mailFolder(name));
  }, [api]);
  const load = useCallback(async () => {
    try {
      const next = await api.mailStatus(); setStatus(next);
      if (next.connected) {
        if (folderNow.current === 'inbox') {
          const next = await api.mailInbox(query.current); setInbox(next);
          // Card 29: Waiting lists sent threads, which mostly sit outside the inbox.
          if (next.summary?.waiting) api.mailFolder('waiting').then(setWaitingRows, () => {}); else setWaitingRows([]);
        } else await loadFolder(folderNow.current);
        setError(null);
      }
    } catch (e) { setError(message(e)); }
  }, [api, loadFolder]);
  useEffect(() => { void load(); }, [load]);
  // Card 22: while the server syncs, the count and state refresh every 2 s.
  // Card 23: a paused sync reloads just after Google's limit lets it continue.
  useEffect(() => {
    const ms = status?.syncing ? 2000 : status?.retryAt ? Math.min(Date.parse(status.retryAt) - Date.now() + 3000, 15 * 60_000) : 0;
    if (ms <= 0) return; const t = setTimeout(() => void load(), ms); return () => clearTimeout(t);
  }, [status]);
  useEffect(() => { if (!status?.connected) return; const t = setTimeout(() => void load(), 250); return () => clearTimeout(t); }, [q]);
  useEffect(() => { if (status?.connected) api.mailLabels().then(setLabels, () => {}); }, [status?.connected]);
  useEffect(() => { if (status?.connected) api.mailSignature().then((s) => setSignature(s.html), () => {}); }, [status?.connected]);
  useEffect(() => { if (status?.connected) api.mailSettings().then(setSettings, () => {}); }, [status?.connected]);
  useEffect(() => {
    const again = () => void load();
    addEventListener('btd:dirty', again); addEventListener('focus', again);
    return () => { removeEventListener('btd:dirty', again); removeEventListener('focus', again); };
  }, [load]);
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 6000); return () => clearTimeout(t); }, [toast]);
  // The undo send countdown; at zero the server has handed it to Gmail.
  useEffect(() => {
    if (!sending.length) return;
    const t = setInterval(() => {
      const n = Date.now(); setNow(n);
      if (sending.some((x) => countdown(x.sendAt, n).sent)) { setSending((all) => all.filter((x) => !countdown(x.sendAt, n).sent)); setToast({ text: 'Sent' }); }
    }, 250);
    return () => clearInterval(t);
  }, [sending]);

  const projects = feed?.projects.filter((p) => !p.archived_on) ?? [];
  const target = projects.find((p) => p.id === project) ?? projects[0];
  const sects: { key: string; title: string; rows: InboxRow[]; count: number }[] = folder === 'inbox' ? (inbox ? triageSections(inbox, waitingRows) : [])
    : folderRows ? [{ key: folder, title: '', rows: folderRows, count: folderRows.length }] : [];
  const shown = (rows: InboxRow[]): DisplayRow[] => grouped ? groupBySender(rows, expanded) : rows;
  const list = sects.filter((x) => !collapsed.has(x.key)).flatMap((x) => shown(x.rows)).filter((r) => !leaving.has(r.id));
  const all = sects.flatMap((x) => x.rows);
  const current = (focusId && list.find((r) => r.id === focusId)) || null;
  const openRow = all.find((r) => r.id === open) ?? (reader && thread?.id === open ? threadRow(thread) : null);
  const userLabels = labels.filter((l) => !l.system);

  // The open thread; opening an unread one marks it read in Gmail.
  useEffect(() => {
    setUnfolded(new Set()); setDetails(new Set()); setPreview(null); setTaskOpen(false); setColorsHere(null);
    if (reader && open) api.home().then((h) => setImportant(!!h.toRead?.some((x: { id: string }) => x.id === open)), () => {});
    if (!open) { setThread(null); return; }
    let live = true; setThread(null); setThreadError(null);
    api.mailThread(open).then((t) => live && setThread(t), (e) => live && setThreadError(message(e)));
    return () => { live = false; };
  }, [open]);
  useEffect(() => { if (openRow?.unread && !blocked && status) void setRead(openRow, true); }, [open, !!openRow, !!status]);

  const patch = (id: string, p: Partial<InboxRow>) => {
    setInbox((i) => i && patchInbox(i, id, p));
    setFolderRows((r) => r && r.map((x) => x.id === id ? { ...x, ...p } : x));
  };
  const focusRow = (id: string) => { setFocusId(id); rows.current.get(id)?.focus(); };
  const move = (step: number) => {
    if (!list.length) return;
    const at = list.findIndex((r) => r.id === (document.activeElement?.getAttribute('data-id') ?? focusId));
    focusRow(list[at < 0 ? (step > 0 ? 0 : list.length - 1) : Math.min(list.length - 1, Math.max(0, at + step))]!.id);
  };
  /** Card 29: every reversible action joins the z stack; its toast Undo runs the same entry once. */
  const remember = (text: string, undo: () => Promise<unknown>) => { const e = { text, undo }; setUndos((u) => pushUndo(u, e)); return e; };
  /** Card 30: "Undone" shows only once the server confirmed the reverse. */
  const runUndo = (e: UndoEntry) => { setUndos((u) => u.filter((x) => x !== e)); void e.undo().then(load).then(() => setToast({ text: `Undone: ${e.text}` })).catch((err) => setError(message(err))); };
  const undoZ = async () => {
    try { const r = await undoLast(undos); setUndos(r.stack); if (r.text) { await load(); setToast({ text: `Undone: ${r.text}` }); } else setToast({ text: 'Nothing to undo' }); }
    catch (e) { setError(message(e)); }
  };
  const refuse = () => { if (blocked) setToast({ text: RECONNECT, href: GOOGLE, link: 'Reconnect' }); return blocked; };
  /** Actions that take a thread out of this list: it folds away, then the change, then a toast with Undo. */
  const leave = (row: InboxRow, run: () => Promise<unknown>, text: string, undo: () => Promise<unknown>) => {
    if (leaving.has(row.id) || refuse()) return;
    const at = list.findIndex((r) => r.id === row.id);
    const next = list[at + 1] ?? list[at - 1];
    setLeaving((s) => new Set(s).add(row.id));
    // Card 47: in the reader, After archiving (prefs.afterArchive) opens the next thread or goes back to the list.
    if (open === row.id) onOpen(reader && readPrefs().afterArchive === 'next' ? (next?.id ?? null) : null);
    setTimeout(async () => {
      try {
        await run();
        setInbox((i) => i && without(i, row.id)); setFolderRows((r) => r && r.filter((x) => x.id !== row.id));
        if (next) focusRow(next.id);
        const entry = remember(text, undo);
        if (onLeft) onLeft(text, undo); else setToast({ text, undo: () => runUndo(entry) });
      } catch (e) { setError(message(e)); }
      finally { setLeaving((s) => { const n = new Set(s); n.delete(row.id); return n; }); }
    }, COLLAPSE_MS);
  };
  const archive = (row: InboxRow) => folder === 'archive'
    ? leave(row, () => api.mailArchive(row.id, false), `Moved to Inbox: ${subjectOf(row)}`, () => api.mailArchive(row.id))
    : leave(row, () => api.mailArchive(row.id), `Archived: ${subjectOf(row)}`, () => api.mailArchive(row.id, false));
  const trash = (row: InboxRow) => folder === 'trash'
    ? leave(row, () => api.mailTrash(row.id, false), `Restored: ${subjectOf(row)}`, () => api.mailTrash(row.id))
    : leave(row, () => api.mailTrash(row.id), `Moved to Trash: ${subjectOf(row)}`, () => api.mailTrash(row.id, false));
  const snooze = (row: InboxRow, until: string | null) => { if (menu?.bulk && until) { void bulk(menu.bulk, 'snooze', { until }); return; } setMenu(null); until
    ? leave(row, () => api.mailSnooze(row.id, until), `Snoozed until ${local(until)}`, () => api.mailSnooze(row.id, null))
    : leave(row, () => api.mailSnooze(row.id, null), `Back in the Inbox: ${subjectOf(row)}`, () => api.mailSnooze(row.id, row.snoozedUntil ?? null)); };
  async function setRead(row: InboxRow, read: boolean) {
    if (refuse()) return;
    try { await api.mailRead(row.id, read); patch(row.id, { unread: !read }); if (!(read && row.id === open)) remember(`Marked ${read ? 'read' : 'unread'}: ${subjectOf(row)}`, () => api.mailRead(row.id, !read)); }
    catch (e) { setError(message(e)); }
  }
  const star = async (row: InboxRow) => {
    if (refuse()) return;
    try { await api.mailStar(row.id, !row.starred); patch(row.id, { starred: !row.starred }); remember(`${row.starred ? 'Unstarred' : 'Starred'}: ${subjectOf(row)}`, () => api.mailStar(row.id, !!row.starred)); }
    catch (e) { setError(message(e)); }
  };
  const toggleLabel = async (row: InboxRow, id: string, on: boolean) => {
    if (refuse()) return;
    try {
      await api.mailLabel(row.id, on ? [id] : [], on ? [] : [id]);
      const next = on ? [...(row.labelIds ?? []), id] : (row.labelIds ?? []).filter((x) => x !== id);
      patch(row.id, { labelIds: next }); setMenu((m) => m?.row ? { ...m, row: { ...m.row, labelIds: next } } : m);
      remember(`Label changed: ${subjectOf(row)}`, () => api.mailLabel(row.id, on ? [] : [id], on ? [id] : []));
    } catch (e) { setError(message(e)); }
  };
  const aside = (row: InboxRow) => folder === 'aside'
    ? leave(row, () => api.mailAside(row.id, false), `Back in the Inbox: ${subjectOf(row)}`, () => api.mailAside(row.id, true))
    : leave(row, () => api.mailAside(row.id, true), `Set aside: ${subjectOf(row)}`, () => api.mailAside(row.id, false));
  /** Gatekeeper: Allow keeps the sender; Block archives their mail now and on later syncs; z, Undo or Unblock returns that mail (card 30). */
  const gate = async (r: { groupKey?: string; from: { email: string }; newSender?: boolean }, status: 'allowed' | 'blocked') => {
    if (refuse()) return;
    const email = emailOf(r);
    try {
      const res = await api.mailSender(email, status);
      setThread((t) => t && emailOf(t.messages.at(-1) ? { groupKey: t.groupKey, from: t.messages.at(-1)!.from } : { from: { email: '' } }) === email ? { ...t, newSender: false, blocked: status === 'blocked' } : t);
      if (status === 'blocked') {
        const prev = r.newSender ? 'new' : 'allowed';
        const gone = all.filter((x) => emailOf(x) === email).map((x) => x.id);
        setInbox((i) => i && gone.reduce(without, i)); if (gone.includes(open ?? '')) onOpen(null);
        const entry = remember(`Blocked ${email}`, () => api.mailSender(email, prev));
        if (reader && onLeft) { onOpen(null); onLeft(`Blocked ${email}`, () => api.mailSender(email, prev)); }
        else setToast({ text: `Blocked ${email}. Their mail skips the inbox.`, undo: () => runUndo(entry) });
      } else if (folder === 'blocked' || thread?.blocked) {
        const n = res?.restored?.length ?? 0;
        setFolderRows((x) => x && x.filter((y) => !res?.restored?.includes(y.id)).map((y) => emailOf(y) === email ? { ...y, blocked: false } : y));
        if (open && res?.restored?.includes(open) && folder === 'blocked') onOpen(null);
        const entry = remember(`Unblocked ${email}`, () => api.mailSender(email, 'blocked'));
        setToast({ text: `Unblocked ${email}.${n ? ` ${n} thread${n === 1 ? '' : 's'} back in the inbox.` : ''}`, undo: () => runUndo(entry) });
      }
      else { setInbox((i) => i && all.filter((x) => emailOf(x) === email).reduce((acc, x) => patchInbox(acc, x.id, { newSender: false }), i)); setToast({ text: `Allowed ${email}` }); }
    } catch (e) { setError(message(e)); }
  };
  const remind = async (id: string, at: string | null) => {
    setMenu(null);
    try { await api.mailRemind(id, at); setThread((t) => t && t.id === id ? { ...t, remindAt: at } : t); setToast({ text: at ? `Reminder set for ${local(at)} if no reply` : 'Reminder cancelled' }); }
    catch (e) { setError(message(e)); }
  };
  /** One call for many threads (card 28 F); one toast and one z entry reverse all of it. */
  const LEAVES: BulkAction[] = ['done', 'snooze', 'aside', 'trash'];
  const bulk = async (ids: string[], action: BulkAction, params?: { add?: string[]; until?: string }) => {
    setMenu(null); setConfirmAll(null);
    if (!ids.length || refuse()) return;
    try {
      const res = await api.mailBulk(ids, action, params);
      const ok = res.results.filter((r) => r.ok).map((r) => r.id), failed = res.results.length - ok.length;
      if (LEAVES.includes(action)) { setInbox((i) => i && ok.reduce(without, i)); setFolderRows((x) => x && x.filter((y) => !ok.includes(y.id))); setWaitingRows((x) => x.filter((y) => !ok.includes(y.id))); }
      if (action === 'read' || action === 'unread') ok.forEach((id) => patch(id, { unread: action === 'unread' }));
      const text = `${{ done: 'Done', snooze: 'Snoozed', aside: 'Set aside', trash: 'Moved to Trash', read: 'Marked read', unread: 'Marked unread', label: 'Labeled' }[action as string] ?? action}: ${ok.length} thread${ok.length === 1 ? '' : 's'}${failed ? `, ${failed} failed` : ''}`;
      const entry = remember(text, () => api.mailBulkUndo(res.undo));
      setSel(new Set()); setToast({ text, undo: () => runUndo(entry) });
    } catch (e) { setError(message(e)); }
  };
  const bulkVerb = (v: BulkVerb) => {
    const ids = [...sel], first = all.find((r) => sel.has(r.id));
    if ((v === 'snooze' || v === 'label') && first) setMenu({ kind: v === 'label' ? 'labels' : 'snooze', row: first, bulk: ids });
    else if (v !== 'snooze' && v !== 'label') void bulk(ids, v);
  };
  const select = (r: DisplayRow, range = false) => {
    setSel((x) => range ? rangeSel(x, list.flatMap(idsOf), anchor.current, r.id) : toggleSel(x, idsOf(r)));
    anchor.current = r.id;
  };
  const jump = (key: TriageKey | string) => {
    setCollapsed((c) => { const n = new Set(c); n.delete(key); return n; });
    setTimeout(() => document.getElementById(`mail-${key}`)?.scrollIntoView({ block: 'start' }));
  };
  const go = (to: string) => {
    if (to === 'inbox' || to === 'pinned') { if (folder !== 'inbox') choose('inbox'); if (to === 'pinned') jump('pinned'); }
    else choose(to === 'done' ? 'archive' : to as MailFolder);
  };
  const saveSettings = async (p: Partial<MailSettings>) => {
    if (!settings) return;
    try { setSettings(await api.mailSetSettings({ ...settings, ...p })); } catch (e) { setError(message(e)); }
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
  const write = async (mode: ComposeMode, id?: string) => {
    if (refuse()) return;
    if (mode === 'new' || !id) { setCompose({ mode: 'new', fields: draftFor('new', null, '') }); return; }
    try {
      const t = thread?.id === id ? thread : await api.mailThread(id);
      const last = t.messages.at(-1) ?? null;
      // A forward keeps the original's files (card 26 E); each chip can be removed.
      const files = mode === 'forward' && last ? chipsShown(last.attachments).map((attachment) => ({ messageId: last.id, attachment })) : [];
      setCompose({ mode, fields: draftFor(mode, last, status?.email ?? ''), anchor: id, files });
    } catch (e) { setError(message(e)); }
  };
  const openDraft = (d: MailDraft) => setCompose(composeDraft(d));
  const cancelSend = async (item: { id: string; subject: string }) => {
    try { await api.mailCancelSend(item.id); setOutbox((o) => o && o.filter((x) => x.id !== item.id)); setToast({ text: `Cancelled: ${subjectOf(item)}` }); }
    catch (e) { setError(message(e)); }
  };
  const retry = async (item: OutboxItem) => {
    try {
      await api.mailSend({ to: item.to, cc: item.cc ?? [], bcc: item.bcc ?? [], subject: item.subject, body: item.body ?? '', threadId: item.threadId ?? undefined, replyTo: item.replyTo ?? undefined });
      await api.mailCancelSend(item.id).catch(() => {});
      await loadFolder('scheduled');
    } catch (e) { setError(message(e)); }
  };
  const undoSend = async (s: Sending) => {
    setSending((all) => all.filter((x) => x.outboxId !== s.outboxId));
    try { await api.mailCancelSend(s.outboxId); setToast({ text: 'Not sent. The draft is open again.' }); setCompose(s.reopen); }
    catch (e) { setError(message(e)); }
  };
  const sync = async () => {
    setSyncing(true);
    try { await api.mailSync(); await load(); } catch (e) { setError(message(e)); } finally { setSyncing(false); }
  };
  const choose = (next: MailFolder) => { setFolder(next); folderNow.current = next; setFocusId(null); setSel(new Set()); onOpen(null); void load(); };

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const action = mailAction(e);
      if (!action || (typing(e.target) && action !== 'close')) return;
      if (reader && action !== 'close' && !readPrefs().singleKeys) return;
      if (compose && action !== 'close') return;
      const here = (document.activeElement as HTMLElement | null)?.closest?.('[role=option]')?.getAttribute('data-id');
      const cur = list.find((r) => r.id === here) ?? current;
      const row = openRow ?? cur ?? list[0];
      if (action === 'search') { e.preventDefault(); search.current?.querySelector('input')?.focus(); return; }
      if (preview || sigDraft !== null) return;
      if (action === 'close') {
        if (menu) { e.preventDefault(); setMenu(null); } else if (sel.size) { e.preventDefault(); setSel(new Set()); }
        else if (open && !compose) { e.preventDefault(); onOpen(null); setTimeout(() => focusRow(open)); }
        return;
      }
      if (action === 'undo') { e.preventDefault(); void undoZ(); return; }
      if (action === 'compose') { e.preventDefault(); void write('new'); return; }
      e.preventDefault();
      if (action === 'next') move(1); else if (action === 'previous') move(-1);
      else if (!row) return;
      else if (action === 'open') { const r = cur ?? row; if ((r as DisplayRow).members) setExpanded((x) => new Set(x).add(emailOf(r))); else onOpen(r.id); }
      else if (action === 'select') select(cur ?? row);
      else if (action === 'aside') aside(row);
      else if (action === 'allDone') { const sx = sects.find((x) => x.rows.some((y) => y.id === row.id)); if (sx) setConfirmAll(sx.key); }
      else if (action === 'archive') archive(row);
      else if (action === 'trash') trash(row);
      else if (action === 'unread') void setRead(row, row.unread);
      else if (action === 'star') void star(row);
      else if (action === 'labels' || action === 'snooze') { if (!refuse()) setMenu({ kind: action, row }); }
      else if (action === 'reply' || action === 'replyAll' || action === 'forward') void write(action, row.id);
      else if (action === 'pin') void pin(row);
      else if (action === 'task') { if (reader && todo) setMenu({ kind: 'todo', row }); else void makeTask(row); }
    };
    // Card 29: g then a letter, caught first so the letter fires nothing else (p would also start the timer).
    const seq = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || typing(e.target) || compose || menu || preview || sigDraft !== null) { goAt.current = null; return; }
      const r = goKey(goAt.current, e.key, Date.now()); goAt.current = r.pendingAt;
      if (!r.consumed) return;
      e.preventDefault(); e.stopImmediatePropagation();
      if (r.go) go(r.go);
    };
    addEventListener('keydown', seq, true); addEventListener('keydown', key);
    return () => { removeEventListener('keydown', seq, true); removeEventListener('keydown', key); };
  });

  const header = <PageHeader title="Mail" context={status?.email ? `${status.email}${status.syncedAt ? ` · synced ${formatTime(status.syncedAt)}` : ''}` : undefined}>
    {status?.connected && <div ref={search}><SearchField label="Search mail" value={q} onChange={setQ} /></div>}
    {status?.connected && <Button busy={syncing} onClick={() => void sync()}>Sync</Button>}
    {status?.connected && <Button tone="quiet" aria-haspopup="menu" onClick={() => setMenu({ kind: 'display' })}>Display</Button>}
    {status?.connected && <Button tone="primary" disabled={blocked} title={tip} onClick={() => void write('new')}>Compose</Button>}
  </PageHeader>;
  const top = reader ? null : header;

  if (!status) return <div className="btd-mail-page">{top}{error ? <EmptyState title="Mail is not available" action={<a className="btd-button btd-button-secondary" href={CONNECT}>Open Connections</a>}>{error}</EmptyState>
    : <EmptyState title="Loading mail…" loading />}</div>;
  const notice = gmailNotice(status);
  const fix = notice.problem?.link ? <a className="btd-button btd-button-primary" href={notice.problem.link} target="_blank" rel="noreferrer">Open the Gmail API page</a>
    : notice.problem?.reconnect ? <a className="btd-button btd-button-primary" href={GOOGLE}>Reconnect Gmail</a> : <Button tone="primary" busy={syncing} onClick={() => void sync()}>Sync</Button>;
  if (!status.connected) return <div className="btd-mail-page">{top}
    <EmptyState title="Connect Gmail" action={<a className="btd-button btd-button-primary" href={CONNECT}>Connect Gmail</a>}>
      Connect Gmail to read, archive and send mail from btd. Nothing is ever deleted for good.
    </EmptyState></div>;
  const quiet = [notice.progress, notice.paused, notice.problem?.quiet ? notice.problem.text : null].filter((t): t is string => !!t);
  if (notice.problem && !notice.problem.quiet && status.threads === 0) return <div className="btd-mail-page">{top}
    <EmptyState title="Gmail could not sync" action={fix}>{notice.problem.text}</EmptyState></div>;

  const groups = sects;
  const first = list[0]?.id;
  const loading = folder === 'inbox' ? !inbox : folder === 'drafts' ? !drafts : folder === 'scheduled' ? !outbox : !folderRows;
  const rowActions = (r: InboxRow) => <span className="btd-mail-row-actions">
    {folder === 'trash' ? <Button tone="quiet" disabled={blocked} title={tip} aria-label={`Restore: ${subjectOf(r)}`} onClick={(e) => { e.stopPropagation(); trash(r); }}>Restore</Button>
      : folder === 'blocked' ? <>
        {r.blocked !== false && <Button tone="quiet" disabled={blocked} title={tip} aria-label={`Unblock ${emailOf(r)}`} onClick={(e) => { e.stopPropagation(); void gate(r, 'allowed'); }}>Unblock</Button>}
        <Button tone="quiet" disabled={blocked} title={tip} aria-label={`Move back to inbox: ${subjectOf(r)}`} onClick={(e) => { e.stopPropagation(); leave(r, () => api.mailArchive(r.id, false), `Moved to Inbox: ${subjectOf(r)}`, () => api.mailArchive(r.id)); }}>Move back to inbox</Button>
      </> : <>
        <Button tone="quiet" disabled={blocked} title={tip} aria-label={`${folder === 'aside' ? 'Back to inbox' : 'Set aside'}: ${subjectOf(r)}`} onClick={(e) => { e.stopPropagation(); aside(r); }}>{folder === 'aside' ? 'Inbox' : 'Aside'}</Button>
        <Button tone="quiet" disabled={blocked} title={tip} aria-label={`${folder === 'archive' ? 'Move to Inbox' : 'Archive'}: ${subjectOf(r)}`} onClick={(e) => { e.stopPropagation(); archive(r); }}>{folder === 'archive' ? 'Inbox' : 'Archive'}</Button>
        <Button tone="quiet" disabled={blocked} title={tip} aria-label={`Snooze: ${subjectOf(r)}`} onClick={(e) => { e.stopPropagation(); setMenu({ kind: 'snooze', row: r }); }}>Snooze</Button>
      </>}
  </span>;

  // Card 27: on wide screens a reply, reply all or forward of the open thread sits under it; new mail and phones keep the panel.
  const inlineCompose = !!compose && wide && compose.mode !== 'new' && !!compose.anchor && compose.anchor === open && !!thread;
  const editor = (inline: boolean) => <Compose key={inline ? 'inline' : 'panel'} api={api} state={compose!} blocked={blocked} signature={signature} inline={inline} calm={reader}
    onClose={() => { setCompose(null); if (folderNow.current === 'drafts') void loadFolder('drafts'); }}
    onSent={(s, reopen) => { const t = Date.now(); setNow(t); setSending((all) => [...all, { outboxId: s.outboxId, sendAt: new Date(t + holdSeconds(settings) * 1000).toISOString(), reopen }]); }}
    onScheduled={(at) => { setToast({ text: `Scheduled for ${local(at)}` }); if (folderNow.current === 'scheduled') void loadFolder('scheduled'); }} />;
  const stepCount = thread?.stepList?.length ?? openRow?.steps?.total ?? 0;
  const taskPanel = thread && <Details thread={thread} onDue={(date) => void api.mailDue(thread.id, date).then(() => {
    const due = date ? { date, time: null, overdue: false } : null; setThread((t) => t && { ...t, due }); patch(thread.id, { due });
  }, (e) => setError(message(e)))} onSteps={(steps) => void api.mailSteps(thread.id, steps).then(() => {
    const done = steps.filter((x) => x.done).length; patch(thread.id, { steps: steps.length ? { done, total: steps.length } : null }); setThread((t) => t && { ...t, stepList: steps });
  }, (e) => setError(message(e)))} />;
  const lastMsg = thread?.messages.at(-1);
  const todo = thread ? feed?.items?.find((x) => !x.archived_at && !x.completed_at && x.description?.includes(`(mail:${thread.id})`)) : undefined;
  const several = !!lastMsg && othersOn(lastMsg, status?.email ?? '') > 1;
  const dateIn = (days: number) => { const d = new Date(Date.now() + days * 86_400_000); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const todoItems: [string, () => void][] = !todo ? [] : [
    ['Done', () => { const done = feed?.states.find((x) => x.project_id === todo.project_id && x.group === 'completed'); if (done) void items.update(todo.id, { state_id: done.id }); }],
    ['Due tomorrow', () => void items.update(todo.id, { target_date: dateIn(1) })], ['Due next week', () => void items.update(todo.id, { target_date: dateIn(7) })],
    ['Open in All tasks', () => { location.hash = '#tasks'; }], ['Remove', () => void removeTodo(todo)]];
  /** Card 50: an open to do cannot be archived, so Remove deletes it; Undo and z make it again with the same fields. */
  const removeTodo = async (t: WorkItem) => {
    if (!(await items.remove(t.id))) return;
    const again = () => items.create({ project_id: t.project_id, name: t.name, description: t.description, state_id: t.state_id, priority: t.priority,
      label_ids: t.label_ids, parent_id: t.parent_id, start_date: t.start_date, target_date: t.target_date });
    const entry = remember('Removed the to do', again);
    setToast({ text: 'Removed the to do', undo: () => runUndo(entry) });
  };
  const markImportant = (row: InboxRow) => { const on = !important; setImportant(on);
    void api.setImportance('mail', row.id, on || null, 'Marked by hand').catch((e) => { setImportant(!on); setError(message(e)); }); };
  /** Card 47: A5's More, groups split by rules; 1 to 9 and the arrow keys pick. null is a rule. */
  const moreItems = (row: InboxRow): ([string, () => void, boolean?, string?] | null)[] => !thread ? [] : [
    ...(several ? [['Reply all', () => void write('replyAll', thread.id), blocked] as [string, () => void, boolean]] : []), ['Forward', () => void write('forward', thread.id), blocked], null,
    [row.starred ? 'Unstar' : 'Star', () => void star(row), blocked], [row.unread ? 'Mark read' : 'Mark unread', () => void setRead(row, row.unread), blocked],
    ['Labels…', () => setMenu({ kind: 'labels', row }), blocked], [important ? 'Mark not important' : 'Mark important', () => markImportant(row)],
    [folder === 'aside' ? 'Back to inbox' : 'Set aside', () => aside(row), blocked], ['Remind me if no reply…', () => setMenu({ kind: 'remind', row })],
    ['Deadline…', () => { setTaskOpen(true); setTimeout(() => dueField.current?.querySelector<HTMLInputElement>('input[type=date]')?.focus(), 30); }], null,
    ...(lastMsg?.hasHtml ? [[look === 'original' ? 'Show dark colors' : 'Show original colors', () => setColorsHere(look === 'original' ? 'dark' : 'original')] as [string, () => void]] : []),
    ['Details', () => lastMsg && setDetails((d) => { const n = new Set(d); if (n.has(lastMsg.id)) n.delete(lastMsg.id); else n.add(lastMsg.id); return n; })],
    ['Open in Gmail', () => {}, false, gmailUrl(thread.id)], ['Mail settings', () => {}, false, '#settings/mail'], null,
    [thread.blocked ? 'Unblock sender' : 'Block sender', () => void gate({ ...row, groupKey: thread.groupKey ?? row.groupKey }, thread.blocked ? 'allowed' : 'blocked'), blocked],
    [folder === 'trash' ? 'Restore' : 'Move to Trash', () => trash(row), blocked],
  ];
  const look = colorsHere ?? prefs.colors;
  const pills = thread && (todo || thread.due || stepCount > 0 || thread.remindAt || thread.newSender) ? <div className="btd-mail-pills" data-pills="">
    {todo && <button type="button" className="btd-mail-pill" aria-haspopup="menu" onClick={() => openRow && setMenu({ kind: 'todo', row: openRow })}>
      {`To do: ${todo.name}`}<span className="text-tertiary">{todo.target_date ? ` · Due ${dueLabel(todo.target_date)}` : ' · No date'}</span></button>}
    {(thread.due || stepCount > 0) && <button type="button" className="btd-mail-pill" aria-expanded={taskOpen} onClick={() => setTaskOpen((o) => !o)}>
      {[thread.due && `Due ${dueLabel(thread.due.date)}`, stepCount > 0 && `${stepCount} step${stepCount === 1 ? '' : 's'}`].filter(Boolean).join(' · ')}</button>}
    {thread.remindAt && <span className="btd-mail-pill" role="status">{`Reminder ${local(thread.remindAt)} if no reply`}
      <button type="button" className="btd-mail-pill-x" aria-label="Remove the reminder" onClick={() => void remind(thread.id, null)}><Icon d="M5 5l6 6M11 5l-6 6" /></button></span>}
    {thread.newSender && openRow && <span className="btd-mail-pill">First time sender
      <button type="button" className="btd-mail-pill-act" onClick={() => void gate(lastMsg ? { groupKey: thread.groupKey, from: lastMsg.from } : openRow, 'allowed')}>Allow</button>
      <button type="button" className="btd-mail-pill-act" onClick={() => void gate({ ...openRow, groupKey: thread.groupKey ?? openRow.groupKey }, 'blocked')}>Block</button></span>}
  </div> : null;
  const replyTo = lastMsg && (lastMsg.from.email.toLowerCase() === status?.email?.toLowerCase() ? lastMsg.to[0] : lastMsg.from);
  const fileUrl = (id: string) => (f: FileInfo) => api.url(f.url ?? `/api/v1/mail/messages/${encodeURIComponent(id)}/attachments/${encodeURIComponent(f.id)}`);

  return <div className="btd-mail-page" data-open={open ? '' : undefined} data-reader={reader || undefined}>
    {top}
    {quiet.length > 0 && <p role="status" className="btd-note px-4 text-secondary">{quiet.map((t, i) => <Fragment key={t}>{i ? ' · ' : ''}<span className={i ? 'text-tertiary' : undefined}>{t}</span></Fragment>)}</p>}
    {notice.problem && !notice.problem.quiet && <div className="px-4 pb-2"><Banner variant="error" label={notice.problem.text}
      action={notice.problem.link ? { label: 'Open the Gmail API page', href: notice.problem.link } : { label: notice.problem.reconnect ? 'Reconnect Gmail' : 'Open Google', href: GOOGLE }} /></div>}
    {notice.detail && <p className="px-4 pb-1 text-caption-sm-regular text-tertiary">{notice.detail}</p>}
    {blocked && <div className="px-4 pb-2"><Banner variant="warning" label={RECONNECT} action={{ label: 'Reconnect Gmail', href: GOOGLE }} /></div>}
    {!reader && <nav className="btd-mail-folders" aria-label="Mail folders">
      {FOLDERS.map((f) => <button key={f.id} type="button" className="btd-mail-folder" aria-pressed={folder === f.id} onClick={() => choose(f.id)}>{f.label}</button>)}
    </nav>}
    {error && <p role="alert" className="btd-note px-4" data-tone="error">{error}</p>}
    <div className="btd-mail-layout">
      {!reader && <div className="btd-mail-list">
        {folder === 'inbox' && inbox?.summary && !q && <Greeting summary={inbox.summary} onJump={jump} />}
        {sel.size > 0 && <BulkBar count={sel.size} disabled={blocked} onAction={bulkVerb} onClear={() => setSel(new Set())} />}
        {loading ? <EmptyState title="Loading mail…" loading />
          : folder === 'scheduled' ? (!outbox!.length ? <EmptyState title="Nothing scheduled">Send later puts mail here until it leaves.</EmptyState>
            : <ul className="btd-mail-plain" aria-label="Scheduled">{outbox!.map((o) => <li key={o.id} className="btd-mail-row" data-static="">
              <span className="btd-mail-from"><span className="truncate">To {o.to.map(sender).join(', ')}</span>{o.error && <Badge>Failed</Badge>}</span>
              <time className="btd-mail-time" dateTime={o.sendAt}>{local(o.sendAt)}</time>
              <span className="btd-mail-line"><span className="text-primary">{subjectOf(o)}</span>{o.error && <span className="text-danger-primary"> {o.error}</span>}</span>
              <span className="btd-mail-row-actions" data-always="">
                {o.error && <Button tone="quiet" disabled={blocked} title={tip} aria-label={`Retry: ${subjectOf(o)}`} onClick={() => void retry(o)}>Retry</Button>}
                <Button tone="quiet" aria-label={`Cancel: ${subjectOf(o)}`} onClick={() => void cancelSend(o)}>Cancel</Button></span>
            </li>)}</ul>)
          : folder === 'drafts' ? (!drafts!.length ? <EmptyState title="No drafts">Drafts save to Gmail while you write.</EmptyState>
            : <ul className="btd-mail-plain" aria-label="Drafts">{drafts!.map((d) => <li key={d.id}><button type="button" className="btd-mail-row" disabled={blocked} title={tip} onClick={() => openDraft(d)}>
              <span className="btd-mail-from"><span className="truncate">{d.to?.length ? `To ${d.to.map(sender).join(', ')}` : 'No recipients'}</span></span>
              {d.updatedAt && <time className="btd-mail-time" dateTime={d.updatedAt}>{formatTime(d.updatedAt)}</time>}
              <span className="btd-mail-line"><span className="text-primary">{subjectOf(d)}</span> <span className="text-tertiary">{d.body?.slice(0, 120)}</span></span>
            </button></li>)}</ul>)
          : !groups.length ? <EmptyState title={q && folder === 'inbox' ? 'No matching mail' : folder === 'inbox' ? 'All done' : `Nothing in ${FOLDERS.find((f) => f.id === folder)!.label}`}>
            {folder !== 'inbox' ? null : q ? 'Try another sender, subject or word.' : 'Nothing waits in the inbox. New mail arrives with the next sync.'}</EmptyState>
          : groups.map((s) => <section key={s.key} className="btd-mail-section" aria-labelledby={s.title ? `mail-${s.key}` : undefined} aria-label={s.title ? undefined : FOLDERS.find((f) => f.id === folder)?.label}>
            {s.title && <div className="btd-mail-section-bar" data-tone={s.key === 'due' ? 'due' : undefined} data-confirm={confirmAll === s.key || undefined}><h2 id={`mail-${s.key}`}><button type="button" aria-expanded={!collapsed.has(s.key)} className="btd-mail-section-head"
              onClick={() => setCollapsed((c) => { const n = new Set(c); if (n.has(s.key)) n.delete(s.key); else n.add(s.key); return n; })}>
              {s.title}<span className="btd-mail-count">{s.count}</span></button></h2>
              <span className="flex-1" />
              {confirmAll === s.key ? <>
                <span className="text-caption-sm-regular text-secondary">Mark all {s.count} in {s.title} done?</span>
                <Button tone="primary" disabled={blocked} onClick={() => void bulk(s.rows.map((r) => r.id), 'done')}>{`Mark ${s.count} done`}</Button>
                <Button tone="quiet" onClick={() => setConfirmAll(null)}>Cancel</Button>
              </> : <>
                <Button tone="quiet" aria-label={`Select ${s.title}`} onClick={() => setSel((x) => toggleSel(x, s.rows.map((r) => r.id)))}>Select</Button>
                <Button tone="quiet" disabled={blocked} title={tip} aria-label={`Mark all done in ${s.title}`} onClick={() => setConfirmAll(s.key)}>Mark all done</Button>
              </>}</div>}
            {!collapsed.has(s.key) && <div role="listbox" aria-multiselectable aria-label={s.title || FOLDERS.find((f) => f.id === folder)?.label}>
              {shown(s.rows).map((r) => <div key={r.id} ref={(el) => { if (el) rows.current.set(r.id, el); else rows.current.delete(r.id); }}
                role="option" aria-selected={open === r.id} tabIndex={(focusId ?? first) === r.id ? 0 : -1} data-id={r.id}
                data-unread={r.unread || undefined} data-leaving={leaving.has(r.id) || undefined} className="btd-mail-row" data-picked={idsOf(r).every((x) => sel.has(x)) || undefined}
                data-gate={r.newSender || undefined}
                onClick={(e) => { setFocusId(r.id); if (e.shiftKey) select(r, true); else if (r.members) setExpanded((x) => new Set(x).add(emailOf(r))); else onOpen(r.id); }} onFocus={() => setFocusId(r.id)}>
                <span className="btd-mail-from"><input type="checkbox" className="btd-mail-pick" aria-label={`Select: ${subjectOf(r)}`} checked={idsOf(r).every((x) => sel.has(x))}
                  onClick={(e) => { e.stopPropagation(); select(r, e.shiftKey); }} onChange={() => {}} />
                  {r.unread && <span className="btd-mail-dot"><span className="sr-only">Unread</span></span>}
                  {r.starred && <span className="btd-mail-star" aria-label="Starred">★</span>}
                  <span className="truncate">{(r.waiting || r.noReply) && r.groupKey && r.from.email.toLowerCase() === status?.email?.toLowerCase() ? `To ${r.groupKey}` : r.from.name ?? r.from.email}</span>{r.count > 1 && <span className="btd-mail-count">{r.count}</span>}
                  {r.members && <Badge>{`${r.members.length} threads`}</Badge>}
                  {r.due && <span className="btd-mail-tag" data-due="" data-overdue={r.due.overdue ? '' : undefined}>{`Due ${dueLabel(r.due.date)}`}</span>}
                  {r.steps && r.steps.total > 0 && <span className="btd-mail-tag">{`${r.steps.done}/${r.steps.total}`}</span>}
                  {r.noReply && <span className="btd-mail-tag" data-due="">No reply yet</span>}
                  {r.pinned && <Badge>Pinned</Badge>}
                  {userLabels.filter((l) => r.labelIds?.includes(l.id)).slice(0, 2).map((l) => <Badge key={l.id}>{l.name}</Badge>)}</span>
                <time className="btd-mail-time" dateTime={r.snoozedUntil ?? r.time}>{r.snoozedUntil ? `Until ${local(r.snoozedUntil)}` : formatTime(r.time)}</time>
                <span className="btd-mail-line"><span className="text-primary">{subjectOf(r)}</span> <span className="text-tertiary">{r.snippet}</span></span>
                {rowActions(r)}
                {r.newSender && folder === 'inbox' && <span className="btd-mail-gate">
                  <Button disabled={blocked} aria-label={`Allow ${emailOf(r)}`} onClick={(e) => { e.stopPropagation(); void gate(r, 'allowed'); }}>Allow</Button>
                  <Button disabled={blocked} aria-label={`Block ${emailOf(r)}`} onClick={(e) => { e.stopPropagation(); void gate(r, 'blocked'); }}>Block</Button></span>}
              </div>)}
            </div>}
          </section>)}
      </div>}
      {open && <section className="btd-mail-thread" aria-label={thread?.subject ?? 'Message'}>
        {reader ? <div className="btd-mail-thread-bar">
          <Button tone="quiet" aria-label={wide ? 'Close' : 'Back to Mail'} onClick={() => onOpen(null)}>{wide ? <Icon d="M4 4l8 8M12 4l-8 8" /> : <><Icon d="M10 3.5 5.5 8l4.5 4.5" />Mail</>}</Button>
          <span className="flex-1" />
          {openRow && <div className="btd-mail-thread-actions" role="toolbar" aria-label="Thread actions">
            <Button tone="quiet" disabled={blocked} title={tip} onClick={() => archive(openRow)}><Icon d="M2.5 4.5h11v2h-11zM3.5 6.5v6h9v-6M6.5 9h3" /><span className="btd-mail-bar-label">Archive</span></Button>
            <Button tone="quiet" disabled={blocked} title={tip} aria-haspopup="menu" onClick={() => setMenu({ kind: 'snooze', row: openRow })}><Icon d="M8 2.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11zM8 5v3.2l2 1.3" /><span className="btd-mail-bar-label">Snooze</span></Button>
            <Button tone="quiet" aria-haspopup={todo ? 'menu' : undefined} onClick={() => todo ? setMenu({ kind: 'todo', row: openRow }) : void makeTask(openRow)}><Icon d="M3 8.5l3 3 7-7" /><span className="btd-mail-bar-label">To do</span></Button>
            <Button tone="quiet" aria-haspopup="menu" aria-expanded={menu?.kind === 'more'} onClick={() => setMenu({ kind: 'more', row: openRow })}><Icon d="M3.5 8h.01M8 8h.01M12.5 8h.01" wide /><span className="btd-mail-bar-label">More</span></Button>
          </div>}
        </div> : <div className="btd-mail-thread-bar">
          <Button tone="quiet" onClick={() => onOpen(null)}>Close</Button>
          <span className="flex-1" />
          {openRow && <div className="btd-mail-thread-actions" role="toolbar" aria-label="Thread actions">
            {folder === 'trash' ? <Button tone="quiet" disabled={blocked} title={tip} onClick={() => trash(openRow)}>Restore</Button>
              : folder === 'blocked' ? <Button tone="quiet" disabled={blocked} title={tip} onClick={() => leave(openRow, () => api.mailArchive(openRow.id, false), `Moved to Inbox: ${subjectOf(openRow)}`, () => api.mailArchive(openRow.id))}>Move back to inbox</Button>
              : <Button tone="quiet" disabled={blocked} title={tip} onClick={() => archive(openRow)}>{folder === 'archive' ? 'Move to Inbox' : 'Archive'}</Button>}
            <Button tone="quiet" disabled={blocked} title={tip} onClick={() => setMenu({ kind: 'snooze', row: openRow })}>Snooze</Button>
            <Button tone="quiet" disabled={blocked} title={tip} onClick={() => aside(openRow)}>{folder === 'aside' ? 'Back to inbox' : 'Set aside'}</Button>
            <Button tone="quiet" disabled={blocked} title={tip} aria-haspopup="menu" onClick={() => setMenu({ kind: 'remind', row: openRow })}>Remind me</Button>
            {thread?.newSender && <Button tone="quiet" disabled={blocked} title={tip} onClick={() => void gate(thread.messages.at(-1) ? { groupKey: thread.groupKey, from: thread.messages.at(-1)!.from } : openRow, 'allowed')}>Allow sender</Button>}
            <Button tone="quiet" disabled={blocked} title={tip} onClick={() => void gate({ ...openRow, groupKey: thread?.groupKey ?? openRow.groupKey }, thread?.blocked ? 'allowed' : 'blocked')}>{thread?.blocked ? 'Unblock sender' : 'Block sender'}</Button>
            <Button tone="quiet" disabled={blocked} title={tip} aria-pressed={!!openRow.starred} onClick={() => void star(openRow)}>{openRow.starred ? 'Unstar' : 'Star'}</Button>
            <Button tone="quiet" disabled={blocked} title={tip} onClick={() => void setRead(openRow, openRow.unread)}>{openRow.unread ? 'Mark read' : 'Mark unread'}</Button>
            <Button tone="quiet" disabled={blocked} title={tip} onClick={() => setMenu({ kind: 'labels', row: openRow })}>Labels</Button>
            {folder !== 'trash' && <Button tone="quiet" disabled={blocked} title={tip} onClick={() => trash(openRow)}>Trash</Button>}
            <Button tone="quiet" onClick={() => void pin(openRow)}>{openRow.pinned ? 'Unpin sender' : 'Pin sender'}</Button>
          </div>}
        </div>}
        <div className="btd-mail-thread-body">
          {threadError && <p role="alert" className="text-danger-primary">This thread could not be loaded: {threadError}</p>}
          {!thread && !threadError && <EmptyState title="Loading thread…" loading />}
          {thread && <>
            <h2 className="text-h5-semibold text-primary">{subjectOf(thread)}</h2>
            {reader && pills}
            {reader && taskOpen && <div ref={dueField}>{taskPanel}</div>}
            {!reader && <><div className="flex flex-wrap items-center gap-2">
              {openRow && <Button tone="primary" onClick={() => void makeTask(openRow)}>Make a task</Button>}
              {projects.length > 1 && <Select aria-label="Project for the task" value={target?.id ?? ''} onChange={(e) => setProject(e.target.value)}>
                {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select>}
              <a className="btd-button btd-button-quiet" href={gmailUrl(thread.id)} target="_blank" rel="noopener noreferrer">Open in Gmail <svg aria-hidden="true" viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M6 3h7v7M13 3 4 12" /></svg></a>
            </div>
            {thread.remindAt && <p className="text-caption-sm-regular text-secondary" role="status">{`Reminder ${local(thread.remindAt)}`}
              <Button tone="quiet" aria-label="Cancel reminder" onClick={() => void remind(thread.id, null)}>Cancel</Button></p>}
            {taskPanel}</>}
            {thread.messages.map((m, i, all) => {
              // Card 27: the newest two and unread messages show; the rest fold behind one line until asked.
              const shown = i >= all.length - 2 || m.unread || unfolded.has('*older');
              const hidden = all.filter((x, j) => !(j >= all.length - 2 || x.unread)).length;
              if (!shown) return i === all.findIndex((x, j) => !(j >= all.length - 2 || x.unread))
                ? <button key="older" type="button" className="btd-mail-older" onClick={() => setUnfolded((u) => new Set(u).add('*older'))}>{hidden} older message{hidden === 1 ? '' : 's'}</button> : null;
              const folded = i < all.length - 1 && !m.unread && !unfolded.has(m.id);
              const head = <p className="text-caption-sm-regular text-secondary"><span className="text-primary" title={reader ? m.from.email : undefined}>{m.from.name ?? m.from.email}</span> · <time dateTime={m.date}>{formatTime(m.date)}</time></p>;
              const files = chipsShown(m.attachments);
              return <article key={m.id} className="btd-mail-message">
                {folded ? <button type="button" className="btd-mail-folded" onClick={() => setUnfolded((u) => new Set(u).add(m.id))}>
                  {head}<span className="truncate text-caption-sm-regular text-tertiary">{m.snippet || m.bodyText.slice(0, 140)}</span></button>
                  : <>
                    <div className="flex items-center gap-2">{head}
                      {!reader && <Button tone="quiet" aria-expanded={details.has(m.id)} onClick={() => setDetails((d) => { const n = new Set(d); if (n.has(m.id)) n.delete(m.id); else n.add(m.id); return n; })}>Details</Button>}</div>
                    {details.has(m.id) && <MessageDetails m={m} />}
                    {reader && !details.has(m.id) && <p className="text-caption-sm-regular text-tertiary truncate">{`To ${m.to.map(sender).join(', ')}${m.cc.length ? ` · Cc ${m.cc.map(sender).join(', ')}` : ''}`}</p>}
                    {/* Plain text mail: no markup, no image. HTML mail: a locked frame (MailHtml, card 25). */}
                    {m.hasHtml ? <MailHtml api={api} message={m} editorOpen={!!compose} bare={reader} colors={reader ? look : undefined} /> : <PlainBody message={m} />}
                    <FileChips files={files} href={fileUrl(m.id)} onPreview={(f) => { const imgs = layerFiles(files); setPreview({ files: imgs, index: imgs.indexOf(f) }); }} />
                  </>}
              </article>;
            })}
            {reader ? <div className="btd-mail-reply-bar">
              <button type="button" className="btd-mail-reply-field" disabled={blocked} title={tip}
                onClick={() => void write(several && readPrefs().replyDefault === 'all' ? 'replyAll' : 'reply', thread.id)}>{`Reply to ${replyTo?.name ?? replyTo?.email ?? 'sender'}…`}</button>
              {several && <Button disabled={blocked} title={tip} onClick={() => void write('replyAll', thread.id)}>Reply all</Button>}
              <Button disabled={blocked} title={tip} onClick={() => void write('forward', thread.id)}>Forward</Button>
            </div> : <div className="flex flex-wrap gap-2">
              <Button disabled={blocked} title={tip} onClick={() => void write('reply', thread.id)}>Reply</Button>
              <Button disabled={blocked} title={tip} onClick={() => void write('replyAll', thread.id)}>Reply all</Button>
              <Button disabled={blocked} title={tip} onClick={() => void write('forward', thread.id)}>Forward</Button>
            </div>}
            {inlineCompose && editor(true)}
          </>}
        </div>
      </section>}
    </div>
    {menu && <div className="btd-mail-menu-scrim" onClick={() => setMenu(null)}>
      <div role="menu" aria-label={MENU_TITLE[menu.kind]} className="btd-popover btd-mail-menu" data-sheet="" onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === 'Escape') { e.stopPropagation(); setMenu(null); }
          else if ((menu.kind === 'more' || menu.kind === 'todo') && /^(ArrowDown|ArrowUp|Home|End)$/.test(e.key)) {
            const items = [...e.currentTarget.querySelectorAll<HTMLElement>('[role=menuitem]')]; const at = items.indexOf(document.activeElement as HTMLElement);
            const next = e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : (at + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
            e.preventDefault(); items[next]?.focus();
          }
          // Card 29: 1 to 9 pick the menu's items in order.
          else if (/^[1-9]$/.test(e.key) && !(e.target instanceof HTMLInputElement)) {
            const items = e.currentTarget.querySelectorAll<HTMLElement>('[role^=menuitem]'); const item = items[Number(e.key) - 1];
            if (item) { e.preventDefault(); e.stopPropagation(); item.click(); }
          }
        }}>
        <p className="btd-mail-menu-title">{menu.kind === 'display' ? 'Images' : menu.bulk ? `${MENU_TITLE[menu.kind]} (${menu.bulk.length} threads)` : MENU_TITLE[menu.kind]}</p>
        {menu.kind === 'more' ? <>
          {moreItems(menu.row).map((x, i) => !x ? <div key={`rule${i}`} role="separator" className="btd-mail-menu-rule" />
            : x[3] ? <a key={x[0]} role="menuitem" className="btd-mail-menu-item" href={x[3]} {...(x[3].startsWith('http') ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
              onClick={() => setMenu(null)}><span className="flex-1">{x[0]}</span></a>
            : <button key={x[0]} type="button" role="menuitem" autoFocus={i === 0} disabled={x[2]} className="btd-mail-menu-item" data-danger={x[0] === 'Move to Trash' || undefined}
              onClick={() => { setMenu(null); x[1](); }}><span className="flex-1">{x[0]}</span></button>)}
        </>
        : menu.kind === 'todo' ? todoItems.map(([label, run], i) => <button key={label} type="button" role="menuitem" autoFocus={i === 0} className="btd-mail-menu-item"
            onClick={() => { setMenu(null); run(); }}><span className="flex-1">{label}</span></button>)
        : menu.kind === 'remind' ? <RemindItems onPick={(at) => void remind(menu.row.id, at)} />
        : menu.kind === 'display' ? <>
          {([['show', 'Show, loaded through btd'], ['ask', 'Ask first']] as const).map(([v, label], i) => <button key={v} type="button" role="menuitemradio" aria-checked={prefs.images === v}
            autoFocus={i === 0} className="btd-mail-menu-item" onClick={() => setPref({ images: v })}><span className="btd-mail-check" aria-hidden>{prefs.images === v ? '✓' : ''}</span><span className="flex-1">{label}</span></button>)}
          <p className="btd-mail-menu-title">Writing</p>
          <button type="button" role="menuitem" className="btd-mail-menu-item" onClick={() => { setMenu(null); setSigDraft(signature); }}>
            <span className="btd-mail-check" aria-hidden /><span className="flex-1">Signature…</span></button>
          <p className="btd-mail-menu-title">Inbox</p>
          <button type="button" role="menuitemcheckbox" aria-checked={grouped} className="btd-mail-menu-item"
            onClick={() => { localStorage.setItem(GROUP_KEY, grouped ? '0' : '1'); setGrouped(!grouped); }}><span className="btd-mail-check" aria-hidden>{grouped ? '✓' : ''}</span><span className="flex-1">Group by sender</span></button>
          {settings && <>
            <button type="button" role="menuitemcheckbox" aria-checked={settings.gatekeeper} className="btd-mail-menu-item" onClick={() => void saveSettings({ gatekeeper: !settings.gatekeeper })}>
              <span className="btd-mail-check" aria-hidden>{settings.gatekeeper ? '✓' : ''}</span><span className="flex-1">Gatekeeper: first time senders wait in New senders</span></button>
            <p className="btd-mail-menu-title">Waiting on reply after</p>
            {[1, 2, 3, 5, 7, 14].map((d) => <button key={d} type="button" role="menuitemradio" aria-checked={settings.waitingDays === d} className="btd-mail-menu-item" onClick={() => void saveSettings({ waitingDays: d })}>
              <span className="btd-mail-check" aria-hidden>{settings.waitingDays === d ? '✓' : ''}</span><span className="flex-1">{d} day{d === 1 ? '' : 's'}</span></button>)}
          </>}
          <p className="btd-mail-menu-title">HTML mail colors</p>
          {([['dark', 'Dark'], ['original', 'Original']] as const).map(([v, label]) => <button key={v} type="button" role="menuitemradio" aria-checked={prefs.colors === v}
            className="btd-mail-menu-item" onClick={() => setPref({ colors: v })}><span className="btd-mail-check" aria-hidden>{prefs.colors === v ? '✓' : ''}</span><span className="flex-1">{label}</span></button>)}
        </> : menu.kind === 'labels' ? (userLabels.length ? userLabels.map((l, i) => { const on = !!menu.row.labelIds?.includes(l.id);
          return <button key={l.id} type="button" role="menuitemcheckbox" aria-checked={on} autoFocus={i === 0} className="btd-mail-menu-item" onClick={() => menu.bulk ? void bulk(menu.bulk, 'label', { add: [l.id] }) : void toggleLabel(menu.row, l.id, !on)}>
            <span className="btd-mail-check" aria-hidden>{on ? '✓' : ''}</span><span className="flex-1">{l.name}</span></button>; })
          : <p className="btd-mail-menu-item text-tertiary">No labels in Gmail yet.</p>)
          : <>
            {snoozePresets(new Date()).map((p, i) => <button key={p.id} type="button" role="menuitem" autoFocus={i === 0} className="btd-mail-menu-item" onClick={() => snooze(menu.row, p.at)}>
              <span className="flex-1">{p.label}</span><span className="text-tertiary">{local(p.at)}</span></button>)}
            {menu.row.snoozedUntil && <button type="button" role="menuitem" className="btd-mail-menu-item" onClick={() => snooze(menu.row, null)}>Unsnooze now</button>}
            <div className="btd-mail-menu-pick">
              <input type="datetime-local" aria-label="Pick a time" className="btd-field" value={pick} onChange={(e) => setPick(e.target.value)} />
              <Button disabled={!pick || Date.parse(pick) <= Date.now()} onClick={() => snooze(menu.row, new Date(pick).toISOString())}>Snooze</Button>
            </div>
          </>}
      </div>
    </div>}
    {compose && !inlineCompose && editor(false)}
    {preview && <Preview files={preview.files} index={preview.index} href={(f) => api.url(f.url ?? '')} onIndex={(index) => setPreview({ ...preview, index })} onClose={() => setPreview(null)} />}
    {sigDraft !== null && <div className="btd-mail-menu-scrim" onClick={() => setSigDraft(null)}>
      <section role="dialog" aria-label="Signature" className="btd-popover btd-mail-menu btd-mail-signature-box" data-sheet="" onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setSigDraft(null); } }}>
        <p className="btd-mail-menu-title">Signature, added to new mail and above the quoted text of replies</p>
        <RichEditor initial={signature} label="Signature text" barOpen onChange={setSigDraft} />
        <div className="btd-mail-menu-pick">
          <Button tone="quiet" onClick={() => setSigDraft(null)}>Cancel</Button>
          <Button tone="primary" onClick={() => void api.mailSetSignature(sigDraft).then((s) => { setSignature(s.html); setSigDraft(null); setToast({ text: 'Signature saved' }); }, (e) => setError(message(e)))}>Save signature</Button>
        </div>
      </section>
    </div>}
    {sending.map((x) => <div key={x.outboxId} role="status" className="btd-toast btd-mail-toast">
      <span>Sending in {countdown(x.sendAt, now).seconds} s{sending.length > 1 && x.reopen.fields.subject ? ` · ${x.reopen.fields.subject}` : ''}</span>
      <Button tone="quiet" onClick={() => void undoSend(x)}>Undo</Button>
    </div>)}
    {!sending.length && toast && <div role="status" className="btd-toast btd-mail-toast">
      <span>{toast.text}</span>
      {toast.undo && <Button tone="quiet" onClick={() => { toast.undo!(); setToast(null); }}>Undo</Button>}
      {toast.href && <a className="btd-button btd-button-quiet" href={toast.href}>{toast.link}</a>}
    </div>}
  </div>;
}

/** Card 45: a 16 px line icon in front of a reader bar label. */
function Icon({ d, wide }: { d: string; wide?: boolean }) {
  return <svg aria-hidden="true" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth={wide ? 2.4 : 1.5} strokeLinecap="round" strokeLinejoin="round"><path d={d} /></svg>;
}

/** Card 37: a row for a thread opened outside the loaded lists (the reader), so its actions still work. */
function threadRow(t: ThreadResponse): InboxRow {
  const last = t.messages.at(-1);
  return { ...t, from: last?.from ?? { email: '' }, snippet: last?.snippet ?? '', time: last?.date ?? new Date().toISOString(), count: t.messages.length,
    unread: t.messages.some((m) => m.unread), pinned: false } as InboxRow;
}

/** Card 27: who a message was from and to, when, and its labels. */
function MessageDetails({ m }: { m: MailMessage }) {
  const rows: [string, string][] = [['From', sender(m.from)], ['To', m.to.map(sender).join(', ')], ...(m.cc.length ? [['Cc', m.cc.map(sender).join(', ')] as [string, string]] : []),
    ['Date', new Date(m.date).toLocaleString()], ...(m.labelIds.length ? [['Labels', m.labelIds.join(', ')] as [string, string]] : [])];
  return <table className="btd-mail-details"><tbody>{rows.map(([k, v]) => <tr key={k}><th scope="row">{k}</th><td>{v}</td></tr>)}</tbody></table>;
}
