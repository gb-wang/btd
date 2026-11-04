/**
 * The Tasks view: the all-data view.
 *
 * One switcher over the same tasks: List (Due · Open · All), Matrix (the
 * Eisenhower 2×2) and Board (Backlog · To do · Doing · Done). No view owns
 * a copy of anything; each one re-slices the same list.
 */
import { projectKey } from '@btd/shared/projects';
import { formatDuration } from '../api';
import type { BtdTask } from '@btd/shared/types';
import { el, figure, figureLead, panel } from '../dom';
import type { Store } from '../store';
import {
  countTasks, openTasks, quadrantTasks, STAGE_LABEL, tagCounts, tasksInStage,
} from '../tasks';
import { taskRow } from './dashboard';

import type { TaskMode } from '../store';

export function tasksView(store: Store, now: Date, mode: TaskMode): HTMLElement {
  const root = el('div', { class: 'btd-main' });
  const state = store.current;

  const filtered = state.tagFilter
    ? state.tasks.filter((t) => t.tags.includes(state.tagFilter!))
    : state.tasks;

  const counts = countTasks(filtered, now);

  root.append(el('div', { class: 'btd-figures' }, [
    figureLead([
      figure('Overdue', counts.overdue, counts.overdue ? 'Needs a new date' : 'All clear', { tone: counts.overdue ? 'overdue' : undefined, inset: true }),
      figure('Due today', counts.today, counts.today ? 'Today' : 'Nothing today', { tone: counts.today ? 'today' : undefined, inset: true }),
    ]),
    figure('Doing', counts.doing, counts.doing ? 'In progress' : 'Nothing moving'),
    figure('Open', counts.open, `${counts.backlog} in backlog`),
    figure('Done this week', counts.doneThisWeek, 'Finished in seven days'),
  ]));

  const switcher = el('div', { class: 'btd-segmented' });
  for (const option of [
    { value: 'list' as TaskMode, label: 'List' },
    { value: 'matrix' as TaskMode, label: 'Matrix' },
    { value: 'board' as TaskMode, label: 'Board' },
  ]) {
    switcher.append(el('button', {
      type: 'button',
      class: option.value === mode ? 'is-active' : undefined,
      text: option.label,
      'data-mode': option.value,
      onclick: () => {
        store.navigate('tasks', option.value);
      },
    }));
  }

  if (state.tagFilter) {
    switcher.append(el('button', {
      type: 'button',
      class: 'is-active',
      text: `#${state.tagFilter} ×`,
      onclick: () => store.setTagFilter(state.tagFilter!),
    }));
  }

  root.append(el('div', { class: 'btd-header' }, [
    el('h1', { text: 'Tasks' }),
    el('div', { class: 'btd-header-spacer' }),
    switcher,
  ]));

  if (mode === 'matrix') root.append(matrixPanel(store, filtered, now));
  else if (mode === 'board') root.append(boardPanels(store, filtered, now));
  else root.append(listPanels(store, filtered, now));

  return root;
}

/** List: Due, Open and All, each a panel of task rows. */
function listPanels(store: Store, tasks: BtdTask[], now: Date): HTMLElement {
  const root = el('div', { class: 'btd-main' });
  const due = tasks
    .filter((t) => !t.deletedAt && t.stage !== 'done' && t.due)
    .sort((a, b) => (a.due ?? '').localeCompare(b.due ?? ''));
  const open = openTasks(tasks, now);
  const all = tasks.filter((t) => !t.deletedAt).sort((a, b) => a.recordedAt.localeCompare(b.recordedAt));

  root.append(rowsPanel('Due', due, store, now, 'Nothing has a date yet'));
  root.append(rowsPanel('Open', open, store, now, 'Nothing open'));
  root.append(rowsPanel('All', all, store, now, 'No tasks yet'));

  return root;
}

function rowsPanel(title: string, tasks: BtdTask[], store: Store, now: Date, emptyText: string): HTMLElement {
  const body = el('div', {});
  if (!tasks.length) {
    body.append(el('div', { class: 'btd-empty', text: emptyText }));
  } else {
    for (const task of tasks) body.append(taskRow(store, task, now));
  }
  const { root } = panel(title, { count: String(tasks.length) });
  root.append(body);
  return root;
}

