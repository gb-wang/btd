/** The home's quiet margins (A3): pinned goals on the left, today's screen time on the right; chips on a phone. */
import { useEffect, useState } from 'react';
import type { ScreenDay } from '../ui/screen/model';
import { CATEGORY_COLORS } from '../ui/screen/colors';
import { useHome } from './context';
import { dueLabel } from './model';

const fmt = (m: number) => (m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`);

function useScreen() {
  const { api, today } = useHome();
  const [day, setDay] = useState<ScreenDay | null>(null);
  useEffect(() => { void api().screenDay(today).then(setDay, () => setDay(null)); }, [api, today]);
  return day?.summary ?? null;
}

export function GoalsSide() {
  const { home, today } = useHome();
  const goals = home?.pinnedGoals ?? [];
  return (
    <aside className="side l" aria-label="Pinned goals">
      <div className="lab"><span>Pinned goals</span><a href="#goals">Edit</a></div>
      {goals.map((g) => <a className="goal" key={g.id} href="#goals"><div className="gt">{g.title}</div>
        <div className="gb">{g.targetDate ? `by ${dueLabel(g.targetDate, today)} · ` : ''}<span className="mono">{g.progress}%</span></div>
        <div className="bar2"><i style={{ '--p': g.progress / 100 } as React.CSSProperties} /></div></a>)}
      {!goals.length && <p className="dim">Nothing pinned yet.</p>}
      <a className="addg" href="#goals">+ Pin a goal</a>
    </aside>
  );
}

export function ScreenSide() {
  const summary = useScreen();
  const hours = (summary?.hourly ?? []).map((h) => Object.values(h).reduce<number>((a, b) => a + (b ?? 0), 0));
  const max = Math.max(1, ...hours), now = new Date().getHours();
  return (
    <aside className="side r" aria-label="Screen time">
      <a className="lab" href="#screen"><span>Screen time</span><span>Today</span></a>
      <div className="st-total mono">{fmt(Math.round((summary?.total ?? 0) / 60))}</div>
      <div className="hours" aria-hidden>{Array.from({ length: 24 }, (_, i) => <i key={i} className={i === now ? 'now' : ''} style={{ '--i': i, '--h': Math.max((hours[i] ?? 0) / max, 0.04) } as React.CSSProperties} />)}</div>
      <div className="hl" aria-hidden><span>0</span><span>6</span><span>12</span><span>18</span><span>24</span></div>
      <div className="apps">{(summary?.apps ?? []).slice(0, 4).map((a) => <div key={a.key}><span><i style={{ background: CATEGORY_COLORS[a.category] ?? CATEGORY_COLORS.other }} />{a.label}</span><span className="mono dim">{fmt(Math.round(a.seconds / 60))}</span></div>)}</div>
    </aside>
  );
}

/** On a phone the margins become quiet rows under the bar: one line each, what it is and where it stands. */
export function Strip() {
  const { home, today } = useHome();
  return (
    <nav className="m-strip" aria-label="Goals and screen time">
      {(home?.pinnedGoals ?? []).map((g) => <a key={g.id} href="#goals"><b>{g.title}</b><span>{g.targetDate ? `by ${dueLabel(g.targetDate, today)} · ` : ''}{g.progress}%</span></a>)}
      <a href="#screen"><b>Screen time</b><span>{home?.screenToday ? `${fmt(home.screenToday.totalMinutes)} today` : 'Today'}</span></a>
    </nav>
  );
}
