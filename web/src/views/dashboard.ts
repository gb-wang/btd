/**
 * The Dashboard: the health of every part, then the day's numbers, then the
 * capture box and the tasks that need attention.
 *
 * The dashboard answers "what now?" without a click. The health board is
 * above it, because a part that is unhappy changes what the owner should
 * do about the tasks.
 */
import type { BtdTask } from '@btd/shared/types';
import { parseCapture } from '@btd/shared/capture';
import { createCaptureEditor } from '../captureEditor';
import { el, figure, figureLead, mount, panel } from '../dom';
import type { HealthPart, HealthReport } from '../api';
import { formatDuration } from '../api';
import type { Store } from '../store';
import {
  countTasks, dueLabel, dueTasks, openTasks, STAGE_LABEL, urgencyOf,
} from '../tasks';

export function dashboardView(store: Store, now: Date): HTMLElement {
  const root = el('div', { class: 'btd-main' });
  const state = store.current;

  root.append(healthPanel(state.health, store));

  const counts = countTasks(state.tasks, now);
  root.append(el('div', { class: 'btd-figures' }, [
    figureLead([
      figure('Overdue', counts.overdue, counts.overdue ? 'Needs a new date' : 'All clear', {
        tone: counts.overdue ? 'overdue' : undefined,
        onClick: () => store.navigate('tasks'),
        inset: true,
      }),
      figure('Due today', counts.today, counts.today ? 'Today' : 'Nothing today', {
        tone: counts.today ? 'today' : undefined,
        onClick: () => store.navigate('tasks'),
        inset: true,
      }),
    ]),
    figure('Doing', counts.doing, counts.doing ? 'In progress' : 'Nothing moving', {
      onClick: () => store.navigate('tasks'),
    }),
    figure('Open', counts.open, `${counts.backlog} in backlog`, {
      onClick: () => store.navigate('tasks'),
    }),
    figure('Done this week', counts.doneThisWeek, 'Finished in seven days'),
  ]));

  root.append(captureBox(store));
  root.append(tasksPanel(store, now));

  return root;
}

/** The health board: one line per part, with its state and a number. */
export function healthPanel(health: HealthReport | null, store: Store): HTMLElement {
  const parts = health?.parts ?? [];
  const worst = worstStatus(parts);
  const summary = health
    ? el('span', { class: 'btd-status-pill' }, [
      el('span', {
        class: 'btd-health-dot',
        style: `background: var(--health-${worst})`,
      }),
      el('span', { text: summaryLabel(parts) }),
    ])
    : el('span', { class: 'btd-status-pill', text: 'Checking…' });

  const body = parts.length
    ? el('div', { class: 'btd-health-grid' }, parts.map((part) => healthRow(part, store)))
    : el('div', { class: 'btd-panel-note', text: health ? 'No parts answered' : 'Reading the parts…' });

  const { root } = panel('Health', { action: summary });
  root.append(body);
  return root;
}

function healthRow(part: HealthPart, store: Store): HTMLElement {
  const children: HTMLElement[] = [
    el('span', { class: 'btd-health-dot' }),
    el('div', {}, [
      el('div', { class: 'btd-health-name', text: part.name }),
      el('div', { class: 'btd-health-detail', text: part.detail }),
    ]),
  ];
  if (part.value) {
    children.push(el('span', { class: 'btd-health-badge', text: part.value }));
  }
  const row = el('div', { class: `btd-health is-${part.status}` }, children);
  if (part.action) {
    row.style.cursor = 'pointer';
    row.addEventListener('click', () => {
      const route = part.action!.replace('/', '') as 'tasks' | 'screentime' | 'settings';
      store.navigate(route);
    });
  }
  return row;
}

function worstStatus(parts: HealthPart[]): HealthPart['status'] {
  if (parts.some((p) => p.status === 'bad')) return 'bad';
  if (parts.some((p) => p.status === 'warn')) return 'warn';
  if (parts.some((p) => p.status === 'unknown')) return 'unknown';
  return 'ok';
}

