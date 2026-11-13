/**
 * The side peek, laid out as Plane's (apps/web/components/issues/peek-overview): a header
 * with close, the key, copy link and the menu; the parent breadcrumb and the title; one row
 * of borderless pickers (state, priority, start, due) split by dividers; the description;
 * sub-work items; a Properties section of icon-and-label rows with the audit dates; and
 * the activity.
 */
import { useContext, useEffect, useState, type ReactNode } from 'react';
import { confirmAction } from '../banners';
import { Menu, MenuTrigger, MenuContent, MenuItem } from '@makeplane/propel/components/menu';
import { CloseOutline, MoreHorizontalOutline, ArchiveOutline, DeleteOutline, AddOutline, PlayFilled, LinkOutline, ParentOutline, LabelsOutline,
  CreatedAtOutline, UpdatedAtOutline, CompletedAtOutline, ChevronDownOutline, ActivityOutline } from '@makeplane/propel/icons';
import { TimerContext } from '../timer/context';
import type { WorkItemActivity, WorkItemFeed } from '@btd/shared/work-items';
import type { BtdClient } from '../../api';
import type { ItemsStore } from './store';
import { moveRow } from './motion';
import { DateMenu, LabelsMenu, ParentMenu, PriorityMenu, StateIcon, StateMenu, isClosed } from './properties';
import { PRIORITY_TITLES } from './model';
import { IconButton } from '../primitives';

type Props = { id: string; feed: WorkItemFeed; store: ItemsStore; api: () => BtdClient; onClose: () => void; onOpen: (id: string) => void };
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
const ago = (iso: string) => {
  const minutes = Math.round((Date.now() - Date.parse(iso)) / 60000);
  return minutes < 1 ? 'just now' : minutes < 60 ? `${minutes}m ago` : minutes < 1440 ? `${Math.round(minutes / 60)}h ago` : `${Math.round(minutes / 1440)}d ago`;
};

