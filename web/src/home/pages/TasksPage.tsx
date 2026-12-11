/**
 * #tasks in the new shell (card 37): every open task grouped by project with a progress ring, filters
 * (All, Important, This week, No date) and one add line that reads btd's grammar (capture.ts), as in
 * "Call the bank due: next wednesday !! #home". Done marks a task complete; z or Undo puts it back.
 */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { WorkItem } from '@btd/shared/work-items';
import { capturedItem, parseCapture } from '../../ui/items/capture';
import { localDay } from '../../ui/items/model';
import { pageData, useFeed } from './data';
import { TASK_FILTERS, groupTasks, urgencyFor, type TaskFilter } from './model';
import { Bars, useWide, useFilterWash, usePageEnter, useToast } from './parts';

import { quickAddProject, useView } from '../prefs';
import { TaskViews, dueWords } from './task/TaskViews';
import { TaskPane, TaskSummary } from './task/TaskPane';

const subscribeHash = (fn: () => void) => {
  window.addEventListener('hashchange', fn);
  return () => window.removeEventListener('hashchange', fn);
};
const selectedId = () => location.hash.match(/^#\/?tasks\/([^/]+)$/)?.[1] ?? '';
const LEVEL = { urgent: 3, high: 2, medium: 1 } as Record<string, 1 | 2 | 3 | undefined>;

export function TasksPage() {
  const { items } = pageData();
  const source = useFeed();
  const [pending, setPending] = useState<string[]>([]);
  const feed = useMemo(() => source && pending.length
    ? { ...source, items: source.items.filter(task => !pending.includes(task.id)) } : source, [source, pending]);
  const hidePending = (id: string, hide: boolean) => setPending(ids => hide ? [...ids, id] : ids.filter(value => value !== id));
  const id = useSyncExternalStore(subscribeHash, selectedId);
  const wide = useWide('(min-width: 721px)');
  const returnTo = useRef<HTMLAnchorElement | null>(null);
  const wasOpen = useRef(false);
  useEffect(() => {
    if (!id) {
      if (wasOpen.current) (returnTo.current?.isConnected ? returnTo.current : rootRef.current?.querySelector<HTMLInputElement>('.pg-add input'))?.focus();
      wasOpen.current = false;
      return;
    }
    wasOpen.current = true;
    rootRef.current?.querySelector<HTMLAnchorElement>('.task-back')?.focus();
    const close = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      location.hash = 'tasks';
    };
    window.addEventListener('keydown', close, true);
    return () => window.removeEventListener('keydown', close, true);
  }, [id]);
  const [filter, setFilter] = useState<TaskFilter>('all');
  const [project, setProject] = useState<string | null>(null);
  const routeProject = location.hash.match(/^#tasks\/project\/([^/]+)$/)?.[1] ?? null;
  useEffect(() => { setProject(routeProject); }, [routeProject]);
  const choose = (next: TaskFilter) => { setFilter(next); setProject(null); };
  const [line, setLine] = useState('');
  const { toast, act } = useToast();
  const rootRef = useRef<HTMLElement>(null);
  const { navRef, indRef } = useFilterWash(filter);
  const today = localDay();
  const groups = useMemo(() => feed ? groupTasks(feed, filter, today)
    .filter(g => !project || g.project.id === project)
    .map(g => ({ ...g, open: [...g.open].sort((a,b) => (a.target_date ?? '9999').localeCompare(b.target_date ?? '9999')) })) : [], [feed, filter, project, today]);
  const shown = groups.flatMap(g => g.open);
  usePageEnter(rootRef, `${filter}:${feed !== null}`);
  const preferred = useView('add.project', '');
  const defaultProject = feed ? quickAddProject(feed.projects, preferred) : null;
  const capture = useMemo(() => feed && line.trim() ? parseCapture(line, { projects: feed.projects, states: feed.states, labels: feed.labels,
    defaultProject, today }) : null, [feed, line, today, defaultProject]);

  const add = async () => {
    if (!feed || !capture) return;
    const input = capturedItem(capture, { projectId: capture.projectId ?? defaultProject }, feed.states);
    if (!input) return;
    await act(`Added: ${input.name}`, async () => { const made = await items.create(input); setLine(''); if (made) return async () => { await items.archive(made.id); }; });
  };
  const finish = (i: WorkItem) => {
    const done = feed?.states.find((s) => s.project_id === i.project_id && s.group === 'completed');
    if (done) void act(`Done: ${i.name}`, async () => { await items.update(i.id, { state_id: done.id }); return async () => { await items.update(i.id, { state_id: i.state_id }); }; });
  };

  return (
    <section className="pg" data-page="tasks" data-slot="tasks" aria-label="All tasks" ref={rootRef}>
      <TaskViews feed={feed} today={today} filter={filter} project={project} choose={choose}
        pick={id => { setFilter('all'); setProject(current => current === id ? null : id); }} />
      <div className="task-list-column" onClickCapture={e => {
        const link = (e.target as Element).closest('a');
        if (link) returnTo.current = link;
      }}>
      <header className="pg-head"><h1>{shown.length} open <span>· {shown.filter(t => t.target_date && t.target_date < today).length} late, {shown.filter(t => t.target_date === today).length} due today</span></h1></header>
      <p className="task-context">{project ? feed?.projects.find(p => p.id === project)?.name : 'Every project'}, nearest due first.</p>
      <form className="pg-add" onSubmit={(e) => { e.preventDefault(); void add(); }}>
        <input aria-label="Add a task" placeholder="Add a task: due: fri !! #project" value={line} onChange={(e) => setLine(e.target.value)} />
        <span className="task-readout" aria-live="polite">{capture?.tokens.length ? <>btd reads: {capture.tokens.map((token,index) => {
          const value = !token.ok ? token.display : token.kind === 'priority' ? `importance ${LEVEL[capture.priority ?? ''] ?? capture.priority}`
            : `${token.kind} ${token.display.toLowerCase()}`;
          return <span key={token.start}>{index > 0 && ' · '}<mark>{value}</mark></span>;
        })}</> : null}</span>
      </form>
      <nav className="pg-filters" aria-label="Task filters" ref={navRef}>
        {TASK_FILTERS.map(([id, label]) => <button key={id} type="button" aria-pressed={filter === id} onClick={() => choose(id)}>{label}</button>)}
        <i className="ind" aria-hidden="true" ref={indRef} />
      </nav>
      <div className="pg-list">
        {!feed && <p className="pg-note">Loading tasks…</p>}
        {feed && !groups.length && <p className="pg-note">No open tasks here.</p>}
        {groups.map((g) => <section key={g.project.id} data-project={g.project.identifier} aria-labelledby={`p-${g.project.id}`}>
          <h2 id={`p-${g.project.id}`} className="pg-day pg-proj"><span>{g.project.name}</span><span className="faint mono">{g.done}/{g.total}</span></h2>
          {g.open.map((i) => <div key={i.id} className="pr" data-row={i.id} data-u={urgencyFor(i.target_date, today)}>
            <button type="button" className="pr-check" aria-label={`Done: ${i.name}`} onClick={() => finish(i)}>
              <svg viewBox="0 0 14 14" aria-hidden="true"><circle cx="7" cy="7" r="5.5" /><path d="M4.2 7.2l2 2 3.8-4" /></svg>
            </button>
            <a className="pr-open" href={`#tasks/${i.id}`} aria-current={id === i.id ? 'page' : undefined}>
            <span className="pr-sub">{i.name}</span><span className="task-key">{i.key}</span>
            {i.target_date && <time dateTime={i.target_date}>{dueWords(i.target_date, today)}</time>}
            {LEVEL[i.priority] && <Bars level={LEVEL[i.priority]!} />}
            </a>
          </div>)}
        </section>)}
      </div>
      </div>
      {id ? <TaskDetail key={id} wide={wide} id={id} feed={feed} act={act} hidePending={hidePending} /> : wide && <TaskSummary feed={feed} today={today} />}
      {toast}
    </section>
  );
}

function TaskDetail({ wide, ...props }: React.ComponentProps<typeof TaskPane> & { wide: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = dialog.current;
    if (!el) return;
    el.showModal();
    return () => el.close();
  }, [wide]);
  if (wide) return <TaskPane {...props} />;
  return <dialog className="task-sheet" ref={dialog} aria-label="Open task" onCancel={e => { e.preventDefault(); location.hash = 'tasks'; }}
    onClick={e => { if (e.target === e.currentTarget && e.clientY < e.currentTarget.getBoundingClientRect().top) location.hash = 'tasks'; }}>
    <TaskPane {...props} />
  </dialog>;
}