function summaryLabel(parts: HealthPart[]): string {
  if (!parts.length) return 'No answer';
  const bad = parts.filter((p) => p.status === 'bad').length;
  const warn = parts.filter((p) => p.status === 'warn').length;
  if (bad) return `${bad} part${bad > 1 ? 's' : ''} down`;
  if (warn) return `${warn} part${warn > 1 ? 's' : ''} to watch`;
  const unknown = parts.filter((p) => p.status === 'unknown').length;
  if (unknown) return `${unknown} part${unknown > 1 ? 's' : ''} unknown`;
  return 'All parts healthy';
}

/** The capture box: one line of grammar in, one task out. */
const captures = new WeakMap<Store, { session: Store['current']['session']; root: HTMLElement; preserveFocus: () => void }>();

export function captureBox(store: Store): HTMLElement {
  const existing = captures.get(store);
  if (existing?.session === store.current.session) {
    existing.preserveFocus();
    return existing.root;
  }
  let selected: { id: string; arrow: string } | null = null;
  let submitting = false;
  const editor = createCaptureEditor(() => onInput(), () => form.requestSubmit());
  const input = editor.element;
  const preview = el('div', { class: 'btd-capture-preview', 'aria-live': 'polite' });

  const submit = el('button', { class: 'btd-button is-primary', type: 'submit', disabled: true, text: 'Add' }) as HTMLButtonElement;

  // The list of existing tasks the arrow may point at.
  const suggestions = el('div', { class: 'btd-suggestions', style: 'display:none' });

  const onInput = () => {
    const draft = parseCapture(editor.value());
    submit.disabled = submitting || !draft.title;
    preview.textContent = STAGE_LABEL[draft.stage];
    if (selected?.arrow !== JSON.stringify(draft.arrow)) selected = null;
    const arrow = draft.arrow;
    if (!arrow) {
      suggestions.style.display = 'none';
      return;
    }
    // The tasks the query could mean.
    const query = arrow.query.toLowerCase();
    const matches = store.current.tasks
      .filter((t) => !t.deletedAt && t.title.toLowerCase().includes(query))
      .slice(0, 6);
    if (!matches.length) {
      suggestions.style.display = 'none';
      return;
    }
    suggestions.replaceChildren(...matches.map((task) => el('button', {
      class: 'btd-suggestion',
      type: 'button',
      text: task.title,
      onclick: () => {
        editor.setValue(`${editor.value().slice(0, editor.value().lastIndexOf(arrow.direction === 'subtask-of' ? '->' : '<-')).trim()} ${arrow.direction === 'subtask-of' ? '->' : '<-'} ${task.title}`);
        selected = { id: task.portableId, arrow: JSON.stringify(parseCapture(editor.value()).arrow) };
        onInput();
        suggestions.style.display = 'none';
      },
    })));
    suggestions.style.display = 'flex';
  };

  const onSubmit = async (event: Event) => {
    event.preventDefault();
    if (submitting || !editor.commit()) return;
    const submittedSource = editor.value();
    const line = submittedSource.trim();
    if (!line) return;
    const draft = parseCapture(line, new Date());
    if (!draft.title) {
      store.toast('That line has no task in it.', 'error');
      return;
    }
    const target = selected?.arrow === JSON.stringify(draft.arrow) ? selected.id : null;
    if (draft.arrow && !target) {
      store.toast('Choose an existing task for the arrow first.', 'error');
      return;
    }
    submitting = true;
    onInput();
    const created = await store.createTask({
      title: draft.title,
      stage: draft.stage,
      importance: draft.importance,
      due: draft.due,
      repeat: draft.repeat,
      tags: draft.tags,
      ...(target && draft.arrow ? draft.arrow.direction === 'subtask-of' ? { parentIds: [target] } : { childIds: [target] } : {}),
    });
    if (created && editor.value() === submittedSource) {
      editor.clear();
      selected = null;
      suggestions.style.display = 'none';
    }
    submitting = false;
    onInput();
  };

  const form = el('form', { class: 'btd-capture btd-glass', onsubmit: onSubmit }, [
    el('span', { class: 'btd-capture-ring', 'aria-hidden': 'true' }),
    input,
    submit,
  ]);

  const root = el('div', { class: 'btd-capture-wrap' }, [
    form,
    suggestions,
    preview,
    el('details', { class: 'btd-capture-hint' }, [
      el('summary', { text: 'Syntax help' }),
      el('div', { text: 'Dates: today, tomorrow, by Friday · Repeat: every 3 days · Importance: ! !! !!! · Stage: #todo #doing · Tags: #tag · Link: new task -> existing task. Delete a highlighted block with Backspace or Delete to replace it.' }),
    ]),
  ]);
  onInput();
  captures.set(store, { session: store.current.session, root, preserveFocus: editor.preserveFocus });
  return root;
}

