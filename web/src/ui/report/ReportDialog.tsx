/**
 * The day report: score, the day's shape as a landscape, period by period, notes and
 * badges. The server computes every number; AI prose, when written, only changes words.
 * Opens on a day and steps to the days around it.
 */
import { useEffect, useRef, useState } from 'react';
import { REPORT_AUTHOR, type ScreenDayReport } from '@btd/shared/screen-report';
import { formatScreenDuration } from '@btd/shared/screen-time';
import type { DayReportResponse } from '../../api';
import type { Store } from '../../store';
import { CATEGORY_COLORS } from '../screen/colors';
import { addDays } from '../calendar/model';
import { ChevronLeftOutline, ChevronRightOutline, CloseOutline } from '@makeplane/propel/icons';
import { Button, EmptyState, IconButton, Metric } from '../primitives';

const scoreColor = (score: number) => score >= 70 ? '#45a557' : score >= 45 ? '#ffb224' : '#e5484d';
const zoned = (t: number, timeZone: string | null) => new Date(new Date(t * 1000).toLocaleString('en-US', timeZone ? { timeZone } : {}));
const clock = (t: number, timeZone: string | null) => new Date(t * 1000).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', ...(timeZone ? { timeZone } : {}) });
const message = (e: unknown) => e instanceof Error ? e.message : String(e);

