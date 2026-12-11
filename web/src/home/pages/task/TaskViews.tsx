import { useContext } from 'react';
import { TimerContext } from '../../../ui/timer/context';
import { menu } from '../../../ui/menu/ContextMenu';
import { copyText } from '../../../ui/menu/model';
import type { WorkItemFeed } from '@btd/shared/work-items';
import { groupTasks, TASK_FILTERS, type TaskFilter } from '../model';
import { Ring } from '../parts';

export function dueWords(date: string, today: string) {
  const days = Math.round((Date.parse(date) - Date.parse(today)) / 86_400_000);
  if (days < -1) return `${-days} days late`;
  if (days < 2) return ['yesterday', 'today', 'tomorrow'][days + 1];
  return new Date(date + 'T12:00:00').toLocaleDateString(undefined,
    days < 7 ? { weekday: 'short' } : { month: 'short', day: 'numeric' });
}

export function TaskViews({ feed, today, filter, project, choose, pick }: {
  feed: WorkItemFeed | null; today: string; filter: TaskFilter; project: string | null;
  choose: (filter: TaskFilter) => void; pick: (id: string) => void;
}) {
  const timer = useContext(TimerContext);
  const all = feed ? groupTasks(feed, 'all', today) : [];
  return <aside className="task-rail" aria-label="Task views">
    <h2>Views</h2>
    {TASK_FILTERS.map(([id, label]) => <button key={id} aria-pressed={!project && id === filter} onClick={() => choose(id)}>
      {label}<small>{feed ? groupTasks(feed, id, today).reduce((n, g) => n + g.open.length, 0) : 0}</small></button>)}
    <a href="#tasks/views/board">Saved filters and board</a>
    <h2>Projects</h2>
    {feed?.projects.filter(p => !p.archived_on).map(p => {
      const group = all.find(g => g.project.id === p.id);
      return <button key={p.id} aria-pressed={project === p.id} onClick={() => pick(p.id)}
        onContextMenu={menu(() => [
          { label: 'Open', run: () => pick(p.id) },
          { label: 'Start timer', disabled: !timer, run: () => timer?.start(p.identifier, null, '') },
          { label: 'Copy key', run: () => copyText(p.identifier) },
          { label: 'Project settings', run: () => { location.hash = '#settings/projects/projects/' + encodeURIComponent(p.identifier); } },
        ])}>
        <Ring value={group?.total ? group.done / group.total : 0} label={`${group?.done ?? 0} complete`} />
        {p.name}<small>{group?.open.length ?? 0}</small></button>;
    })}
  </aside>;
}
