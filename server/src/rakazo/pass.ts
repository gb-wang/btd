import { createHmac, randomBytes } from 'node:crypto';

/**
 * btd vouches for the owner on p.hax429.me. That site's gate (p-gate on the rakazo host) sends a
 * visitor without its cookie here first. If the browser holds a rakazo session on this front (the
 * Agents tab signs it in, in the Mac and iOS apps and on the web), this answers with a one-time
 * ticket that is valid for one minute; otherwise it sends the visitor back to the password form.
 * Off unless P_GATE_SITE and P_GATE_TICKET_KEY are set; the key is shared with the gate only.
 */
export const PASS_PATH = '/_btd/p-pass';
export type PassOptions = { site: string; key: string; owner?: string };

export function passOptions(env: Record<string, string | undefined> = process.env): PassOptions | null {
  const site = env.P_GATE_SITE?.trim(), key = env.P_GATE_TICKET_KEY?.trim();
  if (!site || !key) return null;
  if (key.length < 32) throw new Error('P_GATE_TICKET_KEY must be at least 32 characters');
  const url = new URL(site);
  if (url.protocol !== 'https:') throw new Error('P_GATE_SITE must be an https address');
  return { site: url.origin, key, owner: env.P_GATE_OWNER_EMAIL?.trim().toLowerCase() || undefined };
}

/** Only paths on the gated site, never back into the gate; the gate checks the same rules again. */
export function safeNext(value: string | null): string {
  if (!value || !value.startsWith('/') || value.startsWith('//') || value.startsWith('/\\') || value.startsWith('/_gate/')) return '/';
  if (value.length > 2000 || /[\x00-\x1f\x7f\\]/.test(value)) return '/';
  return value;
}

/** v1.<expiry>.<nonce>.<base64url path>.<HMAC-SHA256>, the format p-gate redeems. */
export function ticket(key: string, next: string, now = Date.now() / 1000, nonce = randomBytes(16).toString('base64url')): string {
  const body = `v1.${Math.floor(now) + 60}.${nonce}.${Buffer.from(next).toString('base64url')}`;
  return `${body}.${createHmac('sha256', key).update(body).digest('base64url')}`;
}

export async function pass(request: Request, options: PassOptions, upstream: URL, transport: (input: Request) => Promise<Response>): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Method not allowed', { status: 405, headers: { allow: 'GET' } });
  const next = safeNext(new URL(request.url).searchParams.get('next'));
  const go = (location: string) => new Response(null, { status: 302, headers: { location, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } });
  const refuse = () => go(`${options.site}/_gate/login?nobtd=1&next=${encodeURIComponent(next)}`);
  const cookie = request.headers.get('cookie');
  if (!cookie) return refuse();
  try {
    const response = await transport(new Request(new URL('/api/auth/get-session', upstream), {
      headers: { cookie, origin: upstream.origin, accept: 'application/json' }, redirect: 'manual', signal: request.signal }));
    if (!response.ok) return refuse();
    const data = await response.json() as { user?: { email?: unknown } } | null;
    const email = typeof data?.user?.email === 'string' ? data.user.email.toLowerCase() : null;
    if (!email || (options.owner && email !== options.owner)) return refuse();
  } catch {
    return refuse();
  }
  return go(`${options.site}/_gate/ticket?t=${ticket(options.key, next)}`);
}
