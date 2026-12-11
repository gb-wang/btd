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
import { Bars, Ring, useWide, useFilterWash, usePageEnter, useToast } from './parts';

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
  const wide = useWide('(min-width: 1100px)');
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
  const [line, setLine] = useState('');
  const { toast, act } = useToast();
  const rootRef = useRef<HTMLElement>(null);
  const { navRef, indRef } = useFilterWash(filter);
  const today = localDay();
  const groups = useMemo(() => feed ? groupTasks(feed, filter, today) : [], [feed, filter, today]);
  usePageEnter(rootRef, `${filter}:${feed !== null}`);
  const capture = useMemo(() => feed && line.trim() ? parseCapture(line, { projects: feed.projects, states: feed.states, labels: feed.labels,
    defaultProject: feed.projects.find((p) => !p.archived_on)?.id ?? null, today }) : null, [feed, line, today]);

  const add = async () => {
    if (!feed || !capture) return;
    const input = capturedItem(capture, { projectId: capture.projectId ?? feed.projects.find((p) => !p.archived_on)?.id ?? null }, feed.states);
    if (!input) return;
    await act(`Added: ${input.name}`, async () => { const made = await items.create(input); setLine(''); if (made) return async () => { await items.archive(made.id); }; });
  };
  const finish = (i: WorkItem) => {
    const done = feed?.states.find((s) => s.project_id === i.project_id && s.group === 'completed');
    if (done) void act(`Done: ${i.name}`, async () => { await items.update(i.id, { state_id: done.id }); return async () => { await items.update(i.id, { state_id: i.state_id }); }; });
  };

  return (
    <section className="pg" data-page="tasks" data-slot="tasks" aria-label="All tasks" ref={rootRef}>
      <div className="task-list-column" hidden={!wide && !!id} onClickCapture={e => {
        const link = (e.target as Element).closest('a');
        if (link) returnTo.current = link;
      }}>
      <header className="pg-head"><h1>All tasks</h1></header>
      <form className="pg-add" onSubmit={(e) => { e.preventDefault(); void add(); }}>
        <input aria-label="Add a task" placeholder="Add a task: due: fri !! #project" value={line} onChange={(e) => setLine(e.target.value)} />
        {capture && <span className="pg-chips" aria-live="polite">{capture.tokens.filter((t) => t.ok).map((t) => <span key={t.start} className="pg-chip" data-k={t.kind}>{t.display}</span>)}</span>}
      </form>
      <nav className="pg-filters" aria-label="Task filters" ref={navRef}>
        {TASK_FILTERS.map(([id, label]) => <button key={id} type="button" aria-pressed={filter === id} onClick={() => setFilter(id)}>{label}</button>)}
        <i className="ind" aria-hidden="true" ref={indRef} />
      </nav>
      <div className="pg-list">
        {!feed && <p className="pg-note">Loading tasks…</p>}
        {feed && !groups.length && <p className="pg-note">No open tasks here.</p>}
        {groups.map((g) => <section key={g.project.id} data-project={g.project.identifier} aria-labelledby={`p-${g.project.id}`}>
          <h2 id={`p-${g.project.id}`} className="pg-day pg-proj"><Ring value={g.total ? g.done / g.total : 0} label={`${g.done} of ${g.total} done`} />
            <span>{g.project.name}</span><span className="faint mono">{g.done}/{g.total}</span></h2>
          {g.open.map((i) => <div key={i.id} className="pr" data-row={i.id} data-u={urgencyFor(i.target_date, today)}>
            <button type="button" className="pr-check" aria-label={`Done: ${i.name}`} onClick={() => finish(i)}>
              <svg viewBox="0 0 14 14" aria-hidden="true"><circle cx="7" cy="7" r="5.5" /><path d="M4.2 7.2l2 2 3.8-4" /></svg>
            </button>
            <a className="pr-open" href={`#tasks/${i.id}`} aria-current={id === i.id ? 'page' : undefined}>
            <span className="pr-main"><span className="pr-sub">{i.name}</span>
              <span className="pr-snip mono">{i.key}{i.target_date ? ` · due ${i.target_date}` : ''}</span></span>
            {LEVEL[i.priority] && <Bars level={LEVEL[i.priority]!} />}
            </a>
          </div>)}
        </section>)}
      </div>
      </div>
      {id ? <TaskPane key={id} id={id} feed={feed} act={act} hidePending={hidePending} /> : wide && <TaskSummary feed={feed} today={today} />}
      {toast}
    </section>
  );
}
