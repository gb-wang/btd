import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { TaskDatabase } from './store';
import { application } from './app';
import { ScreenTimeDatabase } from './screenTime';
import type { TimerHistory, TimerSession, TimerState } from './timer';

const op = () => crypto.randomUUID();
let now: Date, store: TaskDatabase, app: ReturnType<typeof application>;
const tick = (seconds: number) => { now = new Date(now.valueOf() + seconds * 1000); };
function provision(db: TaskDatabase) {
  for (const account of [1, 2]) {
    db.db.query('INSERT INTO accounts(id,name,password) VALUES (?,?,?)').run(account, 'synthetic-timer-' + account, 'unused-synthetic-password');
    db.mint(account, 'sk-demo-timer-' + account);
  }
}
function create(fields: Record<string, unknown> = {}, owner = 1) {
  const result = store.create(owner, { operationId: op(), title: 'Synthetic project', ...fields });
  if (!result.ok) throw new Error('Unexpected conflict');
  return result.task;
}
function update(taskId: string, patch: Record<string, unknown>, extra: Record<string, unknown> = {}) {
  return store.update(1, { operationId: op(), portableId: taskId, expectedRevision: store.task(1, taskId).revision, patch, ...extra });
}
async function request(action: string, body?: unknown, token = 'sk-demo-timer-1') {
  return app(new Request('http://127.0.0.1/api/v1/btd/timer/' + action, {
    method: body === undefined ? 'GET' : 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }));
}
async function success(action: string, body?: unknown): Promise<TimerState> {
  const response = await request(action, body);
  expect(response.status, await response.clone().text()).toBe(200);
  expect(response.headers.get('cache-control')).toBe('no-store');
  return response.json();
}
async function start(fields: Record<string, unknown> = {}): Promise<TimerSession> {
  const taskId = create().portableId;
  return (await success('start', { operationId: op(), deviceId: 'synthetic-mac', taskId, ...fields })).active!;
}
async function action(kind: string, session: TimerSession, fields: Record<string, unknown> = {}) {
  return success(kind, { operationId: op(), sessionId: session.id, deviceId: session.deviceId, ...fields });
}
beforeEach(() => {
  now = new Date('2026-10-29T12:00:00.000Z');
  store = new TaskDatabase(':memory:', () => now); provision(store); app = application(store);
});
afterEach(() => store.close());

test('all timer routes require read scope; all POSTs also require write, over actual loopback HTTP', async () => {
  store.mint(1, 'sk-demo-timer-read', undefined, ['tasks:read']);
  store.mint(1, 'sk-demo-timer-write', undefined, ['tasks:write']);
  store.mint(1, 'sk-demo-timer-both', undefined, ['tasks:read', 'tasks:write']);
  const server = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: app });
  const http = (route: string, token = '', body?: unknown) => fetch(`http://127.0.0.1:${server.port}/api/v1/btd/timer/${route}`, {
    method: body === undefined ? 'GET' : 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  try {
    const session = await start();
    for (const route of ['state', 'history', 'session?id=' + session.id]) {
      expect((await http(route)).status).toBe(401);
      expect((await http(route, 'sk-demo-timer-read')).status).toBe(200);
      expect((await http(route, 'sk-demo-timer-write')).status).toBe(403);
    }
    for (const route of ['start', 'heartbeat', 'pause', 'resume', 'stop', 'edit', 'split', 'delete']) {
      expect((await http(route, '', {})).status).toBe(401);
      expect((await http(route, 'sk-demo-timer-read', {})).status).toBe(403);
      expect((await http(route, 'sk-demo-timer-write', {})).status).toBe(403);
    }
    const authorized = async (route: string, body?: unknown): Promise<TimerState> => {
      const response = await http(route, 'sk-demo-timer-both', body);
      expect(response.status, await response.clone().text()).toBe(200);
      expect(response.headers.get('cache-control')).toBe('no-store');
      return response.json();
    };
    const state = await authorized('state');
    expect(state).toEqual({ serverNow: now.toISOString(), heartbeatSeconds: 10, leaseSeconds: 35, active: session, sessions: [session] });
    const controls = { sessionId: session.id, deviceId: session.deviceId };
    expect((await authorized('heartbeat', controls)).affectedSessions).toHaveLength(1);
    tick(2); await authorized('pause', { ...controls, operationId: op() });
    tick(2); await authorized('resume', { ...controls, operationId: op() });
    tick(2); const stopped = (await authorized('stop', { ...controls, operationId: op() })).affectedSessions![0];
    const edited = (await authorized('edit', { operationId: op(), sessionId: session.id, expectedRevision: stopped.revision,
      segments: [{ start: session.startedAt, end: now.toISOString() }] })).affectedSessions![0];
    const split = await authorized('split', { operationId: op(), sessionId: session.id, expectedRevision: edited.revision,
      at: new Date(Date.parse(session.startedAt) + 1000).toISOString() });
    expect(split.affectedSessions).toHaveLength(2);
    const deleted = split.affectedSessions![1];
    expect((await authorized('delete', { operationId: op(), sessionId: deleted.id, expectedRevision: deleted.revision })).affectedSessions).toEqual([]);
    const input = { operationId: op(), taskId: session.taskId, deviceId: session.deviceId };
    expect((await http('start', 'sk-demo-timer-write', input)).status).toBe(403);
    expect(store.timer.state(1).active).toBeNull();
    const started = await authorized('start', input);
    expect(started.affectedSessions).toEqual([started.active!]);
    for (const route of ['state', 'history', 'session?id=' + started.active!.id]) {
      const response = await http(route, 'sk-demo-timer-2');
      expect(response.status).toBe(route.startsWith('session') ? 404 : 200);
      if (!route.startsWith('session')) expect(await response.json()).toMatchObject({ sessions: [] });
    }
  } finally { await server.stop(true); }
});

