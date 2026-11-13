import { afterEach, beforeEach, expect, test } from 'bun:test';
import { TaskDatabase } from './store';
import { application } from './app';
import { ScreenTimeDatabase } from './screenTime';

// Synthetic accounts, work items and recordings only.
const op = () => crypto.randomUUID();
const dayStart = Date.parse('2026-10-27T00:00:00Z') / 1000;
const at = (hours: number) => dayStart + hours * 3600;
const iso = (hours: number) => new Date(at(hours) * 1000).toISOString();
let now: Date, store: TaskDatabase, app: ReturnType<typeof application>;

beforeEach(() => {
  now = new Date('2026-10-28T12:00:00.000Z');
  store = new TaskDatabase(':memory:', () => now);
  for (const account of [1, 2]) {
    store.db.query('INSERT INTO accounts(id,name,password) VALUES (?,?,?)').run(account, 'synthetic-projects-' + account, 'unused-synthetic-password');
    store.mint(account, 'sk-demo-projects-' + account);
  }
  app = application(store);
});
afterEach(() => store.close());

async function call(route: string, body?: unknown, token = 'sk-demo-projects-1') {
  return app(new Request('http://127.0.0.1/api/v1/btd/' + route, {
    method: body === undefined ? 'GET' : 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }));
}
async function ok(route: string, body?: unknown, token?: string) {
  const response = await call(route, body, token);
  expect(response.status, await response.clone().text()).toBe(200);
  return response.json() as Promise<any>;
}
async function status(route: string, body?: unknown, token?: string) { return (await call(route, body, token)).status; }
function record(spans: Record<string, unknown>[], account = 1) {
  new ScreenTimeDatabase(store).upload(account, { deviceId: 'synthetic-mac', deviceName: 'Synthetic Mac', trackerVersion: 'test', date: '2026-10-27', timeZone: 'UTC',
    dayStart, dayEnd: dayStart + 86400, spans });
}

test('promoting is idempotent per tag, and archiving ends rules on that day', async () => {
  let state = await ok('projects/promote', { tag: '#calc' });
  expect(state.projects).toEqual([{ tag: 'calc', color: '#4F6BED', archivedOn: null, name: null, planeId: null }]);
  state = await ok('projects/promote', { tag: 'Calc', color: '#000000' });
  expect(state.projects).toHaveLength(1);
  expect(await status('projects/promote', { tag: 'two words' })).toBe(400);

  const open = op(), future = op();
  await ok('projects/rules/create', { id: open, kind: 'site', pattern: 'webwork.jhu.edu', project: 'CALC', from: '2026-09-01' });
  await ok('projects/rules/create', { id: open, kind: 'site', pattern: 'webwork.jhu.edu', project: 'CALC', from: '2026-09-01' });
  expect(await status('projects/rules/create', { id: open, kind: 'app', pattern: 'Safari', project: 'calc', from: '2026-09-01' })).toBe(409);
  await ok('projects/rules/create', { id: future, kind: 'app', pattern: 'Preview', project: 'calc', from: '2026-12-01' });
  expect(await status('projects/rules/create', { kind: 'app', pattern: 'x', project: 'gone', from: '2026-09-01' })).toBe(404);
  expect(await status('projects/rules/create', { kind: 'app', pattern: 'x', project: 'calc', from: '2026-09-03', to: '2026-09-01' })).toBe(400);
  // Off before its first day: an empty range, kept so it can be turned on again.
  const empty = (await ok('projects/rules/create', { kind: 'app', pattern: 'Notes', project: 'calc', from: '2026-09-02', to: '2026-09-01' })).rules.find((r: any) => r.pattern === 'Notes');
  await ok('projects/rules/delete', { id: empty.id });
  expect(await status('projects/rules/create', { kind: 'regex', pattern: '.*', project: 'calc', from: '2026-09-01' })).toBe(400);
  expect((await ok('projects')).rules).toHaveLength(2);

  expect(await status('projects/update', { tag: 'calc', archived: true })).toBe(400);
  state = await ok('projects/update', { tag: 'calc', archived: true, date: '2026-11-01' });
  expect(state.projects[0].archivedOn).toBe('2026-11-01');
  expect(state.rules).toEqual([expect.objectContaining({ id: open, to: '2026-11-01', project: 'calc' })]);
  expect(await status('projects/rules/create', { kind: 'app', pattern: 'x', project: 'calc', from: '2026-11-02' })).toBe(409);

  await ok('projects/promote', { tag: 'calc2' });
  state = await ok('projects/rules/copy', { from: 'calc', to: 'calc2', start: '2027-01-20' });
  state = await ok('projects/rules/copy', { from: 'calc', to: 'calc2', start: '2027-01-20' });
  expect(state.rules.filter((r: any) => r.project === 'calc2')).toEqual([expect.objectContaining({ kind: 'site', pattern: 'webwork.jhu.edu', from: '2027-01-20', to: null })]);

  state = await ok('projects/demote', { tag: 'calc' });
  expect(state.projects.map((p: any) => p.tag)).toEqual(['calc2']);
  expect(state.rules.every((r: any) => r.project === 'calc2')).toBe(true);
  expect((await ok('projects', undefined, 'sk-demo-projects-2')).projects).toEqual([]);
});

