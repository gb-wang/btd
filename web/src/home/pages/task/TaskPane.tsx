import { useEffect, useState } from 'react';
import { isClosedGroup, PRIORITIES, type Priority, type WorkItemActivity, type WorkItemFeed } from '@btd/shared/work-items';
import { PRIORITY_TITLES } from '../../../ui/items/model';
import type { ItemPatch } from '../../../ui/items/store';
import { addDays } from '../../../ui/calendar/model';
import { pageData } from '../data';
import { dueWords } from './TaskViews';
import { groupTasks } from '../model';
import type { useToast } from '../parts';

export function TaskSummary({ feed, today }: { feed: WorkItemFeed | null; today: string }) {
  const upcoming = addDays(today, 3);
  const groups = { Late: [], 'Next 3 days': [] } as Record<string, WorkItemFeed['items']>;
  let count = 0;
  for (const task of feed ? groupTasks(feed, 'all', today).flatMap(g => g.open) : []) {
    const date = task.target_date;
    if (date && date <= today) count++;
    if (date && date !== today && date <= upcoming) groups[date < today ? 'Late' : 'Next 3 days']!.push(task);
  }
  return <aside className="task-pane" aria-label="Task summary">
    <h2 className="task-eyebrow">Today, {new Date(today + 'T12:00:00').toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })}</h2>
    <p className="task-count"><strong>{count}</strong> need you today</p>
    {Object.entries(groups).map(([title, tasks]) => <section key={title} data-late={title === 'Late' || undefined}>
      <h3>{title} <small>{tasks.length}</small></h3>
      {tasks.length ? tasks.sort((a,b) => a.target_date!.localeCompare(b.target_date!)).slice(0,5).map(t =>
        <a className="task-summary-row" key={t.id} href={`#tasks/${t.id}`}><small>{dueWords(t.target_date!, today)}</small> · {t.name}</a>
      ) : <p>{feed ? 'None scheduled' : 'Loading…'}</p>}
    </section>)}
    <p>Pick a task to see it here.</p>
  </aside>;
}