test('start moves the existing task to Doing; one active includes paused; stop is cross-device and never completes', async () => {
  const task = create({ notes: 'Keep notes', tags: ['synthetic-tag'], importance: 2 });
  const input = { operationId: op(), taskId: task.portableId, deviceId: 'synthetic-mac' };
  const state = await success('start', input), session = state.active!;
  expect(session).toEqual({ id: expect.any(String), taskId: task.portableId, taskTitle: task.title, deviceId: input.deviceId,
    startedAt: now.toISOString(), endedAt: null, status: 'running', lastHeartbeatAt: now.toISOString(), stopReason: null,
    segments: [{ start: now.toISOString(), end: null }], revision: 1 });
  expect(store.task(1, task.portableId)).toMatchObject({ stage: 'doing', notes: 'Keep notes', tags: ['synthetic-tag'], importance: 2 });
  expect((await success('start', input)).active!.id).toBe(session.id);
  expect((await request('start', { ...input, operationId: op() })).status).toBe(409);
  tick(5); const paused = (await action('pause', session)).active!;
  expect(paused.status).toBe('paused');
  expect((await request('start', { ...input, operationId: op(), deviceId: 'synthetic-phone' })).status).toBe(409);
  tick(5); const stopped = await action('stop', paused, { deviceId: 'synthetic-phone' });
  expect(stopped.active).toBeNull(); expect(stopped.sessions[0].stopReason).toBe('manual');
  expect(stopped.sessions[0].endedAt).toBe(now.toISOString());
  expect(store.task(1, task.portableId).stage).toBe('doing');
});

test('atomic parsed capture starts Doing with links, repeat and stable retry identities; invalid link rolls everything back', async () => {
  const parent = create({ title: 'Synthetic parent' }), child = create({ title: 'Synthetic child' });
  const input = { operationId: op(), deviceId: 'synthetic-mac', createTask: {
    title: 'Parsed project', notes: 'Parsed notes', tags: ['parsed'], due: '2026-10-30', repeat: 'daily', importance: 3,
    parentIds: [parent.portableId], childIds: [child.portableId],
  } };
  const first = (await success('start', input)).active!;
  const replay = (await success('start', input)).active!;
  expect(replay).toEqual(first); expect(store.tasks(1)).toHaveLength(3);
  expect(store.task(1, first.taskId)).toMatchObject({ title: 'Parsed project', notes: 'Parsed notes', stage: 'doing', repeat: 'daily', tags: ['parsed'], parentIds: [parent.portableId] });
  expect(store.task(1, child.portableId).parentIds).toEqual([first.taskId]);
  await action('stop', first);
  const cursor = store.cursor(1), operations = store.db.query('SELECT count(*) AS n FROM operations').get();
  expect((await request('start', { operationId: op(), deviceId: 'synthetic-mac', createTask: { title: 'Rollback', parentIds: [op()] } })).status).toBe(404);
  expect(store.tasks(1)).toHaveLength(3); expect(store.cursor(1)).toBe(cursor);
  expect(store.db.query('SELECT count(*) AS n FROM operations').get()).toEqual(operations);
  expect(store.timer.state(1).active).toBeNull();
});

test('Done needs explicit reopen; missing/deleted tasks cannot start; validation rejects ambiguous or unparsed capture', async () => {
  const done = create({ stage: 'done' });
  const input = { operationId: op(), taskId: done.portableId, deviceId: 'synthetic-mac' };
  expect((await request('start', input)).status).toBe(409);
  const session = (await success('start', { ...input, reopenDone: true })).active!;
  expect(store.task(1, done.portableId)).toMatchObject({ stage: 'doing', finishedAt: null, archivedAt: null });
  await action('stop', session);
  store.remove(1, { operationId: op(), portableId: done.portableId, expectedRevision: store.task(1, done.portableId).revision });
  expect((await request('start', { ...input, operationId: op() })).status).toBe(409);
  expect((await request('start', { ...input, operationId: op(), taskId: op() })).status).toBe(404);
  for (const fields of [{}, { taskId: done.portableId, createTask: { title: 'Both' } }, { createTask: { title: 'No stage override', stage: 'done' } }, { createTask: { title: '' } }, { createTask: { title: 'Bad date', due: '2026-02-30' } }]) {
    expect((await request('start', { operationId: op(), deviceId: 'synthetic-mac', ...fields })).status).toBe(400);
  }
});

