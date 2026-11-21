// The service worker (public/sw.js) in a stand-in worker scope: the UI opens from the cache, and a
// new build is fetched whole before it is served.
import { beforeEach, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8');
type Handler = (event: any) => void;
let server: Record<string, string>;
let offline: boolean;
let handlers: Record<string, Handler>;
let stores: Map<string, Map<string, Response>>;
const ORIGIN = 'https://btd.test';

function boot() {
  handlers = {};
  stores = new Map();
  const key = (r: { url: string } | string) => new URL(typeof r === 'string' ? r : r.url, ORIGIN).pathname;
  const caches = {
    open: async (name: string) => {
      if (!stores.has(name)) stores.set(name, new Map());
      const store = stores.get(name)!;
      return { match: async (r: { url: string } | string) => store.get(key(r))?.clone(), put: async (r: { url: string } | string, res: Response) => { store.set(key(r), res); } };
    },
    keys: async () => [...stores.keys()],
    delete: async (name: string) => stores.delete(name),
  };
  const fetch = async (r: { url: string } | string) => {
    const path = key(r);
    if (offline) throw new TypeError('offline');
    return path in server ? new Response(server[path]) : new Response('missing', { status: 404 });
  };
  const self = { location: { origin: ORIGIN }, addEventListener: (type: string, h: Handler) => { handlers[type] = h; }, skipWaiting() {}, clients: { claim: async () => {} } };
  new Function('self', 'caches', 'fetch', source)(self, caches, fetch);
}
const build = (id: string, page: string, files: Record<string, string>) => {
  server = { '/': page, '/precache.json': JSON.stringify({ buildId: id, files: Object.keys(files) }), ...files };
};
async function wait(event: string, extra: object = {}) {
  let pending: Promise<unknown> = Promise.resolve();
  handlers[event]!({ waitUntil: (p: Promise<unknown>) => { pending = p; }, ...extra });
  await pending;
}
async function get(path: string, navigate = false): Promise<string> {
  let answer: Promise<Response> | null = null;
  handlers.fetch!({ request: { url: ORIGIN + path, method: 'GET', mode: navigate ? 'navigate' : 'cors' }, respondWith: (p: Promise<Response>) => { answer = p; } });
  if (!answer) throw new Error('not handled');
  return (await answer as Response).text();
}
async function update() {
  const { port1, port2 } = new MessageChannel();
  const reply = new Promise<any>((done) => { port1.onmessage = (e) => { done(e.data); port1.close(); }; });
  await wait('message', { data: { type: 'update' }, ports: [port2] });
  return reply;
}

beforeEach(() => { offline = false; build('b1', 'page one', { '/chunk-aaaaaaaa.js': 'js one' }); boot(); });

describe('the UI from the device', () => {
  test('the first build is kept on install and served from the cache, even offline', async () => {
    await wait('install');
    offline = true;
    expect(await get('/settings', true)).toBe('page one');
    expect(await get('/chunk-aaaaaaaa.js')).toBe('js one');
  });
  test('a new build is fetched whole before it is served, and the old one goes', async () => {
    await wait('install');
    build('b2', 'page two', { '/chunk-bbbbbbbb.js': 'js two' });
    expect(await get('/', true)).toBe('page one');
    expect(await update()).toEqual({ ok: true, build: 'b2' });
    offline = true;
    expect(await get('/', true)).toBe('page two');
    expect(await get('/chunk-bbbbbbbb.js')).toBe('js two');
    expect([...stores.keys()].filter((k) => k.startsWith('btd-ui-b'))).toEqual(['btd-ui-b2']);
  });
  test("pages the server serves on its own, such as a booking link's, are left to the network", async () => {
    await wait('install');
    for (const path of ['/book/synthetic-intro', '/privacy', '/api/public/book/synthetic-intro']) await expect(get(path, true)).rejects.toThrow('not handled');
  });
  test('a download that fails keeps the working build', async () => {
    await wait('install');
    build('b2', 'page two', { '/chunk-bbbbbbbb.js': 'js two' });
    delete server['/chunk-bbbbbbbb.js'];
    expect((await update()).ok).toBe(false);
    expect(await get('/', true)).toBe('page one');
  });
  test('the update check and the data stay on the network', async () => {
    await wait('install');
    let handled = false;
    handlers.fetch!({ request: { url: ORIGIN + '/api/version', method: 'GET', mode: 'cors' }, respondWith: () => { handled = true; } });
    expect(handled).toBe(false);
    server['/api/v1/work-items'] = 'fresh';
    expect(await get('/api/v1/work-items')).toBe('fresh');
    offline = true;
    expect(await get('/api/v1/work-items')).toBe('fresh');
  });
});
