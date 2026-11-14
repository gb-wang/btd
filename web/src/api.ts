/**
 * The btd server client.
 *
 * The web client is thin: it holds no store of its own. Tasks are work items,
 * read here through the server's older `/v1/plane/*` routes until the React UI
 * replaces this client; projects, the timer and screen time sit beside them.
 */
import type { DayAttribution, Project, ProjectRule, RuleSuggestion } from '@btd/shared/projects';
import type { PlaneFeed, PlaneItem, PlanePriority, PlaneProject } from '@btd/shared/plane';
import type { Label, State, WorkItem, WorkItemActivity, WorkItemFeed } from '@btd/shared/work-items';
import type { ScreenDayReport } from '@btd/shared/screen-report';
import type { AgentActivity, AgentMemory, AgentMessagesPage, AgentProfile, AgentSession, AgentSkill, AgentStreamEvent, AgentsSettings, AgentsStatus, KanbanBoard, KanbanTask, KanbanTaskDetail } from '@btd/shared/agents';
import type { RakazoStatus } from '@btd/shared/rakazo';

export const BTD_PLATFORM = 'web';
/** An access token as the server makes them, so a pasted one can be told from a password. */
export const isAccessToken = (value: string) => /^btd_[0-9a-f-]{32,}$/i.test(value.trim());

export type PlaneItemPatch = Partial<{ title: string; due: string | null; start: string | null; priority: PlanePriority; stateId: string; done: boolean }>;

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

/** A project timer session as the server keeps it (server/src/timer.ts). */
export type TimerSession = {
  id: string; project: string | null; itemId: string | null; title: string; deviceId: string;
  startedAt: string; endedAt: string | null; status: 'running' | 'paused' | 'stopped';
  lastHeartbeatAt: string; stopReason: null | 'manual' | 'disconnected' | 'taskChanged'; pauseReason?: null | 'manual' | 'away';
  segments: { start: string; end: string | null }[]; revision: number;
};
export type TimerState = { serverNow: string; heartbeatSeconds: number; leaseSeconds: number; active: TimerSession | null; sessions: TimerSession[] };

export class BtdApiError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
    this.name = 'BtdApiError';
  }
}

/** A write the server refused because the task moved on (D11). */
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

export type ProjectsState = { projects: Project[]; rules: ProjectRule[] };
export type ProjectRangeTotals = Omit<DayAttribution, 'pieces'> & { from: string; to: string; days: (Omit<DayAttribution, 'pieces'> & { date: string })[] };

export class BtdClient {
  constructor(readonly baseUrl: string, private token: string | null = null, private transport: typeof fetch = fetch) {}

  get hasToken(): boolean {
    return !!this.token;
  }

  setToken(token: string | null): void {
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

  /**
   * Signs in with an access token made in Settings › Access & API, for when a password is
   * not to hand. The token must at least read work items, or every page would be refused.
   */
  async useToken(token: string): Promise<Session> {
    this.setToken(token);
    try {
      const { name } = await this.profile();
      await this.timerState();
      return { token, name, expiresAt: null };
    } catch (error) {
      this.setToken(null);
      if (error instanceof BtdApiError && error.status === 401) throw new BtdApiError(401, 'That access token is not valid, or it has expired.');
      if (error instanceof BtdApiError && error.status === 403) throw new BtdApiError(403, 'That access token cannot read work items. Make one with the “Mac or iPhone app” preset.');
      throw error;
    }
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

  // ── Work items ─────────────────────────────────────────────────────────

  /** Work items with the projects, states and labels to draw them. */
  workItems(query: Record<string, string> = {}): Promise<WorkItemFeed> { return this.request('/api/v1/work-items', { query }); }
  workItem(id: string): Promise<{ item: WorkItem; sub_items: WorkItem[]; activity: WorkItemActivity[] }> { return this.request('/api/v1/work-items/item', { query: { id } }); }
  /** create, update, archive, restore or delete. */
  workItemWrite(action: 'create' | 'update' | 'archive' | 'restore', body: unknown): Promise<{ item: WorkItem }> { return this.post(`/api/v1/work-items/${action}`, body); }
  deleteWorkItem(id: string): Promise<{ ok: true }> { return this.post('/api/v1/work-items/delete', { id }); }
  stateWrite(action: 'create' | 'update', body: unknown): Promise<{ state: State }> { return this.post(`/api/v1/work-items/states/${action}`, body); }
  labelWrite(action: 'create' | 'update', body: unknown): Promise<{ label: Label }> { return this.post(`/api/v1/work-items/labels/${action}`, body); }

  /**
   * Calls `onDirty` each time the server says something changed, until `signal` aborts.
   * Resolves when the stream ends; the caller reconnects. Read with fetch so the bearer
   * token travels in a header, which EventSource cannot do.
   */
  async listen(onDirty: () => void, signal: AbortSignal): Promise<void> {
    const headers = new Headers({ 'X-Btd-Platform': BTD_PLATFORM, Accept: 'text/event-stream' });
    if (this.token) headers.set('Authorization', `Bearer ${this.token}`);
    const response = await this.transport(new URL(this.url('/api/v1/events')), { headers, signal });
    if (!response.ok || !response.body) throw new BtdApiError(response.status, 'The change stream is not available');
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return;
      buffer += value;
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) if (line.startsWith('event:') && line.slice(6).trim() === 'dirty') onDirty();
    }
  }