test('a day is attributed by manual period, then timer, then the most specific rule', async () => {
  for (const tag of ['calc', 'fys', 'ip']) await ok('projects/promote', { tag });
  await ok('projects/rules/create', { kind: 'site', pattern: 'webwork.jhu.edu', project: 'calc', from: '2026-09-01' });
  await ok('projects/rules/create', { kind: 'app', pattern: 'Granola', project: 'fys', from: '2026-09-01' });
  await ok('projects/rules/create', { kind: 'app', pattern: 'com.vscodium', project: 'fys', from: '2026-09-01' });
  await ok('projects/rules/create', { kind: 'title', pattern: 'hw3', project: 'ip', from: '2026-09-01' });
  // Turned off before this day: it must not apply.
  const off = (await ok('projects/rules/create', { kind: 'app', pattern: 'Safari', project: 'fys', from: '2026-09-01' })).rules.find((r: any) => r.pattern === 'Safari').id;
  await ok('projects/rules/update', { id: off, to: '2026-10-26' });
  record([
    { start: at(9), end: at(10), bundleId: 'com.apple.Safari', appName: 'Safari', domain: 'webwork.jhu.edu', title: 'WeBWorK' },
    { start: at(10), end: at(11), bundleId: 'com.granola.app', appName: 'Granola', title: 'Seminar' },
    { start: at(11), end: at(12), bundleId: 'com.vscodium', appName: 'VSCodium', title: 'hw3 — main.c' },
    { start: at(12), end: at(13), bundleId: 'com.apple.Safari', appName: 'Safari', domain: 'youtube.com', title: 'video' },
  ]);
  const taskId = op();
  // Timer work 12:00–13:30: the video is leisure and left out, the rest counts with nothing recorded.
  const logged = (await ok('timer/log', { operationId: op(), deviceId: 'synthetic-mac', project: 'IP', itemId: taskId, title: 'Synthetic homework', segments: [{ start: iso(12), end: iso(13.5) }] })).affectedSessions[0];
  expect(logged).toMatchObject({ project: 'ip', itemId: taskId, title: 'Synthetic homework' });
  const period = (await ok('projects/periods/create', { start: at(10.5), end: at(11), project: 'calc' })).period;

  const day = await ok('projects/day?date=2026-10-27');
  expect(day.dayStart).toBe(dayStart);
  expect(day.spans).toHaveLength(4);
  expect(day.periods).toEqual([period]);
  const seconds = Object.fromEntries(day.projects.map((p: any) => [p.project, [p.seconds, p.manual, p.timer, p.rule]]));
  expect(seconds).toEqual({ calc: [5400, 1800, 0, 3600], fys: [1800, 0, 0, 1800], ip: [5400, 0, 1800, 3600] });
  expect(day.tasks).toEqual([{ taskId, project: 'ip', seconds: 1800 }]);
  expect(day.leftOut).toEqual({ leisure: 3600, idle: 0 });
  expect(day.total).toBe(4.5 * 3600);
  // The title rule outranks the app rule on VSCodium.
  expect(day.pieces.find((p: any) => p.start === at(11)).ruleId).toBe((await ok('projects')).rules.find((r: any) => r.kind === 'title').id);

  expect(day.itemTitles).toEqual({ [taskId]: 'Synthetic homework' });
  // Moving the session to another project moves its time; a session with no work item is in no item total.
  const moved = (await ok('timer/edit', { operationId: op(), sessionId: logged.id, expectedRevision: logged.revision, project: 'fys', segments: [{ start: iso(12), end: iso(13.5) }] })).affectedSessions[0];
  expect((await ok('projects/day?date=2026-10-27')).tasks).toEqual([{ taskId, project: 'fys', seconds: 1800 }]);
  await ok('timer/edit', { operationId: op(), sessionId: logged.id, expectedRevision: moved.revision, project: 'ip', itemId: null, segments: [{ start: iso(12), end: iso(13.5) }] });
  const plain = await ok('projects/day?date=2026-10-27');
  expect(plain.tasks).toEqual([]);
  expect(plain.projects.find((p: any) => p.project === 'ip').timer).toBe(1800);

  await ok('projects/periods/delete', { id: period.id });
  expect(await status('projects/periods/delete', { id: period.id })).toBe(404);
  expect((await ok('projects/day?date=2026-10-27')).projects.find((p: any) => p.project === 'calc').seconds).toBe(3600);

  // Other accounts see nothing and cannot touch this account's sessions.
  expect(await status('projects/day?date=2026-10-27', undefined, 'sk-demo-projects-2')).toBe(400);
  expect((await ok('projects/day?date=2026-10-27&timeZone=UTC', undefined, 'sk-demo-projects-2')).total).toBe(0);
  await ok('projects/promote', { tag: 'ip' }, 'sk-demo-projects-2');
  expect(await status('timer/edit', { operationId: op(), sessionId: logged.id, expectedRevision: 1, segments: [{ start: iso(12), end: iso(13) }] }, 'sk-demo-projects-2')).toBe(404);
});