test('device ownership protects heartbeat/pause/resume; account isolation covers all session controls and edits', async () => {
  const session = await start();
  for (const kind of ['pause', 'resume', 'heartbeat']) {
    const input = { sessionId: session.id, deviceId: 'synthetic-phone', ...(kind === 'heartbeat' ? {} : { operationId: op() }) };
    expect((await request(kind, input)).status).toBe(403);
  }
  expect((await request('state', undefined, 'sk-demo-timer-2')).status).toBe(200);
  expect(await (await request('state', undefined, 'sk-demo-timer-2')).json()).toMatchObject({ active: null, sessions: [] });
  for (const kind of ['heartbeat', 'pause', 'resume', 'stop', 'edit', 'split', 'delete']) {
    const body = kind === 'heartbeat' ? { sessionId: session.id, deviceId: session.deviceId }
      : ['edit', 'split', 'delete'].includes(kind) ? { operationId: op(), sessionId: session.id, expectedRevision: 1, ...(kind === 'edit' ? { segments: [{ start: '2026-10-29T10:00:00Z', end: '2026-10-29T11:00:00Z' }] } : kind === 'split' ? { at: '2026-10-29T10:30:00Z' } : {}) }
      : { operationId: op(), sessionId: session.id, deviceId: session.deviceId };
    expect((await request(kind, body, 'sk-demo-timer-2')).status).toBe(404);
  }
  expect((await request('start', { operationId: op(), deviceId: session.deviceId, taskId: session.taskId }, 'sk-demo-timer-2')).status).toBe(404);
  const other = create({}, 2);
  expect((await request('start', { operationId: op(), deviceId: session.deviceId, taskId: other.portableId }, 'sk-demo-timer-2')).status).toBe(200);
  expect(store.timer.state(1).active!.id).toBe(session.id);
});

test('pause/resume segments exclude paused time; heartbeats keep paused lease alive; action retries never repeat transitions', async () => {
  const session = await start(); tick(10);
  const pause = { operationId: op(), sessionId: session.id, deviceId: session.deviceId };
  const paused = (await success('pause', pause)).active!;
  expect(paused.segments).toEqual([{ start: session.startedAt, end: now.toISOString() }]);
  tick(30); const heartbeat = (await success('heartbeat', { sessionId: session.id, deviceId: session.deviceId })).active!;
  expect(heartbeat.status).toBe('paused'); expect(heartbeat.lastHeartbeatAt).toBe(now.toISOString());
  const resume = { ...pause, operationId: op() };
  const resumed = (await success('resume', resume)).active!;
  expect(resumed.segments).toHaveLength(2); expect(resumed.segments[1]).toEqual({ start: now.toISOString(), end: null });
  const pauseReplay = await success('pause', pause);
  expect(pauseReplay.active!.status).toBe('running');
  expect(pauseReplay.affectedSessions).toEqual([resumed]);
  expect((await success('resume', resume)).active!.segments).toHaveLength(2);
  tick(5); const stop = { ...pause, operationId: op() };
  const stopped = await success('stop', stop);
  expect((await success('stop', stop)).sessions).toEqual(stopped.sessions);
  expect(stopped.sessions[0].segments[1].end).toBe(now.toISOString());
});

test('lease expiry is inclusive at 35 seconds and pauses at the last heartbeat; late heartbeats never revive work', async () => {
  const session = await start(); tick(34.999);
  const heartbeat = (await success('heartbeat', { sessionId: session.id, deviceId: session.deviceId })).active!;
  expect(heartbeat.lastHeartbeatAt).toBe(now.toISOString());
  tick(35);
  const late = (await success('heartbeat', { sessionId: session.id, deviceId: session.deviceId })).active!;
  expect(late).toMatchObject({ id: session.id, status: 'paused', pauseReason: 'away', endedAt: null, stopReason: null });
  expect(late.segments).toEqual([{ start: session.startedAt, end: heartbeat.lastHeartbeatAt }]);
  expect((await request('resume', { operationId: op(), sessionId: session.id, deviceId: 'synthetic-phone' })).status).toBe(403);
  expect((await request('pause', { operationId: op(), sessionId: session.id, deviceId: session.deviceId })).status).toBe(409);
  tick(5); const resumed = (await action('resume', session)).active!;
  expect(resumed).toMatchObject({ status: 'running', pauseReason: null });
  expect(resumed.segments.at(-1)).toEqual({ start: now.toISOString(), end: null });
  expect((await request('start', { operationId: op(), deviceId: 'synthetic-mac', taskId: create().portableId })).status).toBe(409);
});

test('manual pause is marked manual; a pause of 8 hours stops the session where the pause began', async () => {
  const session = await start(); tick(20);
  const paused = (await action('pause', session)).active!;
  expect(paused).toMatchObject({ status: 'paused', pauseReason: 'manual' });
  const away = (await action('resume', session)).active!; tick(30);
  expect((await action('pause', away, { reason: 'away' })).active!.pauseReason).toBe('away');
  const pausedAt = now.toISOString();
  expect((await request('pause', { operationId: op(), sessionId: session.id, deviceId: session.deviceId, reason: 'lunch' })).status).toBe(400);
  tick(8 * 3600 - 1); expect((await success('state')).active!.status).toBe('paused');
  tick(1); const state = await success('state');
  expect(state.active).toBeNull();
  expect(state.sessions[0]).toMatchObject({ id: session.id, status: 'stopped', stopReason: 'disconnected', endedAt: pausedAt, pauseReason: null });
});

test('starting a task again the same local day continues that day\'s session; another day or no time zone starts anew', async () => {
  const task = create(), begin = (fields: Record<string, unknown> = {}) => success('start', { operationId: op(), deviceId: 'synthetic-mac', taskId: task.portableId, timeZone: 'America/New_York', ...fields });
  const first = (await begin()).active!; tick(600);
  await action('stop', first); tick(1800);
  const continued = (await begin({ deviceId: 'synthetic-phone' })).active!;
  expect(continued).toMatchObject({ id: first.id, status: 'running', endedAt: null, stopReason: null, deviceId: 'synthetic-phone' });
  expect(continued.segments).toHaveLength(2); expect(continued.segments[1]).toEqual({ start: now.toISOString(), end: null });
  expect(continued.revision).toBeGreaterThan(first.revision);
  tick(60); await action('stop', continued);
  // 12:00Z on Oct 29 is the same New York day until 04:00Z on Oct 30.
  tick(16 * 3600);
  const nextDay = (await begin()).active!;
  expect(nextDay.id).not.toBe(first.id); tick(5); await action('stop', nextDay);
  const untimed = (await success('start', { operationId: op(), deviceId: 'synthetic-mac', taskId: task.portableId })).active!;
  expect(untimed.id).not.toBe(nextDay.id);
  expect((await request('start', { operationId: op(), deviceId: 'synthetic-mac', taskId: task.portableId, timeZone: 'Mars/Olympus' })).status).toBe(400);
});

