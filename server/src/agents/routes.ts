/**
 * The Agents routes, under /api/v1/agents/: bots (profiles), their sessions and messages,
 * a streaming turn with stop, steer, approval and clarify answers, what a bot is doing
 * now, its kanban board, its memory and SOUL, its skills and the media files its replies
 * point at. Every answer is read from Hermes on demand and cleaned (agents/messages.ts,
 * agents/redact.ts); btd stores nothing about the chats. Reads need agents:read, writes
 * agents:write (app.ts). The routes are listed in openapi.ts like every other.
 */
import { z } from 'zod';
import { HttpError } from '../contract';
import type { AgentsConfig } from './config';
import type { HermesUpstream } from './upstream';
import type { AgentFiles } from './files';
import { normalizeMessage, normalizeMessages, normalizeSession } from './messages';
import { redactDeep, redactSecrets } from './redact';
import { DEFAULT_SESSION_SOURCES, KANBAN_COLUMNS, type AgentActivity, type AgentCronJob, type AgentMemory, type AgentMessage, type AgentMessagesPage, type AgentSession, type AgentSkill, type AgentsStatus, type KanbanBoard, type KanbanBoardInfo, type KanbanComment, type KanbanRun, type KanbanTask, type KanbanTaskDetail, type KanbanWorker, type MemoryEntry } from '../../../shared/lib/agents';

type Raw = Record<string, unknown>;
type ReadBody = (request: Request) => Promise<unknown>;
const json = (data: unknown, status = 200) => Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
const profileName = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/);
const sessionId = z.string().min(4).max(150).regex(/^[A-Za-z0-9_.:-]+$/);
const runId = z.string().min(4).max(200).regex(/^[A-Za-z0-9_.:-]+$/);
const taskId = z.string().min(1).max(120).regex(/^[A-Za-z0-9_.:-]+$/);
const boardSlug = z.string().min(1).max(80).regex(/^[A-Za-z0-9_.-]+$/).optional();
const str = (v: unknown): string | null => typeof v === 'string' ? v : typeof v === 'number' ? String(v) : null;
const num = (v: unknown): number | null => typeof v === 'number' && Number.isFinite(v) ? v : null;
const bool = (v: unknown): boolean => v === true;
/** Unix seconds from a number or an ISO string. */
const when = (v: unknown): number | null => { const n = num(v); if (n !== null) return n; const t = typeof v === 'string' ? Date.parse(v) : NaN; return Number.isFinite(t) ? t / 1000 : null; };
const message = (error: unknown) => error instanceof HttpError ? error.message : error instanceof Error ? error.message : String(error);
/** Hermes answers some reads as `{object, <name>: …}` and others bare. */
const unwrap = (value: Raw, name: string): Raw => (value[name] && typeof value[name] === 'object' ? value[name] as Raw : value);
/** Six hours of silence ends a session's "live" state in the Activity view. */
const LIVE_WINDOW = 15 * 60;

export class AgentsRoutes {
  constructor(readonly config: AgentsConfig, readonly hermes: HermesUpstream, readonly body: ReadBody, readonly now: () => Date = () => new Date(), readonly files: AgentFiles | null = null) {}

  /** The one public route: a file a turn linked to, found by its unguessable id. */
  async publicFile(request: Request, url: URL): Promise<Response | null> {
    if (url.pathname !== '/api/v1/agents/file' || (request.method !== 'GET' && request.method !== 'HEAD')) return null;
    const file = this.files?.get(url.searchParams.get('id') ?? '');
    if (!file) throw new HttpError(404, 'No such file');
    return this.files!.serve(file, request.method === 'HEAD');
  }

