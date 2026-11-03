/**
 * The day report dialog: score, the day's shape, periods, notes and badges.
 * The server computes every number; AI prose, when written, only changes words.
 */
import { REPORT_AUTHOR, type ScreenDayReport } from '@btd/shared/screen-report';
import { formatScreenDuration } from '@btd/shared/screen-time';
import type { DayReportResponse } from '../api';
import { el, mount } from '../dom';
import type { Store } from '../store';
import { keyOf } from '../tasks';

const CATEGORY_COLORS: Record<string, string> = {
  code: '#3987e5', writing: '#d65d24', design: '#33b6b0', research: '#c98500', communication: '#d55181',
  browsing: '#1f9a3f', leisure: '#9085e9', utilities: '#829aab', other: '#928875',
};
const SVG = 'http://www.w3.org/2000/svg';

/** Opens the report for `date`, defaulting to yesterday: the last finished day. */
export function openDayReport(store: Store, date = keyOf(new Date(Date.now() - 86400000))) {
  const body = el('div', { class: 'btd-report-body' });
  const title = el('h2', { class: 'btd-report-title' });
  const rewrite = el('button', { class: 'btd-button', type: 'button', text: 'Rewrite', hidden: true });
  let current = date, generation = 0;
  const close = () => { dialog.close(); dialog.remove(); };
  const move = (days: number) => { const at = new Date(current + 'T12:00:00'); at.setDate(at.getDate() + days); void load(keyOf(at)); };
  const dialog = el('dialog', { class: 'btd-report', 'aria-label': 'Day report' }, [
    el('div', { class: 'btd-report-header' }, [
      el('button', { class: 'btd-button is-quiet', type: 'button', text: '‹', 'aria-label': 'Previous day', onclick: () => move(-1) }),
      title,
      el('button', { class: 'btd-button is-quiet', type: 'button', text: '›', 'aria-label': 'Next day', onclick: () => move(1) }),
      el('div', { class: 'btd-header-spacer' }),
      rewrite,
      el('button', { class: 'btd-button is-quiet', type: 'button', text: '✕', 'aria-label': 'Close report', onclick: close }),
    ]),
    body,
  ]);
  dialog.addEventListener('close', () => dialog.remove());
  dialog.addEventListener('click', (event) => { if (event.target === dialog) close(); });

  const show = (response: DayReportResponse) => {
    rewrite.hidden = response.status === 'off' || response.report.total < 60;
    rewrite.disabled = false;
    mount(body, ...reportSections(response));
  };
  async function load(next: string) {
    current = next;
    const mine = ++generation;
    title.textContent = 'Day report · ' + new Date(next + 'T12:00:00').toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
    mount(body, el('div', { class: 'btd-muted', text: 'Loading the report…' }));
    try { const response = await store.screenReport(next); if (mine === generation) show(response); }
    catch (error) { if (mine === generation) mount(body, el('div', { class: 'btd-empty', text: error instanceof Error ? error.message : String(error) })); }
  }
  rewrite.addEventListener('click', async () => {
    rewrite.disabled = true; rewrite.textContent = 'Writing…';
    const mine = ++generation;
    try { const response = await store.rewriteScreenReport(current); if (mine === generation) show(response); }
    catch (error) { if (mine === generation) body.prepend(el('div', { class: 'btd-report-error', text: error instanceof Error ? error.message : String(error) })); }
    finally { rewrite.textContent = 'Rewrite'; rewrite.disabled = false; }
  });

  document.body.append(dialog);
  dialog.showModal();
  void load(date);
}

