import { expect, test } from 'bun:test';
import { application } from './app';
import { TaskDatabase } from './store';

async function fixture() {
  const db = new TaskDatabase();
  const owner = await db.addAccount('synthetic-pipeline-owner', 'synthetic-password');
  db.mint(owner, 'sk-demo-pipeline');
  const app = application(db);
  const post = (path: string, input: unknown, length = true) => {
    const body = JSON.stringify(input);
    return app(new Request('http://localhost/api/v1/' + path, { method: 'POST', body,
      headers: { authorization: 'Bearer sk-demo-pipeline', 'content-type': 'application/json',
        ...(length ? { 'content-length': String(Buffer.byteLength(body)) } : {}) } }));
  };
  return { db, owner, post };
}

test('supported large history batches and whole screen days pass the HTTP byte budget', async () => {
  const { db, owner, post } = await fixture();
  try {
    const result = db.create(owner, { operationId: crypto.randomUUID(), title: 'Large synthetic snapshot', notes: 'x'.repeat(900_000) });
    if (!result.ok) throw new Error('Fixture create failed');
    const history = Array.from({ length: 3 }, () => ({ id: crypto.randomUUID(), taskId: result.task.portableId,
      at: '2026-10-27T01:00:00.000Z', reason: 'Synthetic large snapshot', snapshot: result.task, losses: [] }));
    expect((await post('btd/history', { events: [], history })).status).toBe(200);
    const start = Date.parse('2026-10-27T00:00:00Z') / 1000;
    const day = { deviceId: 'synthetic-large-day', deviceName: 'Synthetic Mac', trackerVersion: 'test', date: '2026-10-27',
      timeZone: 'UTC', dayStart: start, dayEnd: start + 86400,
      spans: Array.from({ length: 4000 }, (_, i) => ({ start: start + i * 10, end: start + i * 10 + 5,
        bundleId: 'synthetic.editor', appName: 'Editor', title: 'x'.repeat(500) })) };
    expect((await post('screen-time/days', day)).status).toBe(200);
    expect(db.db.query('SELECT count(*) AS n FROM screenDays').get()).toEqual({ n: 1 });
  } finally { db.close(); }
});

test('ordinary JSON routes enforce actual body size even without Content-Length', async () => {
  const { db, post } = await fixture();
  try {
    const input = { operationId: crypto.randomUUID(), title: 'Synthetic oversized create', notes: 'x'.repeat(2_000_001) };
    expect((await post('btd/task/create', input)).status).toBe(413);
    expect((await post('btd/task/create', input, false)).status).toBe(413);
    expect((await post('btd/history', {}, true)).status).toBe(400);
    for (const path of ['btd/history', 'screen-time/days']) {
      const response = await application(db)(new Request('http://localhost/api/v1/' + path, { method: 'POST', body: '{}',
        headers: { authorization: 'Bearer sk-demo-pipeline', 'content-length': String(26 * 1024 * 1024 + 1) } }));
      expect(response.status).toBe(413);
    }
  } finally { db.close(); }
});
