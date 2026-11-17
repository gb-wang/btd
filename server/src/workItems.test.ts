import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { TaskDatabase } from './store';
import { application } from './app';
import { HttpError } from './contract';
import type { WorkItems } from './workItems';

let now: Date, store: TaskDatabase, work: WorkItems;
const A = 1;
/** The HTTP status a call fails with, or 0 when it succeeds; a validation error counts as 400. */
const status = (run: () => unknown) => {
  try { run(); return 0; }
  catch (error) { if (error instanceof HttpError) return error.status; if ((error as Error).name === 'ZodError') return 400; throw error; }
};
const project = (tag: string) => {
  store.db.query('INSERT INTO projects(account,key,tag,color) VALUES (?,?,?,?)').run(A, tag.toLowerCase(), tag, '#4F6BED');
  return work.feed(A, new URLSearchParams()).projects.find((p) => p.identifier === tag)!.id;
};
const states = (projectId: string) => work.feed(A, new URLSearchParams()).states.filter((s) => s.project_id === projectId);
const stateIn = (projectId: string, group: string) => states(projectId).find((s) => s.group === group)!.id;
const add = (projectId: string, name: string, fields: Record<string, unknown> = {}) => work.create(A, { project_id: projectId, name, ...fields }).item;
const detail = (id: string) => work.detail(A, id);

beforeEach(() => {
  now = new Date('2026-11-10T09:00:00.000Z');
  store = new TaskDatabase(':memory:', () => now);
  store.db.query('INSERT INTO accounts(id,name,password) VALUES (?,?,?)').run(A, 'synthetic-owner', 'x');
  work = store.workItems;
});
afterEach(() => store.close());