function reportSections({ report, status, error }: DayReportResponse): HTMLElement[] {
  const out: HTMLElement[] = [];
  if (status === 'failed' || status === 'capped') out.push(el('div', { class: 'btd-report-error', text: (error ?? 'The AI report was not written') + '. Showing the computed report.' }));
  out.push(el('div', { class: 'btd-report-hero' }, [
    scoreRing(report.score),
    el('div', { class: 'btd-report-lead' }, [
      el('span', { class: 'btd-report-chip', text: [report.persona.emoji, report.persona.title].filter(Boolean).join(' ') }),
      el('h3', { class: 'btd-report-headline', text: `${report.emoji} ${report.headline}` }),
      el('p', { class: 'btd-report-summary', text: report.summary }),
    ]),
  ]));
  if (report.total >= 60) {
    out.push(sky(report));
    const delta = report.usualDelta;
    out.push(el('div', { class: 'btd-report-figures' }, [
      tile(formatScreenDuration(report.total), 'at the Mac'),
      tile(`${Math.round(report.focusShare * 100)}%`, 'focused'),
      tile(delta == null ? '—' : (delta >= 0 ? '+' : '−') + formatScreenDuration(Math.abs(delta)), delta == null ? 'no usual yet' : 'vs your usual'),
      tile(formatScreenDuration(report.longestFocus), 'longest focus'),
      tile(String(report.tasksDone), report.tasksDone === 1 ? 'task done' : 'tasks done'),
    ]));
    out.push(el('section', {}, [
      el('h3', { class: 'btd-report-section' }, ['The day, period by period ', el('span', { class: 'btd-muted', text: `${report.periods.length} ${report.periods.length === 1 ? 'period' : 'periods'}, scored by focus` })]),
      ...report.periods.map((p) => el('div', { class: 'btd-report-period' }, [
        el('span', { class: 'btd-report-emoji', text: p.emoji }),
        el('div', { class: 'btd-report-period-text' }, [
          el('div', {}, [el('strong', { text: p.title }), p.best ? el('span', { class: 'btd-report-best', text: ' · best of the day' }) : null]),
          el('div', { class: 'btd-muted', text: `${clock(p.start, report.timeZone)}–${clock(p.end, report.timeZone)} · ${formatScreenDuration(p.activeSeconds)} active` }),
          el('p', { text: p.summary }),
        ]),
        el('div', { class: 'btd-report-period-score' }, [
          el('strong', { text: String(p.score) }),
          el('span', { class: 'btd-report-bar' }, [el('span', { style: `width:${p.score}%;background:${scoreColor(p.score)}` })]),
        ]),
      ])),
    ]));
    out.push(el('div', { class: 'btd-report-notes' }, [notes('What went well', report.wentWell, 'is-good'), notes('For tomorrow', report.tomorrow, 'is-next')]));
  }
  out.push(el('section', {}, [
    el('h3', { class: 'btd-report-section' }, ['Badges earned ', el('span', { class: 'btd-muted', text: report.locked.length || report.badges.length ? `${report.badges.length} of ${report.badges.length + report.locked.length}` : '' })]),
    report.badges.length ? el('div', { class: 'btd-report-badges' }, report.badges.map((b) => el('div', { class: 'btd-report-badge' }, [
      el('span', { class: 'btd-report-badge-emoji', text: b.emoji }), el('strong', { text: b.title }), el('span', { text: b.detail }),
    ]))) : el('div', { class: 'btd-muted', text: 'No badges on this day yet.' }),
    report.locked.length ? el('div', { class: 'btd-report-locked' }, [el('span', { class: 'btd-muted', text: 'Still to earn' }),
      ...report.locked.map((b) => el('span', { class: 'btd-report-locked-badge', title: b.rule, text: `${b.emoji} ${b.title}` }))]) : null,
  ]));
  out.push(el('footer', { class: 'btd-report-footer', text: report.writtenBy
    ? `Written by ${report.writtenBy}${report.writtenAt ? ' · ' + new Date(report.writtenAt).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : ''}. Scores and badges are computed.`
    : REPORT_AUTHOR + (status === 'pending' ? ' The AI report is written after 4 am the next day.' : '') }));
  return out;
}

const tile = (value: string, label: string) => el('div', { class: 'btd-report-tile' }, [el('strong', { text: value }), el('span', { text: label })]);
const notes = (title: string, items: string[], tone: string) => el('section', { class: 'btd-report-note-column' }, [
  el('h3', { class: 'btd-report-section', text: title }), ...items.map((item) => el('div', { class: `btd-report-note ${tone}`, text: item })),
]);
const scoreColor = (score: number) => score >= 70 ? 'var(--status-doing)' : score >= 45 ? 'var(--urgency-soon)' : 'var(--urgency-today)';

function scoreRing(score: number) {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 120 120'); svg.setAttribute('class', 'btd-report-ring'); svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', `Day score ${score} of 100`);
  const circle = (stroke: string, length: number) => {
    const c = document.createElementNS(SVG, 'circle');
    for (const [k, v] of Object.entries({ cx: '60', cy: '60', r: '52', fill: 'none', stroke, 'stroke-width': '9', 'stroke-linecap': 'round', 'stroke-dasharray': `${length} 400`, transform: 'rotate(-90 60 60)' })) c.setAttribute(k, v);
    return c;
  };
  svg.append(circle('rgba(255,255,255,0.08)', 400), circle(scoreColor(score), (2 * Math.PI * 52 * score) / 100));
  for (const [text, y, size] of [[String(score), 64, 34], ['of 100', 86, 11]] as const) {
    const t = document.createElementNS(SVG, 'text');
    for (const [k, v] of Object.entries({ x: '60', y: String(y), 'text-anchor': 'middle', fill: size > 20 ? 'var(--ink)' : 'var(--ink-silver)', 'font-size': String(size), 'font-weight': size > 20 ? '590' : '400' })) t.setAttribute(k, v);
    t.textContent = text; svg.append(t);
  }
  return svg;
}