test('GET pauses expired leases at the last heartbeat, not the deadline; paused sessions do not lease-expire', async () => {
  const session = await start(); tick(10);
  const heartbeat = (await success('heartbeat', { sessionId: session.id, deviceId: session.deviceId })).active!;
  tick(100); const expired = await success('state');
  expect(expired.active).toMatchObject({ id: session.id, status: 'paused', pauseReason: 'away' });
  expect(expired.active!.segments[0].end).toBe(heartbeat.lastHeartbeatAt);
  await action('stop', session);
  const next = await start(); tick(5); const paused = (await action('pause', next)).active!;
  tick(3600); store.timer.sweep();
  expect(store.timer.state(1).active).toMatchObject({ id: next.id, status: 'paused', pauseReason: 'manual', segments: paused.segments });
});

test('replay after expiry returns fresh stopped state, and operation ids cannot cross requests or CRUD namespaces', async () => {
  const task = create(), input = { operationId: op(), taskId: task.portableId, deviceId: 'synthetic-mac' };
  const first = (await success('start', input)).active!;
  tick(35); const replay = await success('start', input);
  expect(replay.active).toMatchObject({ id: first.id, status: 'paused', pauseReason: 'away' });
  expect(replay.sessions).toHaveLength(1); expect(replay.affectedSessions).toEqual(replay.sessions);
  expect((await request('start', { ...input, deviceId: 'synthetic-phone' })).status).toBe(409);
  expect(() => store.create(1, { operationId: input.operationId, title: 'Collision' })).toThrow('Operation id reused');
  const taskOp = op(); create({ operationId: taskOp });
  expect((await request('start', { ...input, operationId: taskOp })).status).toBe(409);
});

test('task Done/delete stop immediately at observation (not offline timestamp), including reopen before a state poll', async () => {
  const session = await start(); tick(10); const observed = now.toISOString();
  update(session.taskId, { stage: 'done' }, { editedAt: '2026-10-20T12:00:00Z' });
  update(session.taskId, { stage: 'todo' });
  const first = (await success('state')).sessions[0];
  expect(first).toMatchObject({ status: 'stopped', endedAt: observed, stopReason: 'taskChanged' });
  const next = await start(); tick(10);
  store.remove(1, { operationId: op(), portableId: next.taskId, expectedRevision: store.task(1, next.taskId).revision, editedAt: '2026-10-20T12:00:00Z' });
  const state = await success('state'); expect(state.active).toBeNull();
  expect(state.sessions[0]).toMatchObject({ endedAt: now.toISOString(), stopReason: 'taskChanged' });
});

test('state and sweep detect missing/changed tasks even outside normal task writes; stale lease takes precedence', async () => {
  const first = await start(); tick(4);
  store.db.query('DELETE FROM tasks WHERE account=? AND portable=?').run(1, first.taskId);
  expect((await success('state')).sessions[0]).toMatchObject({ taskTitle: first.taskTitle, endedAt: now.toISOString(), stopReason: 'taskChanged' });
  // A lapsed lease pauses at the last heartbeat first, so the Done stop ends there too.
  const second = await start(); tick(35); update(second.taskId, { stage: 'done' });
  expect(store.timer.state(1).sessions[0]).toMatchObject({ endedAt: second.startedAt, stopReason: 'taskChanged' });
});

test('manual stop leaves repeat/subtask completion to existing task update flow, which creates exactly one successor', async () => {
  const parent = create({ repeat: 'daily', due: '2026-10-29' }), child = create({ parentIds: [parent.portableId] });
  const session = (await success('start', { operationId: op(), deviceId: 'synthetic-mac', taskId: parent.portableId })).active!;
  tick(5); await action('stop', session);
  expect(store.tasks(1)).toHaveLength(2); expect(store.task(1, parent.portableId).repeat).toBe('daily');
  expect(store.task(1, child.portableId).stage).toBe('backlog');
  const input = { operationId: op(), portableId: parent.portableId, expectedRevision: store.task(1, parent.portableId).revision, patch: { stage: 'done' } };
  const result = store.update(1, input); store.update(1, input);
  expect(result.ok && result.successor?.due).toBe('2026-10-30'); expect(store.tasks(1)).toHaveLength(3);
  expect(store.task(1, child.portableId).stage).toBe('backlog');
});

test('live title reads follow task rename; title fallback survives lifecycle purge and history remains', async () => {
  const session = await start(); update(session.taskId, { title: 'Renamed synthetic project', tags: ['renamed'] });
  expect((await success('state')).active!.taskTitle).toBe('Renamed synthetic project');
  tick(5); await action('stop', session);
  expect((await success('state')).sessions[0].taskTitle).toBe('Renamed synthetic project');
  const task = store.task(1, session.taskId);
  store.remove(1, { operationId: op(), portableId: task.portableId, expectedRevision: task.revision });
  tick(31 * 86400); store.lifecycle();
  const state = store.timer.state(1);
  expect(state.sessions).toHaveLength(1); expect(state.sessions[0].taskTitle.length).toBeGreaterThan(0);
  expect(() => store.task(1, session.taskId)).toThrow('Task not found');
});