  /** Answers an /api/v1/agents/ request, or null when the path is not one of ours. */
  async handle(request: Request, url: URL, owner = 0): Promise<Response | null> {
    const path = url.pathname, q = url.searchParams, method = request.method;
    if (path === '/api/v1/agents/upload' && method === 'POST') {
      if (!this.files) throw new HttpError(409, 'This server has nowhere to keep attachments');
      const profile = profileName.parse(q.get('profile'));
      const name = z.string().min(1).max(300).parse(q.get('name'));
      const declared = request.headers.get('content-length');
      const file = await this.files.save(owner, profile, name, request.headers.get('content-type') ?? 'application/octet-stream', request.body, declared ? Number(declared) : null);
      return json({ file: { id: file.id, name: file.name, type: file.type, size: file.size, url: `${url.origin}/api/v1/agents/file?id=${file.id}&name=${encodeURIComponent(file.name)}` } });
    }
    if (path === '/api/v1/agents/status' && method === 'GET') return json(await this.status());
    if (path === '/api/v1/agents/profiles' && method === 'GET') return json({ profiles: await this.profiles() });
    if (path === '/api/v1/agents/sessions' && method === 'GET') return json(await this.sessions(q));
    if (path === '/api/v1/agents/session' && method === 'GET') return json({ session: await this.session(profileName.parse(q.get('profile')), sessionId.parse(q.get('id'))) });
    if (path === '/api/v1/agents/messages' && method === 'GET') return json(await this.messages(q));
    if (path === '/api/v1/agents/activity' && method === 'GET') return json(await this.activity(profileName.parse(q.get('profile'))));
    if (path === '/api/v1/agents/run' && method === 'GET') return json(await this.run(profileName.parse(q.get('profile')), runId.parse(q.get('runId'))));
    if (path === '/api/v1/agents/kanban' && method === 'GET') return json(await this.kanban(profileName.parse(q.get('profile')), boardSlug.parse(q.get('board') || undefined)));
    if (path === '/api/v1/agents/kanban/task' && method === 'GET') return json(await this.kanbanTask(profileName.parse(q.get('profile')), taskId.parse(q.get('id')), boardSlug.parse(q.get('board') || undefined)));
    if (path === '/api/v1/agents/memory' && method === 'GET') return json(await this.memory(profileName.parse(q.get('profile'))));
    if (path === '/api/v1/agents/skills' && method === 'GET') return json({ skills: await this.skills(profileName.parse(q.get('profile'))) });
    if (path === '/api/v1/agents/media' && method === 'GET') return this.media(profileName.parse(q.get('profile')), z.string().min(1).max(1000).parse(q.get('path')));
    if (method !== 'POST') return null;
    if (path === '/api/v1/agents/sessions/create') {
      const input = z.object({ profile: profileName, title: z.string().trim().max(200).optional() }).strict().parse(await this.body(request));
      const data = await this.hermes.apiJson(input.profile, '/api/sessions', { method: 'POST', body: JSON.stringify({ title: input.title || 'New chat' }) });
      return json({ session: normalizeSession(unwrap(data, 'session'), input.profile, this.config.knownSecrets()) });
    }
    if (path === '/api/v1/agents/sessions/update') {
      const input = z.object({ profile: profileName, id: sessionId, title: z.string().trim().min(1).max(200).optional(), endReason: z.string().trim().max(60).optional() }).strict().parse(await this.body(request));
      const patch: Raw = {}; if (input.title) patch.title = input.title; if (input.endReason) patch.end_reason = input.endReason;
      const data = await this.hermes.apiJson(input.profile, `/api/sessions/${encodeURIComponent(input.id)}`, { method: 'PATCH', body: JSON.stringify(patch) });
      return json({ session: normalizeSession(unwrap(data, 'session'), input.profile, this.config.knownSecrets()) ?? await this.session(input.profile, input.id) });
    }
    if (path === '/api/v1/agents/sessions/delete') {
      const input = z.object({ profile: profileName, id: sessionId }).strict().parse(await this.body(request));
      await this.hermes.api(input.profile, `/api/sessions/${encodeURIComponent(input.id)}`, { method: 'DELETE' });
      return json({ ok: true });
    }
    if (path === '/api/v1/agents/chat') return this.chat(request);
    if (path === '/api/v1/agents/run/stop') {
      const input = z.object({ profile: profileName, runId }).strict().parse(await this.body(request));
      return json(redactDeep(await this.hermes.apiJson(input.profile, `/v1/runs/${encodeURIComponent(input.runId)}/stop`, { method: 'POST', body: '{}' }), this.config.knownSecrets()));
    }
    if (path === '/api/v1/agents/run/steer') {
      const input = z.object({ profile: profileName, runId, message: z.string().trim().min(1).max(16_000) }).strict().parse(await this.body(request));
      return json(redactDeep(await this.hermes.apiJson(input.profile, `/v1/runs/${encodeURIComponent(input.runId)}/steer`, { method: 'POST', body: JSON.stringify({ message: input.message }) }), this.config.knownSecrets()));
    }
    if (path === '/api/v1/agents/run/approval') {
      const input = z.object({ profile: profileName, runId, requestId: z.string().min(1).max(256).optional(), choice: z.enum(['once', 'session', 'always', 'deny']) }).strict().parse(await this.body(request));
      const payload: Raw = { choice: input.choice }; if (input.requestId) payload.request_id = input.requestId;
      return json(redactDeep(await this.hermes.apiJson(input.profile, `/v1/runs/${encodeURIComponent(input.runId)}/approval`, { method: 'POST', body: JSON.stringify(payload) }), this.config.knownSecrets()));
    }
    if (path === '/api/v1/agents/run/clarify') {
      const input = z.object({ profile: profileName, runId, requestId: z.string().min(1).max(256), executionGeneration: z.number().int().optional(), answer: z.string().max(16_000) }).strict().parse(await this.body(request));
      const payload: Raw = { request_id: input.requestId, answer: input.answer }; if (input.executionGeneration !== undefined) payload.execution_generation = input.executionGeneration;
      return json(redactDeep(await this.hermes.apiJson(input.profile, `/v1/runs/${encodeURIComponent(input.runId)}/clarify`, { method: 'POST', body: JSON.stringify(payload) }), this.config.knownSecrets()));
    }
    if (path === '/api/v1/agents/kanban/create') {
      const input = z.object({ profile: profileName, board: boardSlug, title: z.string().trim().min(1).max(500), body: z.string().max(20_000).optional(), priority: z.number().int().min(-10).max(10).optional(),
        assignee: z.string().trim().max(64).optional(), triage: z.boolean().optional() }).strict().parse(await this.body(request));
      const { profile, board, ...rest } = input;
      const data = await this.hermes.dashboardJson(profile, this.kanbanPath('/tasks', board), { method: 'POST', body: JSON.stringify({ ...rest, idempotency_key: crypto.randomUUID() }) });
      return json({ task: kanbanTask(unwrap(data, 'task')) });
    }
    if (path === '/api/v1/agents/kanban/update') {
      const input = z.object({ profile: profileName, board: boardSlug, id: taskId, status: z.string().trim().min(1).max(40).optional(), title: z.string().trim().min(1).max(500).optional(), body: z.string().max(20_000).optional(),
        priority: z.number().int().min(-10).max(10).optional(), assignee: z.string().trim().max(64).nullable().optional(), result: z.string().max(20_000).optional(), blockReason: z.string().max(2000).optional() }).strict().parse(await this.body(request));
      const { profile, board, id, blockReason, ...rest } = input;
      const patch: Raw = { ...rest }; if (blockReason !== undefined) patch.block_reason = blockReason;
      const data = await this.hermes.dashboardJson(profile, this.kanbanPath(`/tasks/${encodeURIComponent(id)}`, board), { method: 'PATCH', body: JSON.stringify(patch) });
      return json({ task: kanbanTask(unwrap(data, 'task')) });
    }
    if (path === '/api/v1/agents/kanban/comment') {
      const input = z.object({ profile: profileName, board: boardSlug, id: taskId, body: z.string().trim().min(1).max(20_000) }).strict().parse(await this.body(request));
      await this.hermes.dashboard(input.profile, this.kanbanPath(`/tasks/${encodeURIComponent(input.id)}/comments`, input.board), { method: 'POST', body: JSON.stringify({ body: input.body, author: 'btd' }) });
      return json(await this.kanbanTask(input.profile, input.id, input.board));
    }
    if (path === '/api/v1/agents/kanban/delete') {
      const input = z.object({ profile: profileName, board: boardSlug, id: taskId }).strict().parse(await this.body(request));
      await this.hermes.dashboard(input.profile, this.kanbanPath(`/tasks/${encodeURIComponent(input.id)}`, input.board), { method: 'DELETE' });
      return json({ ok: true });
    }
    if (path === '/api/v1/agents/memory/soul') {
      const input = z.object({ profile: profileName, content: z.string().max(100_000) }).strict().parse(await this.body(request));
      await this.hermes.dashboard(null, `/api/profiles/${encodeURIComponent(input.profile)}/soul`, { method: 'PUT', body: JSON.stringify({ content: input.content }) });
      return json(await this.memory(input.profile));
    }
    return null;
  }

