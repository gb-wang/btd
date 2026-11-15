/**
 * The project timer at the foot of the sidebar: the running or paused session with its
 * time, Pause or Resume and Stop; or Start, which picks a project and optionally one of
 * its open work items, or a note. Stopping a session about an open work item asks
 * whether the item is done; only Done changes it.
 */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Popover, PopoverTrigger, PopoverContent } from '@makeplane/propel/components/popover';
import { Radio, RadioGroup } from '@ui-sdk/react/radio';
import { PlayFilled, PauseFilled, StopFilled } from '@makeplane/propel/icons';
import { isClosedGroup, type WorkItemFeed } from '@btd/shared/work-items';
import { projectKey } from '@btd/shared/projects';
import type { ItemsStore } from '../items/store';
import { toggledState } from '../items/model';
import { StateIcon } from '../items/properties';
import { worked, type TimerStore } from './store';
import { Button, IconButton, Input } from '../primitives';
import { menu } from '../menu/ContextMenu';

export const clockText = (seconds: number) => {
  const s = Math.floor(seconds), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}` : `${m}:${String(s % 60).padStart(2, '0')}`;
};

export function Timer({ timer, feed, items, compact }: { timer: TimerStore; feed: WorkItemFeed | null; items: ItemsStore; compact?: boolean }) {
  const view = useSyncExternalStore(timer.subscribe, timer.snapshot);
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 1000); return () => clearInterval(t); }, []);
  const active = view.state?.active ?? null;
  const project = active?.project ? feed?.projects.find((p) => projectKey(p.identifier) === projectKey(active.project!)) : undefined;
  const elsewhere = active?.status === 'running' && !timer.owned;
  // Only a timer started in this tab enters; one already running when the page loads is just there.
  const sawIdle = useRef(false);
  useEffect(() => { sawIdle.current = view.state !== null && !active; }, [view.state, active]);

  if (view.askDone && feed) {
    const item = feed.items.find((i) => i.id === view.askDone!.itemId);
    const open = item && !isClosedGroup(feed.states.find((s) => s.id === item.state_id)?.group ?? 'backlog');
    if (!open) { queueMicrotask(() => timer.dismissDone()); return null; }
    return (
      <div className="space-y-2 rounded-lg border border-subtle bg-layer-1 p-2.5" role="group" aria-label="Is it done?">
        <p className="text-caption-sm-regular text-secondary">Stopped. Is <span className="text-primary">{item.name}</span> done?</p>
        <div className="flex gap-1.5">
          <Button tone="primary"
            onClick={() => { const state = toggledState(item, feed.states); if (state) void items.update(item.id, { state_id: state }); timer.dismissDone(); }}>Done</Button>
          <Button onClick={() => timer.dismissDone()}>Not yet</Button>
        </div>
      </div>
    );
  }

  if (!active) return <StartTimer timer={timer} feed={feed} compact={compact} />;
  const entering = sawIdle.current;
  const seconds = worked(active, timer.now());
  const label = active.title || project?.name || (active.project ? '#' + active.project : 'Timer');
  return (
    <div className={`${entering ? 'btd-timer-enter ' : ''}rounded-lg border border-subtle bg-layer-1 ${compact ? 'p-1' : 'p-2.5'}`} aria-label="Project timer"
      onContextMenu={menu(() => [
        active.status === 'running' ? { label: 'Pause', disabled: elsewhere, run: () => timer.pause() } : { label: 'Resume', run: () => timer.resume() },
        { label: 'Stop', run: () => timer.stop() },
        active.itemId && { kind: 'separator' },
        active.itemId && { label: 'Open Work Item', run: () => { location.hash = `#items/${active.itemId}`; } },
      ])}>
      {!compact && (
        <div className="flex items-center gap-1.5">
          <span className="size-2 shrink-0 rounded-full" style={{ background: project?.color ?? 'var(--text-color-tertiary)' }} />
          <span className="min-w-0 truncate text-caption-sm-medium text-primary" title={label}>{label}</span>
        </div>
      )}
      <div className={`flex items-center gap-1 ${compact ? 'flex-col' : 'mt-1'}`}>
        <span className={`${compact ? 'text-caption-sm-medium' : 'btd-timer-clock'} tabular-nums ${active.status === 'paused' ? 'text-tertiary' : 'text-primary'}`} role="timer"
          title={active.status === 'paused' ? (active.pauseReason === 'away' ? 'Paused while away' : 'Paused') : elsewhere ? 'Running on another device' : 'Running'}>
          {clockText(seconds)}</span>
        {!compact && <span className="text-caption-sm-regular text-tertiary">{active.status === 'paused' ? (active.pauseReason === 'away' ? 'away' : 'paused') : elsewhere ? 'elsewhere' : ''}</span>}
        <span className="flex-1" />
        {active.status === 'running' && !elsewhere && (
          <IconButton label="Pause" disabled={view.busy} onClick={() => void timer.pause()}><PauseFilled /></IconButton>
        )}
        {active.status === 'paused' && (
          <IconButton label="Resume" disabled={view.busy} onClick={() => void timer.resume()}><PlayFilled /></IconButton>
        )}
        <IconButton label="Stop" disabled={view.busy} onClick={() => void timer.stop()}><StopFilled /></IconButton>
      </div>
      {view.error && !compact && <p role="alert" className="mt-1 text-caption-sm-regular text-danger-primary">{view.error}</p>}
    </div>
  );
}