test('edit requires stopped revision, validates finite ordered past intervals, supports task reassignment without stage mutation', async () => {
  const session = await start();
  const segments = [{ start: '2026-10-29T10:00:00Z', end: '2026-10-29T11:00:00Z' }];
  const base = { operationId: op(), sessionId: session.id, expectedRevision: session.revision, segments };
  expect((await request('edit', base)).status).toBe(409);
  tick(10); const stopped = (await action('stop', session)).sessions[0];
  expect((await request('edit', base)).status).toBe(409);
  const done = create({ stage: 'done' });
  const input = { ...base, expectedRevision: stopped.revision, taskId: done.portableId };
  const edited = (await success('edit', input)).sessions[0];
  expect(edited).toMatchObject({ taskId: done.portableId, taskTitle: done.title, startedAt: '2026-10-29T10:00:00.000Z', endedAt: '2026-10-29T11:00:00.000Z', revision: stopped.revision + 1 });
  expect(store.task(1, done.portableId).stage).toBe('done');
  expect((await success('edit', input)).sessions[0]).toEqual(edited);
  const invalid = [[], [{ start: 'NaN', end: now.toISOString() }], [{ start: 'Infinity', end: now.toISOString() }],
    [{ start: '2026-10-29T13:00:00Z', end: '2026-10-29T14:00:00Z' }], [{ start: segments[0].end, end: segments[0].start }],
    [{ start: segments[0].start, end: segments[0].start }], [segments[0], segments[0]],
    [{ start: '2026-10-29T11:00:00Z', end: '2026-10-29T11:30:00Z' }, segments[0]]];
  for (const bad of invalid) expect((await request('edit', { ...input, operationId: op(), expectedRevision: edited.revision, segments: bad })).status).toBe(400);
  expect((await request('edit', { ...input, operationId: op(), expectedRevision: edited.revision, taskId: create({}, 2).portableId })).status).toBe(404);
});

test('edit checks overlap against every account-local task-work session, but not other accounts or raw screen records', async () => {
  const screen = new ScreenTimeDatabase(store), dayStart = Date.parse('2026-10-29T00:00:00Z') / 1000;
  screen.upload(1, { deviceId: 'synthetic-mac', deviceName: 'Synthetic Mac', trackerVersion: 'test', date: '2026-10-29', timeZone: 'UTC', dayStart, dayEnd: dayStart + 86400,
    spans: [{ start: dayStart, end: dayStart + 86400, bundleId: 'synthetic.app', appName: 'Synthetic activity', title: 'Untouched raw activity' }] });
  const rawBefore = store.db.query('SELECT * FROM screenDays').all();
  const first = await start(); tick(10); const stopped = (await action('stop', first)).sessions[0];
  tick(5); const second = await start(); tick(10);
  const input = { operationId: op(), sessionId: stopped.id, expectedRevision: stopped.revision, segments: [{ start: second.startedAt, end: now.toISOString() }] };
  expect((await request('edit', input)).status).toBe(409);
  await action('pause', second); tick(5);
  // The paused gap is not work and may hold a separate historical interval.
  const edited = await success('edit', { ...input, segments: [{ start: new Date(now.valueOf() - 5000).toISOString(), end: now.toISOString() }] });
  expect(edited.sessions.find((s) => s.id === first.id)!.revision).toBe(stopped.revision + 1);
  const other = create({}, 2);
  store.timer.start(2, { operationId: op(), taskId: other.portableId, deviceId: 'synthetic-other' });
  tick(2);
  // Account 2's live work does not constrain account 1 edits.
  await success('edit', { ...input, operationId: op(), expectedRevision: stopped.revision + 1, segments: [{ start: new Date(now.valueOf() - 2000).toISOString(), end: now.toISOString() }] });
  expect(store.timer.state(2).active!.taskId).toBe(other.portableId);
  expect(store.db.query('SELECT * FROM screenDays').all()).toEqual(rawBefore);
});

test('split partitions work and paused gaps, preserves task, and split/delete retries are safe after subsequent edits', async () => {
  const session = await start(); tick(10); await action('pause', session); tick(10); await action('resume', session); tick(10);
  const stopped = (await action('stop', session)).sessions[0];
  const input = { operationId: op(), sessionId: session.id, expectedRevision: stopped.revision, at: '2026-10-29T12:00:15Z' };
  const split = await success('split', input);
  expect(split.sessions).toHaveLength(2);
  const left = split.sessions.find((s) => s.id === session.id)!, right = split.sessions.find((s) => s.id !== session.id)!;
  expect(left.segments).toEqual([{ start: session.startedAt, end: '2026-10-29T12:00:10.000Z' }]);
  expect(right.segments).toEqual([{ start: '2026-10-29T12:00:20.000Z', end: now.toISOString() }]);
  expect(right.taskId).toBe(left.taskId); expect(left.revision).toBe(stopped.revision + 1); expect(right.revision).toBe(1);
  expect((await success('split', input)).sessions).toEqual(split.sessions);
  expect((await request('split', { ...input, operationId: op() })).status).toBe(409);
  const deletion = { operationId: op(), sessionId: right.id, expectedRevision: right.revision };
  expect((await success('delete', deletion)).sessions).toHaveLength(1);
  expect((await success('split', input)).sessions).toHaveLength(1); // Never resurrect the deleted half.
  expect((await success('delete', deletion)).sessions).toHaveLength(1);
  expect(store.task(1, session.taskId).stage).toBe('doing');
});

