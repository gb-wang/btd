/**
 * Screen time: the Mac's, not the browser's.
 *
 * The browser shows what the Mac recorded. The iPhone and the browser both
 * read the Mac's days; only the Mac records them.
 */
import { el, figure, panel } from '../dom';
import { formatDuration } from '../api';
import type { Store } from '../store';
import { keyOf } from '../tasks';
import { openDayReport } from './report';
import type { DayAttribution } from '@btd/shared/projects';

type Span = { start: number; end: number; bundleId: string; appName: string; title?: string | null };

export function screenTimeView(store: Store, now: Date): HTMLElement {
  const root = el('div', { class: 'btd-main' });
  const snapshot = store.current.screenTime;
  const today = snapshot?.date ?? keyOf(now);

  root.append(el('div', { class: 'btd-header' }, [
    el('h1', { text: 'Screen time' }),
    el('div', { class: 'btd-header-spacer' }),
    el('button', { class: 'btd-button is-primary', type: 'button', text: 'Day report', onclick: () => openDayReport(store) }),
    el('button', {
      class: 'btd-button',
      type: 'button',
      text: 'Refresh',
      onclick: () => {
        void store.refreshScreenTime();
        void store.refreshHealth();
      },
    }),
  ]));

  const body = el('div', { class: 'btd-panel-body has-padding' }, [
    el('div', { class: 'btd-muted', text: 'Loading today…' }),
  ]);
  const { root: panelRoot } = panel('Today', { count: today });
  panelRoot.append(body);
  root.append(panelRoot);

  root.append(projectsPanel(store, today));

  if (snapshot?.error) {
    body.replaceChildren(el('div', { class: 'btd-empty', text: snapshot.error }));
  } else if (snapshot && !snapshot.loading) {
    const day = snapshot.day;
    body.replaceChildren();
    if (!day) {
      body.append(el('div', { class: 'btd-empty', text: 'The Mac has not recorded today yet' }));
      return root;
    }
    body.append(el('div', { class: 'btd-figures' }, [
      figure('Total', formatDuration(day.totalSeconds), 'Recorded on the Mac'),
      figure('Apps', String(appCount(day.spans)), 'Frontmost apps'),
      figure('Blocks', String(blockCount(day.spans)), 'Switches'),
    ]));
    const apps = topApps(day.spans);
    if (apps.length) {
      const table = el('table', { class: 'btd-table' }, [
        el('thead', {}, [el('tr', {}, [
          el('th', { text: 'App' }),
          el('th', { class: 'is-right', text: 'Time' }),
        ])]),
        el('tbody', {}, apps.map((app) => el('tr', {}, [
          el('td', { class: 'is-strong', text: app.name }),
          el('td', { class: 'is-right', text: formatDuration(app.seconds) }),
        ]))),
      ]);
      body.append(el('div', { style: 'margin-top:16px' }, [table]));
    }
  }

  return root;
}

/** Today by project: timer, rules and hand assignments, each second once. Loaded once per day shown. */
const projectDays = new Map<string, Promise<Omit<DayAttribution, 'pieces'> | null>>();
function projectsPanel(store: Store, date: string): HTMLElement {
  const { root, } = panel('By project', { count: date });
  const body = el('div', { class: 'btd-panel-body has-padding' }, [el('div', { class: 'btd-muted', text: 'Loading projects…' })]);
  root.append(body);
  if (!store.current.projects?.projects.length) {
    body.replaceChildren(el('div', { class: 'btd-muted', text: 'No projects yet. Promote a tag in Settings › Projects & rules.' }));
    return root;
  }
  const key = `${date}|${store.current.session?.token ?? ''}`;
  if (!projectDays.has(key)) projectDays.set(key, store.api.projectDay(date, Intl.DateTimeFormat().resolvedOptions().timeZone).catch(() => null));
  void projectDays.get(key)!.then((day) => {
    if (!day) { body.replaceChildren(el('div', { class: 'btd-muted', text: 'Project time is unavailable for this token or server.' })); return; }
    const unassigned = day.unassigned.reduce((sum, u) => sum + u.seconds, 0);
    const rows = [...day.projects.map((p) => ({ name: `#${p.project}`, seconds: p.seconds, detail: `timer ${formatDuration(p.timer)} · rules ${formatDuration(p.rule)} · by hand ${formatDuration(p.manual)}` })),
      ...(unassigned > 0 ? [{ name: 'Unassigned', seconds: unassigned, detail: 'Screen time no rule, timer or assignment claimed' }] : [])];
    body.replaceChildren(rows.length ? el('table', { class: 'btd-table' }, [
      el('thead', {}, [el('tr', {}, [el('th', { text: 'Project' }), el('th', { text: 'From' }), el('th', { class: 'is-right', text: 'Time' })])]),
      el('tbody', {}, rows.map((row) => el('tr', {}, [el('td', { class: 'is-strong', text: row.name }), el('td', { class: 'btd-muted', text: row.detail }),
        el('td', { class: 'is-right', text: formatDuration(row.seconds) })]))),
    ]) : el('div', { class: 'btd-empty', text: 'No project time today' }));
  });
  return root;
}

function spansOf(spans: unknown): Span[] {
  return Array.isArray(spans) ? (spans as Span[]) : [];
}

function appCount(spans: unknown): number {
  return new Set(spansOf(spans).map((s) => s.bundleId)).size;
}

/** Blocks are the recorded spans between two app switches. */
function blockCount(spans: unknown): number {
  return spansOf(spans).length;
}

function topApps(spans: unknown): { name: string; seconds: number }[] {
  const totals = new Map<string, number>();
  for (const span of spansOf(spans)) {
    const seconds = Math.max(0, (span.end ?? span.start) - span.start);
    const name = span.appName || span.bundleId;
    totals.set(name, (totals.get(name) ?? 0) + seconds);
  }
  return [...totals.entries()]
    .map(([name, seconds]) => ({ name, seconds }))
    .sort((a, b) => b.seconds - a.seconds)
    .slice(0, 10);
}