  // ── Bots ───────────────────────────────────────────────────────────────

  async status(): Promise<AgentsStatus> {
    const config = this.config.resolve();
    const profiles = await Promise.all(config.profiles.map(async ({ key, ...profile }) => {
      if (!key) return { ...profile, api: null };
      try {
        const data = await this.hermes.apiJson(profile.name, '/v1/capabilities');
        return { ...profile, api: { ok: true, model: str(data.model), error: null } };
      } catch (error) { return { ...profile, api: { ok: false, model: null, error: message(error) } }; }
    }));
    let dashboard: AgentsStatus['dashboard'] = null;
    if (config.dashboardUrl) {
      try { await this.hermes.dashboard(null, '/api/profiles'); dashboard = { reachable: true, authenticated: true, error: null }; }
      catch (error) {
        const text = message(error);
        dashboard = { reachable: !/Cannot reach/.test(text), authenticated: false, error: text };
      }
    }
    return { configured: !!config.apiUrl && config.profiles.some((p) => p.hasKey), apiUrl: config.apiUrl || null, dashboardUrl: config.dashboardUrl, dashboardToken: !!config.dashboardToken, mediaRoots: config.mediaRoots,
      profiles, dashboard };
  }

  /** The bots, with Hermes's own description filling in where the owner wrote none. */
  async profiles() {
    const own = this.config.resolve().profiles.map(({ key: _key, ...profile }) => profile);
    if (!this.hermes.hasDashboard) return own;
    try {
      const data = await this.hermes.dashboardJson(null, '/api/profiles');
      const list = Array.isArray(data.profiles) ? data.profiles as Raw[] : [];
      return own.map((p) => ({ ...p, description: p.description || redactSecrets(str(list.find((h) => h.name === p.name)?.description) ?? '', this.config.knownSecrets()).slice(0, 1000) }));
    } catch { return own; }
  }

