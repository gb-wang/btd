// Card 24: the signed image proxy and its SSRF guards. Fake upstreams on loopback, reached through an injected lookup and fetch.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { randomBytes } from 'node:crypto';
import { blockedAddress, imagePath, proxyImage, type ProxyOptions } from './imageProxy';

const key = randomBytes(32);
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
let upstream: ReturnType<typeof Bun.serve>;
const seen: { path: string; headers: Record<string, string> }[] = [];
beforeAll(() => {
  upstream = Bun.serve({ hostname: '127.0.0.1', port: 0, async fetch(req) {
    const url = new URL(req.url);
    seen.push({ path: url.pathname, headers: Object.fromEntries(req.headers) });
    if (url.pathname === '/ok.png') return new Response(PNG, { headers: { 'content-type': 'image/png', 'set-cookie': 'a=b' } });
    if (url.pathname === '/logo.svg') return new Response('<svg/>', { headers: { 'content-type': 'image/svg+xml' } });
    if (url.pathname === '/page.html') return new Response('<b>x</b>', { headers: { 'content-type': 'text/html' } });
    if (url.pathname === '/to-private') return new Response(null, { status: 302, headers: { location: 'http://inside.example.test/x.png' } });
    if (url.pathname === '/to-ok') return new Response(null, { status: 301, headers: { location: '/ok.png' } });
    if (url.pathname === '/loop') return new Response(null, { status: 302, headers: { location: '/loop' } });
    if (url.pathname === '/missing.png') return new Response('no', { status: 404 });
    if (url.pathname === '/big.png') {
      const chunk = new Uint8Array(1024 * 1024);
      return new Response(new ReadableStream({ start(c) { for (let i = 0; i < 6; i++) c.enqueue(chunk); c.close(); } }), { headers: { 'content-type': 'image/png' } });
    }
    if (url.pathname === '/slow.png') return new Response(new ReadableStream({ async start(c) { c.enqueue(PNG); await Bun.sleep(2000); c.close(); } }), { headers: { 'content-type': 'image/png' } });
    return new Response('no', { status: 404 });
  } });
});
afterAll(() => upstream.stop(true));

/** img.example.test is a public address that really is the loopback upstream; inside.example.test is private. */
const DNS: Record<string, string[]> = { 'img.example.test': ['93.184.216.34'], 'inside.example.test': ['10.1.2.3'], 'mixed.example.test': ['93.184.216.34', '192.168.1.9'], 'v6.example.test': ['::ffff:10.0.0.1'] };
const fetched: string[] = [];
const options = (extra: Partial<ProxyOptions> = {}): ProxyOptions => ({ key, timeoutMs: 500,
  lookup: async (host) => DNS[host] ?? [host],
  fetcher: ((input: string, init?: RequestInit) => {
    fetched.push(input);
    const u = new URL(input);
    return fetch(`http://127.0.0.1:${upstream.port}${u.pathname}${u.search}`, init);
  }) as typeof fetch, ...extra });
const ask = (url: string, o = options(), sig?: string) => {
  const q = new URLSearchParams(imagePath(key, url).split('?')[1]);
  if (sig !== undefined) q.set('s', sig);
  return proxyImage(q, o);
};

