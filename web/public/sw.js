/*
 * btd's service worker: readable offline, never writable offline.
 *
 * Every GET it handles goes to the network first. A good answer is kept; when the network
 * fails, the last kept answer is used, so the page and the last work items, projects and
 * screen time still show. Writes, sign-in, the change stream and the update check are
 * never cached or answered from cache. Signing out deletes the kept API answers.
 */
const SHELL = 'btd-shell-v1';
const API = 'btd-api-v1';
const NEVER = ['/api/v1/events', '/api/auth/', '/build-info.json', '/api/google/', '/api/openapi.json'];

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) if (name !== SHELL && name !== API) await caches.delete(name);
    await self.clients.claim();
  })());
});
self.addEventListener('message', (event) => {
  if (event.data === 'signed-out') event.waitUntil(caches.delete(API));
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (NEVER.some((path) => url.pathname.startsWith(path))) return;
  const api = url.pathname.startsWith('/api/');
  // Every page address is the one app shell.
  const key = request.mode === 'navigate' ? new Request(self.location.origin + '/') : request;
  event.respondWith((async () => {
    const cache = await caches.open(api ? API : SHELL);
    try {
      const response = await fetch(request);
      if (response.ok) await cache.put(key, response.clone());
      return response;
    } catch (error) {
      const kept = await cache.match(key);
      if (kept) return kept;
      throw error;
    }
  })());
});