  // ── Sessions and messages ──────────────────────────────────────────────

  async sessions(q: URLSearchParams) {
    const profile = q.get('profile');
    const limit = z.coerce.number().int().min(1).max(200).default(50).parse(q.get('limit') ?? undefined);
    const offset = z.coerce.number().int().min(0).default(0).parse(q.get('offset') ?? undefined);
    const sources = q.get('sources') === 'all' ? null : (q.get('sources')?.split(',').map((s) => s.trim()).filter(Boolean) ?? DEFAULT_SESSION_SOURCES);
    const known = this.config.knownSecrets();
    const names = profile ? [profileName.parse(profile)] : this.config.resolve().profiles.filter((p) => p.hasKey).map((p) => p.name);
    const errors: { profile: string; message: string }[] = [];
    const pages = await Promise.all(names.map(async (name) => {
      try {
        const data = await this.hermes.apiJson(name, `/api/sessions?limit=${limit}&offset=${offset}`);
        const rows = Array.isArray(data.data) ? data.data as Raw[] : [];
        const sessions = rows.filter((r) => r.is_internal_child !== true && r.hidden !== true && (!sources || sources.includes(String(r.source))))
          .map((r) => normalizeSession(r, name, known)).filter((s): s is AgentSession => s !== null);
        return { sessions, hasMore: data.has_more === true };
      } catch (error) { errors.push({ profile: name, message: message(error) }); return { sessions: [], hasMore: false }; }
    }));
    const sessions = pages.flatMap((p) => p.sessions).sort((a, b) => b.lastActive - a.lastActive);
    return { sessions, hasMore: pages.some((p) => p.hasMore), offset: offset + limit, errors };
  }

  async session(profile: string, id: string): Promise<AgentSession> {
    const data = await this.hermes.apiJson(profile, `/api/sessions/${encodeURIComponent(id)}`);
    const session = normalizeSession(unwrap(data, 'session'), profile, this.config.knownSecrets());
    if (!session) throw new HttpError(502, 'Hermes returned a session without an id');
    return session;
  }

  async messages(q: URLSearchParams): Promise<AgentMessagesPage> {
    const profile = profileName.parse(q.get('profile')), id = sessionId.parse(q.get('id'));
    const limit = z.coerce.number().int().min(1).max(500).default(120).parse(q.get('limit') ?? undefined);
    const offset = z.coerce.number().int().min(0).default(0).parse(q.get('offset') ?? undefined);
    const after = q.get('after') ? z.coerce.number().int().min(0).parse(q.get('after')) : null;
    const compacted = q.get('includeCompacted') === '1';
    const known = this.config.knownSecrets();
    const page = async (pageOffset: number) => {
      const data = await this.hermes.apiJson(profile, `/api/sessions/${encodeURIComponent(id)}/messages?limit=${limit}&offset=${pageOffset}&order=latest${compacted ? '&include_compacted=true' : ''}`);
      const rows = Array.isArray(data.data) ? data.data as Raw[] : [];
      return { rows, returned: rows.length };
    };
    if (after !== null) {
      // New rows since the cursor: newest pages until one reaches back past it.
      const fresh: AgentMessage[] = [];
      let pageOffset = 0, cursor: number | null = null;
      for (let i = 0; i < 5; i++) {
        const { rows, returned } = await page(pageOffset);
        const normalized = normalizeMessages(rows, known);
        for (const m of normalized) { if (m.id > after) fresh.push(m); cursor = Math.max(cursor ?? 0, m.id); }
        const oldest = rows.reduce((min, r) => Math.min(min, num(r.id) ?? Infinity), Infinity);
        if (returned < limit || oldest <= after) break;
        pageOffset += returned;
      }
      fresh.sort((a, b) => a.id - b.id);
      return { profile, sessionId: id, messages: dedupe(fresh), hasOlder: false, nextOffset: 0, cursor: cursor ?? after };
    }
    const { rows, returned } = await page(offset);
    const messages = normalizeMessages(rows, known);
    const cursor = messages.length ? messages[messages.length - 1]!.id : null;
    return { profile, sessionId: id, messages, hasOlder: returned >= limit, nextOffset: offset + returned, cursor };
  }

