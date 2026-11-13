/**
 * The bot's panel beside the chat, as rakazo opens a bot's settings beside its thread:
 * Now (what it is doing), Tasks (its Hermes kanban board), Memory (MEMORY.md, USER.md,
 * SOUL.md) and About (role, skills). Everything is read from Hermes when the tab opens
 * and again on demand; kanban and SOUL can be written.
 */
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Menu, MenuTrigger, MenuContent, MenuItem } from '@makeplane/propel/components/menu';
import { AddOutline, ChevronDownOutline, CloseOutline, MoreHorizontalOutline, RefreshOutline } from '@makeplane/propel/icons';
import { KANBAN_MOVES, type AgentActivity, type AgentMemory, type AgentProfile, type AgentSkill, type KanbanBoard, type KanbanTask, type KanbanTaskDetail } from '@btd/shared/agents';
import type { BtdClient } from '../../api';
import { Button, IconButton, Input, Textarea } from '../primitives';
import { Badge, LoadingDots, Tabs } from '../geist';
import { confirmAction } from '../banners';
import { Markdown, Section } from './Thread';
import { formatDay, formatTime, isLive, relativeTime, sessionTitle } from './model';

export type PanelTab = 'now' | 'tasks' | 'memory' | 'about';
const TABS = [{ value: 'now', label: 'Now' }, { value: 'tasks', label: 'Tasks' }, { value: 'memory', label: 'Memory' }, { value: 'about', label: 'About' }] as const;
const message = (error: unknown) => error instanceof Error ? error.message : String(error);

/** Loads `read` for the profile, again when `key` changes or `refresh` is called. */
function useRemote<T>(read: () => Promise<T>, key: string) {
  const [state, setState] = useState<{ data: T | null; error: string | null; loading: boolean }>({ data: null, error: null, loading: true });
  const load = useCallback(() => { setState((s) => ({ ...s, loading: true })); read().then((data) => setState({ data, error: null, loading: false })).catch((e) => setState({ data: null, error: message(e), loading: false })); }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [load]);
  return { ...state, refresh: load };
}

type Props = { api: () => BtdClient; profile: AgentProfile; tab: PanelTab; onTab: (tab: PanelTab) => void; onClose: () => void; onOpenSession: (profile: string, id: string) => void };

export function BotPanel({ api, profile, tab, onTab, onClose, onOpenSession }: Props) {
  return <aside className="btd-bot-panel" aria-label={`${profile.label}'s panel`}>
    <header className="btd-bot-panel-head">
      <span className="btd-bot-mark" style={{ background: profile.color }} aria-hidden>{profile.label.slice(0, 1).toUpperCase()}</span>
      <div className="min-w-0 flex-1"><h2 className="truncate">{profile.label}</h2><p className="truncate text-caption-sm-regular text-secondary">{profile.name === 'default' ? 'default profile' : profile.name}</p></div>
      <IconButton label="Close panel" onClick={onClose}><CloseOutline /></IconButton>
    </header>
    <Tabs label={`${profile.label} sections`} value={tab} options={TABS} onChange={(v) => onTab(v as PanelTab)}>
      <div className="btd-bot-panel-body">
        {tab === 'now' && <Now api={api} profile={profile} onOpenSession={onOpenSession} />}
        {tab === 'tasks' && <Kanban api={api} profile={profile} />}
        {tab === 'memory' && <Memory api={api} profile={profile} />}
        {tab === 'about' && <About api={api} profile={profile} />}
      </div>
    </Tabs>
  </aside>;
}

// ── Now ──────────────────────────────────────────────────────────────────