describe('work items, shaped like Plane', () => {
  test('a project gets Plane\'s default states, and a new item its default state', () => {
    const syn = project('SYN');
    expect(states(syn).map((s) => [s.name, s.group, s.default])).toEqual([
      ['Backlog', 'backlog', true], ['Todo', 'unstarted', false], ['In Progress', 'started', false], ['Done', 'completed', false], ['Cancelled', 'cancelled', false]]);
    const item = add(syn, 'Synthetic first item');
    expect(item).toMatchObject({ key: 'SYN-1', sequence_id: 1, state_id: stateIn(syn, 'backlog'), priority: 'none', label_ids: [], parent_id: null,
      completed_at: null, archived_at: null, created_at: now.toISOString(), updated_at: now.toISOString() });
  });

  test('sequence ids count up per project and are never reused', () => {
    const syn = project('SYN'), other = project('OTH');
    expect([add(syn, 'a').key, add(syn, 'b').key, add(other, 'c').key]).toEqual(['SYN-1', 'SYN-2', 'OTH-1']);
    const third = add(syn, 'd');
    work.delete(A, { id: third.id });
    expect(add(syn, 'e').key).toBe('SYN-4');
  });

  test('a new item sorts after the last one in its state', () => {
    const syn = project('SYN'), todo = stateIn(syn, 'unstarted');
    expect([add(syn, 'a').sort_order, add(syn, 'b').sort_order, add(syn, 'c', { state_id: todo }).sort_order]).toEqual([65535, 75535, 65535]);
    expect(add(syn, 'd', { sort_order: 12.5 }).sort_order).toBe(12.5);
  });

  test('only a change of state moves completed_at', () => {
    const syn = project('SYN'), done = stateIn(syn, 'completed'), started = stateIn(syn, 'started');
    const item = add(syn, 'Synthetic item');
    now = new Date('2026-11-10T10:00:00.000Z');
    expect(work.update(A, { id: item.id, state_id: done }).item.completed_at).toBe('2026-11-10T10:00:00.000Z');
    now = new Date('2026-11-10T11:00:00.000Z');
    expect(work.update(A, { id: item.id, name: 'Renamed synthetic item' }).item.completed_at).toBe('2026-11-10T10:00:00.000Z');
    expect(work.update(A, { id: item.id, state_id: started }).item.completed_at).toBeNull();
    expect(work.update(A, { id: item.id, state_id: stateIn(syn, 'cancelled') }).item.completed_at).toBeNull();
    expect(add(syn, 'Born done', { state_id: done }).completed_at).toBe('2026-11-10T11:00:00.000Z');
  });

  test('a due date takes an item out of the backlog, unless the write names a state', () => {
    const syn = project('SYN'), backlog = stateIn(syn, 'backlog'), todo = stateIn(syn, 'unstarted'), started = stateIn(syn, 'started');
    expect(add(syn, 'dated', { target_date: '2026-11-12' }).state_id).toBe(todo);
    expect(add(syn, 'kept', { target_date: '2026-11-12', state_id: backlog }).state_id).toBe(backlog);
    const later = add(syn, 'later');
    expect(later.state_id).toBe(backlog);
    expect(work.update(A, { id: later.id, target_date: '2026-11-13' }).item.state_id).toBe(todo);
    expect(work.update(A, { id: later.id, state_id: backlog }).item.state_id).toBe(backlog);
    expect(work.update(A, { id: later.id, name: 'renamed' }).item.state_id).toBe(backlog);
    const going = add(syn, 'going', { state_id: started });
    expect(work.update(A, { id: going.id, target_date: '2026-11-14' }).item.state_id).toBe(started);
  });

  test('dated backlog items already stored move to Todo once', () => {
    const syn = project('SYN'), backlog = stateIn(syn, 'backlog');
    const item = add(syn, 'old', { target_date: '2026-11-12', state_id: backlog });
    store.db.query("DELETE FROM meta WHERE key='workItems.dueToTodo'").run();
    (work as unknown as { dueToTodo(): void }).dueToTodo();
    expect(work.detail(A, item.id).item.state_id).toBe(stateIn(syn, 'unstarted'));
    work.update(A, { id: item.id, state_id: backlog });
    (work as unknown as { dueToTodo(): void }).dueToTodo();
    expect(work.detail(A, item.id).item.state_id).toBe(backlog);
  });

  test('moving an item to another project gives it a new key, a matching state and labels, and no parent', () => {
    const syn = project('SYN'), oth = project('OTH');
    add(oth, 'filler');
    const parent = add(syn, 'parent');
    const keep = work.createLabel(A, { project_id: syn, name: 'Reading' }).label;
    work.createLabel(A, { project_id: syn, name: 'Only here' });
    const there = work.createLabel(A, { project_id: oth, name: 'reading' }).label;
    const only = work.feed(A, new URLSearchParams()).labels.find((l) => l.name === 'Only here')!;
    const item = add(syn, 'moved', { state_id: stateIn(syn, 'started'), parent_id: parent.id, label_ids: [keep.id, only.id] });
    const child = add(syn, 'child', { parent_id: item.id });
    const moved = work.update(A, { id: item.id, project_id: oth }).item;
    expect(moved).toMatchObject({ project_id: oth, key: 'OTH-2', state_id: stateIn(oth, 'started'), parent_id: null, label_ids: [there.id] });
    expect(work.detail(A, child.id).item.parent_id).toBeNull();
    // SYN-1 into OTH, which already holds OTH-1: the old number never collides there.
    expect(work.update(A, { id: parent.id, project_id: oth }).item.key).toBe('OTH-3');
    expect(work.detail(A, item.id).activity.some((a) => a.field === 'project' && a.new_value === oth)).toBe(true);
    expect(add(syn, 'next').key).toBe('SYN-4');
  });

  test('fields are validated as Plane does', () => {
    const syn = project('SYN'), other = project('OTH');
    expect(status(() => add(syn, 'x', { priority: 'critical' }))).toBe(400);
    expect(status(() => add(syn, 'x', { start_date: '2026-11-12', target_date: '2026-11-11' }))).toBe(400);
    expect(status(() => add(syn, 'x', { target_date: '2026-02-30' }))).toBe(400);
    expect(status(() => add(syn, ' ', {}))).toBe(400);
    expect(status(() => add(syn, 'x', { state_id: stateIn(other, 'unstarted') }))).toBe(400);
    const item = add(syn, 'x', { target_date: '2026-11-11' });
    expect(status(() => work.update(A, { id: item.id, start_date: '2026-11-12' }))).toBe(400);
    expect(work.update(A, { id: item.id, target_date: null, start_date: '2026-11-12' }).item).toMatchObject({ start_date: '2026-11-12', target_date: null });
    expect(status(() => work.create(A, { project_id: crypto.randomUUID(), name: 'x' }))).toBe(404);
  });

  test('labels belong to a project and leave items when deleted', () => {
    const syn = project('SYN'), other = project('OTH');
    const errand = work.createLabel(A, { project_id: syn, name: 'errand', color: '#112233' }).label;
    const home = work.createLabel(A, { project_id: syn, name: 'home', parent: errand.id }).label;
    const foreign = work.createLabel(A, { project_id: other, name: 'errand' }).label;
    expect(status(() => work.createLabel(A, { project_id: syn, name: 'Errand' }))).toBe(409);
    expect(status(() => work.updateLabel(A, { id: errand.id, parent: errand.id }))).toBe(400);
    const item = add(syn, 'Synthetic chore', { label_ids: [errand.id, home.id] });
    expect(item.label_ids.sort()).toEqual([errand.id, home.id].sort());
    expect(status(() => work.update(A, { id: item.id, label_ids: [foreign.id] }))).toBe(400);
    work.deleteLabel(A, { id: errand.id });
    expect(detail(item.id).item.label_ids).toEqual([home.id]);
    expect(work.feed(A, new URLSearchParams()).labels.find((l) => l.id === home.id)?.parent).toBeNull();
  });

  test('sub-items stay in their parent\'s project and never loop', () => {
    const syn = project('SYN'), other = project('OTH');
    const parent = add(syn, 'Synthetic parent'), child = add(syn, 'Synthetic child', { parent_id: parent.id });
    const grandchild = add(syn, 'Synthetic grandchild', { parent_id: child.id });
    expect(detail(parent.id).item.sub_issues_count).toBe(1);
    expect(detail(parent.id).sub_items.map((i) => i.name)).toEqual(['Synthetic child']);
    expect(status(() => work.update(A, { id: parent.id, parent_id: grandchild.id }))).toBe(400);
    expect(status(() => work.update(A, { id: parent.id, parent_id: parent.id }))).toBe(400);
    expect(status(() => add(other, 'Elsewhere', { parent_id: parent.id }))).toBe(400);
    // Deleting a parent detaches its sub-items.
    work.delete(A, { id: child.id });
    expect(detail(grandchild.id).item.parent_id).toBeNull();
    expect(detail(parent.id).item.sub_issues_count).toBe(0);
    expect(status(() => detail(child.id))).toBe(404);
  });

  test('only closed items are archived, and archived items are read only until restored', () => {
    const syn = project('SYN'), item = add(syn, 'Synthetic item');
    expect(status(() => work.archive(A, { id: item.id }))).toBe(409);
    work.update(A, { id: item.id, state_id: stateIn(syn, 'completed') });
    expect(work.archive(A, { id: item.id }).item.archived_at).toBe(now.toISOString());
    expect(work.feed(A, new URLSearchParams()).items).toEqual([]);
    expect(work.feed(A, new URLSearchParams({ archived: '1' })).items.map((i) => i.id)).toEqual([item.id]);
    expect(status(() => work.update(A, { id: item.id, name: 'x' }))).toBe(409);
    expect(work.restore(A, { id: item.id }).item.archived_at).toBeNull();
  });

  test('states: one default, and the default or a state in use cannot be deleted', () => {
    const syn = project('SYN');
    const review = work.createState(A, { project_id: syn, name: 'In Review', color: '#AA22CC', group: 'started', default: true }).state;
    expect(states(syn).filter((s) => s.default).map((s) => s.id)).toEqual([review.id]);
    expect(add(syn, 'Synthetic item').state_id).toBe(review.id);
    expect(status(() => work.deleteState(A, { id: review.id }))).toBe(409);
    work.updateState(A, { id: stateIn(syn, 'backlog'), default: true });
    expect(status(() => work.deleteState(A, { id: review.id }))).toBe(409);
    expect(status(() => work.createState(A, { project_id: syn, name: 'todo', color: '#000000', group: 'unstarted' }))).toBe(409);
    const spare = work.createState(A, { project_id: syn, name: 'Spare', color: '#000000', group: 'unstarted' }).state;
    expect(spare.sequence).toBe(75000);
    work.deleteState(A, { id: spare.id });
    expect(states(syn).some((s) => s.id === spare.id)).toBe(false);
  });

  test('history records each change', () => {
    const syn = project('SYN'), item = add(syn, 'Synthetic item');
    work.update(A, { id: item.id, name: 'Synthetic item, renamed', priority: 'high', sort_order: 1 });
    work.update(A, { id: item.id, priority: 'high' });
    expect(detail(item.id).activity.map((a) => [a.verb, a.field, a.old_value, a.new_value])).toEqual([
      ['created', null, null, null],
      ['updated', 'name', 'Synthetic item', 'Synthetic item, renamed'],
      ['updated', 'priority', 'none', 'high'],
    ]);
  });

  test('a retried create with the same id returns the same item', () => {
    const syn = project('SYN'), id = crypto.randomUUID();
    const first = work.create(A, { id, project_id: syn, name: 'Synthetic retry' }).item;
    expect(work.create(A, { id, project_id: syn, name: 'Synthetic retry' }).item).toEqual(first);
    expect(status(() => work.create(A, { id, project_id: syn, name: 'Something else' }))).toBe(409);
    expect(add(syn, 'next').sequence_id).toBe(2);
  });

  test('an archived project refuses new work', () => {
    const syn = project('SYN');
    store.db.query("UPDATE projects SET archivedOn='2026-11-01' WHERE account=? AND id=?").run(A, syn);
    expect(status(() => add(syn, 'x'))).toBe(409);
  });

  test('a date range keeps items due, starting or completed around it', () => {
    const syn = project('SYN');
    add(syn, 'due', { target_date: '2026-11-12' });
    add(syn, 'starts', { start_date: '2026-11-11', target_date: '2026-11-30' });
    add(syn, 'later', { target_date: '2026-12-01' });
    const done = add(syn, 'done');
    work.update(A, { id: done.id, state_id: stateIn(syn, 'completed') });
    const names = work.feed(A, new URLSearchParams({ from: '2026-11-11', to: '2026-11-12' })).items.map((i) => i.name).sort();
    expect(names).toEqual(['done', 'due', 'starts']);
    expect(work.finishedBetween(A, Date.parse('2026-11-10T00:00:00Z') / 1000, Date.parse('2026-11-11T00:00:00Z') / 1000)).toBe(1);
  });
});

