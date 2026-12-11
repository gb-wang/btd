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
import type { Home, Importance, Note, NotesDay } from '@btd/shared/goals';
/** `due.days` are days before the due date (0 is the day itself), `due.hour` the local hour; null is off. */
export type NotificationSettings = { due: { days: number[]; hour: number } | null };
import type { ScreenDayReport } from '@btd/shared/screen-report';
import type { Goal } from '@btd/shared/goals';

export const BTD_PLATFORM = 'web';
/** An access token as the server makes them, so a pasted one can be told from a password. */
export const isAccessToken = (value: string) => /^btd_[0-9a-f-]{32,}$/i.test(value.trim());

export type PlaneItemPatch = Partial<{ title: string; due: string | null; start: string | null; priority: PlanePriority; stateId: string; done: boolean }>;

export type DayReportResponse = { report: ScreenDayReport; status: 'ready' | 'off'; error: string | null };

export type AccessToken = { id: string; preview: string; name: string; kind: 'session' | 'token'; scopes: string[]; createdAt: string | null
  lastUsedAt: string | null; expiresAt: string | null; current?: boolean
  /** "btd_…" and the secret's last 4 characters; null for older tokens and browser sessions. */
  hint?: string | null; lastUsedVia?: 'web' | 'api' | 'mcp' | 'recorder' | null };
import type { MailRules } from '../../shared/lib/mailRules';
import type { BulkAction, DraftInput, InboxResponse, InboxRow, MailChanges, MailContact, MailSettings, MailStep, MailDraft, MailLabel, MailStatus, MailSyncError, MailUpload, OutboxItem, ThreadResponse } from './ui/mail/model';
/** A list route may answer with the array or with it under a key. */
const listOf = <T>(value: unknown, key: string): T[] => Array.isArray(value) ? value as T[] : ((value as Record<string, T[]> | null)?.[key] ?? []);
export type TokenActivity = { at: string; via: string; action: string; status: number };
export type DataSummary = { generatedAt: string; databaseBytes: number; kinds: { kind: string; label: string; count: number; newest: string | null; api: boolean; mcp: boolean }[] };
export type McpTool = { name: string; title: string; description: string; scope: string; readOnly: boolean; destructive: boolean };
export type ServerField = { key: string; label: string; help: string; type: 'text' | 'secret' | 'number' | 'toggle' | 'textarea' | 'zone'
  placeholder: string | null; source: 'settings' | 'server' | null; value: string | null; preview: string | null };
export type ServerSettings = { group: 'google' | 'owner'; fields: ServerField[] };
export type GoogleStatus = { configured: boolean; redirectUri: string | null; connected: boolean; email: string | null; syncedAt: string | null; error: string | null
  /** Gmail on the same Google connection (cards/17.md A); absent on servers before mail. */
  gmail?: { granted: boolean; syncedAt: string | null; error: string | null; threads: number; canModify?: boolean; needsReconnect?: boolean; syncing?: boolean; lastError?: MailSyncError | null
    progress?: { done: number; total: number } | null; retryAt?: string | null };
  /** Card 23: Google granted the calendar; `connected` only says a Google account is linked. */
  calendar?: { granted: boolean };
  /** Whether Google granted editing; an account connected read-only must connect again. */
  canWrite?: boolean;
  /** Whether Google granted Google Tasks, and the Workspace room directory. */
  canTasks?: boolean; canRooms?: boolean;
  /** Minutes before a timed event that btd's apps notify; null is off. */
  reminderMinutes?: number | null;
  /** `google`: each event's own Google reminders instead of `reminderMinutes`. */
  reminderSource?: 'google' | 'btd';
  calendars: { id: string; name: string; color: string; googleColor?: string; custom?: boolean; primary: boolean; enabled: boolean; writable?: boolean }[] };
/** An event as btd sends it to Google: days for all day (end is the day after the last), else ISO times. */
export type EventDraft = { calendarId: string; title: string; allDay: boolean; start: string; end: string; location?: string | null; description?: string | null
  /** Focus time, out of office or working location; on create only. */
  kind?: 'event' | 'focusTime' | 'outOfOffice' | 'workingLocation';
  /** The whole list of guests and rooms. */
  attendees?: { email: string; optional?: boolean; resource?: boolean }[];
  addMeet?: boolean; timeZone?: string; notify?: boolean;
  autoDecline?: { mode: 'all' | 'new' | 'none'; message?: string | null };
  workingLocation?: { type: 'home' | 'office' | 'custom'; label?: string | null }
  /** Minutes before to remind, up to five; null goes back to the calendar's own. */
  reminders?: number[] | null;
  /** The work item this event is a block of time for; on create only. */
  item?: string };
