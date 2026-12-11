/**
 * The one list under the greeting (A3 "panel"): rows for mail, tasks and agent drafts, urgency as color,
 * importance as 1 to 3 bars, and only the rows that fit; the rest become "N more here · See everything".
 */
import { useLayoutEffect, useRef, useState } from 'react';
import type { HomeRow } from '@btd/shared/goals';
import { useHome, type ListKey } from './context';
import { avatarColor, dueLabel, IMPORTANCE, initials, reviewGroups, sortRows, timeLabel, tone, type Tone } from './model';
import { isKeyInput } from './quiet';
import { MailReader } from './mail';

export const Spark = () => <svg className="spark" viewBox="0 0 16 16" aria-hidden><path d="M8 1l1.6 4.4L14 7l-4.4 1.6L8 13l-1.6-4.4L2 7l4.4-1.6z" fill="currentColor" /></svg>;
const Arrow = () => <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden><path d="M6 4l4 4-4 4" fill="none" stroke="currentColor" strokeWidth="1.6" /></svg>;
export const Imp = ({ level, u }: { level: 1 | 2 | 3; u?: Tone }) =>
  <span className="imp bars" data-i={level} data-u={u} title={`${IMPORTANCE[level]} importance`}><i /><i /><i /></span>;
export const Av = ({ row, u }: { row: HomeRow; u?: Tone }) =>
  <span className="av" style={{ background: avatarColor(row) }} data-u={u} aria-hidden>{initials(row.avatar.name, row.avatar.email)}</span>;

