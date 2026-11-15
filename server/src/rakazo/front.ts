/**
 * The Agents tab is rakazo (https://github.com/elie222/rakazo), the owner's self-hosted
 * instance, in btd's skin. btd does not rebuild rakazo: this front serves the instance's own
 * web app, so the client always matches the instance's API, and changes only what btd needs:
 *
 * - the app's HTML links btd's skin (rakazo/skin: Geist tokens on rakazo's own token names,
 *   the Geist fonts, btd's radius) and a small script that reports the route to btd;
 * - `frame-ancestors` and `X-Frame-Options` let btd's pages frame it, and nothing else;
 * - requests reach the instance as if they came from its own origin (Origin, Referer,
 *   redirects and cookie domains are rewritten), so its sign-in and CSRF checks hold.
 *
 * It listens on its own loopback port (RAKAZO_PORT), because rakazo's paths (/api, /rpc, /novnc)
 * are absolute and overlap btd's. Browsers reach it at an address that must be the same site as
 * btd so the framed app keeps its sign-in cookie: by default `agents.` under btd's domain on 443,
 * which nginx serves beside btd (scripts/deploy/rakazo-front.conf).
 * The owner sets the instance in Settings › Agents. See docs/RAKAZO.md.
 */
import { resolve } from 'node:path';
import type { Server, ServerWebSocket, WebSocketHandler } from 'bun';
import { pass, PASS_PATH, type PassOptions } from './pass';

export type RakazoFrontOptions = {
  /** The rakazo instance, e.g. https://a.hax429.me. */
  upstream: string;
  /** Where browsers reach this front, e.g. https://agents.example.com. */
  publicUrl: string;
  /** Origins allowed to frame the app: btd's own. */
  frameAncestors: string[];
  /** Folders searched for the Geist font files, first match wins. */
  fontDirs: string[];
  transport?: (input: Request) => Promise<Response>;
  /** p.hax429.me's gate trusts btd through this front (pass.ts); off when null. */
  pass?: PassOptions | null;
};

export const SKIN_PATH = '/btd-skin/';
const SKIN_DIR = resolve(import.meta.dir, 'skin');
const SKIN_FILES: Record<string, { file: string; type: string }> = {
  'theme.css': { file: 'theme.css', type: 'text/css; charset=utf-8' },
  'skin.js': { file: 'skin.js', type: 'text/javascript; charset=utf-8' },
  'embed.css': { file: 'embed.css', type: 'text/css; charset=utf-8' },
};
const FONTS: Record<string, string> = { 'Geist-Variable.woff2': 'geist-sans/Geist-Variable.woff2', 'GeistMono-Variable.woff2': 'geist-mono/GeistMono-Variable.woff2' };
/** Never forwarded either way: per-hop headers, and the client's own idea of where it is. */
const REQUEST_DROP = ['host', 'connection', 'keep-alive', 'proxy-connection', 'transfer-encoding', 'upgrade', 'te', 'trailer', 'accept-encoding', 'content-length',
  'x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto', 'x-real-ip', 'forwarded', 'cf-connecting-ip', 'cf-ipcountry', 'cf-ray', 'cf-visitor', 'true-client-ip'];
/** The fetch has already decoded the body; the edge's own headers describe the edge, not us. */
const RESPONSE_DROP = new Set(['connection', 'keep-alive', 'transfer-encoding', 'content-encoding', 'content-length', 'x-frame-options', 'strict-transport-security',
  'alt-svc', 'nel', 'report-to', 'server', 'speculation-rules', 'cf-ray', 'cf-cache-status', 'set-cookie']);
/** The rakazo app shell names its theme bootstrap; no other page of the instance is touched. */
const APP_SHELL = /<script src="\/theme\.js"><\/script>/;

type Bridge = { target: string; headers: Record<string, string>; protocols: string[]; upstream?: WebSocket; queue: (string | ArrayBufferLike | Uint8Array)[] };

export class RakazoFront {
  readonly upstream: URL;
  readonly publicUrl: URL;
  private readonly transport: (input: Request) => Promise<Response>;