describe('work item routes', () => {
  test('reads need tasks:read and writes tasks:write; the old Plane routes still answer', async () => {
    const syn = project('SYN');
    store.mint(A, 'sk-demo-all');
    store.mint(A, 'sk-demo-read', undefined, ['tasks:read']);
    const app = application(store);
    const call = (token: string, path: string, body?: unknown) => app(new Request('http://127.0.0.1' + path, {
      method: body === undefined ? 'GET' : 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }) }));
    const created = await call('sk-demo-all', '/api/v1/work-items/create', { project_id: syn, name: 'Synthetic route item', priority: 'urgent' });
    expect(created.status).toBe(200);
    const { item } = await created.json() as { item: { id: string; key: string } };
    expect(item.key).toBe('SYN-1');
    expect((await call('sk-demo-read', '/api/v1/work-items/update', { id: item.id, name: 'x' })).status).toBe(403);
    const feed = await (await call('sk-demo-read', '/api/v1/work-items')).json() as { items: { name: string }[]; states: unknown[] };
    expect(feed.items.map((i) => i.name)).toEqual(['Synthetic route item']);
    expect(feed.states).toHaveLength(5);
    expect((await call('sk-demo-read', '/api/v1/work-items/item?id=' + item.id)).status).toBe(200);
    expect((await call('sk-demo-all', '/api/v1/work-items/create', { project_id: syn, name: 'x', extra: 1 })).status).toBe(400);
    const legacy = await (await call('sk-demo-read', '/api/v1/plane/items')).json() as { connected: boolean; items: { identifier: string; priority: string }[] };
    expect(legacy).toMatchObject({ connected: true, items: [{ identifier: 'SYN-1', priority: 'urgent' }] });
    expect((await call('sk-demo-all', '/api/v1/plane/connect', {})).status).toBe(404);
  });
});