test('days without a recording use the given zone, and ranges add days', async () => {
  await ok('projects/promote', { tag: 'ip' });
  const taskId = op();
  await ok('timer/log', { operationId: op(), deviceId: 'synthetic-mac', project: 'ip', itemId: taskId, segments: [{ start: '2026-10-27T03:30:00.000Z', end: '2026-10-27T04:30:00.000Z' }] });
  expect(await status('projects/day?date=2026-10-27')).toBe(400);
  expect(await status('projects/day?date=2026-10-27&timeZone=Nowhere/Zone')).toBe(400);
  // 03:30–04:30 UTC is 23:30–00:30 in New York: half on each local day.
  const nyc = await ok('projects/totals?from=2026-10-26&to=2026-10-27&timeZone=America/New_York');
  expect(nyc.days.map((d: any) => [d.date, d.total])).toEqual([['2026-10-26', 1800], ['2026-10-27', 1800]]);
  expect(nyc.projects).toEqual([{ project: 'ip', seconds: 3600, manual: 0, timer: 3600, rule: 0 }]);
  expect(nyc.tasks).toEqual([{ taskId, project: 'ip', seconds: 3600 }]);
  expect(await status('projects/totals?from=2026-01-01&to=2026-10-27&timeZone=UTC')).toBe(400);
  expect(await status('projects/totals?from=2026-10-27&to=2026-10-27')).toBe(400);
});

test('logged work never overlaps other sessions and replays by operation id', async () => {
  await ok('projects/promote', { tag: 'ip' }); await ok('projects/promote', { tag: 'old' });
  const operationId = op(), body = { operationId, deviceId: 'synthetic-mac', project: 'ip', segments: [{ start: iso(14), end: iso(15) }, { start: iso(9), end: iso(10) }] };
  const first = await ok('timer/log', body);
  expect(first.affectedSessions[0]).toEqual(expect.objectContaining({ project: 'ip', itemId: null, title: '', status: 'stopped', startedAt: iso(9), endedAt: iso(15), stopReason: 'manual' }));
  const again = await ok('timer/log', body);
  expect(again.affectedSessions[0].id).toBe(first.affectedSessions[0].id);
  expect(again.sessions).toHaveLength(1);
  expect(await status('timer/log', { ...body, operationId: op(), project: 'old', segments: [{ start: iso(9.5), end: iso(11) }] })).toBe(409);
  expect(await status('timer/log', { ...body, operationId: op(), segments: [{ start: '2026-10-29T00:00:00.000Z', end: '2026-10-29T01:00:00.000Z' }] })).toBe(400);
  await ok('projects/update', { tag: 'old', archived: true, date: '2026-10-28' });
  expect(await status('timer/log', { ...body, operationId: op(), project: 'old', segments: [{ start: iso(16), end: iso(17) }] })).toBe(409);
  expect(await status('timer/log', { ...body, operationId: op(), project: 'nowhere', segments: [{ start: iso(16), end: iso(17) }] })).toBe(404);
});