export function Peek({ id, feed, store, api, onClose, onOpen }: Props) {
  const item = feed.items.find((i) => i.id === id);
  const timer = useContext(TimerContext);
  const [activity, setActivity] = useState<WorkItemActivity[]>([]);
  const [name, setName] = useState(item?.name ?? '');
  const [description, setDescription] = useState(item?.description ?? '');
  const [newSub, setNewSub] = useState('');
  const [subsOpen, setSubsOpen] = useState(true);
  const [copied, setCopied] = useState(false);

  // History is read again whenever the item changes.
  useEffect(() => {
    let live = true;
    api().workItem(id).then((detail) => { if (live) setActivity(detail.activity); }).catch(() => { if (live) setActivity([]); });
    return () => { live = false; };
  }, [id, item?.updated_at, api]);
  useEffect(() => { setName(item?.name ?? ''); setDescription(item?.description ?? ''); }, [id, item?.name, item?.description]);
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (event.key === 'Escape' && !target?.closest('[role="menu"],[role="dialog"],dialog,input,textarea')) onClose();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [onClose]);

  if (!item) return null;
  const project = feed.projects.find((p) => p.id === item.project_id);
  const parent = item.parent_id ? feed.items.find((i) => i.id === item.parent_id) : undefined;
  const subs = feed.items.filter((i) => i.parent_id === item.id).sort((a, b) => a.sort_order - b.sort_order);
  const subsDone = subs.filter((s) => isClosed(s, feed.states)).length;
  const closed = isClosed(item, feed.states);
  const save = (patch: Parameters<ItemsStore['update']>[1]) => {
    const write = () => void store.update(item.id, patch);
    if ('state_id' in patch || 'priority' in patch || 'start_date' in patch || 'target_date' in patch || 'parent_id' in patch) moveRow(item.id, write); else write();
  };

  return (
    <aside aria-label={`${item.key} ${item.name}`} className="btd-inspector flex h-full shrink-0 flex-col border-l border-subtle bg-surface-1 xl:w-[min(560px,45vw)]">
      <header className="btd-inspector-header flex shrink-0 items-center gap-2 px-4 py-3">
        <IconButton label="Close" onClick={onClose}><CloseOutline /></IconButton>
        <span className="text-body-xs-medium text-secondary">{item.key}</span>
        <span className="flex-1" />
        <IconButton label="Copy link" title={copied ? 'Copied' : 'Copy link'}
          onClick={() => { void navigator.clipboard?.writeText(location.href); setCopied(true); setTimeout(() => setCopied(false), 1500); }}><LinkOutline /></IconButton>
        <Menu>
          <MenuTrigger render={<IconButton label="More"><MoreHorizontalOutline /></IconButton>} />
          <MenuContent align="end">
            {timer && project && !closed && <MenuItem label="Start timer" icon={<PlayFilled className="size-4" />} onClick={() => void timer.start(project.identifier, item.id, '')} />}
            <MenuItem label="Archive" icon={<ArchiveOutline className="size-4" />} disabled={!closed}
              description={closed ? undefined : 'Only completed or cancelled items'} onClick={async () => { if (await store.archive(item.id)) onClose(); }} />
            <MenuItem label="Delete" variant="danger" icon={<DeleteOutline className="size-4" />}
              onClick={async () => { if (await confirmAction({ variant: 'error', label: `Delete ${item.key}? Its sub-items stay, without a parent. This cannot be undone.`, confirm: 'Delete Work Item' }) && await store.remove(item.id)) onClose(); }} />
          </MenuContent>
        </Menu>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-8 pt-5 md:px-8">
        {/* Parent and key, as Plane's breadcrumb above the title. */}
        <div className="flex min-h-6 items-center gap-1.5 text-body-xs-medium">
          {project && <span className="size-2 rounded-full" style={{ background: project.color }} />}
          {parent && <><button type="button" onClick={() => onOpen(parent.id)} className="text-tertiary hover:text-secondary hover:underline">{parent.key}</button><span className="text-tertiary">/</span></>}
          <span className="text-secondary">{item.key}</span>
        </div>
        <textarea aria-label="Title" rows={1} value={name} onChange={(e) => setName(e.target.value.replace(/[\r\n]/g, ''))}
          onBlur={() => { const next = name.trim(); if (next && next !== item.name) save({ name: next }); else setName(item.name); }}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); (e.target as HTMLTextAreaElement).blur(); } }}
          className="field-sizing-content mt-2 -ml-3 w-[calc(100%+0.75rem)] resize-none rounded-md bg-transparent px-3 py-1 text-h4-semibold text-primary outline-none hover:bg-layer-transparent-hover focus:bg-layer-transparent-hover" />

        {/* Plane's IssueDetailMetaRow: borderless pickers split by dividers. */}
        <div className="mt-3 -ml-3 flex flex-wrap items-center gap-y-2 [&>div]:min-w-24 [&>div]:flex-1">
          <div className="px-1"><StateMenu look="ghost" item={item} states={feed.states} onChange={(state_id) => save({ state_id })} /></div>
          <Divider />
          <div className="px-1"><PriorityMenu look="ghost" item={item} onChange={(priority) => save({ priority })} /></div>
          <Divider />
          <div className="px-1"><DateMenu look="ghost" kind="start" value={item.start_date} onChange={(start_date) => save({ start_date })} /></div>
          <Divider />
          <div className="px-1"><DateMenu look="ghost" kind="target" value={item.target_date} closed={closed} onChange={(target_date) => save({ target_date })} /></div>
        </div>

        <textarea aria-label="Description" placeholder="Click to add description" value={description} onChange={(e) => setDescription(e.target.value)}
          onBlur={() => { if (description !== item.description) save({ description }); }}
          className="field-sizing-content mt-4 -ml-3 min-h-24 w-[calc(100%+0.75rem)] resize-none rounded-md bg-transparent px-3 py-2 text-body-sm-regular text-secondary outline-none hover:bg-layer-transparent-hover focus:bg-layer-transparent-hover placeholder:text-placeholder" />

        <section aria-label="Sub-work items" className="mt-6">
          <div className="flex items-center gap-2">
            <button type="button" aria-expanded={subsOpen} onClick={() => setSubsOpen(!subsOpen)} className="flex items-center gap-1.5 text-body-sm-semibold text-primary">
              <ChevronDownOutline className={`size-3.5 text-tertiary transition-transform ${subsOpen ? '' : '-rotate-90'}`} />Sub-work items</button>
            {subs.length > 0 && (<>
              <span className="h-1.5 w-16 overflow-hidden rounded-full bg-layer-2"><span className="block h-full bg-success-primary" style={{ width: `${(subsDone / subs.length) * 100}%` }} /></span>
              <span className="text-caption-md-regular text-tertiary">{subsDone}/{subs.length} Done</span>
            </>)}
          </div>
          {subsOpen && (
            <div className="mt-2 overflow-hidden rounded-lg border border-subtle">
              {subs.map((sub) => (
                <button key={sub.id} type="button" onClick={() => onOpen(sub.id)} className="flex w-full items-center gap-2 border-b border-subtle px-3 py-2 text-left last:border-b-0 hover:bg-layer-transparent-hover">
                  <StateIcon state={feed.states.find((s) => s.id === sub.state_id)} />
                  <span className="w-14 shrink-0 text-caption-md-medium text-tertiary">{sub.key}</span>
                  <span className="truncate text-body-xs-medium text-primary">{sub.name}</span>
                </button>
              ))}
              <form className="flex items-center gap-2 px-3 py-2" onSubmit={async (e) => {
                e.preventDefault();
                const title = newSub.trim();
                if (title && await store.create({ project_id: item.project_id, name: title, parent_id: item.id })) setNewSub('');
              }}>
                <AddOutline className="size-3.5 text-tertiary" />
                <input aria-label="Add a sub-work item" placeholder="Add sub-work item" value={newSub} onChange={(e) => setNewSub(e.target.value)}
                  className="flex-1 bg-transparent text-body-xs-medium text-primary outline-none placeholder:text-placeholder" />
              </form>
            </div>
          )}
        </section>

        {/* Plane's IssueDetailSidebarSections: Properties, then the audit dates. */}
        <section aria-label="Properties" className="mt-8 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-body-sm-semibold text-primary">Properties</h3>
            <span className="text-caption-sm-regular text-tertiary">Updated {ago(item.updated_at)}</span>
          </div>
          <div>
            <Property icon={<ParentOutline className="size-4" />} label="Parent"><ParentMenu look="ghost" item={item} items={feed.items} onChange={(parent_id) => save({ parent_id })} /></Property>
            <Property icon={<LabelsOutline className="size-4" />} label="Labels">
              <LabelsMenu look="ghost" item={item} labels={feed.labels} onChange={(label_ids) => save({ label_ids })} onCreate={(n) => store.createLabel(item.project_id, n)} /></Property>
          </div>
          <div className="space-y-1 border-t border-subtle pt-4">
            <Audit icon={<CreatedAtOutline className="size-3.5" />} text={`Created on ${when(item.created_at)}`} />
            <Audit icon={<UpdatedAtOutline className="size-3.5" />} text={`Updated on ${when(item.updated_at)}`} />
            {item.completed_at && <Audit icon={<CompletedAtOutline className="size-3.5" />} text={`Completed on ${when(item.completed_at)}`} />}
          </div>
        </section>

        <section aria-label="Activity" className="mt-8">
          <h3 className="text-body-sm-semibold text-primary">Activity</h3>
          <ol className="relative mt-4 space-y-4 before:absolute before:bottom-2 before:left-[11px] before:top-2 before:w-px before:bg-[var(--border-color-subtle)]">
            {activity.map((a) => (
              <li key={a.id} className="relative flex items-start gap-3">
                <span className="z-[1] grid size-6 shrink-0 place-items-center rounded-full border border-subtle bg-surface-1 text-tertiary"><ActivityOutline className="size-3" /></span>
                <p className="flex-1 pt-0.5 text-body-xs-regular text-secondary">{describeActivity(a, feed)}<span className="ml-1.5 text-tertiary" title={when(a.created_at)}>{ago(a.created_at)}</span></p>
              </li>
            ))}
          </ol>
        </section>
      </div>
    </aside>
  );
}