describe('image proxy', () => {
  test('a good image: the upstream type and the safety headers; no cookie, referer or btd user agent upstream', async () => {
    const res = await ask('https://img.example.test/ok.png');
    expect(res.status).toBe(200);
    expect(Buffer.from(await res.arrayBuffer())).toEqual(PNG);
    expect(Object.fromEntries(res.headers)).toMatchObject({ 'content-type': 'image/png', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'", 'cache-control': 'private, max-age=86400' });
    expect(res.headers.get('set-cookie')).toBeNull();
    const sent = seen.at(-1)!.headers;
    expect(sent.cookie).toBeUndefined();
    expect(sent.referer).toBeUndefined();
    expect(sent['user-agent']).toBe('Mozilla/5.0');
  });

  test('a bad or missing signature answers 403 and fetches nothing', async () => {
    const before = fetched.length;
    expect((await ask('https://img.example.test/ok.png', options(), 'bad')).status).toBe(403);
    expect((await proxyImage(new URLSearchParams({ u: 'https://img.example.test/ok.png' }), options())).status).toBe(403);
    const other = new URLSearchParams(imagePath(randomBytes(32), 'https://img.example.test/ok.png').split('?')[1]);
    expect((await proxyImage(other, options())).status).toBe(403);
    expect(fetched.length).toBe(before);
  });

  test('refused targets answer 404 with no detail and are never fetched', async () => {
    const before = fetched.length;
    for (const url of ['http://127.0.0.1/x.png', 'http://localhost.example.test/x.png', 'http://169.254.169.254/latest/meta-data/', 'http://10.0.0.7/a.png', 'http://192.168.1.1/a.png',
      'http://172.16.0.1/a.png', 'http://100.64.0.1/a.png', 'http://0.0.0.0/a.png', 'http://224.0.0.1/a.png', 'http://[::1]/a.png', 'http://[::ffff:10.0.0.1]/a.png', 'http://[fe80::1]/a.png',
      'http://[fd00:ec2::254]/a.png', 'http://inside.example.test/a.png', 'http://mixed.example.test/a.png', 'http://v6.example.test/a.png', 'https://img.example.test:8080/ok.png', 'ftp://img.example.test/ok.png', 'not a url']) {
      const res = await ask(url, options({ lookup: async (host) => host === 'localhost.example.test' ? ['127.0.0.1'] : DNS[host] ?? [host] }));
      expect(res.status, url).toBe(404);
      expect(await res.text(), url).toBe('');
    }
    expect(fetched.length).toBe(before);
  });

  test('redirects are checked again, at most 3', async () => {
    expect((await ask('https://img.example.test/to-private')).status).toBe(404);
    expect(fetched.at(-1)).toBe('https://img.example.test/to-private');
    expect((await ask('https://img.example.test/to-ok')).status).toBe(200);
    const before = fetched.length;
    expect((await ask('https://img.example.test/loop')).status).toBe(502);
    expect(fetched.length - before).toBe(4);
  });

  test('svg, html and upstream errors are refused; over 5 MB is cut; a slow upstream times out', async () => {
    expect((await ask('https://img.example.test/logo.svg')).status).toBe(502);
    expect((await ask('https://img.example.test/page.html')).status).toBe(502);
    expect((await ask('https://img.example.test/missing.png')).status).toBe(502);
    expect((await ask('https://img.example.test/big.png')).status).toBe(502);
    const started = Date.now();
    expect((await ask('https://img.example.test/slow.png')).status).toBe(502);
    expect(Date.now() - started).toBeLessThan(1500);
  });

  test("BTD_LOCAL_DEMO=1 only: the fake Gmail's own loopback host is allowed", async () => {
    const origin = `http://127.0.0.1:${upstream.port}`, url = `${origin}/ok.png`;
    const real = { key, timeoutMs: 500, demoOrigin: origin } satisfies ProxyOptions;
    expect((await ask(url, { ...real, env: {} })).status).toBe(404);
    expect((await ask(url, { ...real, env: { BTD_LOCAL_DEMO: '0' } })).status).toBe(404);
    expect((await ask(url, { ...real, env: { BTD_LOCAL_DEMO: '1' } })).status).toBe(200);
    // Another loopback port stays refused even in the demo.
    expect((await ask('http://127.0.0.1:1/ok.png', { ...real, env: { BTD_LOCAL_DEMO: '1' } })).status).toBe(404);
  });

  test('blockedAddress: IPv4, IPv6 and mapped forms', () => {
    for (const ip of ['127.0.0.1', '10.0.0.1', '172.31.255.255', '192.168.0.1', '169.254.169.254', '100.127.0.1', '0.0.0.0', '224.1.1.1', '255.255.255.255',
      '::', '::1', 'fe80::1', 'fc00::1', 'ff02::1', '::ffff:127.0.0.1', '::ffff:a00:1', '::ffff:0:a9fe:a9fe', '64:ff9b::a00:1', '2002:a00:1::', 'nonsense']) expect(blockedAddress(ip), ip).toBe(true);
    for (const ip of ['93.184.216.34', '8.8.8.8', '172.32.0.1', '100.128.0.1', '2606:4700::1111', '::ffff:93.184.216.34']) expect(blockedAddress(ip), ip).toBe(false);
  });
});
