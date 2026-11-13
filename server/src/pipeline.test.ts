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

test('whole screen days pass the HTTP byte budget', async () => {
  const { db, post } = await fixture();
  try {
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
    const input = { projectId: crypto.randomUUID(), title: 'Synthetic oversized create', notes: 'x'.repeat(2_000_001) };
    expect((await post('plane/item/create', input)).status).toBe(413);
    expect((await post('plane/item/create', input, false)).status).toBe(413);
    const response = await application(db)(new Request('http://localhost/api/v1/screen-time/days', { method: 'POST', body: '{}',
      headers: { authorization: 'Bearer sk-demo-pipeline', 'content-length': String(26 * 1024 * 1024 + 1) } }));
    expect(response.status).toBe(413);
  } finally { db.close(); }
});