  constructor(readonly options: RakazoFrontOptions) {
    this.upstream = new URL(options.upstream);
    this.publicUrl = new URL(options.publicUrl);
    if (!/^https?:$/.test(this.upstream.protocol) || !/^https?:$/.test(this.publicUrl.protocol)) throw new Error('RAKAZO_URL and RAKAZO_PUBLIC_URL must be http(s) addresses');
    this.transport = options.transport ?? ((request) => fetch(request));
  }

  /** `frame-ancestors` as btd needs it: this front itself (rakazo frames its own screens) and btd. */
  frameAncestors(): string {
    return ["'self'", ...this.options.frameAncestors.map((origin) => new URL(origin).origin)].join(' ');
  }

  /** Answers one request; undefined when it was upgraded to a WebSocket. */
  async fetch(request: Request, server?: Server<Bridge>): Promise<Response | undefined> {
    const url = new URL(request.url);
    if (url.pathname.startsWith(SKIN_PATH)) return this.skin(url.pathname.slice(SKIN_PATH.length));
    if (url.pathname === PASS_PATH && this.options.pass) return pass(request, this.options.pass, this.upstream, this.transport);
    const target = new URL(url.pathname + url.search, this.upstream);
    if (request.headers.get('upgrade')?.toLowerCase() === 'websocket') {
      if (!server) return new Response('WebSockets need the server', { status: 426 });
      const protocols = (request.headers.get('sec-websocket-protocol') ?? '').split(',').map((p) => p.trim()).filter(Boolean);
      const headers: Record<string, string> = {};
      for (const name of ['cookie', 'user-agent', 'accept-language']) { const value = request.headers.get(name); if (value) headers[name] = value; }
      headers.origin = this.upstream.origin;
      target.protocol = this.upstream.protocol === 'https:' ? 'wss:' : 'ws:';
      const data: Bridge = { target: target.toString(), headers, protocols, queue: [] };
      if (server.upgrade(request, { data, headers: protocols[0] ? { 'Sec-WebSocket-Protocol': protocols[0] } : undefined })) return undefined;
      return new Response('WebSocket upgrade failed', { status: 400 });
    }
    return this.forward(request, target);
  }

  private async forward(request: Request, target: URL): Promise<Response> {
    const headers = new Headers(request.headers);
    for (const name of REQUEST_DROP) headers.delete(name);
    const origin = headers.get('origin');
    if (origin === this.publicUrl.origin) headers.set('origin', this.upstream.origin);
    const referer = headers.get('referer');
    if (referer?.startsWith(this.publicUrl.origin + '/')) headers.set('referer', this.upstream.origin + referer.slice(this.publicUrl.origin.length));
    const hasBody = request.method !== 'GET' && request.method !== 'HEAD';
    let response: Response;
    try {
      response = await this.transport(new Request(target, { method: request.method, headers, body: hasBody ? request.body : undefined, redirect: 'manual', signal: request.signal,
        ...(hasBody ? { duplex: 'half' } : {}) } as RequestInit));
    } catch (error) {
      if (request.signal.aborted) return new Response(null, { status: 499 });
      return new Response(`The rakazo instance at ${this.upstream.host} could not be reached: ${error instanceof Error ? error.message : String(error)}`, { status: 502, headers: { 'content-type': 'text/plain; charset=utf-8' } });
    }
    return this.respond(request, response);
  }