function Now({ api, profile, onOpenSession }: { api: () => BtdClient; profile: AgentProfile; onOpenSession: (profile: string, id: string) => void }) {
  const { data, error, loading, refresh } = useRemote<AgentActivity>(() => api().agentActivity(profile.name), profile.name);
  useEffect(() => { const timer = setInterval(() => { if (!document.hidden) refresh(); }, 15_000); return () => clearInterval(timer); }, [refresh]);
  if (error) return <p className="btd-panel-error" role="alert">{error}</p>;
  if (!data) return <p className="btd-panel-empty"><LoadingDots>Checking</LoadingDots></p>;
  const busy = (data.api.activeRuns ?? 0) > 0 || data.workers.length > 0 || data.liveSessions.length > 0;
  return <>
    <Section title={busy ? 'Working' : 'Idle'} action={<IconButton label="Check again" onClick={refresh} disabled={loading}><RefreshOutline /></IconButton>}>
      <dl className="btd-facts">
        <dt>Hermes</dt><dd>{data.api.reachable ? <>{data.api.gateway ?? 'running'}{data.api.version && <span className="text-secondary"> · {data.api.version}</span>}</> : <span className="text-danger-primary">{data.api.error ?? 'unreachable'}</span>}</dd>
        <dt>Turns running</dt><dd>{data.api.activeRuns ?? '—'}</dd>
        <dt>Checked</dt><dd>{new Date(data.checkedAt).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', second: '2-digit' })}</dd>
      </dl>
    </Section>
    <Section title="Live chats">
      {data.liveSessions.length ? <ul className="btd-panel-list">{data.liveSessions.map((s) => <li key={s.id}><button type="button" onClick={() => onOpenSession(s.profile, s.id)}><span className="btd-dot" aria-hidden /><span className="truncate">{sessionTitle(s)}</span><span className="text-secondary">{relativeTime(s.lastActive)}</span></button></li>)}</ul>
        : <p className="btd-panel-empty">No chat has spoken in the last 15 minutes.</p>}
    </Section>
    <Section title="Kanban workers">
      {data.workers.length ? <ul className="btd-panel-list">{data.workers.map((w) => <li key={w.runId}><span className="btd-dot" aria-hidden /><span className="truncate">{w.taskTitle}</span><span className="text-secondary">{w.startedAt ? relativeTime(w.startedAt) : ''}</span></li>)}</ul>
        : <p className="btd-panel-empty">{data.dashboard.reachable ? 'No task is running.' : data.dashboard.error}</p>}
    </Section>
    <Section title="Schedule">
      {data.cron.length ? <ul className="btd-panel-list">{data.cron.map((j) => <li key={j.id} data-off={!j.enabled || undefined}><span className="truncate">{j.name}</span><code>{j.schedule}</code><span className="text-secondary">{j.nextRunAt ? `next ${formatDay(j.nextRunAt)} ${formatTime(j.nextRunAt)}` : j.enabled ? '' : 'paused'}</span></li>)}</ul>
        : <p className="btd-panel-empty">{data.dashboard.reachable ? 'No scheduled jobs.' : 'Needs the dashboard.'}</p>}
    </Section>
  </>;
}

// ── Tasks ────────────────────────────────────────────────────────────────

function Kanban({ api, profile }: { api: () => BtdClient; profile: AgentProfile }) {
  const [board, setBoard] = useState<string | undefined>(undefined);
  const { data, error, loading, refresh } = useRemote<KanbanBoard>(() => api().agentKanban(profile.name, board), `${profile.name}|${board ?? ''}`);
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState('');
  const [hideDone, setHideDone] = useState(true);
  const [fault, setFault] = useState<string | null>(null);
  const act = async (run: () => Promise<unknown>) => { try { setFault(null); await run(); refresh(); } catch (e) { setFault(message(e)); } };
  const create = (e: FormEvent) => { e.preventDefault(); const t = title.trim(); if (!t) return; void act(() => api().createKanbanTask({ profile: profile.name, board: data?.board ?? undefined, title: t, assignee: profile.name })); setTitle(''); setAdding(false); };
  if (error) return <p className="btd-panel-error" role="alert">{error}</p>;
  if (!data) return <p className="btd-panel-empty"><LoadingDots>Loading the board</LoadingDots></p>;
  const columns = data.columns.filter((c) => !(hideDone && c.status === 'done' && c.tasks.length > 8));
  return <>
    <div className="btd-kanban-bar">
      {data.boards.length > 1 ? <Menu><MenuTrigger render={<button type="button" className="btd-kanban-board">{data.boards.find((b) => b.slug === data.board)?.name ?? data.board}<ChevronDownOutline className="size-3.5" /></button>} />
        <MenuContent>{data.boards.map((b) => <MenuItem key={b.slug} label={b.name} secondaryText={`${b.total}`} selected={b.slug === data.board} onClick={() => setBoard(b.slug)} />)}</MenuContent></Menu>
        : <span className="text-body-sm-medium">{data.boards[0]?.name ?? 'Board'}</span>}
      <span className="flex-1" />
      <label className="btd-kanban-toggle"><input type="checkbox" checked={hideDone} onChange={(e) => setHideDone(e.target.checked)} /> Fold long Done</label>
      <IconButton label="Reload board" onClick={refresh} disabled={loading}><RefreshOutline /></IconButton>
      <Button tone="primary" onClick={() => setAdding(true)}><AddOutline className="size-3.5" aria-hidden />Task</Button>
    </div>
    {fault && <p className="btd-panel-error" role="alert">{fault}</p>}
    {adding && <form className="btd-kanban-add" onSubmit={create}><Input autoFocus value={title} onChange={(e) => setTitle(e.target.value)} placeholder={`A task for ${profile.label}`} aria-label="Task title" onKeyDown={(e) => { if (e.key === 'Escape') setAdding(false); }} /><Button type="submit" tone="primary" disabled={!title.trim()}>Add</Button><Button tone="quiet" onClick={() => setAdding(false)}>Cancel</Button></form>}
    <div className="btd-kanban">
      {columns.map((column) => <section key={column.status} className="btd-kanban-column" aria-label={column.label} data-status={column.status}>
        <header><span className="btd-kanban-dot" /><span>{column.label}</span><span className="text-secondary">{column.tasks.length}</span></header>
        {column.tasks.length === 0 && <p className="btd-kanban-empty">—</p>}
        {column.tasks.map((task) => <TaskCard key={task.id} task={task} assignees={data.assignees} onOpen={() => setOpen(task.id)}
          onMove={(status) => void act(() => api().updateKanbanTask({ profile: profile.name, board: data.board ?? undefined, id: task.id, status }))}
          onAssign={(assignee) => void act(() => api().updateKanbanTask({ profile: profile.name, board: data.board ?? undefined, id: task.id, assignee }))}
          onDelete={() => void (async () => { if (await confirmAction({ label: <>Delete “{task.title}” from the board?</>, confirm: 'Delete' })) await act(() => api().deleteKanbanTask(profile.name, task.id, data.board ?? undefined)); })()} />)}
      </section>)}
    </div>
    {open && <TaskDrawer api={api} profile={profile} board={data.board ?? undefined} id={open} onClose={() => { setOpen(null); refresh(); }} />}
  </>;
}
function TaskCard({ task, assignees, onOpen, onMove, onAssign, onDelete }: { task: KanbanTask; assignees: string[]; onOpen: () => void; onMove: (status: string) => void; onAssign: (assignee: string | null) => void; onDelete: () => void }) {
  const moves = KANBAN_MOVES[task.status] ?? [];
  return <article className="btd-kanban-card" data-priority={task.priority > 0 ? 'high' : task.priority < 0 ? 'low' : undefined}>
    <button type="button" className="btd-kanban-card-title" onClick={onOpen}>{task.title}</button>
    <div className="btd-kanban-card-meta">
      {task.assignee && <Badge>{task.assignee}</Badge>}{task.priority !== 0 && <span className="text-secondary">P{task.priority}</span>}
      {task.latestSummary && <span className="truncate text-secondary" title={task.latestSummary}>{task.latestSummary}</span>}
      <span className="flex-1" />
      <Menu><MenuTrigger render={<button type="button" className="btd-kanban-menu" aria-label={`Actions for ${task.title}`}><MoreHorizontalOutline className="size-4" /></button>} />
        <MenuContent align="end">
          {moves.map((m) => <MenuItem key={m} label={`Move to ${m}`} onClick={() => onMove(m)} />)}
          {assignees.map((a) => <MenuItem key={a} label={`Assign to ${a}`} selected={task.assignee === a} onClick={() => onAssign(a)} />)}
          <MenuItem label="Delete" onClick={onDelete} />
        </MenuContent></Menu>
    </div>
  </article>;
}
function TaskDrawer({ api, profile, board, id, onClose }: { api: () => BtdClient; profile: AgentProfile; board: string | undefined; id: string; onClose: () => void }) {
  const { data, error, refresh } = useRemote<KanbanTaskDetail>(() => api().agentKanbanTask(profile.name, id, board), `${profile.name}|${id}`);
  const [comment, setComment] = useState('');
  const [fault, setFault] = useState<string | null>(null);
  useEffect(() => { const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); }; window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key); }, [onClose]);
  const send = async (e: FormEvent) => { e.preventDefault(); if (!comment.trim()) return; try { await api().commentKanbanTask(profile.name, id, comment.trim(), board); setComment(''); refresh(); } catch (err) { setFault(message(err)); } };
  return <div className="btd-task-drawer" role="dialog" aria-label="Task">
    <header><h3 className="truncate">{data?.task.title ?? 'Task'}</h3>{data && <Badge>{data.task.status}</Badge>}<IconButton label="Close task" onClick={onClose}><CloseOutline /></IconButton></header>
    {error && <p className="btd-panel-error" role="alert">{error}</p>}
    {!data && !error && <p className="btd-panel-empty"><LoadingDots>Loading</LoadingDots></p>}
    {data && <div className="btd-task-body">
      {data.task.body && <Markdown text={data.task.body} profile={profile.name} api={api} />}
      {data.task.result && <Section title="Result"><Markdown text={data.task.result} profile={profile.name} api={api} /></Section>}
      {data.task.blockReason && <Section title="Blocked"><p>{data.task.blockReason}</p></Section>}
      {data.runs.length > 0 && <Section title="Runs"><ul className="btd-panel-list">{data.runs.map((r) => <li key={r.id}><Badge>{r.outcome ?? r.status ?? 'run'}</Badge><span className="truncate">{r.summary ?? r.error ?? (r.profile ? `by ${r.profile}` : '')}</span><span className="text-secondary">{r.startedAt ? relativeTime(r.startedAt) : ''}</span></li>)}</ul></Section>}
      <Section title={`Comments (${data.comments.length})`}>
        <ul className="btd-comments">{data.comments.map((c) => <li key={c.id}><span className="text-secondary">{c.author ?? 'someone'} · {formatDay(c.createdAt)} {formatTime(c.createdAt)}</span><Markdown text={c.body} profile={profile.name} api={api} /></li>)}</ul>
        <form className="btd-comment-form" onSubmit={send}><Textarea rows={2} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Add a comment" aria-label="Comment" /><Button type="submit" disabled={!comment.trim()}>Comment</Button></form>
        {fault && <p className="btd-panel-error" role="alert">{fault}</p>}
      </Section>
    </div>}
  </div>;
}