test('periods are bounded, and attribution reads need screen-time scope', async () => {
  await ok('projects/promote', { tag: 'fys' });
  expect(await status('projects/periods/create', { start: at(2), end: at(1), project: 'fys' })).toBe(400);
  expect(await status('projects/periods/create', { start: at(0), end: at(49), project: 'fys' })).toBe(400);
  expect(await status('projects/periods/create', { start: at(40), end: at(41), project: 'fys' })).toBe(400);
  expect(await status('projects/periods/create', { start: at(1), end: at(2), project: 'gone' })).toBe(404);
  const id = op();
  await ok('projects/periods/create', { id, start: at(1), end: at(2), project: null });
  await ok('projects/periods/create', { id, start: at(1), end: at(2), project: null });
  expect((await ok(`projects/periods?from=${at(0)}&to=${at(24)}`)).periods.map((p: any) => p.id)).toEqual([id]);
  expect((await ok(`projects/periods?from=${at(2)}&to=${at(24)}`)).periods).toEqual([]);
  expect(await status(`projects/periods?from=${at(2)}&to=${at(1)}`)).toBe(400);
  expect((await ok(`projects/periods?from=${at(0)}&to=${at(24)}`, undefined, 'sk-demo-projects-2')).periods).toEqual([]);
  expect(await status('projects/periods/create', { id, start: at(1), end: at(3), project: null })).toBe(409);

  store.mint(1, 'sk-demo-projects-tasks', undefined, ['tasks:read']);
  store.mint(1, 'sk-demo-projects-both', undefined, ['tasks:read', 'screentime:read']);
  expect(await status('projects', undefined, 'sk-demo-projects-tasks')).toBe(200);
  expect(await status('projects/day?date=2026-10-27&timeZone=UTC', undefined, 'sk-demo-projects-tasks')).toBe(403);
  expect(await status('projects/totals?from=2026-10-27&to=2026-10-27&timeZone=UTC', undefined, 'sk-demo-projects-tasks')).toBe(403);
  expect(await status('projects/day?date=2026-10-27&timeZone=UTC', undefined, 'sk-demo-projects-both')).toBe(200);
  expect(await status('projects/promote', { tag: 'ip' }, 'sk-demo-projects-both')).toBe(403);
});

test('recorder signals reach attribution: page paths, repos and idle stretches', async () => {
  for (const tag of ['calc', 'ip']) await ok('projects/promote', { tag });
  await ok('projects/rules/create', { kind: 'site', pattern: 'webwork.jhu.edu/calc3', project: 'calc', from: '2026-09-01' });
  await ok('projects/rules/create', { kind: 'repo', pattern: 'github.com/jhu-ip/', project: 'ip', from: '2026-09-01' });
  await ok('projects/rules/create', { kind: 'title', pattern: 'problem set', project: 'calc', from: '2026-09-01', countsWhileIdle: true });
  await ok('projects/rules/create', { kind: 'app', pattern: 'Mail', project: 'ip', from: '2026-09-01' });
  new ScreenTimeDatabase(store).upload(1, { deviceId: 'synthetic-mac', deviceName: 'Synthetic Mac', trackerVersion: 'test', date: '2026-10-27', timeZone: 'UTC', dayStart, dayEnd: dayStart + 86400,
    spans: [{ start: at(9), end: at(10), bundleId: 'com.apple.Safari', appName: 'Safari', domain: 'webwork.jhu.edu', page: 'https://webwork.jhu.edu/calc3/hw?key=1' },
      { start: at(10), end: at(11), bundleId: 'com.apple.Safari', appName: 'Safari', domain: 'webwork.jhu.edu', page: 'webwork.jhu.edu/calc2/hw' },
      { start: at(11), end: at(12), bundleId: 'com.vscodium', appName: 'VSCodium', repo: 'git@github.com:jhu-ip/hw3.git' }],
    idle: [{ start: at(12), end: at(13), bundleId: 'com.apple.Preview', appName: 'Preview', title: 'Problem Set 7.pdf' },
      { start: at(13), end: at(14), bundleId: 'com.apple.mail', appName: 'Mail', title: 'Inbox' }] });
  const day = await ok('projects/day?date=2026-10-27');
  expect(Object.fromEntries(day.projects.map((p: any) => [p.project, p.seconds]))).toEqual({ calc: 7200, ip: 3600 });
  // calc2 matches no rule, and idle Mail has no idle-friendly rule.
  expect(day.unassigned).toEqual([{ category: 'browsing', seconds: 3600 }]);
  expect(day.leftOut.idle).toBe(3600);
  expect(day.spans.map((s: any) => s.idle ?? false)).toEqual([false, false, false, true, true]);
  // The screen-time summary still counts activity only.
  const screen = await (await app(new Request('http://127.0.0.1/api/v1/screen-time/day?date=2026-10-27', { headers: { Authorization: 'Bearer sk-demo-projects-1' } }))).json() as any;
  expect(screen.summary.total).toBe(3 * 3600);
});

