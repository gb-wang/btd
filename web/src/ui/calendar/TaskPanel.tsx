/**
 * A Google Task in the calendar's right column, edited in place as an event is: title, notes,
 * due day and list, each saved with Save (⌘Enter), plus Done and Delete. A new one starts here
 * from a day's menu. Changes go to Google Tasks through the server; offline they wait in the
 * outbox (outbox.ts). These are Google's tasks, apart from btd's own work items.
 */
import { useEffect, useRef, useState } from 'react';
import { CloseOutline, LinkOutline } from '@makeplane/propel/icons';
import { Button, CheckBox, IconButton, Input, Select, Textarea } from '../primitives';
import { confirmAction } from '../banners';
import type { GoogleTask } from './model';
import type { TasksStore } from './store';

export type TaskTarget = { task: GoogleTask } | { due: string | null };

export function TaskPanel({ target, store, lists, onClose, leaving }: { target: TaskTarget; store: TasksStore; lists: { id: string; title: string }[]; onClose: () => void; leaving?: boolean }) {
  const task = 'task' in target ? target.task : null;
  const initial = { title: task?.title ?? '', notes: task?.notes ?? '', due: task ? task.due ?? '' : ('due' in target ? target.due ?? '' : ''), listId: task?.listId ?? lists[0]?.id ?? '' };
  const [form, setForm] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const title = useRef<HTMLInputElement>(null);
  useEffect(() => { setForm(initial); setError(null); if (!task) title.current?.focus(); }, [task?.id, task?.listId, 'due' in target ? target.due : null]);
  const dirty = form.title !== initial.title || form.notes !== initial.notes || form.due !== initial.due || form.listId !== initial.listId;
  const run = async (work: () => Promise<unknown>, close = false) => {
    setBusy(true); setError(null);
    try { await work(); if (close) onClose(); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };
  const save = () => {
    if (!form.title.trim() || busy || (task && !dirty)) return;
    if (!task) return void run(() => store.create({ title: form.title.trim(), notes: form.notes.trim() || null, due: form.due || null, listId: form.listId || undefined }), true);
    const patch = { ...(form.title !== initial.title ? { title: form.title.trim() } : {}), ...(form.notes !== initial.notes ? { notes: form.notes.trim() || null } : {}),
      ...(form.due !== initial.due ? { due: form.due || null } : {}), ...(form.listId !== initial.listId ? { listId: form.listId } : {}) };
    void run(() => store.update(task, patch), true);
  };
  return (
    <aside aria-label={task ? `Google Task: ${task.title}` : 'New Google Task'} className="btd-calendar-detail btd-dashboard-aside" data-leaving={leaving || undefined}
      onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); save(); } else if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); if (dirty && task) setForm(initial); else onClose(); } }}>
      <section className="btd-aside-section">
        <h2 className="btd-aside-heading"><span>{task ? `Google Task${task.pending ? ' · waiting to sync' : ''}` : 'New Google Task'}</span>
          <IconButton label="Close task" onClick={onClose} className="btd-calendar-detail-close"><CloseOutline /></IconButton></h2>
        <div className="flex items-start gap-2">
          {task && <span className="mt-1"><CheckBox checked={task.done} disabled={busy} onChange={(done) => void run(() => store.update(task, { done }))} /></span>}
          <input ref={title} aria-label="Title" className={`btd-calendar-detail-title ${task?.done ? 'line-through text-tertiary' : ''}`} value={form.title} placeholder="Add a task" maxLength={1024}
            onChange={(e) => setForm({ ...form, title: e.target.value })} />
        </div>
      </section>
      <section aria-label="Due" className="btd-aside-section">
        <h2 className="btd-aside-heading"><span>Due</span>{form.due && <button type="button" className="btd-aside-link font-normal" onClick={() => setForm({ ...form, due: '' })}>No date</button>}</h2>
        <Input type="date" aria-label="Due day" value={form.due} onChange={(e) => setForm({ ...form, due: e.target.value })} className="w-full" />
      </section>
      {lists.length > 1 && <section aria-label="List" className="btd-aside-section">
        <h2 className="btd-aside-heading"><span>List</span></h2>
        <Select aria-label="List" value={form.listId} onChange={(e) => setForm({ ...form, listId: e.target.value })} className="w-full">
          {lists.map((l) => <option key={l.id} value={l.id}>{l.title}</option>)}
        </Select>
      </section>}
      <section aria-label="Notes" className="btd-aside-section">
        <h2 className="btd-aside-heading"><span>Notes</span></h2>
        <Textarea aria-label="Notes" rows={5} value={form.notes} placeholder="Add notes" maxLength={8000} onChange={(e) => setForm({ ...form, notes: e.target.value })} className="w-full" />
      </section>
      {task?.link && <section className="btd-aside-section"><a href={task.link} target="_blank" rel="noopener noreferrer" className="btd-button btd-button-quiet"><LinkOutline className="size-3.5" />Open in Google Tasks</a></section>}
      <div className="btd-calendar-detail-actions">
        {error && <p role="alert" className="text-caption-sm-regular text-danger-primary">{error}</p>}
        <div className="flex items-center gap-2">
          {task && <Button tone="quiet" className="btd-calendar-detail-delete" disabled={busy}
            onClick={async () => { if (await confirmAction({ label: <>Delete “{task.title}” from Google Tasks?</>, confirm: 'Delete Task' })) void run(() => store.remove(task), true); }}>Delete</Button>}
          <span className="flex-1" />
          {(!task || dirty) && <Button tone="quiet" disabled={busy} onClick={() => task ? setForm(initial) : onClose()}>Cancel</Button>}
          {(!task || dirty) && <Button tone="primary" busy={busy} disabled={!form.title.trim()} onClick={save} title="⌘Enter">{task ? 'Save' : 'Add task'}</Button>}
        </div>
      </div>
    </aside>
  );
}