  /** Events, weather, screen time and score for each local day in a range (at most 62 days). */
  calendarDays(from: string, to: string, timeZone: string): Promise<{ days: import('./ui/calendar/model').CalendarDay[] }> {
    return this.request('/api/v1/calendar/days', { query: { from, to, timeZone } });
  }

  /** Google Calendar events overlapping a range of local days, with no length limit: the server's whole copy when the range is wide. */
  calendarEvents(from: string, to: string): Promise<{ events: import('./ui/calendar/model').CalendarEvent[] }> {
    return this.request('/api/v1/calendar/events', { query: { from, to } });
  }

  // ── Project timer ──────────────────────────────────────────────────────

  timerState(): Promise<TimerState> { return this.request('/api/v1/btd/timer/state'); }
  /** Starts on a project, optionally a work item or a note; the same project and item today continues today's session. */
  timerStart(input: { deviceId: string; project: string; itemId?: string | null; title?: string; timeZone: string }): Promise<TimerState> {
    return this.post('/api/v1/btd/timer/start', { operationId: crypto.randomUUID(), ...input });
  }
  timerAction(action: 'pause' | 'resume' | 'stop', sessionId: string, deviceId: string, reason?: 'away'): Promise<TimerState> {
    return this.post(`/api/v1/btd/timer/${action}`, { operationId: crypto.randomUUID(), sessionId, deviceId, ...(reason ? { reason } : {}) });
  }
  /** Keeps a running session leased to this device; the server pauses it as away 35 seconds after the last one. */
  timerHeartbeat(sessionId: string, deviceId: string): Promise<TimerState> { return this.post('/api/v1/btd/timer/heartbeat', { sessionId, deviceId }); }

  // ── Work items (older shape) ───────────────────────────────────────────────────

  /** Every open work item, with the projects switched on and the state of the mirror. */
  planeItems(): Promise<PlaneFeed> { return this.request('/api/v1/plane/items'); }
  /** Items due, starting or finished in a range of local days. */
  planeRange(from: string, to: string): Promise<PlaneFeed> { return this.request('/api/v1/plane/items', { query: { from, to } }); }
  async createPlaneItem(input: { projectId: string; title: string; due?: string | null; start?: string | null; priority?: PlanePriority }): Promise<PlaneItem> {
    return (await this.post<{ item: PlaneItem }>('/api/v1/plane/item/create', input)).item;
  }
  async updatePlaneItem(id: string, patch: PlaneItemPatch): Promise<PlaneItem> {
    return (await this.post<{ item: PlaneItem }>('/api/v1/plane/item/update', { id, ...patch })).item;
  }

  // ── Projects ───────────────────────────────────────────────────────────