test('a 25 hour local day and edge cases across accounts', async () => {
  await ok('projects/promote', { tag: 'ip' });
  const taskId = op();
  // 2026-11-01 in New York ends daylight time: the local day has 25 hours.
  now = new Date('2026-11-03T12:00:00.000Z');
  await ok('timer/log', { operationId: op(), deviceId: 'synthetic-mac', project: 'ip', itemId: taskId, segments: [{ start: '2026-11-01T04:00:00.000Z', end: '2026-11-02T05:00:00.000Z' }] });
  const nyc = await ok('projects/totals?from=2026-11-01&to=2026-11-01&timeZone=America/New_York');
  expect(nyc.total).toBe(25 * 3600);
  expect((await ok('projects/day?date=2026-11-01&timeZone=America/New_York')).dayEnd - (await ok('projects/day?date=2026-11-01&timeZone=America/New_York')).dayStart).toBe(25 * 3600);

  // Operation ids are per request: the same id with another body is refused.
  const operationId = op();
  await ok('timer/log', { operationId, deviceId: 'synthetic-mac', project: 'ip', itemId: taskId, segments: [{ start: '2026-11-02T10:00:00.000Z', end: '2026-11-02T11:00:00.000Z' }] });
  expect(await status('timer/log', { operationId, deviceId: 'synthetic-mac', project: 'ip', itemId: taskId, segments: [{ start: '2026-11-02T12:00:00.000Z', end: '2026-11-02T13:00:00.000Z' }] })).toBe(409);

  const rule = (await ok('projects/rules/create', { kind: 'app', pattern: 'Safari', project: 'ip', from: '2026-09-01' })).rules[0];
  await ok('projects/promote', { tag: 'old' });
  await ok('projects/update', { tag: 'old', archived: true, date: '2026-11-02' });
  expect(await status('projects/rules/update', { id: rule.id, project: 'old' })).toBe(409);
  expect(await status('projects/rules/copy', { from: 'ip', to: 'old', start: '2026-11-03' })).toBe(409);
  expect((await ok('projects/update', { tag: 'old', archived: false })).projects.find((p: any) => p.tag === 'old').archivedOn).toBeNull();

  // Another account can see or change none of it.
  await ok('projects/promote', { tag: 'ip' }, 'sk-demo-projects-2');
  expect(await status('projects/rules/delete', { id: rule.id }, 'sk-demo-projects-2')).toBe(404);
  expect(await status('projects/rules/update', { id: rule.id, pattern: 'x' }, 'sk-demo-projects-2')).toBe(404);
  const period = (await ok('projects/periods/create', { start: at(1), end: at(2), project: 'ip' })).period;
  expect(await status('projects/periods/delete', { id: period.id }, 'sk-demo-projects-2')).toBe(404);
  expect((await ok('projects/totals?from=2026-11-01&to=2026-11-02&timeZone=America/New_York', undefined, 'sk-demo-projects-2')).total).toBe(0);

  // Demoting keeps the period, which then counts nowhere and clears nothing.
  await ok('projects/demote', { tag: 'ip' });
  const day = await ok('projects/day?date=2026-10-27&timeZone=UTC');
  expect(day.periods.map((p: any) => p.id)).toEqual([period.id]);
  expect(day.projects).toEqual([]);
});

