// Card 24: remote images in mail, fetched by btd so senders never see the owner's address or when the mail is opened.
// Only URLs btd signed are fetched (never an open proxy), only from public addresses on ports 80 and 443, at most 10 s and 5 MB.
import { createHmac, timingSafeEqual } from 'node:crypto';
import { lookup as dnsLookup } from 'node:dns/promises';

export const IMAGE_TYPES = new Set(['image/png', 'image/gif', 'image/jpeg', 'image/webp', 'image/avif']);
export const IMAGE_MAX_BYTES = 5 * 1024 * 1024;
export const IMAGE_TIMEOUT_MS = 10_000;
const REDIRECTS = 3;

export interface ProxyOptions {
  /** The signing key (MailService derives it from the secretBox key). */
  key: Buffer;
  lookup?: (host: string) => Promise<string[]>;
  fetcher?: typeof fetch;
  /** The fake Gmail's own origin; allowed only with BTD_LOCAL_DEMO=1 in env. */
  demoOrigin?: string | null;
  env?: Record<string, string | undefined>;
  timeoutMs?: number;
  maxBytes?: number;
}

const sign = (key: Buffer, url: string) => createHmac('sha256', key).update(url).digest('base64url');
/** Stricter than encodeURIComponent, so the path never holds quotes or brackets inside HTML and CSS. */
const encode = (url: string) => encodeURIComponent(url).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
export const imagePath = (key: Buffer, url: string) => `/api/v1/mail/image?s=${sign(key, url)}&u=${encode(url)}`;
export function verifyImage(key: Buffer, url: string, sig: string) {
  const want = Buffer.from(sign(key, url)), got = Buffer.from(sig);
  return got.length === want.length && timingSafeEqual(got, want);
}

const v4 = (ip: string) => {
  const p = ip.split('.');
  if (p.length !== 4 || p.some((x) => !/^\d{1,3}$/.test(x) || Number(x) > 255)) return null;
  return p.reduce((n, x) => n * 256 + Number(x), 0);
};
const V4_BLOCKS: [string, number][] = [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24],
  ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4]];
const v4Blocked = (n: number) => V4_BLOCKS.some(([base, bits]) => Math.floor(n / 2 ** (32 - bits)) === Math.floor(v4(base)! / 2 ** (32 - bits)));
/** Eight 16 bit groups, or null. */
function v6(ip: string) {
  let s = ip.toLowerCase().replace(/^\[|\]$/g, '').replace(/%.*$/, '');
  const tail = s.match(/(\d+\.\d+\.\d+\.\d+)$/);
  if (tail) { const n = v4(tail[1]!); if (n === null) return null; s = s.slice(0, -tail[1]!.length) + `${(n >>> 16).toString(16)}:${(n & 0xffff).toString(16)}`; }
  const halves = s.split('::');
  if (halves.length > 2) return null;
  const part = (h: string) => h ? h.split(':') : [];
  const head = part(halves[0]!), rest = halves.length === 2 ? part(halves[1]!) : [];
  const groups = halves.length === 2 ? [...head, ...Array(8 - head.length - rest.length).fill('0'), ...rest] : head;
  if (groups.length !== 8 || groups.some((g) => !/^[0-9a-f]{1,4}$/.test(g))) return null;
  return groups.map((g) => parseInt(g, 16));
}
/** Private, loopback, link local, CGNAT, multicast, unspecified, reserved and metadata addresses, IPv4 and IPv6 (mapped, NAT64 and 6to4 forms too). */
export function blockedAddress(ip: string): boolean {
  const n4 = v4(ip);
  if (n4 !== null) return v4Blocked(n4);
  const g = v6(ip);
  if (!g) return true;
  const embedded = (hi: number, lo: number) => v4Blocked(hi * 65536 + lo);
  if (g.slice(0, 4).every((x) => x === 0)) return !(g[4] === 0 && g[5] === 0xffff) || embedded(g[6]!, g[7]!);
  if (g[0] === 0x64 && g[1] === 0xff9b) return embedded(g[6]!, g[7]!);
  if (g[0] === 0x2002) return embedded(g[1]!, g[2]!);
  if (g[0] === 0x2001 && (g[1] === 0 || g[1] === 0xdb8)) return true;
  return (g[0]! & 0xfe00) === 0xfc00 || (g[0]! & 0xffc0) === 0xfe80 || (g[0]! & 0xffc0) === 0xfec0 || (g[0]! & 0xff00) === 0xff00;
}

const defaultLookup = async (host: string) => (await dnsLookup(host, { all: true, verbatim: true })).map((a) => a.address);
const refused = () => new Response(null, { status: 404 });
const failed = () => new Response(null, { status: 502 });

/** May btd fetch this URL? http(s), port 80 or 443, and every DNS answer public; the demo's fake host only with BTD_LOCAL_DEMO=1. */
async function allowed(url: URL, o: ProxyOptions) {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
  if (o.demoOrigin && o.env?.BTD_LOCAL_DEMO === '1' && url.origin === new URL(o.demoOrigin).origin) return true;
  if (url.port && url.port !== '80' && url.port !== '443') return false;
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const ips = v4(host) !== null || host.includes(':') ? [host] : await (o.lookup ?? defaultLookup)(host).catch(() => []);
  return ips.length > 0 && !ips.some(blockedAddress);
}

/** GET /api/v1/mail/image?s=&u=: 403 for a bad signature, 404 for a refused target, 502 when the upstream fails. */
export async function proxyImage(params: URLSearchParams, o: ProxyOptions): Promise<Response> {
  const u = params.get('u') ?? '', s = params.get('s') ?? '';
  if (!u || !s || !verifyImage(o.key, u, s)) return new Response('Bad image signature', { status: 403 });
  let url: URL;
  try { url = new URL(u); } catch { return refused(); }
  const signal = AbortSignal.timeout(o.timeoutMs ?? IMAGE_TIMEOUT_MS), max = o.maxBytes ?? IMAGE_MAX_BYTES;
  try {
    for (let hop = 0; ; hop++) {
      if (!(await allowed(url, o))) return refused();
      const res = await (o.fetcher ?? fetch)(url.href, { redirect: 'manual', signal, referrerPolicy: 'no-referrer', credentials: 'omit',
        headers: { 'user-agent': 'Mozilla/5.0', accept: 'image/avif,image/webp,image/png,image/gif,image/jpeg' } });
      const location = res.headers.get('location');
      if (res.status >= 300 && res.status < 400 && location) {
        await res.body?.cancel();
        if (hop >= REDIRECTS) return failed();
        url = new URL(location, url);
        continue;
      }
      const type = (res.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
      if (!res.ok || !IMAGE_TYPES.has(type) || Number(res.headers.get('content-length') ?? 0) > max || !res.body) { await res.body?.cancel(); return failed(); }
      const chunks: Uint8Array[] = [];
      let size = 0;
      for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
        size += chunk.byteLength;
        if (size > max) return failed();
        chunks.push(chunk);
      }
      return new Response(Buffer.concat(chunks), { headers: { 'content-type': type, 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'",
        'cache-control': 'private, max-age=86400', 'referrer-policy': 'no-referrer' } });
    }
  } catch { return failed(); }
}