export function ReportDialog({ store, date, onClose }: { store: Store; date: string; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [day, setDay] = useState(date);
  const [response, setResponse] = useState<DayReportResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [writing, setWriting] = useState(false);
  useEffect(() => { dialog.current?.showModal(); }, []);
  useEffect(() => {
    let live = true;
    setResponse(null); setError(null);
    store.api.screenTimeReport(day).then((r) => { if (live) setResponse(r); }).catch((e) => { if (live) setError(message(e)); });
    return () => { live = false; };
  }, [store, day]);
  const report = response?.report;
  return (
    <dialog ref={dialog} aria-label="Day report" onClose={onClose} onClick={(e) => { if (e.target === dialog.current) dialog.current?.close(); }}
      className="btd-dialog m-auto max-h-[92dvh] w-[min(920px,96vw)] overflow-hidden rounded-xl border border-subtle bg-surface-1 p-0 text-primary">
      <div className="flex max-h-[92dvh] flex-col">
        <header className="flex flex-wrap items-center gap-2 border-b border-subtle px-4 py-4">
          <IconButton label="Previous day" onClick={() => setDay(addDays(day, -1))}><ChevronLeftOutline /></IconButton>
          <h2 className="text-body-sm-medium">Day report · {new Date(day + 'T12:00:00').toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}</h2>
          <IconButton label="Next day" onClick={() => setDay(addDays(day, 1))}><ChevronRightOutline /></IconButton>
          <span className="flex-1" />
          {response && response.status !== 'off' && report && report.total >= 60 && (
            <Button disabled={writing} busy={writing} onClick={async () => {
              setWriting(true); setError(null);
              try { setResponse(await store.api.rewriteScreenTimeReport(day)); } catch (e) { setError(message(e)); } finally { setWriting(false); }
            }}>{writing ? 'Writing…' : 'Rewrite'}</Button>
          )}
          <IconButton label="Close report" onClick={() => dialog.current?.close()}><CloseOutline /></IconButton>
        </header>
        <div className="space-y-8 overflow-y-auto p-5 md:p-8">
          {error && <p role="alert" className="text-body-sm-regular text-danger-primary">{error}</p>}
          {!response && !error && <EmptyState title="Loading the report…" loading />}
          {response && report && <Body response={response} report={report} />}
        </div>
      </div>
    </dialog>
  );
}

function Body({ response, report }: { response: DayReportResponse; report: ScreenDayReport }) {
  const delta = report.usualDelta;
  return (<>
    {(response.status === 'failed' || response.status === 'capped') && (
      <p className="rounded-md border border-danger-subtle bg-danger-subtle px-3 py-2 text-body-sm-regular text-danger-primary">{response.error ?? 'The AI report was not written'}. Showing the computed report.</p>
    )}
    <section className="flex flex-col items-center gap-5 md:flex-row">
      <ScoreRing score={report.score} />
      <div className="space-y-1.5">
        <span className="inline-block rounded-full border border-subtle px-2 py-0.5 text-caption-sm-medium text-secondary">{[report.persona.emoji, report.persona.title].filter(Boolean).join(' ')}</span>
        <h3 className="text-h4-semibold">{report.emoji} {report.headline}</h3>
        <p className="text-body-sm-regular text-secondary">{report.summary}</p>
      </div>
    </section>
    {report.total >= 60 && (<>
      <Sky report={report} />
      <div className="btd-metrics grid-cols-2 md:grid-cols-5">
        {[[formatScreenDuration(report.total), 'at the Mac'], [`${Math.round(report.focusShare * 100)}%`, 'focused'],
          [delta == null ? '—' : (delta >= 0 ? '+' : '−') + formatScreenDuration(Math.abs(delta)), delta == null ? 'no usual yet' : 'vs your usual'],
          [formatScreenDuration(report.longestFocus), 'longest focus'], [String(report.tasksDone), report.tasksDone === 1 ? 'work item done' : 'work items done']].map(([value, label]) => (
          <Metric key={label} label={label!} value={value} />
        ))}
      </div>
      <section className="space-y-2">
        <h3 className="text-caption-sm-medium text-tertiary">The day, period by period · {report.periods.length} {report.periods.length === 1 ? 'period' : 'periods'}, scored by focus</h3>
        {report.periods.map((p, i) => (
          <div key={i} className="flex items-start gap-3 rounded-lg border border-subtle p-3">
            <span className="text-h5-regular">{p.emoji}</span>
            <div className="min-w-0 flex-1">
              <p className="text-body-sm-medium">{p.title}{p.best && <span className="text-caption-sm-regular text-accent-primary"> · best of the day</span>}</p>
              <p className="text-caption-sm-regular text-tertiary">{clock(p.start, report.timeZone)}–{clock(p.end, report.timeZone)} · {formatScreenDuration(p.activeSeconds)} active</p>
              <p className="mt-1 text-body-sm-regular text-secondary">{p.summary}</p>
            </div>
            <div className="w-20 shrink-0 text-right"><p className="text-body-sm-medium">{p.score}</p>
              <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-layer-2"><div className="h-full" style={{ width: `${p.score}%`, background: scoreColor(p.score) }} /></div></div>
          </div>
        ))}
      </section>
      <div className="grid gap-4 md:grid-cols-2">
        {([['What went well', report.wentWell, 'border-l-success-primary'], ['For tomorrow', report.tomorrow, 'border-l-accent-primary']] as const).map(([title, list, tone]) => (
          <section key={title} className="space-y-2"><h3 className="text-caption-sm-medium text-tertiary">{title}</h3>
            {list.map((note) => <p key={note} className={`rounded-md border border-subtle border-l-2 ${tone} px-3 py-2 text-body-sm-regular text-secondary`}>{note}</p>)}</section>
        ))}
      </div>
    </>)}
    <section className="space-y-2">
      <h3 className="text-caption-sm-medium text-tertiary">Badges earned{report.locked.length || report.badges.length ? ` · ${report.badges.length} of ${report.badges.length + report.locked.length}` : ''}</h3>
      {report.badges.length ? (
        <div className="grid gap-2 md:grid-cols-3">
          {report.badges.map((b) => <div key={b.id} className="rounded-lg border border-subtle p-3"><p className="text-h5-regular">{b.emoji}</p><p className="text-body-sm-medium">{b.title}</p><p className="text-caption-sm-regular text-secondary">{b.detail}</p></div>)}
        </div>
      ) : <p className="text-body-sm-regular text-secondary">No badges on this day yet.</p>}
      {report.locked.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 text-caption-sm-regular"><span className="text-tertiary">Still to earn</span>
          {report.locked.map((b) => <span key={b.id} title={b.rule} className="rounded-full border border-subtle px-2 py-0.5 text-secondary opacity-70">{b.emoji} {b.title}</span>)}</div>
      )}
    </section>
    <footer className="border-t border-subtle pt-3 text-caption-sm-regular text-tertiary">{report.writtenBy
      ? `Written by ${report.writtenBy}${report.writtenAt ? ' · ' + new Date(report.writtenAt).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : ''}. Scores and badges are computed.`
      : REPORT_AUTHOR + (response.status === 'pending' ? ' The AI report is written after 4 am the next day.' : '')}</footer>
  </>);
}

function ScoreRing({ score }: { score: number }) {
  const length = (2 * Math.PI * 52 * score) / 100;
  return (
    <svg viewBox="0 0 120 120" className="size-32 shrink-0" role="img" aria-label={`Day score ${score} of 100`}>
      <circle cx="60" cy="60" r="52" fill="none" stroke="rgba(255,255,255,0.08)" strokeWidth="9" />
      <circle cx="60" cy="60" r="52" fill="none" stroke={scoreColor(score)} strokeWidth="9" strokeLinecap="round" strokeDasharray={`${length} 400`} transform="rotate(-90 60 60)" />
      <text x="60" y="64" textAnchor="middle" fill="currentColor" fontSize="34" fontWeight="600">{score}</text>
      <text x="60" y="86" textAnchor="middle" fill="currentColor" opacity="0.6" fontSize="11">of 100</text>
    </svg>
  );
}

