/**
 * #mail in the new shell (card 37, A3 round 5): every inbox thread as a row, grouped by day, with filters
 * (Important, Notifications, Newsletters, Receipts), search, and hover actions (done, snooze, important).
 * A row opens MailReader in a drawer on the side, or a bottom sheet on a phone. e marks the focused row
 * done, z undoes the last change, Esc closes the reader.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { HomeRow } from '@btd/shared/goals';
import { MailReader } from '../mail';
import type { InboxResponse, InboxRow } from '../../ui/mail/model';
import { snoozePresets } from '../../ui/mail/composeModel';
import { localDay } from '../../ui/items/model';
import { typingIn } from '../model';
import { pageData } from './data';
import { MAIL_FILTERS, groupByDay, mailKind, matchesMail, urgencyOf, type MailFilter } from './model';
import { Avatar, Bars, useToast, useWide } from './parts';

const rowsOf = (i: InboxResponse) => [...i.pinned, ...i.people, ...i.newsletters, ...i.notifications];
const clock = (iso: string, today: string) => localDay(new Date(iso)) === today
  ? new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : new Date(iso).toLocaleDateString([], { month: 'short', day: 'numeric' });

export function MailList() {
  const { store } = pageData();
  const api = store.api;
  const [rows, setRows] = useState<InboxRow[] | null>(null);
  const [marks, setMarks] = useState<Map<string, HomeRow>>(new Map());
  const [filter, setFilter] = useState<MailFilter>('all');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const wide = useWide();
  const { toast, act, undo } = useToast();
  const today = localDay();
  const load = useCallback(async () => {
    try {
      const inbox = await api.mailInbox(); setRows(rowsOf(inbox)); setError(null);
      const home = await api.home().catch(() => null);
      setMarks(new Map((home?.toRead ?? []).filter((r) => r.kind === 'mail').map((r) => [r.id, r])));
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }, [api]);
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
  const groups = useMemo(() => groupByDay((rows ?? []).filter((r) => matchesMail(r, filter, q, important)), today), [rows, filter, q, important, today]);
  const list = useRef<HTMLDivElement>(null);

  const done = (r: InboxRow) => act(`Done: ${r.subject}`, async () => { await api.mailDone(r.id); return () => api.mailUndone(r.id); }, load);
  const snooze = (r: InboxRow) => { const p = snoozePresets(new Date())[0]!;
    return act(`Snoozed until ${p.label.toLowerCase()}`, async () => { await api.mailSnooze(r.id, p.at); return () => api.mailSnooze(r.id, null); }, load); };
  const mark = (r: InboxRow) => { const on = !important.has(r.id);
    return act(on ? 'Marked important' : 'Not important', async () => { await api.setImportance('mail', r.id, on, 'Marked by hand'); return () => api.setImportance('mail', r.id, null); }, load); };

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (typingIn(e.target) || e.metaKey || e.ctrlKey || e.altKey) return;
      // Card 45: Escape first closes a menu, dialog or editor inside the reader.
      if (e.key === 'Escape' && open && document.querySelector('[data-drawer] :is([role=menu], [role=dialog])')) return;
      if (e.key === 'Escape' && open) { e.stopImmediatePropagation(); setOpen(null); return; }
      if (open) return;
      const at = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>('[data-row]');
      const r = at && rows?.find((x) => x.id === at.dataset.row);
      if (e.key === 'e' && r) { e.preventDefault(); void done(r); }
      if (e.key === 'z') { e.preventDefault(); void undo(); }
      if (e.key === 'j' || e.key === 'k') {
        const all = [...(list.current?.querySelectorAll<HTMLElement>('[data-row]') ?? [])], i = at ? all.indexOf(at) : -1;
        e.preventDefault(); all[Math.max(0, Math.min(all.length - 1, i + (e.key === 'j' ? 1 : -1)))]?.querySelector<HTMLElement>('.pr-open')?.focus();
      }
    };
    addEventListener('keydown', key, true);
    return () => removeEventListener('keydown', key, true);
  });

  return (
    <section className="pg" data-page="mail" data-slot="mail" aria-label="All mail">
      <header className="pg-head">
        <h1>All mail</h1>
        <input type="search" className="pg-search" aria-label="Search mail" placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} />
      </header>
      <nav className="pg-filters" aria-label="Mail filters">
        {MAIL_FILTERS.map(([id, label]) => <button key={id} type="button" aria-pressed={filter === id}
          onClick={() => { const go = () => setFilter(id); 'startViewTransition' in document && !matchMedia('(prefers-reduced-motion: reduce)').matches ? (document as any).startViewTransition(go) : go(); }}>{label}</button>)}
      </nav>
      {error && <p role="alert" className="pg-note">Mail is not available: {error}</p>}
      <div className="pg-list" ref={list}>
        {!rows && !error && <p className="pg-note">Loading mail…</p>}
        {rows && !groups.length && <p className="pg-note">{q ? 'No matching mail.' : syncing ? 'Syncing Gmail…' : 'Nothing here.'}</p>}
        {groups.map((g) => <section key={g.title} aria-labelledby={`day-${g.title}`}>
          <h2 id={`day-${g.title}`} className="pg-day">{g.title}</h2>
          {g.rows.map((r) => { const m = marks.get(r.id);
            // Card 42 (axe): the row opens through its own button, named by its visible text; the actions are its siblings.
            return <div key={r.id} className="pr" data-row={r.id} data-kind={mailKind(r)} data-u={urgencyOf(r, today)} data-unread={r.unread || undefined} onClick={() => setOpen(r.id)}>
              <button type="button" className="pr-open" onClick={(e) => { e.stopPropagation(); setOpen(r.id); }}>
              <Avatar name={r.from.name ?? r.from.email} />
              <span className="pr-main">
                <span className="pr-top"><span className="pr-who">{r.from.name ?? r.from.email}</span>{r.unread && <span className="pr-dot"><span className="sr">Unread</span></span>}
                  <time className="pr-time mono" dateTime={r.time}>{clock(r.time, today)}</time></span>
                <span className="pr-sub">{r.subject || '(no subject)'}</span>
                <span className="pr-snip">{m?.reason ?? r.snippet}</span>
              </span>
              </button>
              {m && <Bars level={m.level} />}
              <span className="pr-acts" onClick={(e) => e.stopPropagation()}>
                <button type="button" aria-label={`Done: ${r.subject}`} onClick={() => void done(r)}>Done</button>
                <button type="button" aria-label={`Snooze: ${r.subject}`} onClick={() => void snooze(r)}>Snooze</button>
                <button type="button" aria-label={`${important.has(r.id) ? 'Not important' : 'Important'}: ${r.subject}`} aria-pressed={important.has(r.id)} onClick={() => void mark(r)}>Important</button>
              </span>
            </div>; })}
        </section>)}
      </div>
      {open && <div className="pg-scrim" onClick={() => setOpen(null)}>
        <aside className="pg-drawer" data-drawer={wide ? 'side' : 'sheet'} role="dialog" aria-modal="true" aria-label="Mail thread" onClick={(e) => e.stopPropagation()}>
          <MailReader threadId={open} onClose={() => { setOpen(null); void load(); }} onLeft={(text, back) => void act(text, async () => back, load)} />
        </aside>
      </div>}
      {toast}
    </section>
  );
}
