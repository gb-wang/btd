/** The rakazo front against a synthetic rakazo instance. Nothing here reaches a real instance. */
import { describe, expect, test } from 'bun:test';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { RakazoFront, RakazoHost, frontHost, rakazoAddresses, sameSite, skinned, withFrameAncestors } from './front';
import { RakazoStatusSource } from './status';
import pin from './upstream.json';

const INSTANCE = 'https://rakazo.synthetic.test';
const FRONT = 'https://agents.synthetic.test';
const POLICY = "default-src 'self'; script-src 'self'; connect-src 'self'; frame-src 'self' blob:; frame-ancestors 'none'; report-uri /api/csp-report";
const SHELL = `<!doctype html><html><head><meta charset="UTF-8" /><title>Rakazo</title>\n    <script src="/theme.js"></script>\n    <script type="module" crossorigin src="/assets/index.js"></script>\n  </head><body><div id="root"></div></body></html>`;

/** A synthetic rakazo instance: the app shell, an auth route that checks Origin, a redirect and a bot page. */
function syntheticInstance() {
  const seen: Request[] = [];
  const transport = async (request: Request): Promise<Response> => {
    seen.push(request);
    const url = new URL(request.url);
    const page = { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': POLICY, 'x-frame-options': 'SAMEORIGIN', etag: 'W/"1-2"', server: 'cloudflare', 'strict-transport-security': 'max-age=1' };
    if (url.pathname === '/build-id') return new Response('20261201000000\n');
    if (url.pathname === '/api/auth/sign-in/email') {
      if (request.headers.get('origin') !== INSTANCE) return Response.json({ code: 'INVALID_ORIGIN' }, { status: 403 });
      const headers = new Headers({ 'content-type': 'application/json' });
      headers.append('set-cookie', '__Secure-better-auth.session_token=synthetic; Domain=rakazo.synthetic.test; Path=/; HttpOnly; Secure; SameSite=Lax');
      headers.append('set-cookie', 'rk_theme=dark; Path=/');
      return new Response(JSON.stringify({ ok: true, body: await request.text() }), { headers });
    }
    if (url.pathname === '/api/auth/callback') return new Response(null, { status: 302, headers: { location: `${INSTANCE}/bots/1?x=1` } });
    if (url.pathname === '/p/shared-page') return new Response('<!doctype html><html><head></head><body>bot page</body></html>', { headers: page });
    return new Response(SHELL, { headers: page });
  };
  return { transport, seen };
}

function front(transport: (r: Request) => Promise<Response>, fontDirs: string[] = []) {
  return new RakazoFront({ upstream: INSTANCE, publicUrl: FRONT, frameAncestors: ['https://btd.synthetic.test'], fontDirs, transport });
}

describe('the rakazo front', () => {
  test('the app shell gets btd\'s skin, and btd may frame it while the rest of the policy stays', async () => {
    const { transport } = syntheticInstance();
    const response = (await front(transport).fetch(new Request(`${FRONT}/bots/1`, { headers: { accept: 'text/html' } })))!;
    const html = await response.text();
    expect(html.indexOf('/btd-skin/skin.js')).toBeLessThan(html.indexOf('/theme.js'));
    expect(html).toContain('<link rel="stylesheet" href="/btd-skin/theme.css" />\n  </head>');
    expect(response.headers.get('x-frame-options')).toBeNull();
    expect(response.headers.get('content-security-policy')).toBe("default-src 'self'; script-src 'self'; connect-src 'self'; frame-src 'self' blob:; report-uri /api/csp-report; frame-ancestors 'self' https://btd.synthetic.test");
    expect(response.headers.get('etag')).toBeNull();
    expect(response.headers.get('server')).toBeNull();
    expect(response.headers.get('strict-transport-security')).toBeNull();
  });
  test('other HTML from the instance, such as a bot\'s shared page, is never skinned', async () => {
    const { transport } = syntheticInstance();
    const html = await (await front(transport).fetch(new Request(`${FRONT}/p/shared-page`)))!.text();
    expect(html).not.toContain('btd-skin');
  });
  test('sign-in reaches the instance as if from its own origin; cookies come back for the front\'s host', async () => {
    const { transport, seen } = syntheticInstance();
    const response = (await front(transport).fetch(new Request(`${FRONT}/api/auth/sign-in/email`, { method: 'POST', body: '{"email":"owner@synthetic.test"}',
      headers: { origin: FRONT, referer: `${FRONT}/sign-in`, 'content-type': 'application/json', host: 'agents.synthetic.test', 'x-forwarded-for': '10.0.0.9', 'accept-encoding': 'br' } })))!;
    expect(response.status).toBe(200);
    expect((await response.json()).body).toBe('{"email":"owner@synthetic.test"}');
    const sent = seen[0]!;
    expect(sent.url).toBe(`${INSTANCE}/api/auth/sign-in/email`);
    expect(sent.headers.get('referer')).toBe(`${INSTANCE}/sign-in`);
    expect(sent.headers.get('x-forwarded-for')).toBeNull();
    expect(response.headers.getSetCookie()).toEqual(['__Secure-better-auth.session_token=synthetic; Path=/; HttpOnly; Secure; SameSite=Lax', 'rk_theme=dark; Path=/']);
  });
  test('a redirect to the instance stays on the front', async () => {
    const { transport } = syntheticInstance();
    const response = (await front(transport).fetch(new Request(`${FRONT}/api/auth/callback`)))!;
    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe(`${FRONT}/bots/1?x=1`);
  });
  test('an unreachable instance is a 502 that names it', async () => {
    const response = (await front(async () => { throw new Error('connect ECONNREFUSED'); }).fetch(new Request(`${FRONT}/`)))!;
    expect(response.status).toBe(502);
    expect(await response.text()).toContain('rakazo.synthetic.test');
  });
  test('the skin files and the Geist fonts are served; nothing else under the skin path is', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'btd-rakazo-fonts-'));
    try {
      mkdirSync(join(dir, 'geist-sans'), { recursive: true });
      writeFileSync(join(dir, 'geist-sans', 'Geist-Variable.woff2'), 'synthetic font');
      const f = front(syntheticInstance().transport, [join(dir, 'missing'), dir]);
      const css = (await f.fetch(new Request(`${FRONT}/btd-skin/theme.css`)))!;
      expect(css.headers.get('content-type')).toContain('text/css');
      expect(await css.text()).toContain('html[data-theme="dark"]');
      expect((await f.fetch(new Request(`${FRONT}/btd-skin/skin.js`)))!.headers.get('content-type')).toContain('javascript');
      const embed = (await f.fetch(new Request(`${FRONT}/btd-skin/embed.css`)))!;
      expect(embed.headers.get('content-type')).toContain('text/css');
      expect(await embed.text()).toContain('html[data-btd-embed="settings"]');
      const font = (await f.fetch(new Request(`${FRONT}/btd-skin/fonts/Geist-Variable.woff2`)))!;
      expect(await font.text()).toBe('synthetic font');
      expect((await f.fetch(new Request(`${FRONT}/btd-skin/fonts/GeistMono-Variable.woff2`)))!.status).toBe(404);
      // The URL folds `..` away, so this goes to the instance; btd's own files are never served.
      expect(await (await f.fetch(new Request(`${FRONT}/btd-skin/../front.ts`)))!.text()).not.toContain('RakazoFront');
      expect((await f.fetch(new Request(`${FRONT}/btd-skin/upstream.json`)))!.status).toBe(404);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  test('frame-ancestors is added when the instance sends none', () => {
    expect(withFrameAncestors("default-src 'self'", "'self' https://btd.synthetic.test")).toBe("default-src 'self'; frame-ancestors 'self' https://btd.synthetic.test");
    expect(skinned('<head></head>')).toBe('<head>  <link rel="stylesheet" href="/btd-skin/theme.css" />\n  </head>');
  });
});

describe('addresses', () => {
  const dev = { btdPublicUrl: 'http://127.0.0.1:3000', production: false, frontPort: 3001 };
  const prod = { btdPublicUrl: 'https://btd.synthetic.test', production: true, frontPort: 3031 };
  test('only the instance is needed: the front is agents. under btd\'s domain in production and its own port in development', () => {
    expect(rakazoAddresses({ url: null, publicUrl: null }, prod)).toBeNull();
    expect(rakazoAddresses({ url: `${INSTANCE}/app/bots?x=1`, publicUrl: null }, prod)).toEqual({ upstream: INSTANCE, publicUrl: 'https://agents.synthetic.test', frameAncestors: ['https://btd.synthetic.test'] });
    expect(frontHost('btd.gbwang.me')).toBe('agents.gbwang.me');
    expect(frontHost('gbwang.me')).toBe('agents.gbwang.me');
    expect(rakazoAddresses({ url: INSTANCE, publicUrl: null }, dev)).toEqual({ upstream: INSTANCE, publicUrl: 'http://127.0.0.1:3001', frameAncestors: ['http://127.0.0.1:3000', 'http://localhost:5173', 'http://127.0.0.1:5173'] });
    expect(rakazoAddresses({ url: INSTANCE, publicUrl: 'https://agents.synthetic.test/' }, prod)?.publicUrl).toBe('https://agents.synthetic.test');
  });
  test('same site ignores ports and subdomains, never the domain or the scheme', () => {
    expect(sameSite('https://btd.synthetic.test:8443', 'https://btd.synthetic.test')).toBe(true);
    expect(sameSite('https://agents.synthetic.test', 'https://btd.synthetic.test')).toBe(true);
    expect(sameSite('https://a.hax429.me', 'https://btd.gbwang.me')).toBe(false);
    expect(sameSite('http://btd.synthetic.test', 'https://btd.synthetic.test')).toBe(false);
    expect(sameSite('http://127.0.0.1:3001', 'http://127.0.0.1:3000')).toBe(true);
    expect(sameSite('http://localhost:3001', 'http://127.0.0.1:3000')).toBe(false);
  });
  test('the host follows a changed address at once, and says plainly when none is set', async () => {
    let url: string | null = null;
    const { transport } = syntheticInstance();
    const host = new RakazoHost(() => rakazoAddresses({ url, publicUrl: FRONT }, prod), [], transport);
    const empty = (await host.fetch(new Request(`${FRONT}/`)))!;
    expect(empty.status).toBe(503);
    expect(await empty.text()).toContain('Settings › Agents');
    url = INSTANCE;
    const shell = (await host.fetch(new Request(`${FRONT}/`, { headers: { accept: 'text/html' } })))!;
    expect(await shell.text()).toContain('/btd-skin/theme.css');
    expect(host.front()).toBe(host.front());
  });
});

describe('status', () => {
  test('reports the instance\'s build against the release the skin was checked with, and caches it for a minute', async () => {
    const { transport, seen } = syntheticInstance();
    let now = 0;
    const source = new RakazoStatusSource(() => ({ upstream: INSTANCE, publicUrl: FRONT, frameAncestors: [] }), 'https://btd.synthetic.test', transport, () => now);
    expect(await source.status()).toEqual({ configured: true, url: FRONT, instance: 'rakazo.synthetic.test', reachable: true, build: '20261201000000', verified: { version: pin.version, build: pin.build }, newer: true, error: null });
    now = 30_000; await source.status();
    expect(seen.length).toBe(1);
    // After a minute the last answer still comes back at once, and the instance is asked once behind it.
    now = 120_000;
    expect((await Promise.all([source.status(), source.status()]))[0].build).toBe('20261201000000');
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(seen.length).toBe(2);
    expect((await new RakazoStatusSource(() => null).status()).configured).toBe(false);
    const down = await new RakazoStatusSource(() => ({ upstream: INSTANCE, publicUrl: FRONT, frameAncestors: [] }), null, async () => { throw new Error('offline'); }).status();
    expect(down).toMatchObject({ reachable: false, error: 'offline', newer: false });
    const elsewhere = await new RakazoStatusSource(() => ({ upstream: INSTANCE, publicUrl: 'https://agents.other.test', frameAncestors: [] }), 'https://btd.synthetic.test', transport).status();
    expect(elsewhere.error).toContain('not the same site as btd');
  });
});

describe('websockets', () => {
  test('a browser socket is bridged to the instance with its cookie and the instance\'s origin', async () => {
    type Seen = { cookie: string | null; origin: string | null; path: string };
    const instance = Bun.serve<Seen>({ hostname: '127.0.0.1', port: 0,
      fetch(request, server) { return server.upgrade(request, { data: { cookie: request.headers.get('cookie'), origin: request.headers.get('origin'), path: new URL(request.url).pathname } }) ? undefined : new Response('no', { status: 400 }); },
      websocket: { open(ws) { ws.send(JSON.stringify(ws.data)); }, message(ws, message) { ws.send(`echo:${message}`); } } });
    const upstream = `http://127.0.0.1:${instance.port}`;
    const bridge = new RakazoFront({ upstream, publicUrl: 'http://127.0.0.1:1', frameAncestors: [], fontDirs: [] });
    const front = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: (request, server) => bridge.fetch(request, server), websocket: bridge.websocket });
    try {
      const socket = new WebSocket(`ws://127.0.0.1:${front.port}/novnc/screen`, { headers: { cookie: 'session=synthetic' } } as unknown as string[]);
      const received: string[] = [];
      await new Promise<void>((done, fail) => {
        socket.onopen = () => socket.send('hello');
        socket.onmessage = (event) => { received.push(String(event.data)); if (received.length === 2) done(); };
        socket.onerror = () => fail(new Error('socket failed'));
        setTimeout(() => fail(new Error('timed out')), 3000);
      });
      socket.close();
      expect(JSON.parse(received[0]!)).toEqual({ cookie: 'session=synthetic', origin: upstream, path: '/novnc/screen' });
      expect(received[1]).toBe('echo:hello');
    } finally { front.stop(true); instance.stop(true); }
  });
});