  // ── A turn ─────────────────────────────────────────────────────────────

  /** Runs one turn and relays Hermes's event stream, cleaned, as our own. */
  async chat(request: Request): Promise<Response> {
    const input = z.object({ profile: profileName, id: sessionId, message: z.string().max(100_000), images: z.array(z.string().regex(/^data:image\/(png|jpeg|jpg|gif|webp);base64,[A-Za-z0-9+/=]+$/).max(8_000_000)).max(4).optional(),
      idempotencyKey: z.string().regex(/^[\x21-\x7e]{1,255}$/).optional() }).strict().parse(await this.body(request));
    if (!input.message.trim() && !input.images?.length) throw new HttpError(400, 'Say something');
    const payload: Raw = input.images?.length
      ? { message: [...(input.message.trim() ? [{ type: 'text', text: input.message }] : []), ...input.images.map((url) => ({ type: 'image_url', image_url: { url } }))] }
      : { message: input.message };
    const upstream = await this.hermes.api(input.profile, `/api/sessions/${encodeURIComponent(input.id)}/chat/stream`, { method: 'POST', body: JSON.stringify(payload), stream: true, signal: request.signal, idempotencyKey: input.idempotencyKey ?? crypto.randomUUID() });
    if (!upstream.body) throw new HttpError(502, 'Hermes returned no stream');
    const known = this.config.knownSecrets();
    const stream = upstream.body.pipeThrough(new TextDecoderStream()).pipeThrough(sseTransform((event, data) => this.cleanEvent(event, data, known))).pipeThrough(new TextEncoderStream());
    return new Response(stream, { headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' } });
  }

  /**
   * One event's payload, cleaned: redaction everywhere, and stored rows normalized wherever
   * they ride (run.completed, and run.failed, whose rows come without ids and are dropped).
   */
  cleanEvent(_event: string, data: Raw, known: string[]): Raw {
    const clean = redactDeep(data, known);
    if (Array.isArray(data.messages)) clean.messages = normalizeMessages(data.messages, known);
    return clean;
  }

  async run(profile: string, id: string) {
    return redactDeep(await this.hermes.apiJson(profile, `/v1/runs/${encodeURIComponent(id)}`), this.config.knownSecrets());
  }

  // ── Now ────────────────────────────────────────────────────────────────

  async activity(profile: string): Promise<AgentActivity> {
    const known = this.config.knownSecrets();
    const now = this.now().valueOf() / 1000;
    const [api, live, workers, cron] = await Promise.all([
      (async (): Promise<AgentActivity['api']> => {
        try {
          const data = await this.hermes.apiJson(profile, '/health/detailed');
          const platforms = (data.platforms ?? {}) as Raw, server = (platforms.api_server ?? {}) as Raw, metrics = (server.metrics ?? {}) as Raw;
          return { reachable: true, version: str(data.version), activeRuns: num(metrics.active_runs), gateway: str(data.gateway_state), error: null };
        } catch (error) { return { reachable: false, version: null, activeRuns: null, gateway: null, error: message(error) }; }
      })(),
      (async () => {
        try {
          const data = await this.hermes.apiJson(profile, '/api/sessions?limit=50&offset=0');
          const rows = Array.isArray(data.data) ? data.data as Raw[] : [];
          return rows.filter((r) => r.is_internal_child !== true && r.ended_at === null && (num(r.last_active) ?? 0) > now - LIVE_WINDOW)
            .map((r) => normalizeSession(r, profile, known)).filter((s): s is AgentSession => s !== null);
        } catch { return []; }
      })(),
      (async (): Promise<KanbanWorker[]> => {
        if (!this.hermes.hasDashboard) return [];
        try {
          const data = await this.hermes.dashboardJson(profile, '/api/plugins/kanban/workers/active');
          return (Array.isArray(data.workers) ? data.workers as Raw[] : []).map((w) => ({ runId: num(w.run_id) ?? 0, taskId: str(w.task_id) ?? '', taskTitle: redactSecrets(str(w.task_title) ?? '', known),
            profile: str(w.profile), startedAt: num(w.started_at), lastHeartbeatAt: num(w.last_heartbeat_at) }));
        } catch { return []; }
      })(),
      (async (): Promise<AgentCronJob[]> => {
        if (!this.hermes.hasDashboard) return [];
        try {
          const data = await this.hermes.dashboardJson(profile, '/api/cron/jobs');
          const jobs = Array.isArray(data) ? data as Raw[] : Array.isArray(data.jobs) ? data.jobs as Raw[] : [];
          return jobs.slice(0, 50).map((j) => {
            const schedule = j.schedule && typeof j.schedule === 'object' ? (j.schedule as Raw) : null;
            return { id: str(j.id) ?? str(j.job_id) ?? '', name: redactSecrets(str(j.name) ?? str(j.title) ?? str(j.prompt)?.slice(0, 80) ?? 'Job', known),
              schedule: str(j.schedule_display) ?? str(schedule?.display) ?? str(schedule?.expr) ?? (schedule ? '' : str(j.schedule) ?? str(j.cron) ?? ''), enabled: j.enabled !== false && j.paused !== true && !j.paused_at,
              nextRunAt: when(j.next_run_at) ?? when(j.next_run), lastRunAt: when(j.last_run_at) ?? when(j.last_run), lastStatus: str(j.last_status) ?? str(j.state) ?? str(j.status) };
          });
        } catch { return []; }
      })(),
    ]);
    const dashboard: AgentActivity['dashboard'] = this.hermes.hasDashboard ? { reachable: true, error: null } : { reachable: false, error: 'The dashboard is not set up' };
    return { profile, checkedAt: this.now().toISOString(), api, dashboard, liveSessions: live, workers, cron };
  }

  // ── Kanban ─────────────────────────────────────────────────────────────

  private kanbanPath(path: string, board?: string) { return `/api/plugins/kanban${path}${board ? `${path.includes('?') ? '&' : '?'}board=${encodeURIComponent(board)}` : ''}`; }

  async kanban(profile: string, board?: string): Promise<KanbanBoard> {
    const known = this.config.knownSecrets();
    const boardsData = await this.hermes.dashboardJson(profile, '/api/plugins/kanban/boards');
    const boards: KanbanBoardInfo[] = (Array.isArray(boardsData.boards) ? boardsData.boards as Raw[] : []).map((b) => ({ slug: str(b.slug) ?? '', name: redactSecrets(str(b.name) ?? str(b.slug) ?? '', known), description: str(b.description),
      isCurrent: b.slug === boardsData.current || bool(b.is_current), archived: bool(b.archived), total: num(b.total) ?? 0, counts: (b.counts ?? {}) as Record<string, number> }));
    const slug = board ?? str(boardsData.current) ?? boards.find((b) => b.isCurrent)?.slug ?? boards[0]?.slug ?? null;
    const data = await this.hermes.dashboardJson(profile, this.kanbanPath('/board', slug ?? undefined));
    // The live plugin answers `columns: [{name, tasks}]`; older builds answer a `{status: tasks[]}` map.
    const columns: Record<string, unknown> = Array.isArray(data.columns)
      ? Object.fromEntries((data.columns as Raw[]).map((c) => [str(c.name) ?? str(c.status) ?? '', c.tasks]))
      : (data.columns ?? {}) as Record<string, unknown>;
    const order = [...KANBAN_COLUMNS, ...Object.keys(columns).filter((k) => !KANBAN_COLUMNS.some((c) => c.status === k)).map((status) => ({ status, label: status[0]!.toUpperCase() + status.slice(1) }))];
    const assignees = await (async () => {
      try {
        const a = await this.hermes.dashboardJson(profile, '/api/plugins/kanban/assignees');
        const list = Array.isArray(a) ? a : Array.isArray(a.assignees) ? a.assignees : Array.isArray(a.profiles) ? a.profiles : [];
        return (list as unknown[]).map((x) => typeof x === 'string' ? x : str((x as Raw).name) ?? '').filter(Boolean);
      } catch { return this.config.resolve().profiles.map((p) => p.name); }
    })();
    return { profile, boards, board: slug, assignees,
      columns: order.filter((c) => c.status in columns || KANBAN_COLUMNS.some((k) => k.status === c.status)).map((c) => ({ ...c, tasks: (Array.isArray(columns[c.status]) ? columns[c.status] as Raw[] : []).map((t) => kanbanTask(t, known)) })) };
  }

  async kanbanTask(profile: string, id: string, board?: string): Promise<KanbanTaskDetail> {
    const known = this.config.knownSecrets();
    const data = await this.hermes.dashboardJson(profile, this.kanbanPath(`/tasks/${encodeURIComponent(id)}`, board));
    const task = kanbanTask(unwrap(data, 'task'), known);
    const comments: KanbanComment[] = (Array.isArray(data.comments) ? data.comments as Raw[] : []).map((c) => ({ id: num(c.id) ?? 0, author: str(c.author), body: redactSecrets(str(c.body) ?? '', known), createdAt: num(c.created_at) ?? 0 }));
    const runs: KanbanRun[] = (Array.isArray(data.runs) ? data.runs as Raw[] : []).map((r) => ({ id: num(r.id) ?? 0, profile: str(r.profile), status: str(r.status), outcome: str(r.outcome), summary: redactSecrets(str(r.summary) ?? '', known) || null,
      error: redactSecrets(str(r.error) ?? '', known) || null, startedAt: num(r.started_at), endedAt: num(r.ended_at) }));
    const ids = (v: unknown) => Array.isArray(v) ? v.map((x) => typeof x === 'string' ? x : str((x as Raw)?.id) ?? str((x as Raw)?.parent_id) ?? str((x as Raw)?.child_id) ?? '').filter(Boolean) : [];
    const links = (data.links && typeof data.links === 'object' ? data.links : {}) as Raw;
    return { task, comments, runs, parents: ids(data.parents ?? links.parents), children: ids(data.children ?? links.children) };
  }

  // ── Memory ─────────────────────────────────────────────────────────────

  async memory(profile: string): Promise<AgentMemory> {
    const known = this.config.knownSecrets();
    const [status, home, soul] = await Promise.all([
      this.hermes.dashboardJson(profile, '/api/memory').catch(() => ({} as Raw)),
      (async () => {
        try {
          const data = await this.hermes.dashboardJson(null, '/api/profiles');
          const list = Array.isArray(data.profiles) ? data.profiles as Raw[] : [];
          return str(list.find((p) => p.name === profile)?.path);
        } catch { return null; }
      })(),
      (async () => {
        try {
          const response = await this.hermes.dashboard(null, `/api/profiles/${encodeURIComponent(profile)}/soul`);
          const text = await response.text();
          let content = text;
          try { const parsed = JSON.parse(text) as unknown; content = typeof parsed === 'string' ? parsed : str((parsed as Raw)?.content) ?? ''; } catch { /* raw text */ }
          return { content: redactSecrets(content, known), exists: content.length > 0 };
        } catch { return { content: '', exists: false }; }
      })(),
    ]);
    const read = async (file: string) => {
      if (!home) return { content: '', exists: false };
      try {
        const data = await this.hermes.dashboardJson(null, `/api/fs/read-text?path=${encodeURIComponent(`${home.replace(/\/$/, '')}/memories/${file}`)}`);
        const content = str(data.content) ?? str(data.text) ?? '';
        return { content: redactSecrets(content, known), exists: content.length > 0 };
      } catch { return { content: '', exists: false }; }
    };
    const [memory, user] = await Promise.all([read('MEMORY.md'), read('USER.md')]);
    const files = (status.builtin_files ?? {}) as Record<string, unknown>;
    const providers = Array.isArray(status.providers) ? (status.providers as Raw[]).map((p) => ({ name: str(p.name) ?? '', active: bool(p.active) || p.name === status.active,
      installed: p.available === true || (p.available === undefined && p.installed !== false) })) : [];
    return { profile, provider: str(status.active) || null, providers, memory: { ...memory, entries: memoryEntries(memory.content), bytes: num(files.memory) ?? memory.content.length },
      user: { ...user, bytes: num(files.user) ?? user.content.length }, soul, readOnly: true };
  }

  async skills(profile: string): Promise<AgentSkill[]> {
    const known = this.config.knownSecrets();
    const data = await this.hermes.dashboardJson(profile, '/api/skills');
    const list = Array.isArray(data) ? data as Raw[] : Array.isArray(data.skills) ? data.skills as Raw[] : [];
    return list.slice(0, 500).map((s) => ({ name: str(s.name) ?? str(s.id) ?? 'skill', description: redactSecrets(str(s.description) ?? '', known).slice(0, 500), source: str(s.source) ?? str(s.category) ?? str(s.path), enabled: s.enabled !== false && s.disabled !== true }));
  }

  // ── Media ──────────────────────────────────────────────────────────────

  /** A file a reply pointed at (`MEDIA:/path`), streamed from the Hermes host when the path is under an allowed root. */
  async media(profile: string, path: string): Promise<Response> {
    const roots = this.config.resolve().mediaRoots;
    if (!path.startsWith('/') || path.split('/').some((part) => part === '..' || part === '.') || path.includes('\0')) throw new HttpError(400, 'Not an absolute path');
    if (!roots.some((root) => path === root || path.startsWith(root.replace(/\/$/, '') + '/'))) throw new HttpError(403, 'That path is outside the allowed media directories (Settings › Agents)');
    let upstream: Response;
    try { upstream = await this.hermes.dashboard(profile, `/api/fs/download?path=${encodeURIComponent(path)}`, { stream: true }); }
    catch (error) {
      if (!(error instanceof HttpError && error.status === 404)) throw error;
      upstream = await this.hermes.dashboard(profile, `/api/files/download?path=${encodeURIComponent(path)}`, { stream: true });
    }
    const type = upstream.headers.get('content-type') ?? 'application/octet-stream';
    const safe = /^(image|video|audio)\//.test(type) || type.startsWith('application/pdf') || type.startsWith('text/plain') ? type : 'application/octet-stream';
    return new Response(upstream.body, { headers: { 'Content-Type': safe, 'Cache-Control': 'private, max-age=300', 'X-Content-Type-Options': 'nosniff', 'Content-Disposition': `inline; filename="${path.split('/').pop()?.replace(/[^\w.-]/g, '_') ?? 'file'}"`,
      'Content-Security-Policy': "default-src 'none'; sandbox" } });
  }
}

/** The same row twice from overlapping pages keeps one. */
function dedupe(messages: AgentMessage[]): AgentMessage[] {
  const seen = new Set<number>();
  return messages.filter((m) => { if (seen.has(m.id)) return false; seen.add(m.id); return true; });
}

function kanbanTask(t: Raw, known: Iterable<string> = []): KanbanTask {
  const clean = (v: unknown) => { const s = str(v); return s === null ? null : redactSecrets(s, known); };
  return { id: str(t.id) ?? '', title: clean(t.title) ?? '', body: clean(t.body), assignee: str(t.assignee), status: str(t.status) ?? 'todo', priority: num(t.priority) ?? 0,
    createdAt: num(t.created_at), startedAt: num(t.started_at), completedAt: num(t.completed_at), result: clean(t.result), latestSummary: clean(t.latest_summary), blockReason: clean(t.block_reason) };
}

/** MEMORY.md holds entries separated by `§` lines (hermes-desktop reads them the same way). */
export function memoryEntries(content: string): MemoryEntry[] {
  if (!content.trim()) return [];
  const parts = content.includes('\n§\n') ? content.split('\n§\n') : content.split(/\n(?=- |\* |\d+\. )/);
  return parts.map((entry, index) => ({ index, content: entry.trim() })).filter((e) => e.content.length > 0);
}

/**
 * Parses a server-sent event stream and writes it back out with each payload passed
 * through `clean`. Comment lines (keepalives) pass unchanged; a payload that is not JSON
 * is dropped rather than relayed.
 */
export function sseTransform(clean: (event: string, data: Raw) => Raw): TransformStream<string, string> {
  let buffer = '';
  const emit = (block: string, controller: TransformStreamDefaultController<string>) => {
    const lines = block.split('\n');
    let event = 'message'; const data: string[] = []; let comment = false;
    for (const line of lines) {
      if (line.startsWith(':')) { comment = true; continue; }
      if (line.startsWith('event:')) event = line.slice(6).trim();
      else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
    }
    if (!data.length) { if (comment) controller.enqueue(': keepalive\n\n'); return; }
    let parsed: unknown;
    try { parsed = JSON.parse(data.join('\n')); } catch { return; }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return;
    controller.enqueue(`event: ${event}\ndata: ${JSON.stringify(clean(event, parsed as Raw))}\n\n`);
  };
  return new TransformStream<string, string>({
    transform(chunk, controller) {
      buffer += chunk.replace(/\r\n/g, '\n');
      let index: number;
      while ((index = buffer.indexOf('\n\n')) >= 0) {
        const block = buffer.slice(0, index); buffer = buffer.slice(index + 2);
        if (block.trim()) emit(block, controller);
      }
    },
    flush(controller) { if (buffer.trim()) emit(buffer, controller); },
  });
}
