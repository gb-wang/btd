/**
 * The two Hermes surfaces, spoken to with the keys this server holds. The API server
 * answers for one profile at a time: the default profile at its root and every other at
 * `/p/<profile>/…`, each with its own bearer key. The dashboard answers for the whole
 * host with one session token (X-Hermes-Session-Token) and takes `?profile=` on the
 * routes that are per profile. Failures become btd errors that name the surface, never
 * the key.
 */
import { HttpError } from '../contract';
import type { AgentsConfig } from './config';

export type Transport = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

const TIMEOUT = 20_000;

export class HermesUpstream {
  constructor(readonly config: AgentsConfig, readonly transport: Transport = fetch) {}

  /** The API server base for a profile: `/p/<profile>` for every profile but the default. */
  apiBase(profile: string): string {
    const { apiUrl } = this.config.resolve();
    if (!apiUrl) throw new HttpError(409, 'Hermes is not set up: enter the API server address in Settings › Agents');
    return profile === 'default' ? apiUrl : `${apiUrl}/p/${encodeURIComponent(profile)}`;
  }

  /** A raw API server response for `profile`; status errors become HttpErrors. */
  async api(profile: string, path: string, init: RequestInit & { idempotencyKey?: string; stream?: boolean } = {}): Promise<Response> {
    const key = this.config.profile(profile).key;
    if (!key) throw new HttpError(409, `No API key for ${profile}: add it in Settings › Agents`);
    const { idempotencyKey, stream, ...rest } = init;
    const headers = new Headers(rest.headers);
    headers.set('Authorization', `Bearer ${key}`);
    headers.set('Accept', stream ? 'text/event-stream' : 'application/json');
    if (rest.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
    if (idempotencyKey) headers.set('Idempotency-Key', idempotencyKey);
    return this.send(`${this.apiBase(profile)}${path}`, { ...rest, headers }, `the Hermes API server for ${profile}`, stream);
  }
  async apiJson<T = Record<string, unknown>>(profile: string, path: string, init: RequestInit & { idempotencyKey?: string } = {}): Promise<T> {
    return (await this.api(profile, path, init)).json() as Promise<T>;
  }

  /** Whether a dashboard is configured; the panel degrades without one. */
  get hasDashboard(): boolean { const c = this.config.resolve(); return !!c.dashboardUrl && !!c.dashboardToken; }

  /** A raw dashboard response, scoped to `profile` where the route takes it. */
  async dashboard(profile: string | null, path: string, init: RequestInit & { stream?: boolean } = {}): Promise<Response> {
    const { dashboardUrl, dashboardToken } = this.config.resolve();
    if (!dashboardUrl) throw new HttpError(409, 'The Hermes dashboard is not set up: enter its address in Settings › Agents');
    if (!dashboardToken) throw new HttpError(409, 'The Hermes dashboard needs a session token (HERMES_DASHBOARD_SESSION_TOKEN on the Hermes host); enter it in Settings › Agents');
    const url = new URL(dashboardUrl + path);
    if (profile && profile !== 'default') url.searchParams.set('profile', profile);
    const { stream, ...rest } = init;
    const headers = new Headers(rest.headers);
    headers.set('Authorization', `Bearer ${dashboardToken}`);
    headers.set('X-Hermes-Session-Token', dashboardToken);
    headers.set('Accept', stream ? '*/*' : 'application/json');
    if (rest.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
    return this.send(url.toString(), { ...rest, headers }, 'the Hermes dashboard', stream);
  }
  async dashboardJson<T = Record<string, unknown>>(profile: string | null, path: string, init: RequestInit = {}): Promise<T> {
    return (await this.dashboard(profile, path, init)).json() as Promise<T>;
  }

  private async send(url: string, init: RequestInit, surface: string, stream = false): Promise<Response> {
    const controller = new AbortController();
    const timer = stream ? null : setTimeout(() => controller.abort(), TIMEOUT);
    const outer = init.signal;
    if (outer) outer.addEventListener('abort', () => controller.abort(), { once: true });
    let response: Response;
    try { response = await this.transport(url, { ...init, signal: controller.signal, redirect: 'manual' }); }
    catch (error) {
      if (outer?.aborted) throw new HttpError(499, 'The request was cancelled');
      throw new HttpError(502, `Cannot reach ${surface}${error instanceof Error && /abort/i.test(error.name) ? ' (timed out)' : ''}`);
    } finally { if (timer) clearTimeout(timer); }
    if (response.ok) { if (timer) clearTimeout(timer); return response; }
    let detail = '';
    try { const body = await response.json() as Record<string, unknown>; detail = String((body.error as Record<string, unknown> | undefined)?.message ?? body.detail ?? body.error ?? body.message ?? ''); } catch { /* no body */ }
    if (response.status === 401 || response.status === 403) throw new HttpError(502, `${surface[0]!.toUpperCase()}${surface.slice(1)} refused the key${detail ? `: ${detail}` : ''}`);
    if (response.status === 404) throw new HttpError(404, detail || `Not found on ${surface}`);
    if (response.status === 400 || response.status === 409 || response.status === 422 || response.status === 429) throw new HttpError(response.status === 422 ? 400 : response.status, detail || `${surface} refused the request`);
    throw new HttpError(502, `${surface[0]!.toUpperCase()}${surface.slice(1)} answered ${response.status}${detail ? `: ${detail}` : ''}`);
  }
}