  private async respond(request: Request, response: Response): Promise<Response> {
    const headers = new Headers();
    response.headers.forEach((value, name) => { if (!RESPONSE_DROP.has(name)) headers.set(name, value); });
    for (const cookie of response.headers.getSetCookie()) headers.append('set-cookie', this.cookie(cookie));
    const policy = headers.get('content-security-policy');
    if (policy) headers.set('content-security-policy', withFrameAncestors(policy, this.frameAncestors()));
    const location = headers.get('location');
    if (location?.startsWith(this.upstream.origin)) headers.set('location', this.publicUrl.origin + location.slice(this.upstream.origin.length));
    const html = (headers.get('content-type') ?? '').startsWith('text/html');
    if (!html || request.method !== 'GET' || !response.body) return new Response(request.method === 'HEAD' ? null : response.body, { status: response.status, statusText: response.statusText, headers });
    const text = await response.text();
    if (!APP_SHELL.test(text)) return new Response(text, { status: response.status, statusText: response.statusText, headers });
    // The body changed, so the instance's validators no longer describe it.
    headers.delete('etag'); headers.delete('last-modified');
    return new Response(skinned(text), { status: response.status, statusText: response.statusText, headers });
  }

  /** A cookie for this front's host: no Domain (the instance's would be refused), the rest kept. */
  private cookie(value: string): string {
    return value.split(';').filter((part) => !/^\s*domain\s*=/i.test(part)).join(';');
  }