  /** Projects and their rules. */
  projects(): Promise<ProjectsState> { return this.request('/api/v1/btd/projects'); }
  /** A projects write (promote, update, rename, demote, rules/…); the reply is the whole state. */
  projectsWrite(route: string, body: unknown): Promise<ProjectsState> { return this.post(`/api/v1/btd/projects/${route}`, body); }
  projectTotals(from: string, to: string, timeZone: string): Promise<ProjectRangeTotals> {
    return this.request('/api/v1/btd/projects/totals', { query: { from, to, timeZone } });
  }
  projectDay(date: string, timeZone: string): Promise<Omit<DayAttribution, 'pieces'>> {
    return this.request('/api/v1/btd/projects/day', { query: { date, timeZone } });
  }
  /** A day's attribution with its pieces: each stretch of time and the project it went to. */
  projectDayPieces(date: string, timeZone: string): Promise<DayAttribution> {
    return this.request('/api/v1/btd/projects/day', { query: { date, timeZone } });
  }

  // ── Screen time, whole ─────────────────────────────────────────────────

  /** One recorded day as the server keeps it: summary, spans, blocks and insights; summary is null when nothing was recorded. */
  screenDay(date: string): Promise<import('./ui/screen/model').ScreenDay> { return this.request('/api/v1/screen-time/day', { query: { date } }); }
  /** Each recorded day's summary in a range. */
  screenOverview(from: string, to: string): Promise<{ days: import('./ui/screen/model').ScreenOverviewDay[] }> {
    return this.request('/api/v1/screen-time/overview', { query: { from, to } });
  }
  /** App icons as base64 PNG by bundle id; unknown ids are left out. */
  screenIcons(bundleIds: string[]): Promise<Record<string, string>> { return this.post('/api/v1/screen-time/icons/get', { bundleIds }); }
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

  // ── Agents (Hermes) ────────────────────────────────────────────────────