// ── Memory ───────────────────────────────────────────────────────────────

function Memory({ api, profile }: { api: () => BtdClient; profile: AgentProfile }) {
  const { data, error, loading, refresh } = useRemote<AgentMemory>(() => api().agentMemory(profile.name), profile.name);
  const [soul, setSoul] = useState<string | null>(null);
  const [fault, setFault] = useState<string | null>(null);
  if (error) return <p className="btd-panel-error" role="alert">{error}</p>;
  if (!data) return <p className="btd-panel-empty"><LoadingDots>Reading memory</LoadingDots></p>;
  const save = async () => { if (soul === null) return; try { await api().setAgentSoul(profile.name, soul); setSoul(null); setFault(null); refresh(); } catch (e) { setFault(message(e)); } };
  return <>
    <Section title="Provider" action={<IconButton label="Read again" onClick={refresh} disabled={loading}><RefreshOutline /></IconButton>}>
      <p className="text-body-sm-regular">{data.provider ? <>Recall by meaning through <strong>{data.provider}</strong></> : 'Notes only, no recall provider'}{data.providers.filter((p) => !p.active && p.installed).length > 0 && <span className="text-secondary"> · also installed: {data.providers.filter((p) => !p.active && p.installed).map((p) => p.name).join(', ')}</span>}</p>
    </Section>
    <Section title={`MEMORY.md · ${data.memory.entries.length} ${data.memory.entries.length === 1 ? 'note' : 'notes'}`}>
      {data.memory.entries.length ? <ol className="btd-memory-entries">{data.memory.entries.map((e) => <li key={e.index}><Markdown text={e.content} profile={profile.name} api={api} /></li>)}</ol>
        : <p className="btd-panel-empty">{data.memory.exists ? 'Empty.' : 'No MEMORY.md yet, or the dashboard could not read it.'}</p>}
      <p className="btd-panel-note">Hermes exposes these files read only here; the bot edits them itself. Ask it in chat to remember or forget something.</p>
    </Section>
    <Section title="USER.md">
      {data.user.content ? <Markdown text={data.user.content} profile={profile.name} api={api} /> : <p className="btd-panel-empty">Nothing written about you yet.</p>}
    </Section>
    <Section title="SOUL.md" action={soul === null ? <Button tone="quiet" onClick={() => setSoul(data.soul.content)}>Edit</Button> : <div className="flex gap-2"><Button tone="quiet" onClick={() => setSoul(null)}>Cancel</Button><Button tone="primary" onClick={() => void save()}>Save</Button></div>}>
      {soul === null ? (data.soul.content ? <Markdown text={data.soul.content} profile={profile.name} api={api} /> : <p className="btd-panel-empty">No SOUL.md.</p>)
        : <Textarea rows={14} value={soul} onChange={(e) => setSoul(e.target.value)} aria-label="SOUL.md" className="w-full font-mono text-caption-md-regular" />}
      {fault && <p className="btd-panel-error" role="alert">{fault}</p>}
    </Section>
  </>;
}

