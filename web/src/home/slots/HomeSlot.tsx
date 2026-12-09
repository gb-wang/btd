/**
 * The #home slot (A3): "You have [avatars] N to read, [check] N to do and [avatars] N to review". A count opens
 * its list under the greeting while the anchor slides up (FLIP); another count swaps it sideways; the same
 * count or Esc closes it. One screen, nothing scrolls.
 */
import { useEffect, useLayoutEffect, useRef } from 'react';
import { useHome, LISTS, type ListKey } from '../context';
import { greeting, initials, reviewGroups, sortRows, tone } from '../model';
import { isKeyInput } from '../quiet';
import { Av, Panel } from '../Rows';
import { Bar } from '../Bar';
import { Strip } from '../Sides';

const LABEL: Record<ListKey, string> = { toRead: 'to read', toDo: 'to do', toReview: 'to review' };
const Check = ({ u }: { u: string }) => <span className="av av-k" data-glyph="check" data-u={u} aria-hidden><svg width="12" height="12" viewBox="0 0 16 16"><path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg></span>;
// Card 52: items with no sender get a quiet glyph, never a dash or an empty circle: a task ring, or a pencil for a draft.
const Undated = () => <span className="av av-u" data-glyph="task" aria-hidden><svg width="12" height="12" viewBox="0 0 16 16"><circle cx="8" cy="8" r="5" fill="none" stroke="currentColor" strokeWidth="1.6" /></svg></span>;
const Draft = () => <span className="av av-u" data-glyph="draft" aria-hidden><svg width="12" height="12" viewBox="0 0 16 16"><path d="M10.5 3.5l2 2-7 7H3.5v-2z" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" /></svg></span>;

/** A number that flips when it changes, not when it first shows. */
function Count({ k, n }: { k: ListKey; n: number }) {
  const last = useRef(n), el = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    if (last.current === n || !el.current) return;
    last.current = n; el.current.classList.remove('flip'); void el.current.offsetWidth; el.current.classList.add('flip');
  }, [n]);
  return <span ref={el} className="mono cnum" data-count={k}>{n}</span>;
}

export function HomeSlot() {
  const { home, panel, setPanel, next, reading } = useHome();
  const anchor = useRef<HTMLDivElement>(null), top = useRef<number | null>(null), was = useRef(panel), dir = useRef(0);
  if (was.current !== panel) { dir.current = was.current && panel ? Math.sign(LISTS.indexOf(panel) - LISTS.indexOf(was.current)) : 0; was.current = panel; }
  // FLIP: the anchor slides between the middle and the top instead of jumping (instant on keyboard or reduced motion).
  useLayoutEffect(() => {
    const el = anchor.current; if (!el) return;
    const now = el.getBoundingClientRect().top, before = top.current; top.current = now;
    if (before !== null && before !== now && !isKeyInput(el) && !matchMedia('(prefers-reduced-motion: reduce)').matches) el.animate([{ transform: `translateY(${before - now}px)` }, { transform: 'none' }], { duration: 420, easing: 'cubic-bezier(.22,1,.36,1)' });
  }, [!!panel]);
  // Card 52: the margins line up with the greeting. Its offset in the stage (layout only, no transforms) goes to --hello-y.
  useEffect(() => {
    const el = anchor.current, stage = el?.closest<HTMLElement>('.home-stage'); if (!el || !stage) return;
    const place = () => { let y = 0; for (let n: HTMLElement | null = el.querySelector('.hello'); n && n !== stage; n = n.offsetParent as HTMLElement | null) y += n.offsetTop; stage.style.setProperty('--hello-y', `${y}px`); };
    place(); const ro = new ResizeObserver(place); ro.observe(stage); ro.observe(el);
    return () => ro.disconnect();
  }, [!!home, !!panel]);
  if (!home) return <section className="slot" data-slot="home" aria-busy="true" />;
  const stack = (k: ListKey) => {
    if (k === 'toRead') return sortRows(home.toRead).slice(0, 3).map((r) => <Av key={r.id} row={r} u={tone(r.urgency)} />);
    if (k === 'toDo') return <Check u={sortRows(home.toDo)[0] ? tone(sortRows(home.toDo)[0]!.urgency) : 'later'} />;
    const others = reviewGroups(home).filter((g) => g.label !== 'No due date').flatMap((g) => g.rows).slice(0, 2);
    return <>{others.map((r) => initials(r.avatar.name, r.avatar.email) ? <Av key={r.id} row={r} u={tone(r.urgency)} /> : <Draft key={r.id} />)}{home.toReview.undatedTasks.length > 0 && <Undated />}</>;
  };
  const chip = (k: ListKey, i: number) => (
    <a className="chip w" href={`#${k}`} style={{ '--i': i } as React.CSSProperties} data-chip={k} aria-expanded={panel === k} aria-controls="panel"
      onClick={(e) => { e.preventDefault(); setPanel(k); }}>
      <span className="stack">{stack(k)}</span><u><Count k={k} n={home.counts[k]} /> {LABEL[k]}</u>
    </a>
  );
  const w = (s: string, i0: number) => s.split(' ').map((x, k) => <span key={k} className="w" style={{ '--i': i0 + k } as React.CSSProperties}>{x} </span>);
  return (
    <section className="slot home-main" data-slot="home" data-panel={panel ?? undefined} data-reading={reading ? '' : undefined}>
      <div className="anchor" ref={anchor}>
        <h1 className="hello">
          {w(`${greeting(new Date().getHours())}.`, 0)}<br />
          {w('You have', 3)}{chip('toRead', 5)}<span className="w" style={{ '--i': 6 } as React.CSSProperties}>, </span>{chip('toDo', 7)}{' '}{w('and', 9)}{chip('toReview', 10)}<span className="w" style={{ '--i': 11 } as React.CSSProperties}>.</span>
        </h1>
        {next && <p className="next w" style={{ '--i': 14 } as React.CSSProperties}>Next: <b>{next}</b></p>}
        <Bar />
        <nav className="quick w" style={{ '--i': 18 } as React.CSSProperties} aria-label="All data"><a href="#mail">All mail</a><a href="#calendar">Calendar</a><a href="#tasks">All tasks</a></nav>
        <Strip />
      </div>
      <section className="panel" id="panel" aria-live="polite">{panel && <Panel key={panel} list={panel} dir={dir.current} />}</section>
    </section>
  );
}
