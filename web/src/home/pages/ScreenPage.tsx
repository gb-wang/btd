/**
 * #screen in the new shell (card 37): today's total, an hourly chart, time per app and the last 7 days,
 * all from the existing screen time API (GET /api/v1/screen-time/day and /overview).
 */
import { useContext, useEffect, useRef, useState } from 'react';
import { Timer } from '../../ui/timer/Timer';
import { TimerContext } from '../../ui/timer/context';
import { ReportDialog } from '../../ui/report/ReportDialog';
import { useHome } from '../context';
import { useView } from '../prefs';
import { projectKey } from '@btd/shared/projects';
import { CATEGORY_COLORS } from '../../ui/screen/colors';
import { activityTree, mergeDays, periodRange, type ScreenDay, type ScreenOverviewDay } from '../../ui/screen/model';
import { addDays } from '../../ui/items/capture';
import { localDay } from '../../ui/items/model';
import { pageData } from './data';
import { duration, hourTotals } from './model';
import { usePageEnter } from './parts';

export function ScreenPage() {
  const { store, items } = pageData();
  const api = store.api;
  const { feed } = useHome();
  const timer = useContext(TimerContext);
  const [report, setReport] = useState(false);
  const today = localDay();
  const savedPeriod = useView('screen.period','day'), color = useView('screen.color','category');
  const activity = useView('screen.activities','unified');
  const period = savedPeriod === 'week' || savedPeriod === 'month' ? savedPeriod : 'day';
  const {from,to} = periodRange(period,today,1);
  const [periodDays,setPeriodDays] = useState<ScreenOverviewDay[]>([]);
  const [projects,setProjects] = useState<{label:string; seconds:number; color:string}[]>([]);
  useEffect(() => {
    let active = true;
    const fail = (e: Error) => { if (active) setError(e.message); };
    if (period !== 'day') api.screenOverview(from,to).then(r => { if (active) setPeriodDays(r.days); },fail);
    if (color === 'project') Promise.all([api.projectTotals(from,to,Intl.DateTimeFormat().resolvedOptions().timeZone), api.projects()])
      .then(([totals,state]) => { if (active) setProjects(totals.projects.map(p => {
        const project = state.projects.find(x => projectKey(x.tag) === projectKey(p.project));
        return {label:project?.name ?? p.project,seconds:p.seconds,color:project?.color ?? 'var(--g600)'};
      })); },fail);
    return () => { active = false; };
  },[api,from,to,period,color]);
  const nowHour = new Date().getHours();
  const [day, setDay] = useState<ScreenDay | null>(null);
  const [week, setWeek] = useState<ScreenOverviewDay[]>([]);
  const [error, setError] = useState<string | null>(null);
  const rootRef = useRef<HTMLElement>(null);
  useEffect(() => {
    api.screenDay(today).then(setDay, (e) => setError(e instanceof Error ? e.message : String(e)));
    api.screenOverview(addDays(today, -6), today).then((o) => setWeek(o.days), () => {});
  }, [api, today]);
  usePageEnter(rootRef, String(day !== null));
  const s = period === 'day' ? day?.summary : mergeDays(periodDays);
  const hours = s ? hourTotals(s.hourly) : Array<number>(24).fill(0);
  const top = Math.max(1, ...hours);
  const days = Array.from({ length: 7 }, (_, i) => addDays(today, i - 6)).map((d) => ({ d, t: week.find((w) => w.date === d)?.summary.total ?? 0 }));
  const most = Math.max(1, ...days.map((x) => x.t));

  return (
    <section className="pg" data-page="screen" data-slot="screen" aria-label="Screen time" ref={rootRef}>
      <header className="pg-head"><h1>Screen time</h1>{day && <span className="pg-big mono" data-total="">{duration(s?.total ?? 0)}</span>}</header>
      <div className="screen-tools">
        <button type="button" onClick={() => setReport(true)}>Day report</button>
        {timer && <Timer timer={timer} feed={feed} items={items} />}
      </div>
      {report && <ReportDialog store={store} date={today} onClose={() => setReport(false)} />}
      {error && <p role="alert" className="pg-note">Screen time is not available: {error}</p>}
      {!day && !error && <p className="pg-note">Loading screen time…</p>}
      {day && <div className="pg-list">
        {period !== 'day' && <h2 className="pg-day">This {period}</h2>}
        <h2 className="pg-day">By hour</h2>
        <div className="ps-card">
          <div className="ps-hours" role="img" aria-label="Active time by hour">
            {hours.map((v, h) => <i key={h} data-hour={h} data-now={h === nowHour || undefined} title={`${String(h).padStart(2, '0')}:00 ${duration(v)}`} style={{ height: `${Math.round((v / top) * 100)}%` }} />)}
          </div>
          <div className="ps-axis mono faint" aria-hidden><span>0</span><span>6</span><span>12</span><span>18</span><span>24</span></div>
        </div>
        {color === 'project' && <><h2 className="pg-day">Projects</h2>{projects.length ? projects.map(p => <p key={p.label}><i style={{color:p.color}}>●</i> {p.label} · {duration(p.seconds)}</p>) : <p>No project time in this period.</p>}</>}
        <h2 className="pg-day">Apps</h2>
        <div className="ps-card">
          {!s?.apps.length && <p className="pg-note">Nothing recorded {period === 'day' ? 'today' : 'in this period'}.</p>}
          {s?.apps.map((a) => <div key={a.key} className="pr ps-app" data-app={a.key}>
            <span className="pr-main"><span className="pr-sub">{a.label}</span>
              <span className="ps-bar" aria-hidden><i style={{ background: color === 'category' ? CATEGORY_COLORS[a.category] : undefined, width: `${Math.round((a.seconds / Math.max(1, s.apps[0]!.seconds)) * 100)}%` }} /></span></span>
            <span className="pr-time mono">{duration(a.seconds)}</span>
          </div>)}
        </div>
        {day.blocks?.length > 0 && <section aria-label="Today's activities"><h2 className="pg-day">Today’s activities</h2>
          {activityTree(day.blocks, activity === 'chronological' || activity === 'category' ? activity : 'unified').map(row => <p key={row.id}>{row.label} · {duration(row.seconds)}</p>)}</section>}
        <h2 className="pg-day">Last 7 days</h2>
        <div className="ps-card">
          <div className="ps-week">{days.map(({ d, t }) => <span key={d} data-day={d}>
            <i data-now={d === today || undefined} style={{ height: `${Math.round((t / most) * 100)}%` }} /><span className="mono faint">{new Date(d + 'T12:00:00').toLocaleDateString([], { weekday: 'narrow' })}</span>
            <span className="sr">{d}: {duration(t)}</span></span>)}</div>
        </div>
      </div>}
    </section>
  );
}
