/*
 * btd's service worker: the UI opens from the device at once, and updates arrive whole.
 *
 * The UI (the page and the files it loads) is answered from a cache kept per build, without
 * waiting on the network, so the Mac app and an installed iPhone app open instantly and work
 * offline. The page checks the server's build every minute, on focus and when the device comes
 * back online (src/updates.ts). When the server runs a newer build, the page asks this worker to
 * fetch that build: its page and every file it lists in /precache.json. Only when all of them
 * arrived does the new build become the one served, and the page reloads into it. A failed
 * download leaves the working build in place.
 *
 * Data (/api/) still goes to the network first; when the network fails, the last kept answer is
 * used, so the last work items, projects and screen time stay readable. Writes, sign-in, the
 * change stream and the update check are never cached or answered from cache. Signing out
 * deletes the kept API answers.
 */
const API = 'btd-api-v1';
const UI = 'btd-ui-';
const POINTER = 'btd-ui-current';
const NEVER = ['/api/v1/events', '/api/auth/', '/api/public/', '/book/', '/privacy', '/api/version', '/build-info.json', '/precache.json', '/sw.js', '/api/google/', '/api/openapi.json'];

/** The build this worker serves, or null before the first download. */
async function current() {
  const answer = await (await caches.open(POINTER)).match('/current');
  return answer ? answer.text() : null;
}

/**
 * Fetches a build whole, then serves it. Resolves to its id. Concurrent calls share one download.
 */
let installing = null;
function install() {
  installing ??= (async () => {
    const manifest = await (await fetch('/precache.json', { cache: 'no-store' })).json();
    if (!manifest || typeof manifest.buildId !== 'string' || !Array.isArray(manifest.files)) throw new Error('Bad precache list');
    if (manifest.buildId === await current()) return manifest.buildId;
    const name = UI + manifest.buildId;
    const cache = await caches.open(name);
    const take = async (path, key = path) => {
      const response = await fetch(path, { cache: 'no-store' });
      if (!response.ok) throw new Error(`Could not fetch ${path}`);
      await cache.put(key, response);
    };
    await take('/');
    for (let i = 0; i < manifest.files.length; i += 6) await Promise.all(manifest.files.slice(i, i + 6).map((f) => take(f)));
    await (await caches.open(POINTER)).put('/current', new Response(manifest.buildId));
    for (const key of await caches.keys()) if (key.startsWith(UI) && key !== name && key !== POINTER) await caches.delete(key);
    return manifest.buildId;
  })().finally(() => { installing = null; });
  return installing;
}

self.addEventListener('install', (event) => {
  self.skipWaiting();
  // Best effort: the first build is kept now, so the next launch opens from the device.
  event.waitUntil(install().catch(() => {}));
});
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) if (name !== API && !name.startsWith(UI)) await caches.delete(name);
    await self.clients.claim();
  })());
});
self.addEventListener('message', (event) => {
  if (event.data === 'signed-out') event.waitUntil(caches.delete(API));
  // { type: 'update' } with a port: fetch the server's build whole, then say which build is served.
  if (event.data && event.data.type === 'update' && event.ports[0]) {
    const port = event.ports[0];
    event.waitUntil(install().then((build) => port.postMessage({ ok: true, build }), (error) => port.postMessage({ ok: false, error: String(error) })));
  }
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (NEVER.some((path) => url.pathname.startsWith(path))) return;
  // Only what changed since a cursor: right once, never worth keeping or answering from cache.
  if (url.searchParams.has('since')) return;
  if (url.pathname.startsWith('/api/')) { event.respondWith(data(request)); return; }
  // Every page address is the one app shell.
  const key = request.mode === 'navigate' ? '/' : url.pathname;
  event.respondWith(ui(request, key));
});

/** The UI from the served build; a file it lacks comes from the network and is kept with it. */
async function ui(request, key) {
  const build = await current();
  if (build) {
    const cache = await caches.open(UI + build);
    const kept = await cache.match(key);
    if (kept) return kept;
    const response = await fetch(request);
    if (response.ok && key !== '/') await cache.put(key, response.clone());
    return response;
  }
  // Nothing kept yet: the network, and the first build downloads behind it.
  install().catch(() => {});
  return fetch(request);
}

/** Network first; the last good answer when the network fails. */
async function data(request) {
  const cache = await caches.open(API);
  try {
    const response = await fetch(request);
    if (response.ok) await cache.put(request, response.clone());
    return response;
  } catch (error) {
    const kept = await cache.match(request);
    if (kept) return kept;
    throw error;
  }
}
