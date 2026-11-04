/**
 * The btd server client.
 *
 * The web client is thin: it holds no store of its own, it asks the server
 * for tasks and writes them back. The wire shape is the shared contract in
 * `shared/lib/btdTask.ts`; the routes are the ones the server plan fixes
 * (`/v1/btd/*`, plus the auth and screen-time routes beside them).
 *
 * Task responses carry `protocol` and are checked before being accepted.
 * This is response validation, not a preflight guarantee about server writes.
 */
import type { DayAttribution, Project, ProjectRule, RuleSuggestion } from '@btd/shared/projects';
import { BTD_PROTOCOL_VERSION } from '@btd/shared/protocol';
import type { BtdTask } from '@btd/shared/types';
import type { ScreenDayReport } from '@btd/shared/screen-report';

export const BTD_PLATFORM = 'web';

export type BtdConflict = { ok: false; conflict: BtdTask };
export type BtdWrite = { ok: true; task: BtdTask; replayed: boolean; successor?: BtdTask };
export type BtdWriteResult = BtdWrite | BtdConflict;

export type DayReportResponse = { report: ScreenDayReport; status: 'ready' | 'failed' | 'capped' | 'pending' | 'off'; error: string | null };

export type AccessToken = { id: string; preview: string; name: string; kind: 'session' | 'token'; scopes: string[]; createdAt: string | null
  lastUsedAt: string | null; expiresAt: string | null; current?: boolean };
export type BackfillJob = { running: boolean; from: string; to: string; total: number; written: number; failed: number; skipped: number
  stopped: 'cap' | null; current: string | null; failedDates: string[]; startedAt: string; finishedAt: string | null };
export type AiProvider = 'anthropic' | 'openrouter';
export type ServerField = { key: string; label: string; help: string; type: 'text' | 'secret' | 'number' | 'toggle' | 'textarea' | 'zone'
  placeholder: string | null; source: 'settings' | 'server' | null; value: string | null; preview: string | null };
export type ServerSettings = { group: 'google' | 'brief'; fields: ServerField[] };
export type GoogleStatus = { configured: boolean; redirectUri: string | null; connected: boolean; email: string | null; syncedAt: string | null; error: string | null
  calendars: { id: string; name: string; color: string; primary: boolean; enabled: boolean }[] };
export type BriefStatus = { enabled: boolean; timeZone: string; buildHour: number
  lastBuild: { date: string; status: 'running' | 'ok' | 'failed'; stage: string; detail: string; startedAt: string; finishedAt: string | null; attempts: number } | null
  brief?: { date: string; mood_line: string } | null };
export type AiKeyStatus = { configured: boolean; provider: AiProvider | null; source: 'settings' | 'server' | null; preview: string | null };
export type OpenApiOperation = { tags: string[]; summary: string; description: string; 'x-btd-scope': string | null
  parameters: { name: string; in: string; required: boolean; description?: string; example?: string }[]
  requestBody?: { content: Record<string, { schema: unknown }> } };
export type OpenApiDocument = { info: { title: string; version: string; description: string }; servers: { url: string }[]
  paths: Record<string, Record<string, OpenApiOperation>>; components: { 'x-btd-scopes': { name: string; description: string }[] } };

export class BtdApiError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
    this.name = 'BtdApiError';
  }
}

/** A write the server refused because the task moved on (D11). */
export class BtdConflictError extends Error {
  constructor(readonly current: BtdTask) {
    super('This task changed on another device.');
    this.name = 'BtdConflictError';
  }
}

export type Session = {
  token: string;
  /** The account's display name, when the server told us. */
  name: string | null;
  /** When the token stops working, if the server said. */
  expiresAt: number | null;
};

export type HealthPart = {
  id: string;
  name: string;
  /** `ok`, `warn`, `bad` or `unknown`: the state the part is in. */
  status: 'ok' | 'warn' | 'bad' | 'unknown';
  /** One line about what the part is doing or why it is unhappy. */
  detail: string;
  /** A number worth showing beside the name, when there is one. */
  value: string | null;
  /** Where the owner goes to act on this part. */
  action: string | null;
};