test('a heavy recorded day attributes within a second', async () => {
  await ok('projects/promote', { tag: 'ip' });
  for (let i = 0; i < 40; i++) await ok('projects/rules/create', { kind: 'title', pattern: '[' + i + ']', project: 'ip', from: '2026-09-01' });
  new ScreenTimeDatabase(store).upload(1, { deviceId: 'synthetic-mac', deviceName: 'Synthetic Mac', trackerVersion: 'test', date: '2026-10-27', timeZone: 'UTC', dayStart, dayEnd: dayStart + 86400,
    spans: Array.from({ length: 20000 }, (_, i) => ({ start: dayStart + i * 4, end: dayStart + i * 4 + 4, bundleId: 'com.apple.Safari', appName: 'Safari', title: 'window [' + (i % 80) + ']' })) });
  const started = performance.now();
  const day = await ok('projects/day?date=2026-10-27');
  expect(performance.now() - started).toBeLessThan(1500);
  expect(day.projects[0].seconds).toBe(40000);
  expect(day.total).toBe(80000);
});

test('repeated hand assignments suggest a rule; dismissing or creating it stops the suggestion', async () => {
  await ok('projects/promote', { tag: 'calc' });
  await ok('projects/promote', { tag: 'fys' });
  const spans: Record<string, unknown>[] = [];
  for (let i = 0; i < 4; i++) {
    spans.push({ start: at(8 + i * 2), end: at(8.5 + i * 2), bundleId: 'com.updf', appName: 'UPDF', title: `Problem Set ${i + 4}.pdf`, path: `/Users/synthetic/Downloads/Problem Set ${i + 4}.pdf` });
    spans.push({ start: at(9 + i * 2), end: at(9.5 + i * 2), bundleId: 'md.obsidian', appName: 'Obsidian', title: 'Week notes', path: '/Users/synthetic/Vault/FYS/Week ' + i + '.md' });
  }
  record(spans);
  for (let i = 0; i < 3; i++) {
    await ok('projects/periods/create', { start: at(8 + i * 2), end: at(8.5 + i * 2), project: 'calc' });
    await ok('projects/periods/create', { start: at(9 + i * 2), end: at(9.5 + i * 2), project: 'fys' });
  }
  // Two assignments are not enough for a third matcher.
  await ok('projects/periods/create', { start: at(16), end: at(16.5), project: 'fys' });
  let result = (await ok('projects/suggestions?today=2026-10-28')).suggestions;
  expect(result).toEqual([
    { kind: 'path', pattern: '/Users/synthetic/Vault/FYS/', project: 'fys', periods: 3, seconds: 3 * 1800, from: '2026-10-27' },
    { kind: 'title', pattern: 'Problem Set', project: 'calc', periods: 3, seconds: 3 * 1800, from: '2026-10-27' },
  ]);
  await ok('projects/suggestions/dismiss', { kind: 'path', pattern: '/Users/synthetic/Vault/FYS/', project: 'FYS' });
  await ok('projects/rules/create', { kind: 'title', pattern: 'problem set', project: 'calc', from: '2026-10-27' });
  expect((await ok('projects/suggestions?today=2026-10-28')).suggestions).toEqual([]);
  expect((await ok('projects/suggestions?today=2026-10-28', undefined, 'sk-demo-projects-2')).suggestions).toEqual([]);
  expect(await status('projects/suggestions')).toBe(400);
  store.mint(1, 'sk-demo-projects-tasks-only', undefined, ['tasks:read']);
  expect(await status('projects/suggestions?today=2026-10-28', undefined, 'sk-demo-projects-tasks-only')).toBe(403);
  // The rule now sends that time to calc, so its periods are no longer the reason it counts.
  result = (await ok('projects/day?date=2026-10-27')).projects.find((p: any) => p.project === 'calc');
  expect(result.seconds).toBe(4 * 1800);
});