  agentsStatus(): Promise<AgentsStatus> { return this.request('/api/v1/agents/status'); }
  /** The rakazo instance the Agents tab frames (server/src/rakazo). */
  rakazoStatus(): Promise<RakazoStatus> { return this.request('/api/v1/agents/rakazo'); }
  agentProfiles(): Promise<{ profiles: AgentProfile[] }> { return this.request('/api/v1/agents/profiles'); }
  /** Chats across every bot, or one bot's; newest activity first. */
  agentSessions(query: { profile?: string; limit?: number; offset?: number; sources?: string } = {}): Promise<{ sessions: AgentSession[]; hasMore: boolean; offset: number; errors: { profile: string; message: string }[] }> {
    return this.request('/api/v1/agents/sessions', { query: Object.fromEntries(Object.entries(query).filter(([, v]) => v !== undefined).map(([k, v]) => [k, String(v)])) });
  }
  agentSession(profile: string, id: string): Promise<{ session: AgentSession }> { return this.request('/api/v1/agents/session', { query: { profile, id } }); }
  createAgentSession(profile: string, title?: string): Promise<{ session: AgentSession }> { return this.post('/api/v1/agents/sessions/create', { profile, ...(title ? { title } : {}) }); }
  updateAgentSession(profile: string, id: string, patch: { title?: string; endReason?: string }): Promise<{ session: AgentSession }> { return this.post('/api/v1/agents/sessions/update', { profile, id, ...patch }); }
  deleteAgentSession(profile: string, id: string): Promise<{ ok: true }> { return this.post('/api/v1/agents/sessions/delete', { profile, id }); }
  /** A page of history (oldest first); `after` polls for rows past a cursor, `offset` pages older. */
  agentMessages(profile: string, id: string, query: { limit?: number; offset?: number; after?: number; includeCompacted?: boolean } = {}): Promise<AgentMessagesPage> {
    const q: Record<string, string> = { profile, id };
    if (query.limit) q.limit = String(query.limit); if (query.offset) q.offset = String(query.offset); if (query.after !== undefined) q.after = String(query.after); if (query.includeCompacted) q.includeCompacted = '1';
    return this.request('/api/v1/agents/messages', { query: q });
  }
  /** Runs one turn, calling `onEvent` for every server-sent event until the stream ends or `signal` aborts. */
  async agentChat(input: { profile: string; id: string; message: string; images?: string[]; idempotencyKey: string }, onEvent: (event: AgentStreamEvent) => void, signal?: AbortSignal): Promise<void> {
    const headers = new Headers({ 'X-Btd-Platform': BTD_PLATFORM, Accept: 'text/event-stream', 'Content-Type': 'application/json' });
    if (this.token) headers.set('Authorization', `Bearer ${this.token}`);
    const transport = this.transport;
    const response = await transport(new URL(this.url('/api/v1/agents/chat')), { method: 'POST', headers, body: JSON.stringify(input), signal });
    if (!response.ok) {
      let message = `${response.status} ${response.statusText}`;
      try { const body = await response.json(); if (body?.error) message = String(body.error); } catch { /* not JSON */ }
      throw new BtdApiError(response.status, message);
    }
    if (!response.body) throw new BtdApiError(502, 'The turn returned no stream');
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = '';
    const emit = (block: string) => {
      let event = 'message'; const data: string[] = [];
      for (const line of block.split('\n')) { if (line.startsWith('event:')) event = line.slice(6).trim(); else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, '')); }
      if (!data.length) return;
      try { const parsed = JSON.parse(data.join('\n')); if (parsed && typeof parsed === 'object') onEvent({ event, data: parsed as Record<string, unknown> }); } catch { /* a frame that is not JSON */ }
    };
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += value.replace(/\r\n/g, '\n');
      let index: number;
      while ((index = buffer.indexOf('\n\n')) >= 0) { emit(buffer.slice(0, index)); buffer = buffer.slice(index + 2); }
    }
    if (buffer.trim()) emit(buffer);
  }
  agentRun(profile: string, runId: string): Promise<Record<string, unknown>> { return this.request('/api/v1/agents/run', { query: { profile, runId } }); }
  stopAgentRun(profile: string, runId: string): Promise<Record<string, unknown>> { return this.post('/api/v1/agents/run/stop', { profile, runId }); }
  steerAgentRun(profile: string, runId: string, message: string): Promise<Record<string, unknown>> { return this.post('/api/v1/agents/run/steer', { profile, runId, message }); }
  answerAgentApproval(profile: string, runId: string, choice: 'once' | 'session' | 'always' | 'deny', requestId?: string): Promise<Record<string, unknown>> {
    return this.post('/api/v1/agents/run/approval', { profile, runId, choice, ...(requestId ? { requestId } : {}) });
  }
  answerAgentClarify(profile: string, runId: string, requestId: string, answer: string, executionGeneration?: number): Promise<Record<string, unknown>> {
    return this.post('/api/v1/agents/run/clarify', { profile, runId, requestId, answer, ...(executionGeneration !== undefined ? { executionGeneration } : {}) });
  }
  agentActivity(profile: string): Promise<AgentActivity> { return this.request('/api/v1/agents/activity', { query: { profile } }); }
  agentKanban(profile: string, board?: string): Promise<KanbanBoard> { return this.request('/api/v1/agents/kanban', { query: { profile, ...(board ? { board } : {}) } }); }
  agentKanbanTask(profile: string, id: string, board?: string): Promise<KanbanTaskDetail> { return this.request('/api/v1/agents/kanban/task', { query: { profile, id, ...(board ? { board } : {}) } }); }
  createKanbanTask(input: { profile: string; board?: string; title: string; body?: string; priority?: number; assignee?: string; triage?: boolean }): Promise<{ task: KanbanTask }> { return this.post('/api/v1/agents/kanban/create', input); }
  updateKanbanTask(input: { profile: string; board?: string; id: string; status?: string; title?: string; body?: string; priority?: number; assignee?: string | null; result?: string; blockReason?: string }): Promise<{ task: KanbanTask }> { return this.post('/api/v1/agents/kanban/update', input); }
  commentKanbanTask(profile: string, id: string, body: string, board?: string): Promise<KanbanTaskDetail> { return this.post('/api/v1/agents/kanban/comment', { profile, id, body, ...(board ? { board } : {}) }); }
  deleteKanbanTask(profile: string, id: string, board?: string): Promise<{ ok: true }> { return this.post('/api/v1/agents/kanban/delete', { profile, id, ...(board ? { board } : {}) }); }
  agentMemory(profile: string): Promise<AgentMemory> { return this.request('/api/v1/agents/memory', { query: { profile } }); }
  setAgentSoul(profile: string, content: string): Promise<AgentMemory> { return this.post('/api/v1/agents/memory/soul', { profile, content }); }
  agentSkills(profile: string): Promise<{ skills: AgentSkill[] }> { return this.request('/api/v1/agents/skills', { query: { profile } }); }
  /** A media file a reply points at, as a Blob (the token travels in a header, so an <img src> cannot fetch it). */
  async agentMedia(profile: string, path: string): Promise<Blob> {
    const headers = new Headers({ 'X-Btd-Platform': BTD_PLATFORM });
    if (this.token) headers.set('Authorization', `Bearer ${this.token}`);
    const url = new URL(this.url('/api/v1/agents/media')); url.searchParams.set('profile', profile); url.searchParams.set('path', path);
    const transport = this.transport;
    const response = await transport(url, { headers });
    if (!response.ok) { let message = `${response.status}`; try { message = String((await response.json()).error ?? message); } catch { /* no body */ } throw new BtdApiError(response.status, message); }
    return response.blob();
  }
  /** Keeps a file on the server for a turn; the answer's `url` goes into the message as `[Attached file: <url>]`. */
  async uploadAgentFile(profile: string, file: Blob, name: string, signal?: AbortSignal): Promise<{ id: string; name: string; type: string; size: number; url: string }> {
    const headers = new Headers({ 'X-Btd-Platform': BTD_PLATFORM, 'Content-Type': file.type || 'application/octet-stream' });
    if (this.token) headers.set('Authorization', `Bearer ${this.token}`);
    const url = new URL(this.url('/api/v1/agents/upload')); url.searchParams.set('profile', profile); url.searchParams.set('name', name);
    const transport = this.transport;
    const response = await transport(url, { method: 'POST', headers, body: file, signal });
    if (!response.ok) { let message = `${response.status} ${response.statusText}`; try { message = String((await response.json()).error ?? message); } catch { /* no body */ } throw new BtdApiError(response.status, message); }
    return (await response.json() as { file: { id: string; name: string; type: string; size: number; url: string } }).file;
  }
  agentsSettings(): Promise<AgentsSettings> { return this.request('/api/v1/settings/agents'); }
  setAgentsConnection(values: { apiUrl?: string | null; dashboardUrl?: string | null; dashboardToken?: string | null; mediaRoots?: string[] | null }): Promise<AgentsSettings> { return this.post('/api/v1/settings/agents', values); }
  setAgentProfile(input: { name: string; label?: string; description?: string; color?: string; key?: string | null }): Promise<AgentsSettings> { return this.post('/api/v1/settings/agents/profile', input); }
  removeAgentProfile(name: string): Promise<AgentsSettings> { return this.post('/api/v1/settings/agents/profile/remove', { name }); }

  // ── Health ─────────────────────────────────────────────────────────────

  /**
   * The health of every part of the system, read from the server by asking
   * each part the question it can answer. A part that cannot be reached is
   * `unknown`, never silently fine.
   */
  async health(now = new Date()): Promise<HealthReport> {
    const parts: HealthPart[] = [];

    // The server itself.
    let feed: PlaneFeed | null = null;
    let serverDetail = 'No answer';
    let serverStatus: HealthPart['status'] = 'bad';
    try {
      feed = await this.planeItems();
      serverStatus = 'ok';
      serverDetail = 'Server reachable';
    } catch (error) {
      serverDetail = error instanceof BtdApiError ? `${error.status}: ${error.message}` : String(error);
    }
    parts.push({ id: 'server', name: 'Server', status: serverStatus, detail: serverDetail, value: null, action: null });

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

    // Work items: how much is overdue.
    if (feed) {
      const overdue = feed.items.filter((t) => t.due && t.due < todayKey(now)).length;
      parts.push({ id: 'tasks', name: 'Work items', status: overdue > 0 ? 'warn' : 'ok', detail: overdue > 0 ? `${overdue} overdue` : 'Nothing overdue',
        value: `${feed.items.length} open`, action: '/tasks' });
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