export type HealthReport = {
  parts: HealthPart[];
  checkedAt: string;
};

export type ProjectsState = { projects: Project[]; rules: ProjectRule[]; taskProjects: { taskId: string; project: string }[] };
export type ProjectRangeTotals = Omit<DayAttribution, 'pieces'> & { from: string; to: string; days: (Omit<DayAttribution, 'pieces'> & { date: string })[] };

export class BtdClient {
  private captures = new Map<string, { body: string; inFlight?: Promise<BtdWriteResult> }>();
  constructor(readonly baseUrl: string, private token: string | null = null, private transport: typeof fetch = fetch) {}

  get hasToken(): boolean {
    return !!this.token;
  }

  setToken(token: string | null): void {
    if (token !== this.token) this.captures.clear();
    this.token = token;
  }

  /** The absolute URL of a server route. */
  url(path: string): string {
    return new URL(path, this.baseUrl.endsWith('/') ? this.baseUrl : `${this.baseUrl}/`).toString();
  }

  private async request<T>(path: string, init: RequestInit & { query?: Record<string, string> } = {}): Promise<T> {
    const { query, ...rest } = init;
    const url = new URL(this.url(path));
    for (const [key, value] of Object.entries(query ?? {})) url.searchParams.set(key, value);
    const headers = new Headers(rest.headers);
    headers.set('X-Btd-Platform', BTD_PLATFORM);
    if (this.token) headers.set('Authorization', `Bearer ${this.token}`);
    if (rest.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');

    const transport = this.transport;
    const response = await transport(url, { ...rest, headers });
    if (!response.ok) {
      let message = `${response.status} ${response.statusText}`;
      try {
        const body = await response.json();
        if (body?.error) message = String(body.error);
        else if (body?.message) message = String(body.message);
      } catch {
        // A body that is not JSON is not worth more than the status line.
      }
      throw new BtdApiError(response.status, message);
    }
    if (response.status === 204) return undefined as T;
    return (await response.json()) as T;
  }

  private async post<T>(path: string, body: unknown): Promise<T> {
    return this.request<T>(path, { method: 'POST', body: JSON.stringify(body) });
  }

  // ── Auth ───────────────────────────────────────────────────────────────

  /** Signs in with a name and a password. */
  async login(username: string, password: string): Promise<Session> {
    const data = await this.post<{ token: string; user?: { name?: string; nickname?: string }; expires?: string }>(
      '/api/auth/login',
      { username, password },
    );
    if (!data?.token) throw new BtdApiError(401, 'The server did not return a token.');
    this.setToken(data.token);
    return {
      token: data.token,
      name: data.user?.name ?? data.user?.nickname ?? null,
      expiresAt: data.expires ? Date.parse(data.expires) : null,
    };
  }

  /** Whether this server still needs its owner registered. */
  async authStatus(): Promise<{ registrationOpen: boolean }> {
    return this.request<{ registrationOpen: boolean }>('/api/auth/status');
  }

  /** Registers the owner; only works while the server has no account. */
  async register(username: string, password: string): Promise<Session> {
    const data = await this.post<{ token: string; user?: { name?: string }; expires?: string }>('/api/auth/register', { name: username, password });
    if (!data?.token) throw new BtdApiError(401, 'The server did not return a token.');
    this.setToken(data.token);
    return { token: data.token, name: data.user?.name ?? username, expiresAt: data.expires ? Date.parse(data.expires) : null };
  }

  // ── Access tokens and keys ─────────────────────────────────────────────

  tokens(): Promise<AccessToken[]> { return this.request<AccessToken[]>('/api/v1/btd/tokens'); }
  tokenScopes(): Promise<{ name: string; description: string }[]> { return this.request('/api/v1/btd/tokens/scopes'); }
  createToken(input: { name: string; scopes: string[]; expiresInDays: 30 | 90 | 365 | null }): Promise<AccessToken & { token: string }> {
    return this.post('/api/v1/btd/tokens/create', input);
  }
  revokeToken(id: string): Promise<{ ok: boolean }> { return this.post('/api/v1/btd/tokens/revoke', { id }); }
  aiKey(): Promise<AiKeyStatus> { return this.request<AiKeyStatus>('/api/v1/settings/ai-key'); }
  setAiKey(apiKey: string, provider: AiProvider): Promise<AiKeyStatus> { return this.post<AiKeyStatus>('/api/v1/settings/ai-key', { apiKey, provider }); }
  clearAiKey(): Promise<AiKeyStatus> { return this.post<AiKeyStatus>('/api/v1/settings/ai-key/clear', {}); }
  /** Starts writing AI reports for past days in a range; the server works through them in the background. */
  startBackfill(from: string, to: string): Promise<{ job: BackfillJob }> { return this.post('/api/v1/screen-time/report/backfill', { from, to }); }
  backfill(): Promise<{ job: BackfillJob | null }> { return this.request('/api/v1/screen-time/report/backfill'); }
  updateScreenTimeSettings(change: Record<string, unknown>): Promise<Record<string, unknown>> { return this.post('/api/v1/screen-time/settings', change); }
  serverSettings(group: 'google' | 'brief'): Promise<ServerSettings> { return this.request('/api/v1/settings/server', { query: { group } }); }
  /** null clears a saved value, so the server environment applies again. */
  setServerSettings(group: 'google' | 'brief', values: Record<string, string | boolean | number | null>): Promise<ServerSettings> {
    return this.post('/api/v1/settings/server', { group, values });
  }
  googleStatus(): Promise<GoogleStatus> { return this.request('/api/v1/google/status'); }
  googleConnect(): Promise<{ url: string }> { return this.post('/api/v1/google/connect', {}); }
  setGoogleCalendar(id: string, enabled: boolean): Promise<GoogleStatus> { return this.post('/api/v1/google/calendars', { id, enabled }); }
  syncGoogle(): Promise<GoogleStatus> { return this.post('/api/v1/google/sync', {}); }
  disconnectGoogle(): Promise<GoogleStatus> { return this.post('/api/v1/google/disconnect', {}); }
  briefStatus(date: string): Promise<BriefStatus> { return this.request('/api/v1/brief', { query: { date } }); }
  buildBrief(): Promise<BriefStatus> { return this.post('/api/v1/brief/build', {}); }
  /** The server's OpenAPI document; public, so it also loads before sign-in. */
  openApi(): Promise<OpenApiDocument> { return this.request<OpenApiDocument>('/api/openapi.json'); }

  /** Checks a token and reads the account's name. */
  async profile(): Promise<{ name: string | null }> {
    const data = await this.request<{ user?: { name?: string; nickname?: string } }>('/api/auth/profile');
    return { name: data?.user?.name ?? data?.user?.nickname ?? null };
  }

  async logout(): Promise<void> {
    try {
      await this.post('/api/auth/logout', {});
    } catch {
      // Signing out locally must work even when the server is unreachable.
    }
    this.setToken(null);
  }

  // ── Tasks ──────────────────────────────────────────────────────────────

  /** Every task of the account, page by page, and the change cursor to start from. */
  async bootstrapTasks(): Promise<{ tasks: BtdTask[]; cursor: number | null }> {
    const tasks: BtdTask[] = [];
    let afterId: number | undefined;
    let cursor: number | null = null;
    for (;;) {
      const page = await this.request<{
        protocol: number;
        cursor: number | null;
        tasks: BtdTask[];
        nextAfterId: number;
        hasMore: boolean;
      }>('/api/v1/btd/tasks', { query: afterId === undefined ? {} : { afterId: String(afterId) } });
      this.assertProtocol(page.protocol);
      if (cursor === null) cursor = page.cursor;
      tasks.push(...page.tasks);
      if (!page.hasMore) break;
      if (!Number.isInteger(page.nextAfterId) || page.nextAfterId <= (afterId ?? 0)) {
        throw new BtdApiError(502, 'The task page did not advance.');
      }
      afterId = page.nextAfterId;
    }
    return { tasks, cursor };
  }

  /** The tasks that changed after a cursor. */
  async taskChanges(cursor: number): Promise<{ cursor: number; tasks: BtdTask[]; removedIds: number[]; hasMore: boolean }> {
    const page = await this.post<{ protocol: number; cursor: number; tasks: BtdTask[]; removedIds: number[]; hasMore: boolean }>(
      '/api/v1/btd/changes',
      { cursor },
    );
    this.assertProtocol(page.protocol);
    return page;
  }

  async createTask(input: {
    title: string;
    notes?: string;
    stage?: BtdTask['stage'];
    importance?: BtdTask['importance'];
    due?: string | null;
    repeat?: string | null;
    tags?: string[];
    portableId?: string;
    parentIds?: string[];
    childIds?: string[];
  }): Promise<BtdWriteResult> {
    const key = JSON.stringify(Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined).sort(([a], [b]) => a.localeCompare(b))));
    let attempt = this.captures.get(key);
    if (!attempt) {
      attempt = { body: JSON.stringify({ operationId: crypto.randomUUID(), ...JSON.parse(key) }) };
      this.captures.set(key, attempt);
    }
    if (attempt.inFlight) return attempt.inFlight;
    const capture = attempt;
    capture.inFlight = (async () => {
      try {
        const result = await this.request<BtdWriteResult & { protocol: number }>('/api/v1/btd/task/create', { method: 'POST', body: capture.body });
        const accepted = this.unwrap(result);
        if (this.captures.get(key) === capture) this.captures.delete(key);
        return accepted;
      } catch (error) {
        // Transport errors and 5xx replies leave the outcome uncertain.
        if (error instanceof BtdApiError && error.status < 500 && error.status !== 408 && this.captures.get(key) === capture) this.captures.delete(key);
        throw error;
      } finally { capture.inFlight = undefined; }
    })();
    return capture.inFlight;
  }

  async updateTask(portableId: string, expectedRevision: number, patch: Partial<{
    title: string;
    notes: string;
    stage: BtdTask['stage'];
    importance: BtdTask['importance'];
    due: string | null;
    repeat: string | null;
  }>): Promise<BtdWriteResult> {
    const result = await this.post<BtdWriteResult & { protocol: number }>('/api/v1/btd/task/update', {
      operationId: crypto.randomUUID(),
      portableId,
      expectedRevision,
      patch,
    });
    return this.unwrap(result);
  }

  async deleteTask(portableId: string, expectedRevision: number): Promise<BtdWriteResult> {
    const result = await this.post<BtdWriteResult & { protocol: number }>('/api/v1/btd/task/delete', {
      operationId: crypto.randomUUID(),
      portableId,
      expectedRevision,
    });
    return this.unwrap(result);
  }

  async restoreTask(portableId: string, expectedRevision: number): Promise<BtdWriteResult> {
    const result = await this.post<BtdWriteResult & { protocol: number }>('/api/v1/btd/task/restore', {
      operationId: crypto.randomUUID(),
      portableId,
      expectedRevision,
    });
    return this.unwrap(result);
  }

  /** Makes `childId` a subtask of `parentId`. */
  async linkTask(childId: string, parentId: string): Promise<BtdWriteResult> {
    const result = await this.post<BtdWriteResult & { protocol: number }>('/api/v1/btd/task/link', {
      operationId: crypto.randomUUID(),
      childId,
      parentId,
    });
    return this.unwrap(result);
  }

  // ── Projects ───────────────────────────────────────────────────────────

  /** Projects (promoted tags), their rules and per-task choices. */
  projects(): Promise<ProjectsState> { return this.request('/api/v1/btd/projects'); }
  /** A projects write (promote, update, rename, demote, rules/…); the reply is the whole state. */
  projectsWrite(route: string, body: unknown): Promise<ProjectsState> { return this.post(`/api/v1/btd/projects/${route}`, body); }
  projectTotals(from: string, to: string, timeZone: string): Promise<ProjectRangeTotals> {
    return this.request('/api/v1/btd/projects/totals', { query: { from, to, timeZone } });
  }
  projectDay(date: string, timeZone: string): Promise<Omit<DayAttribution, 'pieces'>> {
    return this.request('/api/v1/btd/projects/day', { query: { date, timeZone } });
  }
  async projectSuggestions(today: string): Promise<RuleSuggestion[]> {
    return (await this.request<{ suggestions: RuleSuggestion[] }>('/api/v1/btd/projects/suggestions', { query: { today } })).suggestions;
  }
  async dismissProjectSuggestion(suggestion: Pick<RuleSuggestion, 'kind' | 'pattern' | 'project'>): Promise<void> {
    await this.post('/api/v1/btd/projects/suggestions/dismiss', { kind: suggestion.kind, pattern: suggestion.pattern, project: suggestion.project });
  }

  // ── Screen time ────────────────────────────────────────────────────────

  /** One day of screen time, or null when the server has none for it. */
  async screenTimeDay(date: string): Promise<{ totalSeconds: number; summary: unknown; spans: unknown[] } | null> {
    try {
      const day = await this.request<{ date: string; summary: unknown; spans: unknown[] }>('/api/v1/screen-time/day', {
        query: { date },
      });
      if (day.summary === null) return null;
      const summary = day.summary as { total?: number };
      if (typeof summary?.total !== 'number' || !Number.isFinite(summary.total) || !Array.isArray(day.spans)) {
        throw new BtdApiError(502, 'The screen time response is invalid.');
      }
      return { totalSeconds: summary.total, summary: day.summary, spans: day.spans };
    } catch (error) {
      if (error instanceof BtdApiError && error.status === 404) return null;
      throw error;
    }
  }

  /** The day report: computed on the server, with AI prose when it has been written. */
  async screenTimeReport(date: string): Promise<DayReportResponse> {
    const value = await this.request<DayReportResponse>('/api/v1/screen-time/report', { query: { date } });
    if (!value?.report || !Array.isArray(value.report.periods) || !Array.isArray(value.report.curve)) throw new BtdApiError(502, 'The report response is invalid.');
    return value;
  }

  /** Asks the server to write the day's prose again (three times a day at most). */
  async rewriteScreenTimeReport(date: string): Promise<DayReportResponse> {
    return this.request<DayReportResponse>('/api/v1/screen-time/report/rewrite', { method: 'POST', body: JSON.stringify({ date }) });
  }

  /** The Macs that record screen time and when they last uploaded. */
  async screenTimeDevices(): Promise<{ id: number; name: string; connected: boolean; lastUploadAt: string | null }[]> {
    const devices = await this.request<{ id: number; name: string; connected: boolean; lastUploadAt: string | null }[]>(
      '/api/v1/screen-time/devices',
    );
    if (!Array.isArray(devices)) throw new BtdApiError(502, 'The device response is invalid.');
    return devices;
  }

  /** The stored screen-time settings, when the server keeps them. */
  async screenTimeSettings(): Promise<Record<string, unknown> | null> {
    try {
      return await this.request<Record<string, unknown>>('/api/v1/screen-time/settings');
    } catch (error) {
      if (error instanceof BtdApiError && error.status === 404) return null;
      throw error;
    }
  }

  // ── Health ─────────────────────────────────────────────────────────────

  /**
   * The health of every part of the system, read from the server by asking
   * each part the question it can answer. A part that cannot be reached is
   * `unknown`, never silently fine.
   */
  async health(now = new Date()): Promise<HealthReport> {
    const parts: HealthPart[] = [];

    // The server itself: a task list that comes back is the server working.
    let tasks: BtdTask[] | null = null;
    let serverDetail = 'No answer';
    let serverStatus: HealthPart['status'] = 'bad';
    try {
      const page = await this.bootstrapTasks();
      tasks = page.tasks;
      serverStatus = 'ok';
      serverDetail = `Server reachable, protocol ${BTD_PROTOCOL_VERSION}`;
    } catch (error) {
      serverDetail = error instanceof BtdApiError ? `${error.status}: ${error.message}` : String(error);
    }
    parts.push({
      id: 'server',
      name: 'Server',
      status: serverStatus,
      detail: serverDetail,
      value: tasks === null ? null : `${tasks.length} tasks`,
      action: null,
    });

    // Authentication: the token still works for the account.
    try {
      const { name } = await this.profile();
      parts.push({
        id: 'auth',
        name: 'Sign-in',
        status: 'ok',
        detail: name ? `Signed in as ${name}` : 'Token accepted',
        value: null,
        action: null,
      });
    } catch (error) {
      parts.push({
        id: 'auth',
        name: 'Sign-in',
        status: error instanceof BtdApiError && error.status === 401 ? 'bad' : 'warn',
        detail: error instanceof BtdApiError ? `${error.status}: ${error.message}` : String(error),
        value: null,
        action: '/settings',
      });
    }

    // Task lifecycle: how much is overdue, and how much is waiting.
    if (tasks) {
      const open = tasks.filter((t) => t.stage !== 'done' && !t.deletedAt);
      const overdue = open.filter((t) => t.due && t.due < todayKey(now)).length;
      parts.push({
        id: 'tasks',
        name: 'Tasks',
        status: overdue > 0 ? 'warn' : 'ok',
        detail: overdue > 0 ? `${overdue} overdue` : 'Nothing overdue',
        value: `${open.length} open`,
        action: '/tasks',
      });
    }

    // Screen time: the Mac that records it, and whether it has spoken today.
    try {
      const devices = await this.screenTimeDevices();
      const today = await this.screenTimeDay(todayKey(now));
      if (!devices.length) {
        parts.push({
          id: 'screentime',
          name: 'Screen time',
          status: 'unknown',
          detail: 'No Mac is recording yet',
          value: null,
          action: '/settings',
        });
      } else {
        const recording = devices.filter((d) => d.connected);
        const stale = !recording.length || recording.every((d) => !d.lastUploadAt || !Number.isFinite(Date.parse(d.lastUploadAt)) || Date.parse(d.lastUploadAt) < now.valueOf() - 86_400_000);
        parts.push({
          id: 'screentime',
          name: 'Screen time',
          status: stale ? 'warn' : 'ok',
          detail: stale
            ? `${devices.map((d) => d.name).join(', ')} has not uploaded today`
            : `${recording.map((d) => d.name).join(', ')} uploaded recently`,
          value: today ? formatDuration(today.totalSeconds) : null,
          action: '/screentime',
        });
      }
    } catch (error) {
      parts.push({
        id: 'screentime',
        name: 'Screen time',
        status: 'unknown',
        detail: error instanceof BtdApiError ? `${error.status}: ${error.message}` : String(error),
        value: null,
        action: '/screentime',
      });
    }

    // Settings: the account's own configuration, and whether it answers.
    try {
      const settings = await this.screenTimeSettings();
      const goal = settings?.dailyGoalMinutes;
      parts.push({
        id: 'settings',
        name: 'Settings',
        status: settings === null ? 'unknown' : 'ok',
        detail: settings === null ? 'Settings are unavailable' : typeof goal === 'number' ? `Daily goal ${goal} minutes` : 'Loaded',
        value: settings === null ? null : typeof goal === 'number' ? `${goal} min` : 'Ready',
        action: '/settings',
      });
    } catch (error) {
      parts.push({
        id: 'settings',
        name: 'Settings',
        status: 'unknown',
        detail: error instanceof BtdApiError ? `${error.status}: ${error.message}` : String(error),
        value: null,
        action: '/settings',
      });
    }

    return { parts, checkedAt: now.toISOString() };
  }

  // ── Helpers ────────────────────────────────────────────────────────────

  private assertProtocol(protocol: number): void {
    if (protocol !== BTD_PROTOCOL_VERSION) {
      throw new BtdApiError(409, `This server speaks btd protocol ${protocol}, this client speaks ${BTD_PROTOCOL_VERSION}.`);
    }
  }

  /** Turns a conflict response into an exception, so callers can catch one thing. */
  private unwrap(result: BtdWriteResult & { protocol: number }): BtdWriteResult {
    this.assertProtocol(result.protocol);
    if (!result.ok) throw new BtdConflictError(result.conflict);
    return result;
  }
}

/** Today in the account's own calendar, `YYYY-MM-DD`. */
export function todayKey(now = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

/** Seconds as `3h 20m`, or `12m` under an hour. */
export function formatDuration(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.round((total % 3600) / 60);
  if (!hours) return `${minutes}m`;
  if (!minutes) return `${hours}h`;
  return `${hours}h ${minutes}m`;
}