test('renaming a project renames its tag on rules, periods and timer sessions', async () => {
  await ok('projects/promote', { tag: 'calc' });
  await ok('projects/promote', { tag: 'fys' });
  await ok('projects/rules/create', { kind: 'app', pattern: 'Safari', project: 'calc', from: '2026-09-01' });
  const period = (await ok('projects/periods/create', { start: at(1), end: at(2), project: 'calc' })).period;
  const session = (await ok('timer/log', { operationId: op(), deviceId: 'synthetic-mac', project: 'calc', segments: [{ start: iso(3), end: iso(4) }] })).affectedSessions[0];
  const kept = (await ok('timer/log', { operationId: op(), deviceId: 'synthetic-mac', project: 'fys', segments: [{ start: iso(5), end: iso(6) }] })).affectedSessions[0];
  expect(await status('projects/rename', { tag: 'calc', to: 'fys' })).toBe(409);
  expect(await status('projects/rename', { tag: 'calc', to: 'two words' })).toBe(400);
  const state = await ok('projects/rename', { tag: 'calc', to: 'calc3' });
  expect(state.projects.map((p: any) => p.tag)).toEqual(['calc3', 'fys']);
  expect(state.rules[0].project).toBe('calc3');
  expect(state.taskProjects).toBeUndefined();
  expect((await ok('timer/session?id=' + session.id)).session).toMatchObject({ project: 'calc3', revision: session.revision });
  expect((await ok('timer/session?id=' + kept.id)).session.project).toBe('fys');
  expect((await ok(`projects/periods?from=${at(0)}&to=${at(24)}`)).periods).toEqual([{ ...period, project: 'calc3' }]);
  expect((await ok('projects/day?date=2026-10-27&timeZone=UTC')).projects.map((p: any) => [p.project, p.seconds])).toEqual([['calc3', 7200], ['fys', 3600]]);
  expect(await status('projects/rename', { tag: 'gone', to: 'x' })).toBe(404);
  // Only this account's projects change.
  await ok('projects/promote', { tag: 'calc3' }, 'sk-demo-projects-2');
  const theirs = (await ok('timer/log', { operationId: op(), deviceId: 'synthetic-mac', project: 'calc3', segments: [{ start: iso(3), end: iso(4) }] }, 'sk-demo-projects-2')).affectedSessions[0];
  await ok('projects/rename', { tag: 'calc3', to: 'calculus' }, 'sk-demo-projects-2');
  expect((await ok('timer/session?id=' + theirs.id, undefined, 'sk-demo-projects-2')).session.project).toBe('calculus');
  expect((await ok('timer/session?id=' + session.id)).session.project).toBe('calc3');
});

test('work items follow their project through a rename, and keep it from being removed', async () => {
  await ok('projects/promote', { tag: 'ess', name: 'Essays' });
  const feed = async () => (await (await app(new Request('http://127.0.0.1/api/v1/work-items', { headers: { Authorization: 'Bearer sk-demo-projects-1' } }))).json()) as any;
  const project = (await feed()).projects[0];
  expect(project).toMatchObject({ identifier: 'ess', name: 'Essays' });
  const item = store.workItems.create(1, { project_id: project.id, name: 'Synthetic draft' }).item;
  expect(item.key).toBe('ess-1');
  // The timer names the item and shows its current title.
  const started = (await ok('timer/start', { operationId: op(), deviceId: 'synthetic-mac', project: 'ess', itemId: item.id })).active;
  store.workItems.update(1, { id: item.id, name: 'Synthetic second draft' });
  expect((await ok('timer/session?id=' + started.id)).session).toMatchObject({ project: 'ess', itemId: item.id, title: 'Synthetic second draft' });
  // A rename keeps the project's id, so its items move with it and their keys follow.
  await ok('projects/rename', { tag: 'ess', to: 'essays' });
  const after = await feed();
  expect(after.projects[0].id).toBe(project.id);
  expect(after.items.map((i: any) => i.key)).toEqual(['essays-1']);
  expect(await status('projects/demote', { tag: 'essays' })).toBe(409);
  store.workItems.delete(1, { id: item.id });
  await ok('projects/demote', { tag: 'essays' });
  expect((await ok('projects')).projects).toEqual([]);
});

test('the day report carries project minutes and gives them to the writer', async () => {
  await ok('projects/promote', { tag: 'ip' });
  await ok('projects/rules/create', { kind: 'app', pattern: 'Xcode', project: 'ip', from: '2026-09-01' });
  record([{ start: at(9), end: at(10), bundleId: 'com.apple.dt.Xcode', appName: 'Xcode', title: 'main.c' }]);
  const response = await (await app(new Request('http://127.0.0.1/api/v1/screen-time/report?date=2026-10-27', { headers: { Authorization: 'Bearer sk-demo-projects-1' } }))).json() as any;
  expect(response.projects).toEqual([{ project: 'ip', minutes: 60, tasks: [] }]);
  const empty = await (await app(new Request('http://127.0.0.1/api/v1/screen-time/report?date=2026-10-20', { headers: { Authorization: 'Bearer sk-demo-projects-1' } }))).json() as any;
  expect(empty.projects).toEqual([]);
});
