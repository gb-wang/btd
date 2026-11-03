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