type Act = ReturnType<typeof useToast>['act'];
export function TaskPane({ id, feed, act, hidePending, returnTo = 'tasks' }: { returnTo?: 'calendar' | 'tasks'; id: string; feed: WorkItemFeed | null; act: Act; hidePending: (id: string, hide: boolean) => void }) {
  const { store, items } = pageData();
  const item = feed?.items.find(t => t.id === id);
  const [error, setError] = useState('');
  const [history, setHistory] = useState<WorkItemActivity[] | null>(null);
  const [historyError, setHistoryError] = useState(false);
  useEffect(() => {
    let active = true;
    store.api.workItem(id).then(detail => {
      if (active) { setHistory(detail.activity); setHistoryError(false); }
    }).catch(() => { if (active) setHistoryError(true); });
    return () => { active = false; };
  }, [store, id, item?.updated_at]);
  const patch = async (changes: ItemPatch) => {
    const result = await items.update(id, changes);
    setError(result ? '' : 'Could not save this change. Please try again.');
  };
  const takeOffList = (deleting: boolean) => void act(deleting ? 'Deleting task in 6 seconds' : 'Task archived', async () => {
    if (!deleting) {
      if (!await items.archive(id)) throw new Error('Could not archive task');
      location.hash = returnTo;
      return async () => { await store.api.workItemWrite('restore', { id }); await items.refresh(); };
    }
    // Deleting on the server detaches children, so send it only after Undo expires.
    hidePending(id, true);
    location.hash = returnTo;
    let committed = false;
    const timer = window.setTimeout(async () => {
      committed = true;
      const removed = await items.remove(id);
      hidePending(id, false);
      if (!removed) void act('Could not delete task', async () => {});
    }, 6000);
    return async () => {
      if (committed) throw new Error('The delete window has ended');
      window.clearTimeout(timer);
      hidePending(id, false);
    };
  });
  const closed = isClosedGroup(feed?.states.find(s => s.id === item?.state_id)?.group ?? 'backlog');
  const children = feed?.items.filter(t => t.parent_id === id) ?? [];
  const closedStates = new Set(feed?.states.filter(s => isClosedGroup(s.group)).map(s => s.id));
  const byId = new Map(feed?.items.map(t => [t.id, t]));
  const parents = feed?.items.filter(t => {
    if (t.project_id !== item?.project_id || t.archived_at) return false;
    const seen = new Set([id]);
    for (let ancestor = byId.get(t.id); ancestor; ancestor = byId.get(ancestor.parent_id ?? '')) {
      if (seen.has(ancestor.id)) return false;
      seen.add(ancestor.id);
    }
    return true;
  });
  const labels = feed?.labels.filter(l => l.project_id === item?.project_id) ?? [];
  return <section className="task-pane task-editor" aria-label="Task details">
    <a href={'#' + returnTo} className="task-back">Back</a>
    {feed && item ? <>
      <small>{item.key}</small>
      <input className="task-name" key={item.name} aria-label="Name" defaultValue={item.name} onKeyDown={e => {
        if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); e.currentTarget.blur(); }
      }} onBlur={e => {
        const name = e.target.value.trim();
        if (name && name !== item.name) void patch({ name });
        else e.target.value = item.name;
      }} />
      <div className="task-properties">
        <label>Project<select aria-label="Project" value={item.project_id} onChange={e => void patch({ project_id: e.target.value })}>
          {feed.projects.filter(p => !p.archived_on).map(p => <option value={p.id} key={p.id}>{p.name}</option>)}</select></label>
        <label>State<select aria-label="State" value={item.state_id} onChange={e => void patch({ state_id: e.target.value })}>
          {feed.states.filter(s => s.project_id === item.project_id).map(s => <option value={s.id} key={s.id}>{s.name}</option>)}</select></label>
        <label>Priority<select aria-label="Priority" value={item.priority} onChange={e => void patch({ priority: e.target.value as Priority })}>
          {PRIORITIES.map(p => <option value={p} key={p}>{PRIORITY_TITLES[p]}</option>)}</select></label>
        <label>Due date<input type="date" value={item.target_date ?? ''} onChange={e => void patch({ target_date: e.target.value || null })} /></label>
        <label>Start date<input type="date" value={item.start_date ?? ''} onChange={e => void patch({ start_date: e.target.value || null })} /></label>
        <label>Parent<select aria-label="Parent" value={item.parent_id ?? ''} onChange={e => void patch({ parent_id: e.target.value || null })}>
          <option value="">None</option>{parents?.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
        {!!children.length && <div className="task-progress"><span>Progress</span><span className="task-dashes" aria-hidden="true">
          {children.map(t => <i key={t.id} data-done={closedStates.has(t.state_id)} />)}</span>
          {children.filter(t => closedStates.has(t.state_id)).length} of {children.length}</div>}
      </div>
      <label>Description<textarea aria-label="Description" key={item.description} defaultValue={item.description} placeholder="Add a description" onBlur={e => {
        if (e.target.value !== item.description) void patch({ description: e.target.value });
      }} /></label>
      <fieldset><legend>Labels</legend>{labels.length ? labels.map(l => <label key={l.id}><input type="checkbox" checked={item.label_ids.includes(l.id)}
        onChange={e => void patch({ label_ids: e.target.checked ? [...item.label_ids, l.id] : item.label_ids.filter(id => id !== l.id) })} /> {l.name}</label>) : <p>No project labels</p>}</fieldset>
      <section><h3>Subtasks <small>{children.length}</small></h3>{children.length ? children.map(t => <a className="task-summary-row" href={`#tasks/${t.id}`} key={t.id}>{t.name}</a>) : <p>No subtasks</p>}</section>
      <section><h3>History</h3>{historyError ? <p>History unavailable</p> : history?.length ? <ol className="task-history" tabIndex={0} aria-label="Task history">
        {history.map(a => <li key={a.id}>{a.verb === 'updated' && a.field ? `Changed ${a.field.replaceAll('_', ' ')}` : a.verb}
          {' · '}<time dateTime={a.created_at}>{new Date(a.created_at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</time></li>)}
      </ol> : <p>{history ? 'No changes recorded' : 'Loading history…'}</p>}</section>
      <div className="task-actions"><button disabled={!closed} title={closed ? undefined : 'Complete or cancel this task to archive it'} onClick={() => takeOffList(false)}>Archive</button>
        <button onClick={() => takeOffList(true)}>Delete</button></div>
      {error && <p role="alert">{error}</p>}
    </> : <p>{feed ? 'Task unavailable' : 'Loading task…'}</p>}
  </section>;
}