test('split at an interior instant conserves duration; invalid boundaries, live split/delete, stale deletes are rejected', async () => {
  const session = await start();
  for (const kind of ['split', 'delete']) expect((await request(kind, { operationId: op(), sessionId: session.id, expectedRevision: 1, ...(kind === 'split' ? { at: now.toISOString() } : {}) })).status).toBe(409);
  tick(20); const stopped = (await action('stop', session)).sessions[0];
  const base = { operationId: op(), sessionId: session.id, expectedRevision: stopped.revision };
  for (const at of [session.startedAt, stopped.endedAt, '2026-10-29T13:00:00Z', 'not-a-date']) expect((await request('split', { ...base, at })).status).toBe(400);
  const state = await success('split', { ...base, at: '2026-10-29T12:00:07Z' });
  expect(state.sessions.reduce((sum, s) => sum + s.segments.reduce((n, segment) => n + Date.parse(segment.end!) - Date.parse(segment.start), 0), 0)).toBe(20000);
  expect((await request('delete', { ...base, operationId: op() })).status).toBe(409);
});

test('sessions and operation replay persist across reinstantiate; restart pauses running work and never resumes it', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'btd-timer-restart-'));
  let db: TaskDatabase | undefined;
  try {
    const path = join(folder, 'synthetic.sqlite');
    db = new TaskDatabase(path, () => now); provision(db);
    const input = { operationId: op(), deviceId: 'synthetic-mac', createTask: { title: 'Durable synthetic project' } };
    const first = db.timer.start(1, input).active!;
    tick(10); db.timer.heartbeat(1, { sessionId: first.id, deviceId: first.deviceId }); const lastHeartbeat = now.toISOString();
    db.close(); tick(1); db = new TaskDatabase(path, () => now);
    const state = db.timer.start(1, input);
    expect(state.active).toMatchObject({ id: first.id, status: 'paused', pauseReason: 'away', endedAt: null });
    expect(state.active!.segments).toEqual([{ start: first.startedAt, end: lastHeartbeat }]);
    expect(state.affectedSessions).toEqual(state.sessions);
    expect(db.tasks(1)).toHaveLength(1); expect(db.task(1, first.taskId).stage).toBe('doing');
    db.timer.action(1, 'stop', { operationId: op(), sessionId: first.id, deviceId: first.deviceId });
    const next = db.timer.start(1, { operationId: op(), taskId: first.taskId, deviceId: first.deviceId }).active!;
    tick(3); const paused = db.timer.action(1, 'pause', { operationId: op(), sessionId: next.id, deviceId: next.deviceId }).active!;
    db.close(); db = new TaskDatabase(path, () => now);
    expect(db.timer.state(1).active).toMatchObject({ id: next.id, status: 'paused', pauseReason: 'manual', segments: paused.segments });
  } finally { db?.close(); rmSync(folder, { recursive: true, force: true }); }
});

test('state bounds recent sessions to 200 newest and includes a separately queried active session', () => {
  const task = create();
  for (let i = 0; i < 205; i++) {
    const session = store.timer.start(1, { operationId: op(), taskId: task.portableId, deviceId: 'synthetic-mac' }).active!;
    tick(1); store.timer.action(1, 'stop', { operationId: op(), sessionId: session.id, deviceId: session.deviceId }); tick(1);
  }
  const newest = store.timer.start(1, { operationId: op(), taskId: task.portableId, deviceId: 'synthetic-mac' }).active!;
  const state = store.timer.state(1);
  expect(state.sessions).toHaveLength(200); expect(state.sessions[0].id).toBe(newest.id); expect(state.active!.id).toBe(newest.id);
  expect(state.sessions.map((s) => s.startedAt)).toEqual(state.sessions.map((s) => s.startedAt).sort().reverse());
});

test('index runs the lease sweep without requests and shuts down cleanly', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'btd-timer-process-'));
  const path = join(folder, 'synthetic.sqlite');
  const db = new TaskDatabase(path); provision(db);
  const child = Bun.spawn([process.execPath, resolve(import.meta.dir, 'index.ts')], {
    env: { ...process.env, NODE_ENV: 'test', PORT: '0', BTD_DATABASE: path, BTD_OWNER_NAME: 'synthetic-timer-1', BTD_LOCAL_DEMO: '0' }, stdout: 'pipe', stderr: 'pipe',
  });
  try {
    // Reading the startup line ensures restart invalidation has already completed.
    const reader = child.stdout.getReader();
    const startup = await Promise.race([reader.read(), Bun.sleep(5000).then(() => { throw new Error('Synthetic server startup timed out'); })]);
    expect(new TextDecoder().decode(startup.value)).toContain('btd server: http://127.0.0.1:'); reader.releaseLock();
    const task = db.create(1, { operationId: op(), title: 'Synthetic sweep project' });
    if (!task.ok) throw new Error('Unexpected conflict');
    const session = db.timer.start(1, { operationId: op(), taskId: task.task.portableId, deviceId: 'synthetic-mac' }).active!;
    const stale = new Date(Date.now() - 40000).toISOString();
    // Synthetic persisted active row. No timer state read or request can perform this expiry.
    db.db.query('UPDATE task_timer_sessions SET snapshot=? WHERE account=1 AND id=?').run(JSON.stringify({ ...session, startedAt: stale, lastHeartbeatAt: stale, segments: [{ start: stale, end: null }] }), session.id);
    let snapshot: TimerSession = session;
    for (let i = 0; i < 40; i++) {
      await Bun.sleep(100);
      snapshot = JSON.parse((db.db.query('SELECT snapshot FROM task_timer_sessions WHERE account=1 AND id=?').get(session.id) as { snapshot: string }).snapshot);
      if (snapshot.status === 'paused') break;
    }
    expect(snapshot).toMatchObject({ status: 'paused', pauseReason: 'away', endedAt: null, segments: [{ start: stale, end: stale }] });
    child.kill('SIGTERM'); expect(await child.exited).toBe(0);
  } finally { child.kill(); await child.exited; db.close(); rmSync(folder, { recursive: true, force: true }); }
}, 10000);