describe('changes since a cursor', () => {
  type Answer = ReturnType<WorkItems['feed']>;
  const whole = () => work.feed(A, new URLSearchParams());
  const since = (cursor: string) => work.feed(A, new URLSearchParams({ since: cursor }));
  /** What a client holds after applying a delta, as web/src/ui/items/store.ts merges it. */
  const apply = (held: Answer, delta: Answer) => {
    const gone = new Set([...delta.removed, ...delta.items.map((i) => i.id)]);
    return [...held.items.filter((i) => !gone.has(i.id)), ...delta.items]
      .sort((a, b) => a.project_id < b.project_id ? -1 : a.project_id > b.project_id ? 1 : a.sort_order - b.sort_order || a.sequence_id - b.sequence_id);
  };
  /** Runs a change, then checks the delta brings the old copy to exactly the new whole feed. */
  const step = (change: () => void) => {
    const held = whole();
    change();
    const delta = since(held.cursor);
    expect(delta.full).toBe(false);
    const fresh = whole();
    expect(apply(held, delta)).toEqual(fresh.items);
    expect([delta.projects, delta.states, delta.labels]).toEqual([fresh.projects, fresh.states, fresh.labels]);
    expect(delta.cursor).toBe(fresh.cursor);
    return delta;
  };

  test('an untouched feed answers with nothing, and the whole feed carries a cursor', () => {
    const syn = project('SYN');
    add(syn, 'Synthetic item');
    const held = whole();
    expect(held).toMatchObject({ full: true, removed: [] });
    expect(since(held.cursor)).toMatchObject({ full: false, items: [], removed: [], cursor: held.cursor });
  });

  test('every kind of change reaches the copy, and only the changed items travel', () => {
    const syn = project('SYN'), other = project('OTH');
    const parent = add(syn, 'Synthetic parent'), other1 = add(other, 'Synthetic other');
    add(syn, 'Synthetic bystander');
    expect(step(() => add(syn, 'Synthetic new')).items.map((i) => i.name)).toEqual(['Synthetic new']);
    // A child changes its parent's sub-item count.
    let child!: { id: string };
    expect(step(() => { child = add(syn, 'Synthetic child', { parent_id: parent.id }); }).items.map((i) => i.name).sort()).toEqual(['Synthetic child', 'Synthetic parent']);
    step(() => work.update(A, { id: other1.id, name: 'Synthetic renamed', priority: 'high' }));
    const label = work.createLabel(A, { project_id: syn, name: 'synthetic-label' }).label;
    step(() => work.update(A, { id: parent.id, label_ids: [label.id] }));
    step(() => work.deleteLabel(A, { id: label.id }));
    step(() => work.update(A, { id: parent.id, sort_order: 1 }));
    // Moving to another project changes the key and drops the child's parent.
    step(() => work.update(A, { id: parent.id, project_id: other }));
    step(() => work.update(A, { id: child.id, state_id: stateIn(syn, 'completed') }));
    expect(step(() => work.archive(A, { id: child.id })).removed).toEqual([child.id]);
    step(() => work.restore(A, { id: child.id }));
    expect(step(() => work.delete(A, { id: other1.id })).removed).toEqual([other1.id]);
    // Renaming the project's tag changes every one of its items' keys.
    step(() => store.db.query('UPDATE projects SET key=?,tag=? WHERE account=? AND key=?').run('new', 'NEW', A, 'syn'));
    expect(whole().items.filter((i) => i.project_id === syn).every((i) => i.key.startsWith('NEW-'))).toBe(true);
  });

  test('a cursor from another database, another account or ahead of this one gets the whole feed', () => {
    const syn = project('SYN');
    add(syn, 'Synthetic item');
    const { cursor } = whole();
    const [epoch, account, rev] = cursor.split('.');
    for (const bad of [`other.${account}.${rev}`, `${epoch}.2.${rev}`, `${epoch}.${account}.${Number(rev) + 1}`, `${epoch}.${account}.x`, 'nonsense', `${cursor}.1`]) {
      expect(since(bad)).toMatchObject({ full: true, removed: [] });
      expect(since(bad).items).toHaveLength(1);
    }
    // A narrowed feed ignores since.
    expect(work.feed(A, new URLSearchParams({ since: cursor, project_id: syn })).full).toBe(true);
  });
});