/** A booking link (server/src/booking.ts): hours are seven lists of [start, end] windows, Sunday first. */
export type BookingLink = { id: string; slug: string; title: string; description: string | null; host: string | null; durations: number[]; timeZone: string;
  hours: [string, string][][]; buffer: number; notice: number; horizon: number; dailyLimit: number | null; calendarId: string; addMeet: boolean; enabled: boolean; createdAt: string
  /** Requests wait for the owner's approval. */
  approve?: boolean };
export type BookingRecord = { id: string; linkId: string; linkTitle: string; eventId: string; calendarId: string; start: string; end: string; name: string; email: string; note: string | null; createdAt: string
  status: 'confirmed' | 'pending' | 'declined' | 'cancelled'; changedAt?: string };
export type Room = { email: string; name: string; building: string | null; floor: string | null; capacity: number | null; features: string[] };
export type FreeBusy = { from: string; to: string; people: { email: string; busy: { start: string; end: string }[]; unknown?: string }[] };
export type TaskDraft = { listId?: string; title?: string; notes?: string | null; due?: string | null; done?: boolean };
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
   * Signs in with an access token made in Settings › Connections, for when a password is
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

  /** Everything this account keeps, as one zip, and the name the server gave it. Needs a full access session. */
  async exportData(): Promise<{ blob: Blob; filename: string }> {
    const headers = new Headers({ 'X-Btd-Platform': BTD_PLATFORM });
    if (this.token) headers.set('Authorization', `Bearer ${this.token}`);
    const transport = this.transport; // Called unbound, as the browser's fetch requires.
    const response = await transport(new URL(this.url('/api/v1/export')), { headers });
    if (!response.ok) {
      const body = await response.json().catch(() => null) as { error?: string } | null;
      throw new BtdApiError(response.status, body?.error ?? `${response.status} ${response.statusText}`);
    }
    const filename = /filename="([^"]+)"/.exec(response.headers.get('Content-Disposition') ?? '')?.[1] ?? 'btd-export.zip';
    return { blob: await response.blob(), filename };
  }

  // ── Access tokens and keys ─────────────────────────────────────────────

  tokens(): Promise<AccessToken[]> { return this.request<AccessToken[]>('/api/v1/btd/tokens'); }
  tokenScopes(): Promise<{ name: string; description: string }[]> { return this.request('/api/v1/btd/tokens/scopes'); }
  createToken(input: { name: string; scopes: string[]; expiresInDays: 30 | 90 | 365 | null }): Promise<AccessToken & { token: string }> {
    return this.post('/api/v1/btd/tokens/create', input);
  }
  revokeToken(id: string): Promise<{ ok: boolean }> { return this.post('/api/v1/btd/tokens/revoke', { id }); }
  updateToken(input: { id: string; name?: string; scopes?: string[]; expiresInDays?: 30 | 90 | 365 | null }): Promise<AccessToken> {
    return this.post('/api/v1/btd/tokens/update', input);
  }
  /** Ends every other browser session; named tokens are refused. */
  revokeSessions(): Promise<{ revoked: number }> { return this.post('/api/v1/btd/tokens/revoke-sessions', {}); }
  /** Writes and MCP tool calls made with a token, newest first. */
  async tokenActivity(id: string, limit = 50): Promise<TokenActivity[]> {
    return (await this.request<{ items: TokenActivity[] }>('/api/v1/btd/tokens/activity', { query: { id, limit: String(limit) } })).items;
  }
  // ── Mail (cards/17.md E), read only copy of Gmail ──────────────────────
  mailStatus(): Promise<MailStatus> { return this.request('/api/v1/mail/status'); }
  mailInbox(q = ''): Promise<InboxResponse> { return this.request('/api/v1/mail/inbox', q.trim() ? { query: { q: q.trim() } } : {}); }
  mailThread(id: string): Promise<ThreadResponse> { return this.request('/api/v1/mail/thread', { query: { id } }); }
  mailDone(id: string): Promise<unknown> { return this.post('/api/v1/mail/done', { id }); }
  mailUndone(id: string): Promise<unknown> { return this.post('/api/v1/mail/undone', { id }); }
  mailPin(email: string, pinned: boolean): Promise<unknown> { return this.post('/api/v1/mail/pin', { email, pinned }); }
  mailSync(): Promise<unknown> { return this.post('/api/v1/mail/sync', {}); }
  mailChanges(since: string): Promise<MailChanges> { return this.request('/api/v1/mail/changes', { query: { since } }); }
  /** Card 24 D: one message's sanitized HTML; images=0 swaps proxied images for a blank GIF (card 25 Ask first). */
  mailHtml(id: string, images: boolean): Promise<{ html: string | null; tooBig: boolean; images: number }> {
    return this.request(`/api/v1/mail/messages/${encodeURIComponent(id)}/html`, { query: { images: images ? '1' : '0' } });
  }
  // ── Mail changes in Gmail (cards/19.md B to D); each answers the updated row or thread ──
  mailArchive(id: string, archived = true): Promise<unknown> { return this.post(`/api/v1/mail/${archived ? 'archive' : 'unarchive'}`, { id }); }
  mailRead(id: string, read: boolean): Promise<unknown> { return this.post('/api/v1/mail/read', { id, read }); }
  mailStar(id: string, starred: boolean): Promise<unknown> { return this.post('/api/v1/mail/star', { id, starred }); }
  mailLabel(id: string, add: string[], remove: string[]): Promise<unknown> { return this.post('/api/v1/mail/labels', { id, add, remove }); }
  async mailLabels(): Promise<MailLabel[]> { return listOf<MailLabel>(await this.request('/api/v1/mail/labels'), 'labels'); }
  mailTrash(id: string, trashed = true): Promise<unknown> { return this.post(`/api/v1/mail/${trashed ? 'trash' : 'untrash'}`, { id }); }
  mailSnooze(id: string, until: string | null): Promise<unknown> { return until ? this.post('/api/v1/mail/snooze', { id, until }) : this.post('/api/v1/mail/unsnooze', { id }); }
  mailFolders(): Promise<{slug:string; name:string; unread:number; total:number}[]> { return this.request('/api/v1/mail/folders'); }
  mailRules(): Promise<MailRules> { return this.request('/api/v1/mail/rules'); }
  saveMailRules(rules: MailRules): Promise<MailRules> { return this.request('/api/v1/mail/rules', {method:'PUT', body:JSON.stringify(rules)}); }
  importMailRules(rules: unknown): Promise<{rules:MailRules; added:string[]; skipped:string[]}> { return this.post('/api/v1/mail/rules/import',rules); }
  startMailBackfill(): Promise<unknown> { return this.post('/api/v1/mail/backfill',{}); }
  async mailFolder(name: string): Promise<InboxRow[]> { return listOf<InboxRow>(await this.request('/api/v1/mail/folder', { query: { name } }), 'rows'); }
  async mailDrafts(): Promise<MailDraft[]> { return listOf<MailDraft>(await this.request('/api/v1/mail/drafts'), 'drafts'); }
  mailSaveDraft(draft: DraftInput): Promise<MailDraft> { return this.post('/api/v1/mail/drafts', draft); }
  mailDeleteDraft(id: string): Promise<unknown> { return this.post('/api/v1/mail/drafts/delete', { id }); }
  /** Held 10 s (or until sendAt) on the server; cancel before then keeps it unsent. */
  mailSend(input: Partial<DraftInput> & { draftId?: string; sendAt?: string }): Promise<{ outboxId: string; sendAt: string }> { return this.post('/api/v1/mail/send', input); }
  mailCancelSend(outboxId: string): Promise<unknown> { return this.post('/api/v1/mail/send/cancel', { outboxId }); }
  async mailOutbox(): Promise<OutboxItem[]> { return listOf<OutboxItem>(await this.request('/api/v1/mail/outbox'), 'items'); }
  // ── Card 28: triage ──
  mailAside(id: string, aside: boolean): Promise<unknown> { return this.post('/api/v1/mail/aside', { id, aside }); }
  /** Card 30: restored is the threads an unblock returned to the inbox. */
  mailSender(email: string, status: 'allowed' | 'blocked' | 'new'): Promise<{ ok: true; email: string; status: string; restored: string[] }> { return this.post('/api/v1/mail/senders', { email, status }); }
  mailRemind(id: string, at: string | null): Promise<unknown> { return this.post('/api/v1/mail/remind', { id, at }); }
  mailDue(id: string, date: string | null, time?: string): Promise<unknown> { return this.post('/api/v1/mail/due', time ? { id, date, time } : { id, date }); }
  mailSteps(id: string, steps: MailStep[]): Promise<unknown> { return this.post('/api/v1/mail/steps', { id, steps }); }
  mailBulk(ids: string[], action: BulkAction, params?: { add?: string[]; remove?: string[]; until?: string }): Promise<{ results: { id: string; ok: boolean; error?: string }[]; undo: string }> {
    return this.post('/api/v1/mail/bulk', params ? { ids, action, params } : { ids, action });
  }
  mailBulkUndo(token: string): Promise<unknown> { return this.post('/api/v1/mail/bulk/undo', { token }); }
  mailSettings(): Promise<MailSettings> { return this.request('/api/v1/mail/settings'); }
  mailSetSettings(s: MailSettings): Promise<MailSettings> { return this.request('/api/v1/mail/settings', { method: 'PUT', body: JSON.stringify(s) }); }
  // ── Card 26: files, signature and recipient suggestions ──
  /** One file per call; XHR so the chip can show upload progress (0 to 1). */
  mailUpload(file: File, progress?: (done: number) => void): Promise<MailUpload> {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', this.url('/api/v1/mail/uploads'));
      xhr.setRequestHeader('X-Btd-Platform', BTD_PLATFORM);
      if (this.token) xhr.setRequestHeader('Authorization', `Bearer ${this.token}`);
      xhr.upload.onprogress = (e) => { if (e.lengthComputable) progress?.(e.loaded / e.total); };
      xhr.onerror = () => reject(new BtdApiError(0, 'The upload failed. Check the connection.'));
      xhr.onload = () => {
        let body: { error?: string } & Partial<MailUpload> = {};
        try { body = JSON.parse(xhr.responseText); } catch { /* not JSON */ }
        if (xhr.status >= 200 && xhr.status < 300) resolve(body as MailUpload); else reject(new BtdApiError(xhr.status, body.error ?? `${xhr.status} ${xhr.statusText}`));
      };
      const form = new FormData(); form.append('file', file); xhr.send(form);
    });
  }
  mailDeleteUpload(id: string): Promise<unknown> { return this.post('/api/v1/mail/uploads/delete', { id }); }
  mailSignature(): Promise<{ html: string }> { return this.request('/api/v1/mail/signature'); }
  // Card 36: the new home (GOAL-ui.md): its summary, tonight's notes and importance marks.
  home(): Promise<Home> { return this.request('/api/v1/home'); }
  notes(date?: string): Promise<NotesDay> { return this.request('/api/v1/notes', date ? { query: { date } } : {}); }
  noteCreate(text: string): Promise<{ note: Note }> { return this.post('/api/v1/notes/create', { text }); }
  noteArchive(id: string, archived = true): Promise<{ note: Note }> { return this.post('/api/v1/notes/archive', { id, archived }); }
  noteConvert(id: string, to: 'task' | 'draft', fields: Record<string, unknown>): Promise<{ note: Note; item?: WorkItem; draft?: { id: string } }> { return this.post('/api/v1/notes/convert', { id, to, fields }); }
  setImportance(kind: 'mail' | 'task', id: string, important: boolean | null, reason?: string): Promise<Importance> {
    return this.request('/api/v1/importance', { method: 'PUT', body: JSON.stringify({ kind, id, important, ...(reason ? { reason } : {}) }) });
  }
  mailSetSignature(html: string): Promise<{ html: string }> { return this.request('/api/v1/mail/signature', { method: 'PUT', body: JSON.stringify({ html }) }); }
  async mailContacts(q: string): Promise<MailContact[]> { return listOf<MailContact>(await this.request('/api/v1/mail/contacts', { query: { q } }), 'contacts'); }
  // Card 37: the new shell's goals page (the home summary and importance marks are card 36's home() and setImportance()).
  goals(archived = false): Promise<{ goals: Goal[] }> { return this.request('/api/v1/goals', archived ? { query: { archived: '1' } } : {}); }
  goalCreate(input: { title: string; why?: string; targetDate?: string; progress?: number }): Promise<{ goal: Goal }> { return this.post('/api/v1/goals/create', input); }
  goalUpdate(input: { id: string; title?: string; why?: string | null; targetDate?: string | null; progress?: number }): Promise<{ goal: Goal }> { return this.post('/api/v1/goals/update', input); }
  goalPin(id: string, pinned: boolean): Promise<{ goal: Goal }> { return this.post('/api/v1/goals/pin', { id, pinned }); }
  goalReorder(ids: string[]): Promise<{ goals: Goal[] }> { return this.post('/api/v1/goals/reorder', { ids }); }
  goalArchive(id: string, archived = true): Promise<{ goal: Goal }> { return this.post('/api/v1/goals/archive', { id, archived }); }
  dataSummary(): Promise<DataSummary> { return this.request('/api/v1/data/summary'); }
  mcpTools(): Promise<{ url: string; tools: McpTool[] }> { return this.request('/api/v1/mcp/tools'); }
  updateScreenTimeSettings(change: Record<string, unknown>): Promise<Record<string, unknown>> { return this.post('/api/v1/screen-time/settings', change); }
  serverSettings(group: 'google' | 'owner'): Promise<ServerSettings> { return this.request('/api/v1/settings/server', { query: { group } }); }
  /** null clears a saved value, so the server environment applies again. */
  setServerSettings(group: 'google' | 'owner', values: Record<string, string | boolean | number | null>): Promise<ServerSettings> {
    return this.post('/api/v1/settings/server', { group, values });
  }
  googleStatus(): Promise<GoogleStatus> { return this.request('/api/v1/google/status'); }
  /** `rooms` also asks for the Workspace room directory; `gmail` adds read only Gmail. */
  googleConnect(options: { rooms?: boolean; gmail?: boolean } = {}): Promise<{ url: string }> { return this.post('/api/v1/google/connect', options); }
  setGoogleCalendar(id: string, enabled: boolean): Promise<GoogleStatus> { return this.post('/api/v1/google/calendars', { id, enabled }); }
  /** The colour btd shows a calendar in; null goes back to Google's. Google itself is not changed. */
  setGoogleCalendarColor(id: string, color: string | null): Promise<GoogleStatus> { return this.post('/api/v1/google/calendars', { id, color }); }
  /** What the apps notify about besides event reminders: work items close to due. */
  notificationSettings(): Promise<NotificationSettings> { return this.request('/api/v1/settings/notifications'); }
  /** Only the fields given change; `due: null` turns due reminders off. */
  setNotificationSettings(patch: Partial<NotificationSettings>): Promise<NotificationSettings> { return this.post('/api/v1/settings/notifications', patch); }
  /** Minutes before each timed event to notify; null turns reminders off. */
  setCalendarReminder(minutes: number | null | 'google'): Promise<GoogleStatus> { return this.post('/api/v1/google/reminders', minutes === 'google' ? { google: true } : { minutes }); }
  syncGoogle(): Promise<GoogleStatus> { return this.post('/api/v1/google/sync', {}); }
  disconnectGoogle(): Promise<GoogleStatus> { return this.post('/api/v1/google/disconnect', {}); }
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
  /** The whole feed, or with `since` only the items changed after that cursor (`full` false). */
  workItemChanges(since: string | null): Promise<WorkItemFeed & { cursor?: string; full?: boolean; removed?: string[] }> {
    return this.request('/api/v1/work-items', { query: since ? { since } : {} });
  }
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
    // Called unbound, as in request(): the browser's fetch throws "Illegal invocation" as a method of another object.
    const transport = this.transport;
    const response = await transport(new URL(this.url('/api/v1/events')), { headers, signal });
    if (!response.ok || !response.body) throw new BtdApiError(response.status, 'The change stream is not available');
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return;
      buffer += value;
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      // Pages that keep their own data (Mail) follow the same stream through this window event.
      for (const line of lines) if (line.startsWith('event:') && line.slice(6).trim() === 'dirty') { onDirty(); globalThis.dispatchEvent?.(new Event('btd:dirty')); }
    }
  }

  /** Events, screen time and score for each local day in a range (at most 62 days). */
  calendarDays(from: string, to: string, timeZone: string): Promise<{ days: import('./ui/calendar/model').CalendarDay[] }> {
    return this.request('/api/v1/calendar/days', { query: { from, to, timeZone } });
  }

  /** Google Calendar events overlapping a range of local days, with no length limit: the server's whole copy when the range is wide. */
  calendarEvents(from: string, to: string): Promise<{ events: import('./ui/calendar/model').CalendarEvent[]; reminderMinutes?: number | null; reminderSource?: 'google' | 'btd' }> {
    return this.request('/api/v1/calendar/events', { query: { from, to } });
  }

  createCalendarEvent(draft: EventDraft): Promise<import('./ui/calendar/model').CalendarEvent> { return this.post('/api/v1/calendar/events', draft); }
  /** Only the fields sent change; a new calendarId moves the event there. */
  updateCalendarEvent(calendarId: string, id: string, patch: Partial<EventDraft>): Promise<import('./ui/calendar/model').CalendarEvent> {
    return this.request(`/api/v1/calendar/events/${encodeURIComponent(calendarId)}/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(patch) });
  }
  /** `scope`, for an occurrence of a repeating event: it alone, it and the later ones, or the whole series. */
  deleteCalendarEvent(calendarId: string, id: string, scope: 'one' | 'following' | 'all' = 'one'): Promise<{ deleted: boolean }> {
    return this.request(`/api/v1/calendar/events/${encodeURIComponent(calendarId)}/${encodeURIComponent(id)}`, { method: 'DELETE', ...(scope === 'one' ? {} : { query: { scope } }) });
  }
  /** Google's own search, two years either side of today, across the enabled calendars. */
  calendarSearch(q: string): Promise<{ connected: boolean; events: import('./ui/calendar/model').CalendarEvent[]; failed: string[] }> {
    return this.request('/api/v1/calendar/search', { query: { q } });
  }
  freeBusy(from: string, to: string, emails: string[]): Promise<FreeBusy> {
    return this.request('/api/v1/calendar/freebusy', { query: { from, to, emails: emails.join(',') } });
  }
  bookingLinks(): Promise<{ links: BookingLink[]; bookings: BookingRecord[] }> { return this.request('/api/v1/calendar/booking-links'); }
  createBookingLink(link: Partial<BookingLink> & { title: string; timeZone: string; calendarId: string }): Promise<BookingLink> { return this.post('/api/v1/calendar/booking-links', link); }
  updateBookingLink(id: string, patch: Partial<BookingLink>): Promise<BookingLink> {
    return this.request(`/api/v1/calendar/booking-links/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(patch) });
  }
  deleteBookingLink(id: string): Promise<{ ok: true }> { return this.request(`/api/v1/calendar/booking-links/${encodeURIComponent(id)}`, { method: 'DELETE' }); }
  /** A request on a link that asks for approval: approve adds the event and invites the guest; decline frees the time. */
  answerBooking(id: string, answer: 'approve' | 'decline'): Promise<BookingRecord> { return this.post(`/api/v1/calendar/bookings/${encodeURIComponent(id)}/${answer}`, {}); }
  openings(query: { link?: string; minutes?: number; from?: string; to?: string; timeZone?: string }): Promise<{ timeZone: string; minutes: number; from: string; to: string; slots: string[] }> {
    return this.request('/api/v1/calendar/openings', { query: Object.fromEntries(Object.entries(query).filter(([, v]) => v !== undefined).map(([k, v]) => [k, String(v)])) });
  }
  calendarRooms(): Promise<{ available: boolean; reason: string | null; rooms: Room[] }> { return this.request('/api/v1/calendar/rooms'); }
  googleTasks(): Promise<{ available: boolean; lists: { id: string; title: string }[]; tasks: import('./ui/calendar/model').GoogleTask[] }> { return this.request('/api/v1/calendar/tasks'); }
  createGoogleTask(draft: TaskDraft & { title: string }): Promise<import('./ui/calendar/model').GoogleTask> { return this.post('/api/v1/calendar/tasks', draft); }
  updateGoogleTask(listId: string, id: string, patch: TaskDraft): Promise<import('./ui/calendar/model').GoogleTask> {
    return this.request(`/api/v1/calendar/tasks/${encodeURIComponent(listId)}/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(patch) });
  }
  deleteGoogleTask(listId: string, id: string): Promise<{ deleted: boolean }> {
    return this.request(`/api/v1/calendar/tasks/${encodeURIComponent(listId)}/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }
  createGoogleCalendar(name: string, color?: string): Promise<{ id: string; status: GoogleStatus }> {
    return this.post('/api/v1/calendar/calendars', { name, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, ...(color ? { color } : {}) });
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

  /** The day report: computed on the server. */
  async screenTimeReport(date: string): Promise<DayReportResponse> {
    const value = await this.request<DayReportResponse>('/api/v1/screen-time/report', { query: { date } });
    if (!value?.report || !Array.isArray(value.report.periods) || !Array.isArray(value.report.curve)) throw new BtdApiError(502, 'The report response is invalid.');
    return value;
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
