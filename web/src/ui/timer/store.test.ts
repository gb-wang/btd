import { afterEach, describe, expect, test } from 'bun:test';
import { BtdClient, type TimerSession, type TimerState } from '../../api';
import { TimerStore, toggleTimer, worked } from './store';

const session = (fields: Partial<TimerSession> = {}): TimerSession => ({
  id: 's1', project: 'SYN', itemId: null, title: '', deviceId: 'other', startedAt: '2026-11-10T09:00:00.000Z', endedAt: null, status: 'running',
  lastHeartbeatAt: '2026-11-10T09:00:00.000Z', stopReason: null, pauseReason: null, revision: 1,
  segments: [{ start: '2026-11-10T09:00:00.000Z', end: '2026-11-10T09:30:00.000Z' }, { start: '2026-11-10T10:00:00.000Z', end: null }], ...fields,
});
const state = (active: TimerSession | null): TimerState => ({ serverNow: new Date().toISOString(), heartbeatSeconds: 0.05 as number, leaseSeconds: 35, active, sessions: [] });
let stores: TimerStore[] = [];
afterEach(() => { for (const s of stores) s.stopAll(); stores = []; });
function setup(answer: (path: string, body: any) => TimerState) {
  const calls: { path: string; body: any }[] = [];
  const client = new BtdClient('http://localhost:3000', 'sk-demo-token', (async (url: string, init?: RequestInit) => {
    const path = new URL(String(url)).pathname, body = init?.body ? JSON.parse(String(init.body)) : null;
    calls.push({ path, body });
    return Response.json(answer(path, body));
  }) as typeof fetch);
  const store = new TimerStore(() => client);
  stores.push(store);
  return { store, calls };
}

describe('the web project timer', () => {
  test('worked time counts closed segments and the open one up to now', () => {
    expect(worked(session(), Date.parse('2026-11-10T10:15:00.000Z'))).toBe(45 * 60);
  });

  test('start sends this device, the project, the item and the browser\'s time zone', async () => {
    const { store, calls } = setup(() => state(null));
    await store.start('SYN', '7b0c3f8e-4c1d-4b6a-9f2e-1a2b3c4d5e6f', '');
    expect(calls[0]!.path).toBe('/api/v1/btd/timer/start');
    expect(calls[0]!.body).toMatchObject({ deviceId: store.device, project: 'SYN', itemId: '7b0c3f8e-4c1d-4b6a-9f2e-1a2b3c4d5e6f', timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone });
    expect(calls[0]!.body.operationId).toMatch(/^[0-9a-f-]{36}$/);
  });

  test('heartbeats only while this tab owns a running session', async () => {
    let active = session();
    const { store, calls } = setup(() => state(active));
    await store.refresh();
    await Bun.sleep(150);
    expect(calls.filter((c) => c.path.endsWith('/heartbeat'))).toHaveLength(0);
    active = session({ deviceId: store.device });
    await store.refresh();
    await Bun.sleep(150);
    expect(calls.filter((c) => c.path.endsWith('/heartbeat')).length).toBeGreaterThan(0);
    active = session({ deviceId: store.device, status: 'paused' });
    await store.refresh();
    const before = calls.filter((c) => c.path.endsWith('/heartbeat')).length;
    await Bun.sleep(150);
    expect(calls.filter((c) => c.path.endsWith('/heartbeat')).length).toBe(before);
  });

  test('lock pauses this tab\'s running session as away; unlock resumes it, but not someone else\'s', async () => {
    let active = session();
    const { store, calls } = setup((path) => {
      if (path.endsWith('/pause')) active = { ...active, status: 'paused', pauseReason: 'away' };
      if (path.endsWith('/resume')) active = { ...active, status: 'running', pauseReason: null };
      return state(active);
    });
    await store.refresh();
    expect(await store.away()).toBe(false);
    active = session({ deviceId: store.device });
    await store.refresh();
    expect(await store.away()).toBe(true);
    expect(calls.find((c) => c.path.endsWith('/pause'))!.body).toMatchObject({ sessionId: 's1', deviceId: store.device, reason: 'away' });
    expect(await store.back()).toBe(true);
    expect(calls.filter((c) => c.path.endsWith('/resume'))).toHaveLength(1);
    expect(await store.back()).toBe(false);
    await store.away();
    store.awayResumeLimit = -1;
    expect(await store.back()).toBe(false);
    expect(calls.filter((c) => c.path.endsWith('/resume'))).toHaveLength(1);
    // Wake from sleep: the lapsed lease paused it, and the shell says when the Mac went away.
    store.awayResumeLimit = 30 * 60_000;
    active = { ...active, status: 'paused', pauseReason: 'away' };
    expect(await store.back(Date.now() - 60_000)).toBe(true);
    expect(calls.filter((c) => c.path.endsWith('/resume'))).toHaveLength(2);
  });

  test('stopping a session about a work item asks whether it is done; a refusal is shown', async () => {
    let refuse = false;
    const { store } = setup((path) => {
      if (refuse) throw new Error('unreachable');
      return path.endsWith('/stop') ? state(null) : state(session({ itemId: 'item-1', deviceId: 'web' }));
    });
    await store.refresh();
    await store.stop();
    expect(store.snapshot().askDone?.itemId).toBe('item-1');
    store.dismissDone();
    expect(store.snapshot().askDone).toBeNull();
    refuse = true;
    await store.refresh();
    expect(store.snapshot().error).not.toBeNull();
  });

  test('one key starts on the last project, pauses a running timer and resumes a paused one', async () => {
    let active: TimerSession | null = null;
    const { store, calls } = setup((path) => {
      if (path.endsWith('/start')) active = session({ deviceId: store.device, project: 'TWO' });
      if (path.endsWith('/pause')) active = { ...active!, status: 'paused' };
      if (path.endsWith('/resume')) active = { ...active!, status: 'running' };
      return state(active);
    });
    const feed = { projects: [{ id: 'p1', identifier: 'ONE' }, { id: 'p2', identifier: 'TWO' }, { id: 'p3', identifier: 'OLD', archived_on: '2026-01-01' }] };
    await toggleTimer(store, feed, 'p2');
    expect(calls.at(-1)).toMatchObject({ path: '/api/v1/btd/timer/start', body: { project: 'TWO', itemId: null } });
    await toggleTimer(store, feed);
    expect(calls.at(-1)!.path).toBe('/api/v1/btd/timer/pause');
    await toggleTimer(store, feed);
    expect(calls.at(-1)!.path).toBe('/api/v1/btd/timer/resume');
    expect(await toggleTimer(new TimerStore(() => { throw new Error('unused'); }), { projects: [] }, null)).toBe(false);
  });
});