const Divider = () => <span aria-hidden className="h-7 shrink-0 border-l border-subtle" />;

/** Plane's SidebarPropertyListItem: icon and label on the left, the control on the right. */
function Property({ icon, label, children }: { icon: ReactNode; label: string; children: ReactNode }) {
  return (
    <div className="flex items-start gap-2">
      <div className="flex min-h-8 w-30 shrink-0 items-center gap-1.5 text-body-xs-regular text-tertiary">{icon}<span>{label}</span></div>
      <div className="flex min-h-8 min-w-0 grow items-center">{children}</div>
    </div>
  );
}
function Audit({ icon, text }: { icon: ReactNode; text: string }) {
  return <p className="flex items-center gap-2 py-1 text-caption-md-regular text-placeholder">{icon}{text}</p>;
}

/** One line of history, in words. */
export function describeActivity(a: WorkItemActivity, feed: WorkItemFeed): string {
  if (a.verb !== 'updated') return { created: 'created the work item', archived: 'archived the work item', restored: 'restored the work item', deleted: 'deleted the work item' }[a.verb];
  const stateName = (id: string | null) => feed.states.find((s) => s.id === id)?.name ?? 'a removed state';
  const itemName = (id: string | null) => { const i = feed.items.find((x) => x.id === id); return i ? i.key : 'a removed item'; };
  const labelNames = (value: string | null) => { try { return (JSON.parse(value ?? '[]') as string[]).map((l) => feed.labels.find((x) => x.id === l)?.name ?? 'a removed label').join(', ') || 'none'; } catch { return 'labels'; } };
  const day = (v: string | null) => v ? new Date(v + 'T12:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : '';
  switch (a.field) {
    case 'name': return `renamed it to "${a.new_value}"`;
    case 'description': return 'updated the description';
    case 'state': return `moved it to ${stateName(a.new_value)}`;
    case 'priority': return `set the priority to ${PRIORITY_TITLES[(a.new_value ?? 'none') as keyof typeof PRIORITY_TITLES] ?? a.new_value}`;
    case 'parent': return a.new_value ? `set the parent to ${itemName(a.new_value)}` : 'removed the parent';
    case 'start_date': return a.new_value ? `set the start date to ${day(a.new_value)}` : 'removed the start date';
    case 'target_date': return a.new_value ? `set the due date to ${day(a.new_value)}` : 'removed the due date';
    case 'labels': return `set the labels to ${labelNames(a.new_value)}`;
    default: return `changed ${a.field ?? 'it'}`;
  }
}
