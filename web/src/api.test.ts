import { describe, expect, test } from 'bun:test';
import { BtdApiError, BtdClient, BtdConflictError } from './api';

const json = (value: unknown, status = 200) => Response.json(value, { status });
function client(handler: (path: string, init?: RequestInit) => Response | Promise<Response>) {
  return new BtdClient('http://localhost:3000', 'sk-demo-token', (async (url, init) => handler(new URL(String(url)).pathname, init)) as typeof fetch);
}

describe('HTTP adapter against bkemo route shapes', () => {
  test('uses a raw device array and summary.total', async () => {
    const api = client((path) => path.endsWith('/devices')
      ? json([{ id: 1, name: 'Synthetic Mac', connected: true, lastUploadAt: null }])
      : json({ summary: { total: 14400 }, spans: [] }));
    expect((await api.screenTimeDevices())[0].name).toBe('Synthetic Mac');
    expect((await api.screenTimeDay('2026-10-27'))?.totalSeconds).toBe(14400);
  });

  test('distinguishes an absent day from a zero duration day', async () => {
    expect(await client(() => json({ summary: null, spans: [] })).screenTimeDay('2026-10-27')).toBeNull();
    expect((await client(() => json({ summary: { total: 0 }, spans: [] })).screenTimeDay('2026-10-27'))?.totalSeconds).toBe(0);
  });

  test('rejects malformed responses instead of reporting a quiet Mac', async () => {
    await expect(client(() => json({ devices: [] })).screenTimeDevices()).rejects.toBeInstanceOf(BtdApiError);
    await expect(client(() => json({ summary: {}, spans: [] })).screenTimeDay('2026-10-27')).rejects.toBeInstanceOf(BtdApiError);
  });

  test('unavailable devices are not an empty recording fleet', async () => {
    await expect(client(() => json({ error: 'Unavailable' }, 404)).screenTimeDevices()).rejects.toBeInstanceOf(BtdApiError);
  });

  test('health keeps unavailable settings unknown and never invents token lifetime', async () => {
    const api = client((path) => {
      if (path.endsWith('/tasks')) return json({ protocol: 1, cursor: 1, tasks: [], hasMore: false, nextAfterId: 0 });
      if (path.endsWith('/profile')) return json({ user: { name: 'Synthetic owner' } });
      if (path.endsWith('/devices')) return json([]);
      if (path.endsWith('/day')) return json({ summary: null, spans: [] });
      return json({ error: 'Not found' }, 404);
    });
    const report = await api.health(new Date('2026-10-27T12:00:00Z'));
    expect(report.parts.find((p) => p.id === 'settings')?.status).toBe('unknown');
    expect(report.parts.find((p) => p.id === 'auth')?.value).toBeNull();
    expect(report.parts.find((p) => p.id === 'screentime')?.status).toBe('unknown');
  });

  test('disconnected or malformed uploads cannot report recent recording', async () => {
    const api = client((path) => {
      if (path.endsWith('/tasks')) return json({ protocol: 1, cursor: 1, tasks: [], hasMore: false, nextAfterId: 0 });
      if (path.endsWith('/profile')) return json({ user: {} });
      if (path.endsWith('/devices')) return json([{ id: 1, name: 'Synthetic Mac', connected: false, lastUploadAt: '2026-10-27T11:00:00Z' }]);
      if (path.endsWith('/day')) return json({ summary: { total: 60 }, spans: [] });
      return json({});
    });
    expect((await api.health(new Date('2026-10-27T12:00:00Z'))).parts.find((p) => p.id === 'screentime')?.status).toBe('warn');
  });

  test('pagination refuses a stuck cursor rather than looping forever', async () => {
    const api = client(() => json({ protocol: 1, cursor: 1, tasks: [], hasMore: true, nextAfterId: 0 }));
    await expect(api.bootstrapTasks()).rejects.toThrow('did not advance');
  });

  test('pagination keeps the first cursor', async () => {
    let calls = 0;
    const api = client(() => json({ protocol: 1, cursor: ++calls, tasks: [], hasMore: calls < 2, nextAfterId: calls }));
    expect((await api.bootstrapTasks()).cursor).toBe(1);
    expect(calls).toBe(2);
  });

  test('requests carry authentication, platform, JSON and expected revision', async () => {
    let body: any;
    const api = client((_path, init) => {
      const headers = new Headers(init?.headers);
      expect(headers.get('Authorization')).toBe('Bearer sk-demo-token');
      expect(headers.get('X-Btd-Platform')).toBe('web');
      expect(headers.get('Content-Type')).toBe('application/json');
      body = JSON.parse(String(init?.body));
      return json({ protocol: 1, ok: false, conflict: { portableId: 'synthetic' } });
    });
    await expect(api.deleteTask('synthetic', 7)).rejects.toBeInstanceOf(BtdConflictError);
    expect(body.expectedRevision).toBe(7);
    expect(body.operationId).toBeString();
  });

  test('rejects incompatible task responses', async () => {
    await expect(client(() => json({ protocol: 99, tasks: [] })).bootstrapTasks()).rejects.toThrow('protocol 99');
  });
});
