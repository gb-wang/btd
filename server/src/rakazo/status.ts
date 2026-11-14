/**
 * What btd's Agents tab needs to know about rakazo: where the front is (front.ts), whether the
 * instance answers, and which web build it runs against the release btd's skin was last checked
 * with (upstream.json), so an update every few weeks shows up as a reminder, never a breakage.
 */
import pin from './upstream.json';
import type { RakazoStatus } from '../../../shared/lib/rakazo';
export type { RakazoStatus };

export class RakazoStatusSource {
  private cached: { at: number; value: RakazoStatus } | null = null;
  constructor(readonly settings: { upstream: string; publicUrl: string } | null, readonly transport: (input: Request) => Promise<Response> = (r) => fetch(r), readonly now: () => number = Date.now) {}

  async status(): Promise<RakazoStatus> {
    const verified = { version: pin.version, build: pin.build };
    if (!this.settings) return { configured: false, url: null, instance: null, reachable: false, build: null, verified, newer: false, error: null };
    if (this.cached && this.now() - this.cached.at < 60_000) return this.cached.value;
    const base = { configured: true, url: this.settings.publicUrl, instance: new URL(this.settings.upstream).host, verified };
    let value: RakazoStatus;
    try {
      const response = await this.transport(new Request(new URL('/build-id', this.settings.upstream), { signal: AbortSignal.timeout(4000) }));
      const text = response.ok ? (await response.text()).trim() : '';
      const build = /^\d{14}$/.test(text) ? text : null;
      value = { ...base, reachable: response.ok, build, newer: !!build && build > pin.build, error: response.ok ? null : `The instance answered ${response.status}` };
    } catch (error) {
      value = { ...base, reachable: false, build: null, newer: false, error: error instanceof Error ? error.message : String(error) };
    }
    this.cached = { at: this.now(), value };
    return value;
  }
}
