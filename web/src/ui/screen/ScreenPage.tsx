/**
 * Screen time: what the Mac recorded, by day, week or month (docs/PRODUCT.md). Figures,
 * the category bar, the day's timeline, an hour-by-hour or day-by-day chart, the busiest
 * apps, windows and sites, and time by project, coloured by category or by project.
 * The browser only reads; the Mac records.
 */
import { PageHeader } from '../PageHeader';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ChevronLeftOutline, ChevronRightOutline, RefreshOutline } from '@makeplane/propel/icons';
import { formatScreenDuration, type ScreenTimeTotal } from '@btd/shared/screen-time';
import { projectKey, type DayAttribution, type Project } from '@btd/shared/projects';
import type { BtdClient, ProjectRangeTotals } from '../../api';
import { CATEGORY_COLORS } from './colors';
import { localDay } from '../items/model';
import { scoreTone } from '../calendar/model';
import { Button, EmptyState, IconButton, Metric, SegmentedControl } from '../primitives';
import { Banner, PieGauge } from '../geist';
import { useShortcut } from '../shortcuts';
import { Activities, type RuleTarget } from './Activities';
import { menu, usePageMenu } from '../menu/ContextMenu';
import { groups } from '../menu/model';
import { showError } from '../banners';
import {
  categoryParts, daysOf, mergeDays, periodRange, shift,
  type Period, type ScreenDay, type ScreenOverviewDay, type Summary,
} from './model';

const ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;
const LOCALE = typeof navigator === 'undefined' ? 'en-US' : navigator.language;
const FIRST_DAY = (() => {
  try { const info = new Intl.Locale(LOCALE) as unknown as { weekInfo?: { firstDay: number }; getWeekInfo?: () => { firstDay: number } }; const first = (info.getWeekInfo?.() ?? info.weekInfo)?.firstDay; return first ? first % 7 : 0; }
  catch { return 0; }
})();
const UNASSIGNED = 'var(--geist-gray-500)';
const fmt = (day: string, options: Intl.DateTimeFormatOptions) => new Date(day + 'T12:00:00').toLocaleDateString(LOCALE, options);
const clock = (seconds: number) => new Date(seconds * 1000).toLocaleTimeString(LOCALE, { hour: 'numeric', minute: '2-digit' });
const icons = new Map<string, Promise<string | null>>();

type ColorBy = 'category' | 'project';
type Loaded = { day: ScreenDay | null; days: ScreenOverviewDay[]; attribution: DayAttribution | null; totals: ProjectRangeTotals | null; projects: Project[]; scores: Map<string, number> };

