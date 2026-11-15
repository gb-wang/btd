import { describe, expect, test } from 'bun:test';
import { RakazoFront } from './front';
import { pass, passOptions, safeNext, ticket, type PassOptions } from './pass';

const options: PassOptions = { site: 'https://p.synthetic.test', key: 't'.repeat(40), owner: 'owner@synthetic.test' };
const upstream = new URL('https://rakazo.synthetic.test');
const session = (body: unknown, status = 200) => async (request: Request) => {
  seen.push(request);
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
};
let seen: Request[] = [];
const ask = (path: string, cookie?: string) => new Request(`https://agents.synthetic.test${path}`, { headers: cookie ? { cookie } : {} });

describe('p-gate pass', () => {
  test('ticket matches the format p-gate redeems', () => {
    // Vector from p-gate.py make_ticket('t'*40, path, 1800000000, nonce='A'*22).
    expect(ticket('t'.repeat(40), '/artifact/redar/2026/11/15/?a=1', 1800000000, 'A'.repeat(22)))
      .toBe('v1.1800000060.AAAAAAAAAAAAAAAAAAAAAA.L2FydGlmYWN0L3JlZGFyLzIwMjYvMTEvMTUvP2E9MQ.OoTWb3X1UBLmrLUiZganSGZ-D_4xBBdz7Tv8Oh5gThE');
  });

  test('a signed-in owner gets a ticket for the page they asked for', async () => {
    seen = [];
    const response = await pass(ask('/_btd/p-pass?next=%2Fartifact%2Fr%2F', 'session=synthetic'), options, upstream,
      session({ user: { email: 'Owner@Synthetic.test' }, session: { id: 's' } }));
    expect(response.status).toBe(302);
    const location = new URL(response.headers.get('location')!);
    expect(location.origin + location.pathname).toBe('https://p.synthetic.test/_gate/ticket');
    expect(Buffer.from(location.searchParams.get('t')!.split('.')[3]!, 'base64url').toString()).toBe('/artifact/r/');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(seen[0]!.url).toBe('https://rakazo.synthetic.test/api/auth/get-session');
    expect(seen[0]!.headers.get('cookie')).toBe('session=synthetic');
  });

  test('no session, another account or an unreachable rakazo go back to the password form', async () => {
    const refused = 'https://p.synthetic.test/_gate/login?nobtd=1&next=%2Fx';
    for (const transport of [session(null), session({ user: { email: 'someone@synthetic.test' } }), session({}, 500),
      async () => { throw new Error('down'); }]) {
      const response = await pass(ask('/_btd/p-pass?next=%2Fx', 'session=synthetic'), options, upstream, transport);
      expect(response.headers.get('location')).toBe(refused);
    }
    seen = [];
    const response = await pass(ask('/_btd/p-pass?next=%2Fx'), options, upstream, session({ user: { email: 'owner@synthetic.test' } }));
    expect(response.headers.get('location')).toBe(refused);
    expect(seen).toHaveLength(0);
  });

  test('only paths on the gated site', () => {
    for (const bad of ['https://evil.test/', '//evil.test', '/\\evil.test', '/_gate/logout', null, '/a\nb']) expect(safeNext(bad)).toBe('/');
    expect(safeNext('/artifact/r/?q=1')).toBe('/artifact/r/?q=1');
  });

  test('configuration', () => {
    expect(passOptions({})).toBeNull();
    expect(() => passOptions({ P_GATE_SITE: 'https://p.synthetic.test', P_GATE_TICKET_KEY: 'short' })).toThrow();
    expect(() => passOptions({ P_GATE_SITE: 'http://p.synthetic.test', P_GATE_TICKET_KEY: 'k'.repeat(40) })).toThrow();
    expect(passOptions({ P_GATE_SITE: 'https://p.synthetic.test/x', P_GATE_TICKET_KEY: 'k'.repeat(40), P_GATE_OWNER_EMAIL: 'A@B.test' }))
      .toEqual({ site: 'https://p.synthetic.test', key: 'k'.repeat(40), owner: 'a@b.test' });
  });

  test('the front answers the pass path itself only when it is set up', async () => {
    const addresses = { upstream: upstream.origin, publicUrl: 'https://agents.synthetic.test', frameAncestors: ['https://btd.synthetic.test'], fontDirs: [] };
    const transport = session({ user: { email: 'owner@synthetic.test' } });
    const on = new RakazoFront({ ...addresses, transport, pass: options });
    expect((await on.fetch(ask('/_btd/p-pass?next=%2F', 'session=synthetic')))!.headers.get('location')).toStartWith('https://p.synthetic.test/_gate/ticket?t=v1.');
    seen = [];
    const off = new RakazoFront({ ...addresses, transport });
    await off.fetch(ask('/_btd/p-pass?next=%2F', 'session=synthetic'));
    expect(seen[0]!.url).toBe('https://rakazo.synthetic.test/_btd/p-pass?next=%2F');  // forwarded like any rakazo path
  });
});