/** Synthetic historical rows with tied starts exercise the full (started,id) keyset. */
function seedHistory(count: number, taskId: string, account = 1): TimerSession[] {
  const sessions: TimerSession[] = [];
  store.db.transaction(() => {
    for (let i = 0; i < count; i++) {
      if (i % 5 === 0) tick(2);
      const startedAt = now.toISOString(), endedAt = new Date(now.valueOf() + 1000).toISOString();
      const session: TimerSession = { id: op(), taskId, taskTitle: 'Synthetic fallback', deviceId: 'synthetic-history',
        startedAt, endedAt, lastHeartbeatAt: endedAt, status: 'stopped', stopReason: 'manual',
        segments: [{ start: startedAt, end: endedAt }], revision: 2 };
      store.db.query('INSERT INTO task_timer_sessions(account,id,snapshot,status,started) VALUES (?,?,?,?,?)')
        .run(account, session.id, JSON.stringify(session), session.status, session.startedAt);
      sessions.push(session);
    }
  })();
  tick(2);
  return sessions;
}
async function history(cursor?: string, token?: string): Promise<TimerHistory> {
  const response = await request('history' + (cursor === undefined ? '' : '?cursor=' + encodeURIComponent(cursor)), undefined, token);
  expect(response.status, await response.clone().text()).toBe(200);
  expect(response.headers.get('cache-control')).toBe('no-store');
  return response.json();
}
async function detail(id: string): Promise<TimerSession> {
  const response = await request('session?id=' + id);
  expect(response.status, await response.clone().text()).toBe(200);
  expect(response.headers.get('cache-control')).toBe('no-store');
  return (await response.json() as { session: TimerSession }).session;
}

test('history pages beyond 200 by stable descending start/id; detail reads older owner records and live titles', async () => {
  const task = create(), sessions = seedHistory(405, task.portableId);
  const expected = [...sessions].sort((a, b) => b.startedAt.localeCompare(a.startedAt) || b.id.localeCompare(a.id));
  const first = await history();
  expect(first.sessions.map((s) => s.id)).toEqual(expected.slice(0, 200).map((s) => s.id));
  expect(first.nextCursor).toBeString();
  expect((await success('state')).sessions.map((s) => s.id)).toEqual(first.sessions.map((s) => s.id));
  expect((await success('state')).affectedSessions).toBeUndefined();
  // A new head cannot shift subsequent pages; the cursor does not require its boundary row to exist.
  seedHistory(1, task.portableId);
  const boundary = first.sessions.at(-1)!;
  await success('delete', { operationId: op(), sessionId: boundary.id, expectedRevision: boundary.revision });
  const second = await history(first.nextCursor!);
  const third = await history(second.nextCursor!);
  expect(second.sessions).toHaveLength(200); expect(third.sessions).toHaveLength(5); expect(third.nextCursor).toBeNull();
  expect([...first.sessions, ...second.sessions, ...third.sessions].map((s) => s.id)).toEqual(expected.map((s) => s.id));
  const oldest = expected.at(-1)!;
  update(task.portableId, { title: 'Live title on old history' });
  expect(await detail(oldest.id)).toMatchObject({ id: oldest.id, taskTitle: 'Live title on old history' });
  expect((await history(second.nextCursor!)).sessions.every((s) => s.taskTitle === 'Live title on old history')).toBe(true);
  expect((await request('session?id=' + oldest.id, undefined, 'sk-demo-timer-2')).status).toBe(404);
  expect((await history(first.nextCursor!, 'sk-demo-timer-2')).sessions).toEqual([]);
  seedHistory(1, create({}, 2).portableId, 2);
  expect((await history(undefined, 'sk-demo-timer-2')).sessions).toHaveLength(1);
  expect((await request('session?id=' + op())).status).toBe(404);
  for (const query of ['', '?id=', '?id=not-a-uuid', '?id=' + encodeURIComponent("' OR 1=1 --")]) {
    expect((await request('session' + query)).status).toBe(400);
  }
  expect((await request('session?id=' + boundary.id)).status).toBe(404);
});

test('history has no continuation for empty or exactly 200 rows', async () => {
  expect(await history()).toEqual({ sessions: [], nextCursor: null });
  seedHistory(200, create().portableId);
  const page = await history();
  expect(page.sessions).toHaveLength(200); expect(page.nextCursor).toBeNull();
});

