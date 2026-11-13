/**
 * The dashboard: the health of every part, the day's numbers, an add box, and the work
 * items that need attention (due, in progress, next). It answers "what now?" without a
 * click; the health board is first because an unhappy part changes what to do next.
 */
import { useState, useSyncExternalStore } from 'react';
import { isClosedGroup, type WorkItem, type WorkItemFeed } from '@btd/shared/work-items';
import type { HealthPart } from '../api';
import type { Store } from '../store';
import type { ItemsStore } from './items/store';
import { dueLabel, localDay, toggledState, PRIORITY_TITLES } from './items/model';
import { PriorityIcon, StateIcon } from './items/properties';
import { Metric, Select } from './primitives';
import { LoadingDots, PieGauge } from './geist';
import { TaskInput } from './items/TaskInput';

/** Each part's status as a Pie Gauge: full when working, half to watch, an empty red ring when down. */
const GAUGE: Record<HealthPart['status'], { value: number; color: string; word: string }> = {
  ok: { value: 100, color: 'var(--geist-green-900)', word: 'Working' }, warn: { value: 50, color: 'var(--geist-amber-900)', word: 'Needs attention' },
  bad: { value: 0, color: 'var(--geist-red-900)', word: 'Down' }, unknown: { value: 0, color: 'var(--geist-gray-700)', word: 'Unknown' },
};

export function Dashboard({ store, feed, items, go }: { store: Store; feed: WorkItemFeed; items: ItemsStore; go: (hash: string) => void }) {
  const health = useSyncExternalStore(store.subscribe.bind(store), () => store.current).health;
  const today = localDay();
  const states = new Map(feed.states.map((s) => [s.id, s]));
  const open = feed.items.filter((i) => !isClosedGroup(states.get(i.state_id)?.group ?? 'backlog'));
  const overdue = open.filter((i) => i.target_date && i.target_date < today);
  const dueToday = open.filter((i) => i.target_date === today);
  const started = open.filter((i) => states.get(i.state_id)?.group === 'started' && !(i.target_date && i.target_date <= today));
  const next = open.filter((i) => i.target_date && i.target_date > today && states.get(i.state_id)?.group !== 'started')
    .sort((a, b) => a.target_date!.localeCompare(b.target_date!)).slice(0, 5);
  const parts = health?.parts ?? [];
  const bad = parts.filter((p) => p.status === 'bad').length, warn = parts.filter((p) => p.status === 'warn').length, quiet = parts.filter((p) => p.status === 'unknown').length;

  return (
    <div className="h-full overflow-y-auto">
      <header className="btd-toolbar"><h2>Dashboard</h2></header>
      <div className="mx-auto max-w-5xl space-y-6 p-4 md:p-6">
        <section aria-label="Health" className="btd-panel overflow-hidden">
          <header className="flex items-center gap-2 border-b border-subtle px-4 py-2.5">
            <h2 className="text-body-sm-medium text-primary">Health</h2><span className="flex-1" />
            <span className="flex items-center gap-2 text-caption-sm-regular text-secondary">
              {!health ? <LoadingDots>Checking</LoadingDots> : <>
                {parts.length > 0 && <PieGauge value={(parts.filter((p) => p.status === 'ok').length / parts.length) * 100} color={bad ? 'var(--geist-red-900)' : warn ? 'var(--geist-amber-900)' : 'var(--geist-green-900)'} />}
                {bad ? `${bad} part${bad > 1 ? 's' : ''} down` : warn ? `${warn} part${warn > 1 ? 's' : ''} to watch` : quiet ? `${quiet} part${quiet > 1 ? 's' : ''} not reporting yet` : parts.length ? 'All parts healthy' : 'No answer'}</>}
            </span>
          </header>
          <div className="grid divide-subtle md:grid-cols-5 md:divide-x">
            {parts.map((part) => (
              <button key={part.id} type="button" disabled={!part.action} onClick={() => part.action && go('#' + part.action.replace('/', '').replace('tasks', 'items'))}
                className="flex items-start gap-2 px-4 py-3 text-left enabled:hover:bg-layer-1-hover">
                <span className="mt-0.5"><PieGauge value={GAUGE[part.status].value} color={GAUGE[part.status].color} label={GAUGE[part.status].word} /></span>
                <span className="min-w-0 flex-1"><span className="block text-body-sm-medium text-primary">{part.name}</span>
                  <span className="block text-caption-sm-regular text-secondary">{part.detail}</span></span>
                {part.value && <span className="shrink-0 text-caption-sm-regular text-tertiary">{part.value}</span>}
              </button>
            ))}
          </div>
        </section>

        <section aria-label="Numbers" className="btd-metrics grid-cols-2 md:grid-cols-4">
          <Figure label="Overdue" value={overdue.length} detail={overdue.length ? 'Needs a new date' : 'All clear'} tone={overdue.length ? 'text-danger-primary' : undefined} onClick={() => go('#items')} />
          <Figure label="Due today" value={dueToday.length} detail={dueToday.length ? 'Today' : 'Nothing today'} tone={dueToday.length ? 'text-icon-warning-primary' : undefined} onClick={() => go('#calendar')} />
          <Figure label="In progress" value={open.filter((i) => states.get(i.state_id)?.group === 'started').length} detail="Started" onClick={() => go('#items')} />
          <Figure label="Open" value={open.length} detail={`${open.filter((i) => states.get(i.state_id)?.group === 'backlog').length} in backlog`} onClick={() => go('#items')} />
        </section>

        <AddBox feed={feed} items={items} />

        <section aria-label="Work items" className="btd-panel overflow-hidden">
          <header className="flex items-center border-b border-subtle px-4 py-2.5">
            <h2 className="text-body-sm-medium text-primary">Work items</h2><span className="flex-1" />
            <button type="button" onClick={() => go('#items')} className="text-caption-sm-medium text-secondary hover:text-primary">All items</button>
          </header>
          <List title="Due" list={[...overdue, ...dueToday]} feed={feed} items={items} go={go} today={today} />
          <List title="In progress" list={started} feed={feed} items={items} go={go} today={today} />
          <List title="Next" list={next} feed={feed} items={items} go={go} today={today} />
          {!overdue.length && !dueToday.length && !started.length && !next.length && <p className="px-4 py-6 text-body-sm-regular text-secondary">Nothing due and nothing in progress.</p>}
        </section>
      </div>
    </div>
  );
}