/** The day as a landscape: sky from day to night, one hill per period, sun at noon, moon in the evening. */
function sky(report: ScreenDayReport) {
  const width = 1000, height = 300, span = Math.max(1, report.axisEnd - report.axisStart);
  const x = (t: number) => ((t - report.axisStart) / span) * width;
  const hour = (t: number) => { const d = zoned(t, report.timeZone); return d.getHours() + d.getMinutes() / 60; };
  const skyColor = (h: number) => h >= 7 && h < 17 ? '#50708e' : h >= 17 && h < 18.5 ? '#6c5f78' : h >= 18.5 && h < 20 ? '#8a5b4f' : h >= 20 && h < 21.5 ? '#3b2d4f' : h >= 5 && h < 7 ? '#3d4f6b' : '#151a33';
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', `0 0 ${width} ${height}`); svg.setAttribute('preserveAspectRatio', 'none'); svg.setAttribute('class', 'btd-report-sky-svg');
  const defs = document.createElementNS(SVG, 'defs');
  const gradient = document.createElementNS(SVG, 'linearGradient');
  gradient.id = 'btd-sky'; gradient.setAttribute('x1', '0'); gradient.setAttribute('x2', '1'); gradient.setAttribute('y1', '0'); gradient.setAttribute('y2', '0');
  for (let t = report.axisStart; t <= report.axisEnd; t += 1800) {
    const stop = document.createElementNS(SVG, 'stop');
    stop.setAttribute('offset', String((t - report.axisStart) / span)); stop.setAttribute('stop-color', skyColor(hour(t)));
    gradient.append(stop);
  }
  defs.append(gradient); svg.append(defs);
  const rect = document.createElementNS(SVG, 'rect');
  rect.setAttribute('width', String(width)); rect.setAttribute('height', String(height)); rect.setAttribute('fill', 'url(#btd-sky)');
  svg.append(rect);
  const levels = report.curve.map((_, i) => { const w = report.curve.slice(Math.max(0, i - 1), i + 2); return w.reduce((a, p) => a + p.level, 0) / w.length; });
  const peak = Math.max(0.2, ...levels);
  const y = (level: number) => height - 8 - (level / peak) * height * 0.55;
  const marks: HTMLElement[] = [];
  report.periods.forEach((period, index) => {
    const points = report.curve.map((p, i) => ({ p, i })).filter(({ p }) => p.period === index);
    if (!points.length) return;
    let d = `M ${x(points[0].p.time)} ${height} L ${x(points[0].p.time)} ${height - 8}`;
    let prev = { x: x(points[0].p.time), y: height - 8 };
    const curveTo = (nx: number, ny: number) => { const mx = (prev.x + nx) / 2; d += ` C ${mx} ${prev.y} ${mx} ${ny} ${nx} ${ny}`; prev = { x: nx, y: ny }; };
    for (const { p, i } of points) curveTo(x(p.time + 450), y(levels[i]));
    curveTo(x(points[points.length - 1].p.time + 900), height - 8);
    d += ` L ${prev.x} ${height} Z`;
    const path = document.createElementNS(SVG, 'path');
    path.setAttribute('d', d); path.setAttribute('fill', CATEGORY_COLORS[period.category] ?? CATEGORY_COLORS.other); path.setAttribute('fill-opacity', '0.85');
    svg.append(path);
    if (period.best) {
      // The middle of the hill's top, so a flat plateau keeps the crown centered.
      const highest = Math.max(...points.map(({ i }) => levels[i]));
      const plateau = points.filter(({ i }) => levels[i] >= highest * 0.95);
      const top = plateau[Math.floor(plateau.length / 2)];
      marks.push(mark('👑', x(top.p.time + 450), y(levels[top.i]) - 52, 'is-crown'), mark(period.emoji, x(top.p.time + 450), y(levels[top.i]) - 24, ''));
    }
  });
  const noon = report.axisStart + (12 - hour(report.axisStart)) * 3600;
  if (noon >= report.axisStart && noon <= report.axisEnd) marks.push(mark('', x(noon), height * 0.22, 'is-sun'));
  const lastHour = hour(report.axisEnd - 1);
  if (lastHour >= 19 || lastHour < 5) marks.push(el('span', { class: 'btd-report-mark is-moon', style: 'left:calc(100% - 52px);top:20%' }));
  if (report.breakMark != null) marks.push(mark('☕', x(report.breakMark), height - 22, ''));
  const labels = el('div', { class: 'btd-report-axis' });
  for (let t = report.axisStart; t <= report.axisEnd; t += 3600) {
    const h = Math.round(hour(t)) % 24;
    if (h % 4) continue;
    labels.append(el('span', { style: `left:${Math.min(97, Math.max(3, (x(t) / width) * 100))}%`, text: h === 0 ? '12 am' : h === 12 ? 'noon' : h < 12 ? `${h} am` : `${h - 12} pm` }));
  }
  return el('div', { class: 'btd-report-sky', role: 'img', 'aria-label': `Activity in ${report.periods.length} periods` }, [
    el('div', { class: 'btd-report-sky-frame' }, [svg, ...marks]), labels,
  ]);
}
const mark = (text: string, x: number, y: number, kind: string) => el('span', { class: `btd-report-mark ${kind}`, style: `left:${x / 10}%;top:${y / 3}%`, text });

function zoned(t: number, timeZone: string | null) {
  return new Date(new Date(t * 1000).toLocaleString('en-US', timeZone ? { timeZone } : {}));
}
function clock(t: number, timeZone: string | null) {
  return new Date(t * 1000).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', ...(timeZone ? { timeZone } : {}) });
}