test('history rejects malformed, oversized, noncanonical or unbounded cursor positions without accepting SQL', async () => {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const valid = { startedAt: now.toISOString(), id: op() };
  const invalid = ['', 'a'.repeat(513), '!!!', "' OR 1=1 --", Buffer.from('not JSON').toString('base64url'),
    encode(null), encode([]), encode({}), encode({ ...valid, extra: 'ignored?' }), encode({ ...valid, id: "' OR 1=1 --" }),
    encode({ ...valid, startedAt: '2026-02-30T00:00:00.000Z' }), encode({ ...valid, startedAt: 'Infinity' }),
    encode({ ...valid, startedAt: '2026-10-29T12:00:00Z' }), encode({ ...valid, startedAt: '9'.repeat(10000) }),
    encode(valid) + '='];
  for (const cursor of invalid) expect((await request('history?cursor=' + encodeURIComponent(cursor))).status).toBe(400);
  expect(await history(encode(valid))).toEqual({ sessions: [], nextCursor: null });
});

test('mutation replay resolves durable affected IDs outside recent 200, returns fresh records and never resurrects deletes', async () => {
  const task = create(), startInput = { operationId: op(), taskId: task.portableId, deviceId: 'synthetic-mac' };
  const original = (await success('start', startInput)).active!;
  tick(10);
  const stopInput = { operationId: op(), sessionId: original.id, deviceId: 'synthetic-phone' };
  const stopped = (await success('stop', stopInput)).affectedSessions![0];
  seedHistory(205, task.portableId);
  const current = (await success('start', { ...startInput, operationId: op() })).active!;
  const replay = await success('stop', stopInput);
  expect(replay.active!.id).toBe(current.id); expect(replay.sessions).toHaveLength(200);
  expect(replay.sessions.some((s) => s.id === original.id)).toBe(false);
  expect(replay.affectedSessions).toEqual([stopped]);
  expect(replay.affectedSessions![0]).toMatchObject({ id: original.id, stopReason: 'manual' });
  expect((await success('start', startInput)).affectedSessions).toEqual([stopped]);
  const editInput = { operationId: op(), sessionId: original.id, expectedRevision: stopped.revision,
    segments: [{ start: '2026-10-29T10:00:00Z', end: '2026-10-29T11:00:00Z' }] };
  const edited = (await success('edit', editInput)).affectedSessions![0];
  update(task.portableId, { title: 'Fresh affected title' });
  expect((await success('stop', stopInput)).affectedSessions).toEqual([{ ...edited, taskTitle: 'Fresh affected title' }]);
  const splitInput = { operationId: op(), sessionId: original.id, expectedRevision: edited.revision, at: '2026-10-29T10:30:00Z' };
  const split = await success('split', splitInput);
  expect(split.affectedSessions).toHaveLength(2);
  expect(split.sessions.some((s) => split.affectedSessions!.some((affected) => s.id === affected.id))).toBe(false);
  expect(split.affectedSessions![0].id).toBe(original.id);
  const right = split.affectedSessions![1];
  const rightEdit = { operationId: op(), sessionId: right.id, expectedRevision: right.revision,
    segments: [{ start: '2026-10-29T10:30:00Z', end: '2026-10-29T10:59:00Z' }] };
  const updatedRight = (await success('edit', rightEdit)).affectedSessions![0];
  expect((await success('split', splitInput)).affectedSessions).toEqual([split.affectedSessions![0], updatedRight]);
  const readIds = (operationId: string) => JSON.parse((store.db.query('SELECT result FROM operations WHERE account=1 AND id=?')
    .get(operationId) as { result: string }).result).affectedSessionIds;
  expect(readIds(startInput.operationId)).toEqual([original.id]);
  expect(readIds(stopInput.operationId)).toEqual([original.id]);
  expect(readIds(editInput.operationId)).toEqual([original.id]);
  expect(readIds(splitInput.operationId)).toEqual([original.id, right.id]);
  for (const session of [split.affectedSessions![0], updatedRight]) {
    const deletion = { operationId: op(), sessionId: session.id, expectedRevision: session.revision };
    expect((await success('delete', deletion)).affectedSessions).toEqual([]);
    expect((await success('delete', deletion)).affectedSessions).toEqual([]);
    expect(readIds(deletion.operationId)).toEqual([session.id]);
    expect((await request('session?id=' + session.id)).status).toBe(404);
  }
  for (const [kind, input] of [['start', startInput], ['stop', stopInput], ['edit', editInput], ['split', splitInput]] as const) {
    const retry = await success(kind, input);
    expect(retry.active!.id).toBe(current.id); expect(retry.affectedSessions).toEqual([]);
  }
  expect(readIds(splitInput.operationId)).toEqual([original.id, right.id]);
  expect((await request('stop', stopInput, 'sk-demo-timer-2')).status).toBe(404);
  expect((await request('stop', { ...stopInput, deviceId: 'changed-fingerprint' })).status).toBe(409);
});

test('legacy timer operation results never infer affected sessions from recent state or request IDs', async () => {
  const startInput = { operationId: op(), deviceId: 'synthetic-mac', createTask: { title: 'Legacy operation' } };
  const session = (await success('start', startInput)).active!;
  const stopInput = { operationId: op(), sessionId: session.id, deviceId: session.deviceId };
  tick(5); await success('stop', stopInput);
  for (const [kind, input] of [['start', startInput], ['stop', stopInput]] as const) {
    store.db.query('UPDATE operations SET result=? WHERE account=1 AND id=?').run(JSON.stringify({ timer: true }), input.operationId);
    const replay = await success(kind, input);
    expect(replay.sessions).toHaveLength(1); expect(replay.affectedSessions).toEqual([]);
  }
});