const plusDay = (d: string, n: number) => { const t = new Date(d + 'T12:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };

function Row({ row, list, index, open, onOpen }: { row: HomeRow; list: ListKey; index: number; open: boolean; onOpen: () => void }) {
  const { api, feed, today, act, setReading } = useHome();
  const u = tone(row.urgency);
  const item = feed?.items.find((i) => i.id === row.id);
  const update = (patch: Record<string, unknown>, back: Record<string, unknown>) => async () => { await api().workItemWrite('update', { id: row.id, ...patch }); return () => api().workItemWrite('update', { id: row.id, ...back }); };
  const [done, setDone] = useState(false);
  const complete = () => {
    const state = feed?.states.find((s) => s.project_id === item?.project_id && s.group === 'completed');
    if (!item || !state) return;
    setDone(true);
    const delay = isKeyInput() || matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 240;
    setTimeout(() => void act('Done', update({ state_id: state.id }, { state_id: item.state_id })), delay);
  };
  const click = (e: React.MouseEvent) => {
    if ((e.target as HTMLElement).closest('button, a, input')) return;
    if (row.kind === 'mail') setReading(row.ref); else onOpen();
  };
  const label = `${row.title}. ${IMPORTANCE[row.level]} importance${u === 'now' ? ', due now' : u === 'soon' ? ', due soon' : ''}`;
  const why = row.reason && <div className="why"><Spark /><span>{row.reason}</span></div>;
  const task = row.kind === 'task';
  return (
    <div className={`row${open ? ' open' : ''}${done ? ' done' : ''}`} data-id={row.id} data-kind={row.kind} data-u={u} style={{ '--i': index } as React.CSSProperties}
      tabIndex={0} aria-label={label} onClick={click} onKeyDown={(e) => { if (e.key === 'Enter' && e.target === e.currentTarget) click(e as unknown as React.MouseEvent); }}>
      <Imp level={row.level} />
      {task ? <button type="button" className="ck ld" data-a="complete" aria-label={`Complete ${row.title}`} onClick={complete} /> : <span className="ld"><Av row={row} /></span>}
      {task ? <div><span className="nm">{row.title}</span> <span className="tag">{row.ref}</span></div>
        : <div><div className="t1">{row.kind === 'draft' ? row.title : row.avatar.name ?? row.avatar.email}</div><div className={row.kind === 'draft' ? 't3' : 't2'}>{row.kind === 'draft' ? `to ${row.avatar.name ?? row.avatar.email ?? 'nobody yet'} · draft` : row.title}</div></div>}
      <span className="due">{task ? dueLabel(row.due, today) : row.due ? `by ${dueLabel(row.due, today)}` : timeLabel(row.time, today)}</span>
      {why}
      {row.kind !== 'mail' && <div className="more"><div>
        {task && <p className="dim">{item ? feed?.projects.find((p) => p.id === item.project_id)?.name : row.ref}{row.due ? ` · due ${dueLabel(row.due, today)}` : ' · no due date'}</p>}
        <div className="acts" style={row.kind === 'draft' ? { paddingTop: 10 } : undefined}>
          {row.kind === 'draft' ? <a className="btn pri" href={'#mail/draft/' + encodeURIComponent(row.ref)}>Open in Mail</a>
            : row.due ? <>
              <button type="button" className="btn pri" data-a="tomorrow" onClick={() => void act('Moved to tomorrow', update({ target_date: plusDay(today, 1) }, { target_date: row.due }))}>Tomorrow</button>
              <button type="button" className="btn" data-a="lower" onClick={() => void act('Not important for now', async () => { await api().setImportance('task', row.id, false, 'You lowered it on the home.'); return () => api().setImportance('task', row.id, null); })}>Not important</button>
            </> : <>
              <label className="sr" htmlFor={`d-${row.id}`}>Due date</label>
              <input type="date" className="datein" id={`d-${row.id}`} data-a="date" onChange={(e) => { const v = e.target.value; if (v) void act(`Due ${dueLabel(v, today)}. Moved to To do`, update({ target_date: v }, { target_date: null })); }} />
              <button type="button" className="btn" data-a="lower" onClick={() => void act('Moved out of To review', async () => { await api().setImportance('task', row.id, false, 'You lowered it on the home.'); return () => api().setImportance('task', row.id, null); })}>Not important</button>
            </>}
        </div></div></div>}
    </div>
  );
}

const Clear = ({ text }: { text: string }) => <div className="clear"><svg width="18" height="18" viewBox="0 0 18 18" aria-hidden><circle cx="9" cy="9" r="8" fill="none" stroke="var(--g400)" /><path d="M5.5 9.3l2.4 2.4 4.6-5.2" fill="none" stroke="var(--g1000)" strokeWidth="1.6" strokeLinecap="round" /></svg>{text}</div>;

export function Panel({ list, dir }: { list: ListKey; dir: number }) {
  const { home, reading, setReading, act } = useHome();
  const pl = useRef<HTMLDivElement>(null);
  const [openRow, setOpenRow] = useState<string | null>(null);
  const [hid, setHid] = useState(0);
  const all = list === 'toRead' ? ['All mail', '#mail'] : ['All tasks', '#tasks'];
  // Show only the rows that fit; the page never scrolls.
  useLayoutEffect(() => {
    const fit = () => {
      const box = pl.current; if (!box) return;
      const kids = [...box.children] as HTMLElement[]; kids.forEach((k) => { k.hidden = false; });
      let n = 0;
      for (const k of kids) if (k.offsetTop + k.offsetHeight > box.clientHeight + 1) { k.hidden = true; if (k.classList.contains('row')) n++; }
      kids.forEach((k, j) => { if (k.classList.contains('grp')) { const nx = kids[j + 1]; if (!nx || nx.hidden || nx.classList.contains('grp')) k.hidden = true; } });
      setHid(n);
    };
    fit();
    const late = setTimeout(fit, 420);
    addEventListener('resize', fit);
    return () => { clearTimeout(late); removeEventListener('resize', fit); };
  });
  if (!home) return null;
  if (reading) return <div className="pv reading" data-panel={list}><MailReader threadId={reading} onClose={() => setReading(null)} onLeft={(text, back) => void act(text, async () => back)} /></div>;
  const toggle = (id: string) => setOpenRow((o) => (o === id ? null : id));
  let i = 0;
  const rows = (r: HomeRow[]) => r.map((row) => <Row key={row.id} row={row} list={list} index={i++} open={openRow === row.id} onOpen={() => toggle(row.id)} />);
  const body = list === 'toReview'
    ? reviewGroups(home).flatMap((g) => [<div key={g.label} className="grp" style={{ '--i': i } as React.CSSProperties}><span>{g.label}</span><span className="cnt">{g.rows.length}</span></div>, ...rows(g.rows)])
    : rows(sortRows(list === 'toRead' ? home.toRead : home.toDo));
  const head = list === 'toRead' ? <span><Spark />{home.counts.toRead} matter, picked by your agents and rules</span>
    : list === 'toDo' ? <span><Spark />Important, with a date. Most urgent first.</span> : <span>No date yet, drafts from your agents, waiting on a reply</span>;
  return (
    <div className="pv" data-panel={list} style={{ '--dx': `${dir * 24}px` } as React.CSSProperties}>
      <div className="ph">{head}<a href={all[1]}>{all[0]} <Arrow /></a></div>
      <div className="pl list" ref={pl}>{body.length ? body : <Clear text={list === 'toRead' ? 'No important mail.' : list === 'toDo' ? 'Nothing due.' : 'Nothing to review.'} />}</div>
      <div className="pmore">{hid > 0 && <>{hid} more here · <a href={all[1]}>See everything in {all[0]}</a></>}</div>
    </div>
  );
}