/** Matrix: the Eisenhower 2×2. Urgent and important, in four quadrants. */
function matrixPanel(store: Store, tasks: BtdTask[], now: Date): HTMLElement {
  const quadrants: { label: string; urgent: boolean; important: boolean }[] = [
    { label: 'Urgent · Important', urgent: true, important: true },
    { label: 'Urgent · Not important', urgent: true, important: false },
    { label: 'Not urgent · Important', urgent: false, important: true },
    { label: 'Not urgent · Not important', urgent: false, important: false },
  ];

  const grid = el('div', { class: 'btd-health-grid' });
  for (const quadrant of quadrants) {
    const items = quadrantTasks(tasks, quadrant.urgent, quadrant.important, now);
    grid.append(el('div', { class: 'btd-health' }, [
      el('div', { style: 'flex:1;min-width:0' }, [
        el('div', { class: 'btd-health-name', text: quadrant.label }),
        el('div', { class: 'btd-health-detail', text: items.length ? '' : 'Empty' }),
        ...items.slice(0, 6).map((task) => taskRow(store, task, now)),
        items.length > 6 ? el('div', { class: 'btd-health-detail', text: `+${items.length - 6} more` }) : null,
      ]),
    ]));
  }

  const { root: panelRoot } = panel('Matrix', { count: String(openTasks(tasks, now).length) });
  panelRoot.append(grid);
  return panelRoot;
}

/** Board: four columns, one per stage. */
function boardPanels(store: Store, tasks: BtdTask[], now: Date): HTMLElement {
  const grid = el('div', { class: 'btd-health-grid' });

  for (const stage of ['backlog', 'todo', 'doing', 'done'] as const) {
    const items = tasksInStage(tasks, stage, now);
    const column = el('div', { class: 'btd-health', style: 'flex-direction:column;align-items:stretch' }, [
      el('div', { class: 'btd-row' }, [
        el('div', { class: 'btd-health-name', text: STAGE_LABEL[stage] }),
        el('span', { class: 'btd-health-badge', text: String(items.length) }),
      ]),
    ]);
    if (!items.length) {
      column.append(el('div', { class: 'btd-health-detail', text: 'Empty' }));
    } else {
      for (const task of items) column.append(taskRow(store, task, now));
    }
    grid.append(column);
  }

  const { root: panelRoot } = panel('Board', { count: String(openTasks(tasks, now).length) });
  panelRoot.append(grid);
  return panelRoot;
}

/** The tags in use, for the sidebar chips. */
export function tagChips(store: Store): HTMLElement {
  const chips = el('div', { class: 'btd-tag-list' });
  const counts = tagCounts(store.current.tasks);
  if (!counts.length) {
    chips.append(el('span', { class: 'btd-muted', text: 'No tags yet' }));
    return chips;
  }
  for (const tag of counts) {
    const selected = store.current.tagFilter === tag.name;
    chips.append(el('button', {
      class: `btd-chip${selected ? ' is-selected' : ''}`,
      type: 'button',
      title: `#${tag.name}`,
      onclick: () => store.setTagFilter(tag.name),
    }, [
      tag.urgent ? el('span', { class: 'btd-chip-dot' }) : null,
      el('span', { class: 'btd-chip-ribbon', style: `background: ${tagColour(tag.name)}` }),
      el('span', { text: `#${tag.name}` }),
      el('span', { class: 'btd-chip-count', text: String(tag.count) }),
      projectTime(store, tag.name),
    ]));
  }
  return chips;
}

/** A project's time this week beside its tag, from the server's union totals. */
function projectTime(store: Store, tag: string): HTMLElement | null {
  const { projects, projectWeek } = store.current;
  const project = projects?.projects.find((p) => projectKey(p.tag) === projectKey(tag));
  const seconds = project && projectWeek?.projects.find((p) => projectKey(p.project) === projectKey(project.tag))?.seconds;
  return seconds && seconds >= 60 ? el('span', { class: 'btd-chip-time', title: 'Project time this week', text: formatDuration(seconds) }) : null;
}

const TAG_ROSTER = ['--tag-1', '--tag-2', '--tag-3', '--tag-4', '--tag-5', '--tag-6', '--tag-7'];

function tagColour(name: string): string {
  let sum = 0;
  for (const ch of name) sum = (sum + ch.codePointAt(0)!) % 997;
  return `var(${TAG_ROSTER[sum % TAG_ROSTER.length]})`;
}

/** Today, for the sidebar. */
export function todayLabel(now: Date): string {
  return now.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' });
}