/** The day as a landscape: sky from day to night, one hill per period, the sun at noon, a crown on the best period. */
function Sky({ report }: { report: ScreenDayReport }) {
  const width = 1000, height = 300, span = Math.max(1, report.axisEnd - report.axisStart);
  const x = (t: number) => ((t - report.axisStart) / span) * width;
  const hour = (t: number) => { const d = zoned(t, report.timeZone); return d.getHours() + d.getMinutes() / 60; };
  const skyColor = (h: number) => h >= 7 && h < 17 ? '#50708e' : h >= 17 && h < 18.5 ? '#6c5f78' : h >= 18.5 && h < 20 ? '#8a5b4f' : h >= 20 && h < 21.5 ? '#3b2d4f' : h >= 5 && h < 7 ? '#3d4f6b' : '#151a33';
  const stops: { offset: number; color: string }[] = [];
  for (let t = report.axisStart; t <= report.axisEnd; t += 1800) stops.push({ offset: (t - report.axisStart) / span, color: skyColor(hour(t)) });
  const levels = report.curve.map((_, i) => { const w = report.curve.slice(Math.max(0, i - 1), i + 2); return w.reduce((a, p) => a + p.level, 0) / w.length; });
  const peak = Math.max(0.2, ...levels);
  const y = (level: number) => height - 8 - (level / peak) * height * 0.55;
  const hills: { d: string; color: string }[] = [];
  const marks: { text: string; left: number; top: number; key: string }[] = [];
  report.periods.forEach((period, index) => {
    const points = report.curve.map((p, i) => ({ p, i })).filter(({ p }) => p.period === index);
    if (!points.length) return;
    let d = `M ${x(points[0]!.p.time)} ${height} L ${x(points[0]!.p.time)} ${height - 8}`;
    let prev = { x: x(points[0]!.p.time), y: height - 8 };
    const curveTo = (nx: number, ny: number) => { const mx = (prev.x + nx) / 2; d += ` C ${mx} ${prev.y} ${mx} ${ny} ${nx} ${ny}`; prev = { x: nx, y: ny }; };
    for (const { p, i } of points) curveTo(x(p.time + 450), y(levels[i]!));
    curveTo(x(points.at(-1)!.p.time + 900), height - 8);
    d += ` L ${prev.x} ${height} Z`;
    hills.push({ d, color: CATEGORY_COLORS[period.category] ?? CATEGORY_COLORS.other! });
    if (period.best) {
      // The middle of the hill's top, so a flat plateau keeps the crown centred.
      const highest = Math.max(...points.map(({ i }) => levels[i]!));
      const plateau = points.filter(({ i }) => levels[i]! >= highest * 0.95);
      const top = plateau[Math.floor(plateau.length / 2)]!;
      marks.push({ key: 'crown', text: '👑', left: x(top.p.time + 450) / 10, top: (y(levels[top.i]!) - 52) / 3 }, { key: 'best', text: period.emoji, left: x(top.p.time + 450) / 10, top: (y(levels[top.i]!) - 24) / 3 });
    }
  });
  if (report.breakMark != null) marks.push({ key: 'break', text: '☕', left: x(report.breakMark) / 10, top: (height - 22) / 3 });
  const noon = report.axisStart + (12 - hour(report.axisStart)) * 3600;
  const labels: { left: number; text: string }[] = [];
  for (let t = report.axisStart; t <= report.axisEnd; t += 3600) {
    const h = Math.round(hour(t)) % 24;
    if (h % 4 === 0) labels.push({ left: Math.min(97, Math.max(3, (x(t) / width) * 100)), text: h === 0 ? '12 am' : h === 12 ? 'noon' : h < 12 ? `${h} am` : `${h - 12} pm` });
  }
  return (
    <div role="img" aria-label={`Activity in ${report.periods.length} periods`}>
      <div className="relative h-44 overflow-hidden rounded-lg">
        <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" className="absolute inset-0 size-full">
          <defs><linearGradient id="btd-sky" x1="0" x2="1" y1="0" y2="0">{stops.map((s) => <stop key={s.offset} offset={s.offset} stopColor={s.color} />)}</linearGradient></defs>
          <rect width={width} height={height} fill="url(#btd-sky)" />
          {hills.map((h, i) => <path key={i} d={h.d} fill={h.color} fillOpacity={0.85} />)}
        </svg>
        {noon >= report.axisStart && noon <= report.axisEnd && <span className="absolute size-8 -translate-x-1/2 rounded-full bg-[var(--geist-amber-700)]" style={{ left: `${x(noon) / 10}%`, top: '14%' }} />}
        {marks.map((m) => <span key={m.key} className="absolute -translate-x-1/2 text-xl" style={{ left: `${m.left}%`, top: `${m.top}%` }}>{m.text}</span>)}
      </div>
      <div className="relative mt-1 h-4 text-caption-sm-regular text-tertiary">{labels.map((l) => <span key={l.left} className="absolute -translate-x-1/2 whitespace-nowrap" style={{ left: `${l.left}%` }}>{l.text}</span>)}</div>
    </div>
  );
}
