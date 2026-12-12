/**
 * The thoughts bar (A3 round 5): write, and Note, To do and Email appear right here. btd's grammar (capture.ts)
 * is read as you type: the words it understood get a soft mark, the to do shows as it will look, chips can be
 * removed, and Tab completes dates, projects and priorities. Email only ever saves a Gmail draft.
 */
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { capturedItem, type CaptureToken } from '../ui/items/capture';
import { guess, type GuessKind } from './guess';
import { useHome } from './context';
import { dateText, dueLabel, markSegments, suggestFor, tone } from './model';
import { useWide } from './pages/parts';
import { Imp, Spark } from './Rows';

const KIND_LABEL: Record<GuessKind, string> = { note: 'Note', task: 'To do', email: 'Email' };
const TOKEN_LABEL: Partial<Record<CaptureToken['kind'], string>> = { due: 'Due', start: 'Starts', priority: 'Priority', project: 'Project', state: 'State', label: 'Label', repeat: 'Repeats', until: 'Until' };
const PRI_LEVEL = { urgent: 3, high: 2, medium: 1, low: 1, none: 1 } as const;
const ADDRESS = /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i;

export function Bar() {
  const { api, feed, notes, today, home, panel, setPanel, act, bar } = useHome();
  const [text, setText] = useState('');
  const [caret, setCaret] = useState(0);
  const [on, setOn] = useState(false);
  const [manual, setManual] = useState<GuessKind | null>(null);
  const [fields, setFields] = useState<{ to?: string; subject?: string }>({});
  const [sel, setSel] = useState(0);
  const [fromNote, setFromNote] = useState<string | null>(null);
  const wide = useWide();
  const marks = useRef<HTMLDivElement>(null);
  const ctx = useMemo(() => ({ projects: feed?.projects ?? [], states: feed?.states ?? [], labels: feed?.labels ?? [], defaultProject: feed?.projects[0]?.id ?? null, today }), [feed, today]);
  const g = useMemo(() => guess(text, ctx), [text, ctx]);
  // A grammar word still being typed (due: ne, #bt, !!) already means a to do, as in A3; guess.ts waits for a whole one.
  const typed = g.kind === 'email' ? [] : suggestFor(text.slice(0, caret), ctx.projects, today);
  const kind = manual ?? (typed.length ? 'task' : g.kind), P = g.capture, t = text.trim();
  const sugs = kind === 'task' ? typed : [];
  const typing = (k: CaptureToken) => !k.ok && caret === k.end;
  const to = fields.to ?? g.to ?? '', subject = fields.subject ?? g.subject ?? '';
  useLayoutEffect(() => { const el = bar.current; if (el) { el.style.height = 'auto'; el.style.height = Math.min(el.scrollHeight, 132) + 'px'; } }, [text, bar, wide, home?.tonightNotes]);

  const set = (v: string, at = v.length) => { setText(v); setCaret(at); setSel(0); if (!v.trim()) { setManual(null); setFields({}); } };
  const clear = () => { set(''); setFromNote(null); };
  const insert = (s: { ins: string; from: number }) => {
    const v = text.slice(0, s.from) + s.ins + ' ' + text.slice(caret).replace(/^\s+/, ''), at = s.from + s.ins.length + 1;
    set(v, at); requestAnimationFrame(() => bar.current?.setSelectionRange(at, at));
  };
  const open = () => { if (on) return; if (panel) setPanel(null); setOn(true); };
  const submit = () => {
    if (!t) return bar.current?.focus();
    const note = fromNote, made = text;
    clear();
    if (kind === 'note') return void act('Saved to btd. Goes to your agent tonight', async () => { const { note: n } = await api().noteCreate(made.trim()); return () => api().noteArchive(n.id); });
    if (kind === 'task') {
      const item = capturedItem(P.name ? P : { ...P, name: t }, { projectId: ctx.defaultProject }, ctx.states);
      if (!item) return;
      return void act(P.targetDate ? `Added to To do, due ${dueLabel(P.targetDate, today)}` : 'Added. No date, so it waits in To review', async () => {
        const id = note ? (await api().noteConvert(note, 'task', { ...item, project_id: item.project_id })).item!.id : (await api().workItemWrite('create', { id: crypto.randomUUID(), ...item })).item.id;
        return () => api().workItemWrite('archive', { id });
      });
    }
    const draft = { to: ADDRESS.test(to) ? [{ email: to }] : [], cc: [], bcc: [], subject, body: made.trim() };
    void act('Draft saved in Gmail. Nothing was sent', async () => {
      const d = note ? (await api().noteConvert(note, 'draft', draft)).draft! : await api().mailSaveDraft(draft);
      return () => api().mailDeleteDraft(d.id);
    });
  };
  const keyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (sugs.length && (e.key === 'Tab' || e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      e.preventDefault();
      if (e.key === 'Tab') insert(sugs[Math.min(sel, sugs.length - 1)]!); else setSel((s) => (s + (e.key === 'ArrowDown' ? 1 : -1) + sugs.length) % sugs.length);
      return;
    }
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit(); }
  };
  const barKeys = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && (e.target as HTMLElement).tagName === 'INPUT') { e.preventDefault(); submit(); }
    if (e.key === 'Escape') { e.stopPropagation(); clear(); setOn(false); (document.activeElement as HTMLElement | null)?.blur(); }
  };
  const due = P.targetDate, u = due ? tone(due < today ? 'late' : due === today ? 'today' : (+new Date(due) - +new Date(today)) / 864e5 <= 3 ? 'soon' : 'later') : 'later';
  const segs = kind === 'task' && t ? markSegments(text, P.tokens, caret) : [];
  const say = kind === 'note' ? 'Saved to btd. Goes to your agent tonight.' : kind === 'task' ? (due ? `Goes to To do, due ${dueLabel(due, today)}.` : 'No date: it waits in To review.') : 'Saved as a Gmail draft. Never sent for you.';
  const project = ctx.projects.find((p) => p.id === (P.projectId ?? ctx.defaultProject));

  return (
    <div className={`bar w${on ? ' on' : ''}`} id="bar" style={{ '--i': 16 } as React.CSSProperties} onKeyDown={barKeys}
      onBlur={() => setTimeout(() => { if (!document.getElementById('bar')?.contains(document.activeElement) && !bar.current?.value.trim()) setOn(false); }, 0)}>
      <div className="in">
        <label className="sr" htmlFor="bt">Write a thought, a task or an email</label>
        <div className="ta">
          <div className="marks" ref={marks} aria-hidden>{segs.map((s, i) => s.kind ? <mark key={i} data-k={s.kind} data-bad={s.ok ? undefined : ''} data-u={s.kind === 'due' && s.ok ? u : undefined}>{s.text}</mark> : s.text)}{segs.length ? ' ' : null}</div>
          <textarea id="bt" ref={bar} rows={1} value={text} placeholder={wide ? 'A thought, a link, a to do. It goes to btd.' : 'A thought, link or task.'} spellCheck={false} autoComplete="off"
            onFocus={open} onChange={(e) => { set(e.target.value, e.target.selectionStart); open(); }} onKeyDown={keyDown}
            onSelect={(e) => setCaret(e.currentTarget.selectionStart)} onScroll={(e) => { if (marks.current) marks.current.scrollTop = e.currentTarget.scrollTop; }} />
        </div>
        <span className="meta" data-empty={!home?.tonightNotes || undefined}><span className="lbl">Tonight</span><b data-notes-n key={home?.tonightNotes} className={home ? 'bump' : ''}>{home?.tonightNotes ?? 0}</b></span>
      </div>
      <div className="bx"><div><div className="inner" id="bx">
        {!t ? <div className="tonight">
          <div className="cap"><span>Tonight’s notes go to your agent at the end of the day</span><span>{notes.length}</span></div>
          {notes.slice(-4).reverse().map((n, i) => <div className="nr" key={n.id} style={{ '--i': i } as React.CSSProperties}>
            <span className="k">{new Date(n.createdAt).toTimeString().slice(0, 5)}</span><span className="t">{n.text}</span>
            <span>{!n.convertedTo && <button type="button" data-a="note-use" onClick={() => { setFromNote(n.id); set(n.text); setManual(null); bar.current?.focus(); }}>Turn into…</button>}{' '}
              <button type="button" data-a="note-del" onClick={() => void act('Note removed', async () => { await api().noteArchive(n.id); return () => api().noteArchive(n.id, false); })}>Remove</button></span>
          </div>)}
          {!notes.length && <div className="nr"><span /><span className="t dim">Nothing yet. Links, ideas and half thoughts all go here.</span></div>}
          <p className="gram">To make a to do, write it with <code>due: next wednesday</code> <code>!!!</code> <code>#btd</code> <code>p: high</code></p>
        </div> : <>
          <div className="kinds">
            {(['note', 'task', 'email'] as const).map((k) => <button key={k} type="button" className="kind" data-kind={k} aria-pressed={kind === k} onClick={() => { setManual(k); bar.current?.focus(); }}>{g.kind === k && <Spark />}{KIND_LABEL[k]}</button>)}
            <span className="sp" /><span className="hint">{manual ? '' : P.tokens.some((x) => x.ok) ? 'btd read it as a to do' : `btd guessed ${{ note: 'a note', task: 'a to do', email: 'an email' }[g.kind]}`}</span>
          </div>
          <div className={`kf${kind !== 'note' ? ' on' : ''}`}><div><div className="kbody">
            {kind === 'task' && <>
              <div className="pvw" data-u={u}><Imp level={P.priority ? PRI_LEVEL[P.priority] : 1} u={u} /><span className="ck" aria-hidden />
                <span className="nm">{P.name || <span className="dim">Title</span>}</span><span className="tag">{project?.name ?? 'Inbox'}</span><span className="due">{due ? dueLabel(due, today) : 'No date'}</span></div>
              <div className="toks">{P.tokens.filter((k) => !typing(k)).map((k) => <span className="tok" key={`${k.start}-${k.kind}`} data-k={k.kind} data-bad={k.ok ? undefined : ''}>
                <b>{TOKEN_LABEL[k.kind]}</b>{k.kind === 'due' && k.ok && P.targetDate ? dateText(P.targetDate, today) : k.display}{k.kind === 'priority' && k.ok && P.priority ? <Imp level={PRI_LEVEL[P.priority]} /> : null}
                <button type="button" data-a="tok-x" aria-label={`Remove ${k.kind}`} onClick={() => { set((text.slice(0, k.start) + text.slice(k.end)).replace(/\s{2,}/g, ' ')); bar.current?.focus(); }}>×</button></span>)}</div>
              <div className="sugs" role="listbox" aria-label="Suggestions">{sugs.length ? sugs.map((s, i) => <button type="button" key={s.label} className="sg" role="option" aria-selected={i === sel} onClick={() => insert(s)}>
                <span className="mono">{s.label}</span><span>{s.note}</span>{i === sel && <span className="kbd">tab</span>}</button>)
                : <span className="sghint">Type <code>due: fri</code> <code>!!!</code> <code>#btd</code> <code>p: high</code> <code>~doing</code></span>}</div>
            </>}
            {kind === 'email' && <div className="kfields">
              <label className="sr" htmlFor="fTo">To</label><input id="fTo" placeholder="To" value={to} style={{ width: 150 }} onChange={(e) => setFields((f) => ({ ...f, to: e.target.value }))} />
              <label className="sr" htmlFor="fS">Subject</label><input className="grow" id="fS" placeholder="Subject" value={subject} onChange={(e) => setFields((f) => ({ ...f, subject: e.target.value }))} />
            </div>}
          </div></div></div>
          <div className="go"><span>{say}</span><span className="sp" /><span className="kbd">↵</span><button type="button" className="btn pri" data-a="bar-go" onClick={submit}>{{ note: 'Save note', task: 'Add to do', email: 'Save draft' }[kind]}</button></div>
        </>}
      </div></div></div>
    </div>
  );
}
