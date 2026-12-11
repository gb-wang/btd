import { useState } from 'react';
import { isClosedGroup, PRIORITIES, type Priority, type WorkItemFeed } from '@btd/shared/work-items';
import { PRIORITY_TITLES } from '../../../ui/items/model';
import type { ItemPatch } from '../../../ui/items/store';
import { addDays } from '../../../ui/calendar/model';
import { pageData } from '../data';
import { groupTasks } from '../model';
import type { useToast } from '../parts';

export function TaskSummary({ feed, today }: { feed: WorkItemFeed | null; today: string }) {
  const upcoming = addDays(today, 7);
  const groups = { Overdue: [], 'Due today': [], 'Next 7 days': [] } as Record<string, WorkItemFeed['items']>;
  for (const task of feed ? groupTasks(feed, 'all', today).flatMap(g => g.open) : []) {
    const date = task.target_date;
    if (date && date <= upcoming) groups[date < today ? 'Overdue' : date === today ? 'Due today' : 'Next 7 days']!.push(task);
  }
  return <aside className="task-pane" aria-label="Task summary">
    <h2>Schedule</h2>
    {Object.entries(groups).map(([title, tasks]) => <section key={title}>
      <h3>{title} <small>{tasks.length}</small></h3>
      {tasks.length ? tasks.sort((a,b) => a.target_date!.localeCompare(b.target_date!)).slice(0,5).map(t =>
        <a className="task-summary-row" key={t.id} href={`#tasks/${t.id}`}>{t.name}<small>{t.target_date}</small></a>
      ) : <p>{feed ? 'None scheduled' : 'Loading…'}</p>}
    </section>)}
  </aside>;
}

type Act = ReturnType<typeof useToast>['act'];
export function TaskPane({ id, feed, act, hidePending }: { id: string; feed: WorkItemFeed | null; act: Act; hidePending: (id: string, hide: boolean) => void }) {
  const { store, items } = pageData();
  const item = feed?.items.find(t => t.id === id);
  const [error, setError] = useState('');
  const patch = async (changes: ItemPatch) => {
    const result = await items.update(id, changes);
    setError(result ? '' : 'Could not save this change. Please try again.');
  };
  const takeOffList = (deleting: boolean) => void act(deleting ? 'Deleting task in 6 seconds' : 'Task archived', async () => {
    if (!deleting) {
      if (!await items.archive(id)) throw new Error('Could not archive task');
      location.hash = 'tasks';
      return async () => { await store.api.workItemWrite('restore', { id }); await items.refresh(); };
    }
    // Deleting on the server detaches children, so send it only after Undo expires.
    hidePending(id, true);
    location.hash = 'tasks';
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
  const labels = feed?.labels.filter(l => l.project_id === item?.project_id) ?? [];
  return <section className="task-pane task-editor" aria-label="Task details">
    <a href="#tasks" className="task-back">Back</a>
    {feed && item ? <>
      <small>{item.key}</small>
      <input className="task-name" key={item.name} aria-label="Name" defaultValue={item.name} onBlur={e => {
        const name = e.target.value.trim();
        if (name && name !== item.name) void patch({ name });
        else e.target.value = item.name;
      }} />
      <label>Description<textarea aria-label="Description" key={item.description} defaultValue={item.description} placeholder="Add a description" onBlur={e => {
        if (e.target.value !== item.description) void patch({ description: e.target.value });
      }} /></label>
      <div className="task-properties">
        <label>Project<select aria-label="Project" value={item.project_id} onChange={e => void patch({ project_id: e.target.value })}>
          {feed.projects.filter(p => !p.archived_on).map(p => <option value={p.id} key={p.id}>{p.name}</option>)}</select></label>
        <label>State<select aria-label="State" value={item.state_id} onChange={e => void patch({ state_id: e.target.value })}>
          {feed.states.filter(s => s.project_id === item.project_id).map(s => <option value={s.id} key={s.id}>{s.name}</option>)}</select></label>
        <label>Priority<select aria-label="Priority" value={item.priority} onChange={e => void patch({ priority: e.target.value as Priority })}>
          {PRIORITIES.map(p => <option value={p} key={p}>{PRIORITY_TITLES[p]}</option>)}</select></label>
        <label>Due date<input type="date" value={item.target_date ?? ''} onChange={e => void patch({ target_date: e.target.value || null })} /></label>
      </div>
      <fieldset><legend>Labels</legend>{labels.length ? labels.map(l => <label key={l.id}><input type="checkbox" checked={item.label_ids.includes(l.id)}
        onChange={e => void patch({ label_ids: e.target.checked ? [...item.label_ids, l.id] : item.label_ids.filter(id => id !== l.id) })} /> {l.name}</label>) : <p>No project labels</p>}</fieldset>
      <section><h3>Subtasks <small>{children.length}</small></h3>{children.length ? children.map(t => <a className="task-summary-row" href={`#tasks/${t.id}`} key={t.id}>{t.name}</a>) : <p>No subtasks</p>}</section>
      <div className="task-actions"><button disabled={!closed} title={closed ? undefined : 'Complete or cancel this task to archive it'} onClick={() => takeOffList(false)}>Archive</button>
        <button onClick={() => takeOffList(true)}>Delete</button></div>
      {error && <p role="alert">{error}</p>}
    </> : <p>{feed ? 'Task unavailable' : 'Loading task…'}</p>}
  </section>;
}
