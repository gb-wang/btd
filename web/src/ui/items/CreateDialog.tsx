/**
 * Add work item, as Plane's create modal: the project, a title, a description and the
 * property chips, then Save. "Create more" keeps the dialog open for the next one.
 */
import { useMemo, useRef, useState } from 'react';
import { parseCapture } from './capture';
import { localDay } from './model';
import { CAPTURE_KINDS, CaptureMarks, SYNTAX_HINT } from './TaskInput';
import { Dialog, DialogContent } from '@makeplane/propel/components/dialog';
import { Menu, MenuTrigger, MenuContent, MenuItem } from '@makeplane/propel/components/menu';
import { ChevronDownOutline, CloseOutline } from '@makeplane/propel/icons';
import { Button, CheckBox, IconButton, Input, Textarea } from '../primitives';
import type { WorkItem, WorkItemFeed } from '@btd/shared/work-items';
import type { ItemsStore, ItemPatch } from './store';
import { DateMenu, LabelsMenu, ParentMenu, PriorityMenu, StateMenu } from './properties';
import { orderedStates } from './model';

export function CreateDialog({ feed, store, projectId, onClose, onCreated, due }: { feed: WorkItemFeed; store: ItemsStore; projectId: string | null;
  onClose: () => void; onCreated?: (id: string) => void; due?: string }) {
  const projects = feed.projects.filter((p) => !p.archived_on);
  const [project, setProject] = useState(projectId ?? projects[0]?.id ?? '');
  const defaultState = (id: string) => { const own = orderedStates(feed.states.filter((s) => s.project_id === id)); return (own.find((s) => s.default) ?? own[0])?.id ?? ''; };
  const blank = (id: string): ItemPatch => ({ name: '', description: '', state_id: defaultState(id), priority: 'none', label_ids: [], parent_id: null, start_date: null, target_date: due ?? null });
  const [draft, setDraft] = useState<ItemPatch>(() => blank(project));
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [scroll, setScroll] = useState(0);
  const title = useRef<HTMLInputElement>(null);
  const sync = () => setScroll(title.current?.scrollLeft ?? 0);
  const chosen = projects.find((p) => p.id === project);
  // The pickers work on a work item; the draft stands in for one until it is saved.
  const item = { id: 'draft', project_id: project, key: '', sequence_id: 0, sub_issues_count: 0, sort_order: 0, completed_at: null, archived_at: null, created_at: '', updated_at: '',
    ...draft } as WorkItem;
  const set = (patch: ItemPatch) => setDraft((d) => ({ ...d, ...patch }));
  // The title reads the btd syntax too: tokens fill their fields when the item is created.
  const capture = useMemo(() => parseCapture(draft.name ?? '', { projects: feed.projects, states: feed.states, labels: feed.labels, defaultProject: project, today: localDay(), start: draft.target_date ?? undefined }),
    [draft.name, feed, project, draft.target_date]);
  const save = async () => {
    const name = capture.name.trim();
    if (!name || !project || busy) return;
    const target = capture.projectId ?? project;
    const moved = target !== project;
    setBusy(true);
    const fields = { ...draft, name, project_id: target,
      state_id: capture.stateId ?? (moved ? defaultState(target) : draft.state_id),
      priority: capture.priority ?? draft.priority,
      label_ids: capture.labelIds.length ? capture.labelIds : moved ? [] : draft.label_ids,
      parent_id: moved ? null : draft.parent_id,
      target_date: capture.targetDate ?? draft.target_date, start_date: capture.startDate ?? draft.start_date };
    // A repeating title makes one work item per date, each due that day; the first is opened.
    let created: Awaited<ReturnType<typeof store.create>> = null;
    for (const date of capture.series ?? [null]) {
      const one = await store.create(date ? { ...fields, target_date: date } : fields);
      created ??= one;
    }
    setBusy(false);
    if (!created) return;
    if (more) setDraft(blank(project));
    else { onClose(); onCreated?.(created.id); }
  };
  return (
    <Dialog open onOpenChange={(next) => { if (!next) onClose(); }}>
      <DialogContent size="lg" aria-label="Create work item">
      <form onSubmit={(e) => { e.preventDefault(); void save(); }} className="min-h-0 space-y-5 overflow-y-auto p-6">
        <div className="flex items-center gap-2">
          <Menu>
            <MenuTrigger render={<button type="button" className="inline-flex h-7 items-center gap-1.5 rounded-md border border-subtle-1 bg-layer-2 px-2 text-body-xs-medium text-primary hover:bg-layer-2-hover">
              {chosen && <span className="size-2 rounded-full" style={{ background: chosen.color }} />}{chosen?.name ?? 'Project'}<ChevronDownOutline className="size-3.5 text-tertiary" /></button>} />
            <MenuContent>
              {projects.map((p) => <MenuItem key={p.id} label={p.name} secondaryText={p.identifier} selected={p.id === project}
                onClick={() => { setProject(p.id); setDraft((d) => ({ ...d, state_id: defaultState(p.id), label_ids: [], parent_id: null })); }} />)}
            </MenuContent>
          </Menu>
          <h2 className="text-body-sm-medium text-secondary">Create new work item</h2>
          <span className="flex-1" /><IconButton label="Close create work item" onClick={onClose}><CloseOutline /></IconButton>
        </div>
        <label className="block space-y-2"><span className="text-caption-sm-medium text-secondary">Title</span>
          <span className="btd-capture-field">
            <span className="btd-capture-marks" aria-hidden><CaptureMarks text={draft.name ?? ''} tokens={capture.tokens} scroll={scroll} /></span>
            <Input ref={title} autoFocus aria-label="Title" placeholder="Work item title" maxLength={255} value={draft.name ?? ''} spellCheck={false}
              aria-description={`Optional: ${SYNTAX_HINT}`} onScroll={sync} onSelect={sync}
              onChange={(e) => { set({ name: e.target.value }); requestAnimationFrame(sync); }} className="w-full" />
          </span>
          {capture.tokens.some((t) => t.ok) && <span className="flex flex-wrap gap-1.5" aria-live="polite">
            {capture.tokens.filter((t) => t.ok).map((t, i) => <span key={i} className="btd-chip"><span className="btd-chip-kind">{CAPTURE_KINDS[t.kind]}</span>{t.display}</span>)}
          </span>}</label>
        <label className="block space-y-2"><span className="text-caption-sm-medium text-secondary">Description</span>
          <Textarea aria-label="Description" placeholder="Add details…" rows={4} value={draft.description ?? ''} onChange={(e) => set({ description: e.target.value })} className="w-full" /></label>
        <div className="flex flex-wrap items-center gap-2">
          <StateMenu item={item} states={feed.states} onChange={(state_id) => set({ state_id })} />
          <PriorityMenu item={item} showName onChange={(priority) => set({ priority })} />
          <LabelsMenu item={item} labels={feed.labels} onChange={(label_ids) => set({ label_ids })} onCreate={(n) => store.createLabel(project, n)} />
          <DateMenu kind="start" value={draft.start_date ?? null} onChange={(start_date) => set({ start_date })} />
          <DateMenu kind="target" value={draft.target_date ?? null} onChange={(target_date) => set({ target_date })} />
          <ParentMenu item={item} items={feed.items} onChange={(parent_id) => set({ parent_id })} />
        </div>
        <div className="flex flex-wrap items-center gap-3 border-t border-subtle pt-4">
          <label className="flex items-center gap-2 whitespace-nowrap text-body-xs-regular text-secondary"><CheckBox checked={more} onChange={setMore} />Create more</label>
          <span className="hidden flex-1 sm:block" />
          <div className="flex w-full items-center justify-end gap-2 sm:w-auto">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" tone="primary" busy={busy} disabled={!capture.name.trim() || busy}>{busy ? 'Creating…' : 'Create work item'}</Button>
          </div>
        </div>
      </form>
      </DialogContent>
    </Dialog>
  );
}