// ── About ────────────────────────────────────────────────────────────────

function About({ api, profile }: { api: () => BtdClient; profile: AgentProfile }) {
  const { data, error } = useRemote<{ skills: AgentSkill[] }>(() => api().agentSkills(profile.name), profile.name);
  return <>
    <Section title="Role">{profile.description ? <p className="text-body-sm-regular">{profile.description}</p> : <p className="btd-panel-empty">No description. Write one in Settings › Agents, or in the profile on the Hermes host.</p>}</Section>
    <Section title={`Skills${data ? ` · ${data.skills.length}` : ''}`}>
      {error && <p className="btd-panel-error">{error}</p>}
      {data && (data.skills.length ? <ul className="btd-skills">{data.skills.map((s) => <li key={s.name} data-off={!s.enabled || undefined}><strong>{s.name}</strong>{s.description && <span>{s.description}</span>}</li>)}</ul> : <p className="btd-panel-empty">No skills listed.</p>)}
      {!data && !error && <p className="btd-panel-empty"><LoadingDots>Loading</LoadingDots></p>}
    </Section>
    <Section title="Unread"><p className="text-body-sm-regular text-secondary">A green dot marks a chat that moved since you last opened it here, and the bot it belongs to. Opening the chat clears it.</p>{null}</Section>
  </>;
}
export { isLive };