function Figure({ label, value, detail, tone, onClick }: { label: string; value: number; detail: string; tone?: string; onClick: () => void }) {
  return <Metric label={label} value={value} detail={detail} tone={tone} onClick={onClick} />;
}

function List({ title, list, feed, items, go, today }: { title: string; list: WorkItem[]; feed: WorkItemFeed; items: ItemsStore; go: (hash: string) => void; today: string }) {
  if (!list.length) return null;
  return (
    <div>
      <h3 className="px-4 pb-1 pt-3 text-caption-sm-medium text-tertiary">{title} · {list.length}</h3>
      {list.map((item) => {
        const state = feed.states.find((s) => s.id === item.state_id);
        const project = feed.projects.find((p) => p.id === item.project_id);
        const due = item.target_date ? dueLabel(item.target_date, today) : null;
        return (
          <div key={item.id} className="flex items-center gap-2.5 px-4 py-1.5 hover:bg-layer-1-hover">
            <button type="button" aria-label={`Mark ${item.key} done`} onClick={() => { const s = toggledState(item, feed.states); if (s) void items.update(item.id, { state_id: s }); }}><StateIcon state={state} /></button>
            <button type="button" onClick={() => go(`#items/${item.id}`)} className="min-w-0 flex-1 truncate text-left text-body-sm-regular text-primary">
              <span className="mr-2 text-caption-sm-regular text-tertiary">{item.key}</span>{item.name}</button>
            {item.priority !== 'none' && <span title={PRIORITY_TITLES[item.priority]}><PriorityIcon priority={item.priority} /></span>}
            {project && <span className="hidden text-caption-sm-regular text-secondary md:inline">{project.name}</span>}
            {due && <span className={`text-caption-sm-regular ${due.overdue ? 'text-danger-primary' : 'text-secondary'}`}>{due.text}</span>}
          </div>
        );
      })}
    </div>
  );
}

/** The task input: a line with its syntax, into the remembered project. A refused add keeps the line. */
function AddBox({ feed, items }: { feed: WorkItemFeed; items: ItemsStore }) {
  const projects = feed.projects.filter((p) => !p.archived_on);
  const [projectId, setProjectId] = useState(() => localStorage.getItem('btd.add.project') ?? '');
  const project = projects.find((p) => p.id === projectId) ?? projects[0];
  if (!project) return <p className="rounded-lg border border-subtle px-4 py-3 text-body-sm-regular text-secondary">Add a project in Settings › Projects &amp; rules to add work items.</p>;
  return (
    <section aria-label="Add a work item" className="btd-panel p-4">
      <TaskInput feed={feed} defaultProject={project.id} today={localDay()} label="Add a work item" placeholder="Add a work item, e.g. Review notes #design !high @fri"
        onCreate={async (c) => {
          if (c.projectId !== project.id) { setProjectId(c.projectId); localStorage.setItem('btd.add.project', c.projectId); }
          return !!await items.create({ project_id: c.projectId, name: c.name, target_date: c.targetDate, start_date: c.startDate,
            ...(c.stateId ? { state_id: c.stateId } : {}), ...(c.priority ? { priority: c.priority } : {}), ...(c.labelIds.length ? { label_ids: c.labelIds } : {}) });
        }}
        suffix={<Select aria-label="Default project" value={project.id} onChange={(e) => { setProjectId(e.target.value); localStorage.setItem('btd.add.project', e.target.value); }} className="btd-inline-select">
          {projects.map((p) => <option key={p.id} value={p.id}>{p.identifier}</option>)}
        </Select>} />
    </section>
  );
}