describe('the status route', () => {
  test('the Agents tab learns where the rakazo front is, with the agents:read scope', async () => {
    const { TaskDatabase } = await import('../store');
    const { application } = await import('../app');
    const store = new TaskDatabase(':memory:', () => new Date('2026-11-14T12:00:00Z'));
    store.db.query('INSERT INTO accounts(id,name,password) VALUES (?,?,?)').run(1, 'synthetic-owner', await Bun.password.hash('synthetic-password'));
    store.mint(1, 'sk-demo-reader', undefined, ['agents:read']); store.mint(1, 'sk-demo-tasks', undefined, ['tasks:read']);
    const call = (app: ReturnType<typeof application>, token: string) => app(new Request('http://127.0.0.1/api/v1/agents/rakazo', { headers: { Authorization: `Bearer ${token}`, 'X-Btd-Platform': 'web' } }));
    expect(await (await call(application(store), 'sk-demo-reader')).json()).toMatchObject({ configured: false, url: null });
    const app = application(store, { rakazo: new RakazoStatusSource(() => ({ upstream: INSTANCE, publicUrl: FRONT, frameAncestors: [] }), null, async () => new Response(pin.build)) });
    expect(await (await call(app, 'sk-demo-reader')).json()).toMatchObject({ configured: true, url: FRONT, reachable: true, build: pin.build, newer: false });
    expect((await call(app, 'sk-demo-tasks')).status).toBe(403);
  });
  test('the rakazo address is set in Settings › Agents, and the tab sees it without a restart', async () => {
    const { TaskDatabase } = await import('../store');
    const { application } = await import('../app');
    const store = new TaskDatabase(':memory:', () => new Date('2026-11-14T12:00:00Z'));
    store.db.query('INSERT INTO accounts(id,name,password) VALUES (?,?,?)').run(1, 'synthetic-owner', await Bun.password.hash('synthetic-password'));
    store.mint(1, 'sk-demo-owner');
    const app = application(store);
    const call = (path: string, body?: unknown) => app(new Request(`http://127.0.0.1${path}`, { method: body ? 'POST' : 'GET', headers: { Authorization: 'Bearer sk-demo-owner', 'X-Btd-Platform': 'web', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }));
    const fields = (await (await call('/api/v1/settings/server?group=rakazo')).json()).fields as { key: string; value: string | null }[];
    expect(fields.map((f) => f.key)).toEqual(['url', 'publicUrl']);
    expect((await call('/api/v1/settings/server', { group: 'rakazo', values: { url: 'ftp://x' } })).status).toBe(400);
    expect((await call('/api/v1/settings/server', { group: 'rakazo', values: { url: 'https://user:pw@rakazo.synthetic.test' } })).status).toBe(400);
    expect((await call('/api/v1/settings/server', { group: 'rakazo', values: { url: INSTANCE } })).status).toBe(200);
    expect(await (await call('/api/v1/agents/rakazo')).json()).toMatchObject({ configured: true, instance: 'rakazo.synthetic.test', url: 'http://127.0.0.1:3001' });
    await call('/api/v1/settings/server', { group: 'rakazo', values: { url: null } });
    expect((await (await call('/api/v1/agents/rakazo')).json()).configured).toBe(false);
    store.close();
  });
});