/** The task panel: the tasks that need attention, in priority order. */
function tasksPanel(store: Store, now: Date): HTMLElement {
  const state = store.current;
  const due = dueTasks(state.tasks, now);
  const upcoming = openTasks(state.tasks, now).filter((t) => !t.due);

  const body = el('div', {});
  if (!due.length && !upcoming.length) {
    body.append(el('div', { class: 'btd-empty', text: 'Nothing open. Add a task above.' }));
  } else {
    if (due.length) {
      body.append(el('div', { class: 'btd-panel-header' }, [
        el('span', { class: 'btd-panel-title', text: 'Due' }),
        el('span', { class: 'btd-panel-count', text: String(due.length) }),
      ]));
      for (const task of due) body.append(taskRow(store, task, now));
    }
    if (upcoming.length) {
      body.append(el('div', { class: 'btd-panel-header' }, [
        el('span', { class: 'btd-panel-title', text: 'Open' }),
        el('span', { class: 'btd-panel-count', text: String(upcoming.length) }),
      ]));
      for (const task of upcoming) body.append(taskRow(store, task, now));
    }
  }

  const { root } = panel('Tasks', {
    count: String(due.length + upcoming.length),
    action: el('button', {
      class: 'btd-button is-quiet',
      type: 'button',
      text: 'All tasks',
      onclick: () => store.navigate('tasks'),
    }),
  });
  root.append(body);
  return root;
}

/** One task row: the ring, the title, its marks, its tag and its due date. */
export function taskRow(store: Store, task: BtdTask, now: Date): HTMLElement {
  const urgency = urgencyOf(task, now);
  const ring = el('button', {
    class: 'btd-stage',
    type: 'button',
    title: `${STAGE_LABEL[task.stage]} — click to advance`,
    'aria-label': `${STAGE_LABEL[task.stage]}. Move on.`,
    onclick: () => store.advanceTask(task),
  }, [stageRingElement(task, urgency)]);

  const row = el('div', { class: `btd-task${task.stage === 'done' ? ' is-done' : ''}` }, [
    ring,
    el('div', { class: 'btd-task-title', text: task.title }),
    importanceElement(task.importance),
    task.tags[0] ? el('span', { class: 'btd-task-tag', text: task.tags[0] }) : null,
    task.due ? el('span', { class: `btd-task-due is-${urgencyTone(urgency)}`, text: dueLabel(task.due, now) }) : null,
    el('div', { class: 'btd-task-actions' }, [
      el('button', {
        class: 'btd-icon-button',
        type: 'button',
        title: 'Delete',
        'aria-label': 'Delete task',
        text: '×',
        onclick: () => store.deleteTask(task),
      }),
    ]),
  ]);
  return row;
}

function stageRingElement(task: BtdTask, urgency: number): HTMLElement {
  const classes = ['btd-ring', `is-${task.stage}`];
  if (urgency > 0 && task.stage !== 'done') classes.push('is-urgent');
  return el('span', { class: classes.join(' '), 'aria-hidden': 'true' });
}

function importanceElement(level: number): HTMLElement | null {
  if (!level) return null;
  return el('span', { class: `btd-imp is-${level}`, role: 'img', 'aria-label': `Importance ${level}` }, [
    el('i', {}), el('i', {}), el('i', {}),
  ]);
}

/** The urgency class of a due date: overdue, today, soon, or none. */
export function urgencyTone(urgency: number): string {
  if (urgency >= 3) return 'overdue';
  if (urgency === 2) return 'today';
  if (urgency === 1) return 'soon';
  return 'none';
}

/** Screen time, in words. */
export function screenTimeLabel(seconds: number): string {
  return formatDuration(seconds);
}

/** Replaces a node's children. */
export { mount };