export function ScreenPage({ api, onReport }: { api: () => BtdClient; onReport: (date: string) => void }) {
  const [period, setPeriod] = useState<Period>(() => (localStorage.getItem('btd.screen.period') as Period) || 'day');
  const [colorBy, setColorBy] = useState<ColorBy>(() => (localStorage.getItem('btd.screen.color') as ColorBy) || 'category');
  const [anchor, setAnchor] = useState(localDay());
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);
  const { from, to } = periodRange(period, anchor, FIRST_DAY);
  const today = localDay();

  useEffect(() => { localStorage.setItem('btd.screen.period', period); localStorage.setItem('btd.screen.color', colorBy); }, [period, colorBy]);
  useEffect(() => {
    let live = true;
    setError(null);
    setLoaded(null);
    (async () => {
      const client = api();
      // Project time is optional: a token without its scopes still sees screen time.
      const optional = <T,>(promise: Promise<T>) => promise.catch(() => null);
      const [day, overview, attribution, totals, projects, calendar] = await Promise.all([
        period === 'day' ? client.screenDay(from) : Promise.resolve(null),
        period === 'day' ? Promise.resolve({ days: [] }) : client.screenOverview(from, to),
        period === 'day' ? optional(client.projectDayPieces(from, ZONE)) : Promise.resolve(null),
        period === 'day' ? Promise.resolve(null) : optional(client.projectTotals(from, to, ZONE)),
        optional(client.projects()),
        optional(client.calendarDays(from, to, ZONE)),
      ]);
      if (!live) return;
      const scores = new Map((calendar?.days ?? []).filter((d) => d.score != null).map((d) => [d.date, d.score!]));
      setLoaded({ day, days: overview.days, attribution, totals, projects: projects?.projects ?? [], scores });
    })().catch((e) => { if (live) setError(e instanceof Error ? e.message : String(e)); });
    return () => { live = false; };
  }, [api, period, from, to, nonce]);

  const summary: Summary | null = loaded ? (period === 'day' ? loaded.day?.summary ?? null : mergeDays(loaded.days)) : null;
  const projectColor = useMemo(() => {
    const colors = new Map((loaded?.projects ?? []).map((p) => [projectKey(p.tag), p.color]));
    return (tag: string | null) => tag ? colors.get(projectKey(tag)) ?? UNASSIGNED : UNASSIGNED;
  }, [loaded?.projects]);
  const projectName = (tag: string) => loaded?.projects.find((p) => projectKey(p.tag) === projectKey(tag))?.name ?? '#' + tag;
  const title = period === 'day' ? fmt(from, { weekday: 'long', month: 'long', day: 'numeric' })
    : period === 'week' ? `${fmt(from, { month: 'short', day: 'numeric' })} – ${fmt(to, { month: 'short', day: 'numeric', year: 'numeric' })}`
    : fmt(from, { month: 'long', year: 'numeric' });
  const projectTotals = period === 'day' ? loaded?.attribution?.projects ?? [] : loaded?.totals?.projects ?? [];
  const unassigned = (period === 'day' ? loaded?.attribution?.unassigned : loaded?.totals?.unassigned)?.reduce((n, u) => n + u.seconds, 0) ?? 0;
  const score = period === 'day' ? loaded?.scores.get(from) : undefined;
  const Icon = useCallback(({ bundleId }: { bundleId: string }) => <AppIcon api={api} bundleId={bundleId} />, [api]);
  useShortcut('today', () => setAnchor(localDay()));
  useShortcut('previous', () => setAnchor((a) => shift(period, a, -1)));
  useShortcut('next', () => setAnchor((a) => { const next = shift(period, a, 1); return next > localDay() ? a : next; }));
  useShortcut('viewDay', () => setPeriod('day'));
  useShortcut('viewWeek', () => setPeriod('week'));
  useShortcut('viewMonth', () => setPeriod('month'));
  const cap = (s: string) => s[0]!.toUpperCase() + s.slice(1);
  // The page's blank space: today, paging, the period, the colouring and the report.
  usePageMenu(() => groups(
    [{ label: 'Go to Today', keys: 'T', disabled: from <= today && to >= today, run: () => setAnchor(today) }],
    [{ label: `Previous ${cap(period)}`, keys: '←', run: () => setAnchor(shift(period, anchor, -1)) },
      { label: `Next ${cap(period)}`, keys: '→', disabled: to >= today, run: () => setAnchor(shift(period, anchor, 1)) }],
    [{ kind: 'submenu', label: 'Period', detail: cap(period), items: (['day', 'week', 'month'] as const).map((p) => ({ label: cap(p), keys: p[0]!.toUpperCase(), selected: period === p, run: () => setPeriod(p) })) },
      { kind: 'submenu', label: 'Colour By', detail: cap(colorBy), items: (['category', 'project'] as const).map((c) => ({ label: cap(c), selected: colorBy === c, run: () => setColorBy(c) })) }],
    [period === 'day' && { label: 'Day Report', run: () => onReport(from) }, { label: 'Refresh', run: () => setNonce((n) => n + 1) }],
  ));
  // "Count toward project" from an app, site, file or title: a rule from this day on.
  const openProjects = (loaded?.projects ?? []).filter((p) => !p.archivedOn);
  const addRule = async (target: RuleTarget, tag: string) => {
    try { await api().projectsWrite('rules/create', { id: crypto.randomUUID(), kind: target.kind, pattern: target.pattern, project: tag, from }); setNonce((n) => n + 1); }
    catch (e) { showError(<>The rule was not saved: {e instanceof Error ? e.message : String(e)}</>, { label: 'Open Projects & Rules', run: () => { location.hash = '#settings'; } }); }
  };
  const ruleMenu = openProjects.length ? { projects: openProjects.map((p) => ({ tag: p.tag, name: p.name ?? '#' + p.tag, color: p.color })), add: addRule } : null;
  const openDay = (date: string) => menu(() => [{ label: 'Show This Day', run: () => { setPeriod('day'); setAnchor(date); } },
    { label: 'Day Report', run: () => onReport(date) }]);

  return (
    <div className="h-full overflow-y-auto">
      <PageHeader title="Screen time" context={title}>
        <SegmentedControl label="Period" value={period} onChange={setPeriod} options={[{ value: 'day', label: 'Day' }, { value: 'week', label: 'Week' }, { value: 'month', label: 'Month' }]} />
        <div className="flex">
          <IconButton label="Previous" onClick={() => setAnchor(shift(period, anchor, -1))}><ChevronLeftOutline /></IconButton>
          <IconButton label="Next" disabled={to >= today} onClick={() => setAnchor(shift(period, anchor, 1))}><ChevronRightOutline /></IconButton>
        </div>
        <Button onClick={() => setAnchor(today)}>Today</Button>
        <SegmentedControl label="Colour by" value={colorBy} onChange={setColorBy} options={[{ value: 'category', label: 'Category' }, { value: 'project', label: 'Project' }]} />
        {period === 'day' && <Button tone="primary" onClick={() => onReport(from)}>Day report</Button>}
        <IconButton label="Refresh" onClick={() => setNonce((n) => n + 1)}><RefreshOutline /></IconButton>
      </PageHeader>

      <div className="mx-auto max-w-5xl space-y-6 p-4 md:p-6">
        {error ? <Banner variant="error" label={<>Screen time did not load: {error}</>} action={{ label: 'Retry Screen Time', onClick: () => setNonce((n) => n + 1) }} />
          : !loaded ? <EmptyState title="Loading screen time…" loading />
          : !summary || summary.total < 1 ? <EmptyState title="No screen time recorded">The Mac recorded nothing {period === 'day' ? 'this day' : `this ${period}`}. Choose another period to explore your activity.</EmptyState>
          : (<>
            <Figures summary={summary} period={period} days={loaded.days.length} score={score} />
            <section aria-label={colorBy === 'category' ? 'By category' : 'By project'}>
              {colorBy === 'category'
                ? <Bar parts={categoryParts(summary.categories).map((c) => ({ key: c.id, label: c.label, seconds: c.seconds, color: CATEGORY_COLORS[c.id] ?? CATEGORY_COLORS.other! }))} />
                : <Bar parts={[...projectTotals.map((p) => ({ key: p.project, label: projectName(p.project), seconds: p.seconds, color: projectColor(p.project) })),
                    ...(unassigned > 0 ? [{ key: '', label: 'Unassigned', seconds: unassigned, color: UNASSIGNED }] : [])]} />}
            </section>
            {period === 'day'
              ? loaded.day?.dayStart != null && <Activities day={loaded.day} attribution={loaded.attribution} projectColor={projectColor} projectName={projectName} AppIcon={Icon} rules={ruleMenu} />
              : <>
                <DayChart from={from} to={to} days={loaded.days} totals={colorBy === 'project' ? loaded.totals : null} projectColor={projectColor} scores={loaded.scores} dayMenu={openDay} />
                <Lists summary={summary} api={api} />
              </>}
            {projectTotals.length > 0 && <ProjectTable totals={projectTotals} unassigned={unassigned} name={projectName} color={projectColor} />}
            {period === 'day' && (loaded.day?.insights.length ?? 0) > 0 && (
              <section aria-label="Insights" className="space-y-2">
                <h3 className="text-caption-sm-medium text-tertiary">Insights</h3>
                <ul className="grid gap-2 md:grid-cols-2">
                  {loaded.day!.insights.map((i) => (
                    <li key={i.id} className="rounded-lg border border-subtle bg-surface-1 p-3">
                      <p className="text-body-sm-medium text-primary">{i.title}</p>
                      <p className="mt-0.5 text-caption-sm-regular text-secondary">{i.detail}</p>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </>)}
      </div>
    </div>
  );
}

function Figure({ label, value, detail, tone }: { label: string; value: string; detail?: React.ReactNode; tone?: string }) {
  return <Metric label={label} value={value} detail={detail} tone={tone} />;
}

function Figures({ summary, period, days, score }: { summary: Summary; period: Period; days: number; score: number | undefined }) {
  const focusShare = summary.total ? Math.round((summary.focus.seconds / summary.total) * 100) : 0;
  return (
    <section aria-label="Summary" className="btd-metrics grid-cols-2 md:grid-cols-4">
      <Figure label="Screen time" value={formatScreenDuration(summary.total)}
        detail={period === 'day' ? (summary.first && summary.last ? `${clock(summary.first)} – ${clock(summary.last)}` : undefined) : `${formatScreenDuration(summary.total / Math.max(1, days))} a recorded day`} />
      <Figure label="Focus" value={formatScreenDuration(summary.focus.seconds)} detail={<span className="inline-flex items-center gap-1.5"><PieGauge value={focusShare} size={13} label={`${focusShare}% of screen time in focus`} />{focusShare}% · {summary.focus.sessions} session{summary.focus.sessions === 1 ? '' : 's'}, {summary.focus.deepSessions} deep</span>} />
      <Figure label={period === 'day' ? 'Longest focus' : 'Switches'} value={period === 'day' ? (summary.focus.longest ? formatScreenDuration(summary.focus.longest.seconds) : '—') : String(summary.switches)}
        detail={period === 'day' ? (summary.focus.longest ? `${clock(summary.focus.longest.start)}, ${summary.focus.longest.apps.slice(0, 2).join(', ')}` : undefined) : 'App changes'} />
      {score != null
        ? <Figure label="Day score" value={String(score)} tone={scoreTone(score)} detail={`${summary.switches} switches${summary.lateNight ? ` · ${formatScreenDuration(summary.lateNight)} late` : ''}`} />
        : <Figure label={period === 'day' ? 'Switches' : 'Late night'} value={period === 'day' ? String(summary.switches) : formatScreenDuration(summary.lateNight)} detail={period === 'day' ? 'App changes' : '23:00 to 05:00'} />}
    </section>
  );
}

type Part = { key: string; label: string; seconds: number; color: string };
function Bar({ parts }: { parts: Part[] }) {
  const total = parts.reduce((n, p) => n + p.seconds, 0) || 1;
  return (
    <div className="space-y-2">
      <div className="flex h-2.5 overflow-hidden rounded-full bg-layer-2" role="img" aria-label={parts.map((p) => `${p.label} ${formatScreenDuration(p.seconds)}`).join(', ')}>
        {parts.map((p) => <span key={p.key} title={`${p.label} · ${formatScreenDuration(p.seconds)}`} style={{ width: `${(p.seconds / total) * 100}%`, background: p.color }} />)}
      </div>
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-caption-sm-regular text-secondary">
        {parts.map((p) => <li key={p.key} className="flex items-center gap-1.5"><span className="size-2 rounded-full" style={{ background: p.color }} />{p.label}<span className="text-tertiary">{formatScreenDuration(p.seconds)}</span></li>)}
      </ul>
    </div>
  );
}

function Stack({ parts, max, label, caption, onContextMenu }: { parts: Part[]; max: number; label: string; caption: string; onContextMenu?: (e: React.MouseEvent) => void }) {
  const total = parts.reduce((n, p) => n + p.seconds, 0);
  return (
    <div className="flex min-w-0 flex-1 flex-col items-center gap-1" onContextMenu={onContextMenu} title={`${label} · ${formatScreenDuration(total)}`}>
      <div className="flex h-32 w-full flex-col-reverse overflow-hidden rounded-sm">
        {parts.map((p) => <span key={p.key} style={{ height: `${(p.seconds / max) * 100}%`, background: p.color }} />)}
      </div>
      <span className="text-caption-sm-regular text-tertiary">{caption}</span>
    </div>
  );
}

function DayChart({ from, to, days, totals, projectColor, scores, dayMenu }: { from: string; to: string; days: ScreenOverviewDay[]; totals: ProjectRangeTotals | null; projectColor: (tag: string | null) => string; scores: Map<string, number>;
  dayMenu: (date: string) => (e: React.MouseEvent) => void }) {
  const byDate = new Map(days.map((d) => [d.date, d.summary]));
  const projectDays = new Map((totals?.days ?? []).map((d) => [d.date, d]));
  const dates = daysOf(from, to);
  const stacks = dates.map((date) => {
    if (totals) {
      const d = projectDays.get(date);
      const unassigned = d?.unassigned.reduce((n, u) => n + u.seconds, 0) ?? 0;
      return [...(d?.projects ?? []).map((p) => ({ key: p.project, label: '#' + p.project, seconds: p.seconds, color: projectColor(p.project) })),
        ...(unassigned ? [{ key: '', label: 'Unassigned', seconds: unassigned, color: UNASSIGNED }] : [])];
    }
    return categoryParts(byDate.get(date)?.categories ?? {}).map((c) => ({ key: c.id, label: c.label, seconds: c.seconds, color: CATEGORY_COLORS[c.id] ?? CATEGORY_COLORS.other! }));
  });
  const max = Math.max(3600, ...stacks.map((s) => s.reduce((n, p) => n + p.seconds, 0)));
  return (
    <section aria-label="Day by day" className="btd-chart-panel space-y-3">
      <h3 className="text-caption-sm-medium text-tertiary">Day by day</h3>
      <div className="flex items-end gap-1">
        {dates.map((date, i) => (
          <Stack key={date} onContextMenu={dayMenu(date)} parts={stacks[i]!} max={max} label={fmt(date, { weekday: 'short', month: 'short', day: 'numeric' }) + (scores.has(date) ? ` · score ${scores.get(date)}` : '')}
            caption={dates.length <= 7 ? fmt(date, { weekday: 'short' }) : Number(date.slice(8)) % 5 === 1 ? String(Number(date.slice(8))) : ''} />
        ))}
      </div>
    </section>
  );
}

function AppIcon({ api, bundleId }: { api: () => BtdClient; bundleId: string }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    if (!icons.has(bundleId)) icons.set(bundleId, api().screenIcons([bundleId]).then((r) => r[bundleId] ? `data:image/png;base64,${r[bundleId]}` : null).catch(() => null));
    void icons.get(bundleId)!.then((value) => { if (live) setSrc(value); });
    return () => { live = false; };
  }, [bundleId, api]);
  return src ? <img src={src} alt="" className="size-4 shrink-0 rounded" /> : <span className="size-4 shrink-0 rounded bg-layer-2" />;
}

function Lists({ summary, api }: { summary: Summary; api: () => BtdClient }) {
  const [tab, setTab] = useState<'apps' | 'windows' | 'sites'>('apps');
  const rows: ScreenTimeTotal[] = (tab === 'apps' ? summary.apps : tab === 'windows' ? summary.windows ?? [] : summary.domains).slice(0, 15);
  const max = rows[0]?.seconds || 1;
  return (
    <section aria-label="Apps, windows and sites" className="btd-chart-panel space-y-4">
      <SegmentedControl label="List" value={tab} onChange={setTab} options={[{ value: 'apps', label: 'Apps' }, { value: 'windows', label: 'Windows' }, { value: 'sites', label: 'Sites' }]} />
      {rows.length === 0 ? <p className="text-body-sm-regular text-tertiary">{tab === 'sites' ? 'No websites recorded. Website recording is a Mac setting.' : 'Nothing recorded.'}</p> : (
        <ol className="space-y-1.5">
          {rows.map((row) => (
            <li key={row.key} className="flex items-center gap-3 py-1.5 text-body-sm-regular">
              {tab !== 'sites' && <AppIcon api={api} bundleId={row.bundleId} />}
              <span className="w-28 min-w-0 shrink-0 truncate text-primary sm:w-48 md:w-72" title={row.label}>{row.label}</span>
              <span className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-layer-2">
                <span className="block h-full rounded-full" style={{ width: `${(row.seconds / max) * 100}%`, background: CATEGORY_COLORS[row.category] ?? CATEGORY_COLORS.other }} />
              </span>
              <span className="w-16 shrink-0 text-right text-caption-sm-regular text-secondary">{formatScreenDuration(row.seconds)}</span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function ProjectTable({ totals, unassigned, name, color }: { totals: DayAttribution['projects']; unassigned: number; name: (tag: string) => string; color: (tag: string | null) => string }) {
  return (
    <section aria-labelledby="by-project" className="btd-chart-panel">
      <h3 id="by-project">By project</h3>
      <div className="btd-table-wrap"><table className="btd-table">
        <thead><tr><th scope="col">Project</th><th scope="col" className="btd-num">Timer</th><th scope="col" className="btd-num">Rules</th><th scope="col" className="btd-num">By hand</th><th scope="col" className="btd-num">Time</th></tr></thead>
        <tbody>
          {totals.map((p) => (
            <tr key={p.project}>
              <th scope="row"><span className="inline-flex items-center gap-1.5 text-primary"><span aria-hidden className="size-2 rounded-full" style={{ background: color(p.project) }} />{name(p.project)}</span></th>
              <td className="btd-num text-secondary">{formatScreenDuration(p.timer)}</td><td className="btd-num text-secondary">{formatScreenDuration(p.rule)}</td><td className="btd-num text-secondary">{formatScreenDuration(p.manual)}</td>
              <td className="btd-num text-primary">{formatScreenDuration(p.seconds)}</td>
            </tr>
          ))}
          {unassigned > 0 && <tr><th scope="row" className="text-secondary">Unassigned</th><td className="btd-num" /><td className="btd-num" /><td className="btd-num" /><td className="btd-num text-secondary">{formatScreenDuration(unassigned)}</td></tr>}
        </tbody>
      </table></div>
    </section>
  );
}