function StartTimer({ timer, feed, compact }: { timer: TimerStore; feed: WorkItemFeed | null; compact?: boolean }) {
  const view = useSyncExternalStore(timer.subscribe, timer.snapshot);
  const [open, setOpen] = useState(false);
  const projects = (feed?.projects ?? []).filter((p) => !p.archived_on);
  const [projectId, setProjectId] = useState<string | null>(() => localStorage.getItem('btd.timer.project'));
  const project = projects.find((p) => p.id === projectId) ?? projects[0];
  const [text, setText] = useState('');
  const query = text.trim().toLowerCase();
  const candidates = (feed?.items ?? []).filter((i) => i.project_id === project?.id && !isClosedGroup(feed!.states.find((s) => s.id === i.state_id)?.group ?? 'backlog')
    && (!query || `${i.key} ${i.name}`.toLowerCase().includes(query)))
    .sort((a, b) => (a.target_date ?? '9999').localeCompare(b.target_date ?? '9999')).slice(0, 8);
  const go = async (itemId: string | null, title: string) => {
    if (!project) return;
    localStorage.setItem('btd.timer.project', project.id);
    if (await timer.start(project.identifier, itemId, title)) { setOpen(false); setText(''); }
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={
        <button type="button" disabled={!projects.length} title={projects.length ? 'Start a timer' : 'Add a project first'}
          aria-label="Start timer" className={`btd-button btd-button-secondary w-full ${compact ? 'btd-icon-button' : ''}`}>
          <PlayFilled className="size-3.5" />{!compact && 'Start timer'}
        </button>} />
      <PopoverContent side="top" align="start">
        <form className="w-[min(320px,calc(100vw-32px))] space-y-3 p-4" onSubmit={(e) => { e.preventDefault(); void go(candidates.length && query ? candidates[0]!.id : null, candidates.length && query ? '' : text.trim()); }}>
          <h3 className="text-body-sm-medium text-primary">Start timer</h3>
          <RadioGroup aria-label="Project" className="flex flex-wrap gap-1" value={project?.id ?? null} onValueChange={(id) => { if (id) setProjectId(id); }}>
            {projects.map((p) => (
              <Radio key={p.id} value={p.id} title={p.name}
                className="inline-flex items-center gap-1 rounded-md border border-subtle px-1.5 py-0.5 text-caption-sm-medium text-secondary data-checked:border-accent-strong data-checked:text-primary">
                <span className="size-1.5 rounded-full" style={{ background: p.color }} />{p.identifier}</Radio>
            ))}
          </RadioGroup>
          <Input autoFocus aria-label="Work item or note" placeholder="A work item, or a note" value={text} onChange={(e) => setText(e.target.value)} className="w-full" />
          <ul className="max-h-56 overflow-y-auto">
            {candidates.map((item) => (
              <li key={item.id}>
                <button type="button" onClick={() => void go(item.id, '')} className="flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left text-body-sm-regular hover:bg-layer-1-hover">
                  <StateIcon state={feed!.states.find((s) => s.id === item.state_id)} />
                  <span className="min-w-0 truncate text-primary">{item.name}</span>
                  <span className="ml-auto shrink-0 text-caption-sm-regular text-tertiary">{item.key}</span>
                </button>
              </li>
            ))}
          </ul>
          <Button type="submit" tone="primary" busy={view.busy} disabled={view.busy || !project} className="w-full max-w-full overflow-hidden text-ellipsis">
            {text.trim() && !(candidates.length && query) ? `Start with note “${text.trim()}”` : candidates.length && query ? `Start on ${candidates[0]!.key}` : `Start on ${project?.name ?? 'project'}`}
          </Button>
          {view.error && <p role="alert" className="text-caption-sm-regular text-danger-primary">{view.error}</p>}
        </form>
      </PopoverContent>
    </Popover>
  );
}