  private async skin(name: string): Promise<Response> {
    const own = SKIN_FILES[name];
    const headers = { 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff' };
    if (own) return new Response(Bun.file(resolve(SKIN_DIR, own.file)), { headers: { ...headers, 'content-type': own.type } });
    const font = name.startsWith('fonts/') ? FONTS[name.slice(6)] : undefined;
    if (font) {
      for (const dir of this.options.fontDirs) {
        const file = Bun.file(resolve(dir, font));
        if (await file.exists()) return new Response(file, { headers: { ...headers, 'content-type': 'font/woff2' } });
      }
    }
    return new Response('Not found', { status: 404 });
  }

  /** Bridges a browser WebSocket (noVNC screens, live updates) to the instance. */
  readonly websocket = BRIDGE;
}

/** Bridges a browser WebSocket (noVNC screens, live updates) to the instance; each socket carries its own target. */
const BRIDGE: WebSocketHandler<Bridge> = {
  open(ws: ServerWebSocket<Bridge>) {
    const bridge = ws.data;
    const upstream = new WebSocket(bridge.target, { headers: bridge.headers, protocols: bridge.protocols } as unknown as string[]);
    upstream.binaryType = 'arraybuffer';
    bridge.upstream = upstream;
    upstream.onopen = () => { for (const message of bridge.queue.splice(0)) upstream.send(message); };
    upstream.onmessage = (event) => { ws.send(event.data as string | ArrayBuffer); };
    upstream.onclose = (event) => { ws.close(closeCode(event.code), event.reason.slice(0, 120)); };
    upstream.onerror = () => { ws.close(1011, 'The rakazo instance closed the connection'); };
  },
  message(ws: ServerWebSocket<Bridge>, message) {
    const upstream = ws.data.upstream;
    if (upstream?.readyState === WebSocket.OPEN) upstream.send(message);
    else ws.data.queue.push(message);
  },
  close(ws: ServerWebSocket<Bridge>, code, reason) {
    const upstream = ws.data.upstream;
    if (upstream && upstream.readyState <= WebSocket.OPEN) upstream.close(closeCode(code), reason.slice(0, 120));
  },
};

/** Codes a peer may not send (1005, 1006, 1015) become a plain close or an error. */
function closeCode(code: number): number {
  if (code === 1000 || (code >= 1001 && code <= 1003) || (code >= 1007 && code <= 1014) || (code >= 3000 && code <= 4999)) return code;
  return code === 1005 ? 1000 : 1011;
}

/** The instance's own policy with only `frame-ancestors` replaced (or added). */
export function withFrameAncestors(policy: string, ancestors: string): string {
  const directives = policy.split(';').map((d) => d.trim()).filter(Boolean).filter((d) => !/^frame-ancestors(\s|$)/i.test(d));
  return [...directives, `frame-ancestors ${ancestors}`].join('; ');
}

/** The app shell with btd's skin: the script before rakazo's theme bootstrap, the stylesheet after the app's own. */
export function skinned(html: string): string {
  return html
    .replace(APP_SHELL, (shell) => `<script src="${SKIN_PATH}skin.js"></script>\n    ${shell}`)
    .replace('</head>', `  <link rel="stylesheet" href="${SKIN_PATH}theme.css" />\n  </head>`);
}

/** Where btd is reached and how the front listens; set at start from the environment. */
export type RakazoSite = { btdPublicUrl: string; production: boolean; frontPort: number };
/** The two addresses the owner may set in Settings › Agents (or RAKAZO_URL, RAKAZO_PUBLIC_URL). */
export type RakazoAddressSettings = { url: string | null; publicUrl: string | null };
export type RakazoAddresses = { upstream: string; publicUrl: string; frameAncestors: string[] };

/** In production the front is this name under btd's domain: same site as btd, a different origin, on 443. */
export const FRONT_SUBDOMAIN = 'agents';

/** `btd.gbwang.me` → `agents.gbwang.me`; an apex name gets the subdomain directly. */
export function frontHost(btdHost: string): string {
  const labels = btdHost.split('.');
  return `${FRONT_SUBDOMAIN}.${(labels.length > 2 ? labels.slice(1) : labels).join('.')}`;
}

/**
 * The front's addresses, or null while no rakazo address is set. Only the instance is required:
 * where btd shows it defaults to `agents.` under btd's domain in production (served by nginx on
 * 443, so no extra port opens), and to btd's host on the front's own port in development.
 */
export function rakazoAddresses(settings: RakazoAddressSettings, site: RakazoSite): RakazoAddresses | null {
  if (!settings.url) return null;
  const btd = new URL(site.btdPublicUrl);
  const publicUrl = settings.publicUrl || (site.production ? `${btd.protocol}//${frontHost(btd.hostname)}` : `${btd.protocol}//${btd.hostname}:${site.frontPort}`);
  const frameAncestors = [btd.origin, ...(site.production ? [] : ['http://localhost:5173', 'http://127.0.0.1:5173'])];
  return { upstream: new URL(settings.url).origin, publicUrl: new URL(publicUrl).origin, frameAncestors };
}

/**
 * Whether two addresses are the same site, so a frame of one inside the other keeps its cookies.
 * Ports never matter for a site. Hosts compare by their last two labels, which is right for
 * btd's names (a `.co.uk`-style suffix would need the public suffix list); IPs and localhost compare whole.
 */
export function sameSite(a: string, b: string): boolean {
  const x = new URL(a), y = new URL(b);
  if (x.protocol !== y.protocol) return false;
  const site = (host: string) => /^[\d.]+$|^\[|^localhost$/.test(host) ? host : host.split('.').slice(-2).join('.');
  return site(x.hostname) === site(y.hostname);
}

const NOT_SET_UP = `<!doctype html><meta charset="utf-8"><title>Rakazo is not set up</title><body style="margin:0;display:grid;place-items:center;height:100vh;background:#0a0a0a;color:#a1a1a1;font:14px/20px system-ui,sans-serif">
<p>Rakazo is not set up. Enter its address in btd › Settings › Agents.</p></body>`;

/**
 * The front as the server runs it: the addresses are read on every request, so a change in
 * Settings › Agents applies at once, without a restart.
 */
export class RakazoHost {
  private current: { key: string; front: RakazoFront } | null = null;
  constructor(readonly addresses: () => RakazoAddresses | null, readonly fontDirs: string[], readonly transport?: (input: Request) => Promise<Response>,
    readonly pass: PassOptions | null = null) {}

  front(): RakazoFront | null {
    const addresses = this.addresses();
    if (!addresses) { this.current = null; return null; }
    const key = JSON.stringify(addresses);
    if (this.current?.key !== key) this.current = { key, front: new RakazoFront({ ...addresses, fontDirs: this.fontDirs, transport: this.transport, pass: this.pass }) };
    return this.current.front;
  }

  async fetch(request: Request, server?: Server<Bridge>): Promise<Response | undefined> {
    const front = this.front();
    if (front) return front.fetch(request, server);
    return new Response(NOT_SET_UP, { status: 503, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'" } });
  }

  readonly websocket = BRIDGE;
}
