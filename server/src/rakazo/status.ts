/**
 * What btd's Agents tab needs to know about rakazo: where the front is (front.ts), whether the
 * instance answers, and which web build it runs against the release btd's skin was last checked
 * with (upstream.json), so an update every few weeks shows up as a reminder, never a breakage.
 * The addresses are read on every call, so a change in Settings › Agents shows at once.
 */
import pin from './upstream.json';
import { sameSite, type RakazoAddresses } from './front';
import type { RakazoStatus } from '../../../shared/lib/rakazo';
export type { RakazoStatus };

export class RakazoStatusSource {
  private cached: { at: number; key: string; value: RakazoStatus } | null = null;
  constructor(readonly addresses: () => RakazoAddresses | null, readonly btdPublicUrl: string | null = null, readonly transport: (input: Request) => Promise<Response> = (r) => fetch(r), readonly now: () => number = Date.now) {}

  async status(): Promise<RakazoStatus> {
    const verified = { version: pin.version, build: pin.build };
    const addresses = this.addresses();
    if (!addresses) return { configured: false, url: null, instance: null, reachable: false, build: null, verified, newer: false, error: null };
    const key = JSON.stringify(addresses);
    if (this.cached?.key === key) {
      // Fresh within a minute; older, the last answer still goes out at once and the instance is
      // asked again behind it, so opening Agents never waits on the instance's build id.
      if (this.now() - this.cached.at >= 60_000) void this.check(addresses, key, verified);
      return this.cached.value;
    }
    return this.check(addresses, key, verified);
  }

  private checking: { key: string; promise: Promise<RakazoStatus> } | null = null;
  /** Asks the instance for its build; calls while one runs share it. */
  private check(addresses: RakazoAddresses, key: string, verified: RakazoStatus['verified']): Promise<RakazoStatus> {
    if (this.checking?.key === key) return this.checking.promise;
    const promise = this.ask(addresses, key, verified).finally(() => { if (this.checking?.promise === promise) this.checking = null; });
    this.checking = { key, promise };
    return promise;
  }

  private async ask(addresses: RakazoAddresses, key: string, verified: RakazoStatus['verified']): Promise<RakazoStatus> {
    const base = { configured: true, url: addresses.publicUrl, instance: new URL(addresses.upstream).host, verified };
    // A frame from another site loses rakazo's sign-in cookie, so say so instead of showing a signed-out app.
    const crossSite = this.btdPublicUrl && !sameSite(addresses.publicUrl, this.btdPublicUrl)
      ? `${new URL(addresses.publicUrl).host} is not the same site as btd (${new URL(this.btdPublicUrl).host}), so rakazo would not stay signed in inside btd. Clear "Shown at address" to use btd's own name.` : null;
    let value: RakazoStatus;
    try {
      const response = await this.transport(new Request(new URL('/build-id', addresses.upstream), { signal: AbortSignal.timeout(4000) }));
      const text = response.ok ? (await response.text()).trim() : '';
      const build = /^\d{14}$/.test(text) ? text : null;
      value = { ...base, reachable: response.ok, build, newer: !!build && build > pin.build, error: crossSite ?? (response.ok ? null : `The instance answered ${response.status}`) };
    } catch (error) {
      value = { ...base, reachable: false, build: null, newer: false, error: crossSite ?? (error instanceof Error ? error.message : String(error)) };
    }
    this.cached = { at: this.now(), key, value };
    return value;
  }
}
