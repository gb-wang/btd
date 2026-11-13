/**
 * A synthetic Hermes for tests and local development: an in-memory API server with two
 * profiles (the default at the root, `redar` under /p/redar with its own key) and a
 * dashboard that takes a session token. `syntheticHermes()` returns a fetch-shaped
 * transport; `scripts/synthetic-hermes.ts` serves the same thing over HTTP so the browser
 * can be checked without the owner's Hermes. Nothing here is real.
 */
export const SYNTHETIC_KEYS: Record<string, string> = { default: 'synthetic-default-key-0001', redar: 'synthetic-redar-key-0002' };
export const SYNTHETIC_DASHBOARD_TOKEN = 'synthetic-dashboard-token-0003';
const KEYS = SYNTHETIC_KEYS, DASHBOARD = SYNTHETIC_DASHBOARD_TOKEN;

type Row = Record<string, unknown>;
export function syntheticHermes() {
  const sessions: Record<string, Row[]> = {
    default: [
      { id: '20261112_173612_05a02cfd', source: 'telegram', user_id: '1', title: 'Populate the kanban', preview: 'Hermes has a board', started_at: 1794504972.1, ended_at: null, last_active: 1794543812.0, message_count: 4, tool_call_count: 1, model: 'synthetic-model', is_internal_child: false, pinned: false, archived: false, hidden: false },
      { id: 'child_1', source: 'subagent', title: 'child', started_at: 1794504000, ended_at: 1794504100, last_active: 1794504100, message_count: 2, tool_call_count: 0, is_internal_child: true },
      { id: 'cron_1', source: 'cron', title: 'nightly', started_at: 1794500000, ended_at: 1794500100, last_active: 1794500100, message_count: 2, tool_call_count: 0, is_internal_child: false },
    ],
    redar: [{ id: 'r_1', source: 'telegram', title: `Scan with key ${KEYS.redar}`, preview: null, started_at: 1794034363.7, ended_at: null, last_active: 1794600000, message_count: 10, tool_call_count: 3, is_internal_child: false }],
  };
  const messages: Record<string, Row[]> = {
    '20261112_173612_05a02cfd': [
      { id: 10, session_id: '20261112_173612_05a02cfd', role: 'user', content: 'Run echo hi <memory-context>remembered things</memory-context>\n\n[System: The skills available in this conversation changed.]', timestamp: 1794543670, display_kind: null },
      { id: 11, role: 'assistant', content: '', tool_calls: [{ id: 'toolu_1', type: 'function', function: { name: 'terminal', arguments: '{"command":"echo hi; export OPENAI_API_KEY=sk-abcdefghijklmnopqrstuv"}' } }], timestamp: 1794543675, finish_reason: 'tool_calls' },
      { id: 12, role: 'tool', tool_call_id: 'toolu_1', tool_name: 'terminal', content: JSON.stringify({ output: 'hi ' + 'x'.repeat(25_000), exit_code: 0 }), timestamp: 1794543676 },
      { id: 13, role: 'assistant', content: 'done, the bot token is 123456789:AAHFakeTokenValue0123456789abcdefghijk', timestamp: 1794543681, finish_reason: 'stop' },
      { id: 14, role: 'session_meta', content: null, timestamp: 1794543682 },
      { id: 15, role: 'user', content: '[OUT-OF-BAND USER MESSAGE from the owner] also check disk [/OUT-OF-BAND USER MESSAGE]', timestamp: 1794543690, display_kind: 'steer' },
      { id: 16, role: 'assistant', content: 'nope', timestamp: 1794543700, display_kind: 'failed_turn', display_metadata: JSON.stringify({ error: 'Rate limited', error_surface: { retryable: true, provider_label: 'Synthetic', model: 'synthetic-model' } }) },
      { id: 17, role: 'assistant', content: 'secret thoughts', timestamp: 1794543701, display_kind: 'hidden' },
    ],
  };
  const requests: { url: string; method: string; headers: Headers; body: string | null }[] = [];
  const kanban: Row[] = [{ id: 'task_1', title: 'Write the report', body: 'details', assignee: 'redar', status: 'todo', priority: 1, created_at: 1794500000, started_at: null, completed_at: null, result: null }];
  const transport = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url);
    const headers = new Headers(init?.headers);
    const body = typeof init?.body === 'string' ? init.body : null;
    requests.push({ url: url.toString(), method: init?.method ?? 'GET', headers, body });
    const json = (data: unknown, status = 200) => Response.json(data, { status });
    if (url.port === '9119') {
      if (headers.get('x-hermes-session-token') !== DASHBOARD) return json({ error: 'unauthenticated', detail: 'Unauthorized', reason: 'no_cookie' }, 401);
      const profile = url.searchParams.get('profile') ?? 'default';
      if (url.pathname === '/api/profiles') return json({ profiles: [{ name: 'default', path: '/home/synthetic/.hermes', description: '' }, { name: 'redar', path: '/home/synthetic/.hermes/profiles/redar', description: 'Scans the world' }] });
      if (url.pathname === '/api/memory') return json({ active: 'mem0', providers: [{ name: 'mem0', available: true, configured: true, status: 'ready' }, { name: 'honcho', available: false, configured: false, status: 'unavailable' }], builtin_files: { memory: 42, user: 7 } });
      if (url.pathname === '/api/fs/read-text') {
        const path = url.searchParams.get('path') ?? '';
        if (path.endsWith('/profiles/redar/memories/MEMORY.md')) return json({ text: `Likes brief answers\n§\nBot token 123456789:AAHFakeTokenValue0123456789abcdefghijk\n§\n`, byteSize: 80, truncated: false, path });
        if (path.endsWith('/profiles/redar/memories/USER.md')) return json({ text: 'Gabriel studies CS', byteSize: 18, truncated: false, path });
        return json({ detail: 'Not found' }, 404);
      }
      if (url.pathname === '/api/profiles/redar/soul') return init?.method === 'PUT' ? json({ ok: true }) : json('You are Redar.');
      if (url.pathname === '/api/skills') return json({ skills: [{ name: 'web-search', description: 'Searches', enabled: true }] });
      if (url.pathname === '/api/cron/jobs') return json([{ id: 'job1', name: 'Morning scan', schedule: { kind: 'cron', expr: '0 8 * * *', display: '0 8 * * *' }, schedule_display: '0 8 * * *', enabled: true, state: 'scheduled', next_run_at: '2026-11-13T08:00:00+00:00', last_run_at: null, last_status: 'ok' }]);
      if (url.pathname === '/api/plugins/kanban/boards') return json({ boards: [{ slug: 'main', name: 'Main', total: 1, counts: { todo: 1 } }], current: 'main' });
      if (url.pathname === '/api/plugins/kanban/board') { const columns = ['triage', 'todo', 'scheduled', 'ready', 'running', 'blocked', 'review', 'done'].map((name) => ({ name, tasks: kanban.filter((t) => t.status === name) })); return json({ columns, board: url.searchParams.get('board'), profile }); }
      if (url.pathname === '/api/plugins/kanban/assignees') return json({ assignees: ['default', 'redar'] });
      if (url.pathname === '/api/plugins/kanban/workers/active') return json({ workers: [{ run_id: 7, task_id: 'task_1', task_title: 'Write the report', profile: 'redar', started_at: 1794600000, last_heartbeat_at: 1794600050 }], count: 1 });
      if (url.pathname === '/api/plugins/kanban/tasks' && init?.method === 'POST') { const input = JSON.parse(body ?? '{}') as Row; const task = { id: 'task_2', title: input.title, body: input.body ?? null, assignee: input.assignee ?? null, status: input.triage ? 'triage' : 'todo', priority: input.priority ?? 0, created_at: 1794600100 }; kanban.push(task); return json({ task }); }
      const taskMatch = /^\/api\/plugins\/kanban\/tasks\/([^/]+)(\/comments)?$/.exec(url.pathname);
      if (taskMatch) {
        const task = kanban.find((t) => t.id === taskMatch[1]);
        if (!task) return json({ detail: 'No such task' }, 404);
        if (taskMatch[2]) return json({ ok: true });
        if (init?.method === 'PATCH') { Object.assign(task, JSON.parse(body ?? '{}')); return json({ task }); }
        if (init?.method === 'DELETE') { kanban.splice(kanban.indexOf(task), 1); return json({ ok: true }); }
        return json({ task, comments: [{ id: 1, author: 'redar', body: 'On it', created_at: 1794600010 }], runs: [{ id: 7, profile: 'redar', status: 'running', outcome: null, summary: null, error: null, started_at: 1794600000, ended_at: null }], parents: [], children: [] });
      }
      if (url.pathname === '/api/fs/download') return new Response(new Uint8Array([137, 80, 78, 71]), { headers: { 'Content-Type': 'image/png' } });
      return json({ detail: 'Not found' }, 404);
    }
    // The API server: /p/<profile>/… for secondary profiles, each with its own key.
    const prefixed = /^\/p\/([a-z0-9_-]+)(\/.*)$/.exec(url.pathname);
    const profile = prefixed ? prefixed[1]! : 'default', path = prefixed ? prefixed[2]! : url.pathname;
    if (!(profile in KEYS)) return json({ error: { message: 'Unknown profile' } }, 404);
    if (headers.get('authorization') !== `Bearer ${KEYS[profile]}`) return json({ error: { message: 'Invalid API key', type: 'authentication_error' } }, 401);
    if (path === '/v1/capabilities') return json({ object: 'hermes.api_server.capabilities', model: profile === 'default' ? 'Chief' : 'Redar', features: { session_chat_streaming: true } });
    if (path === '/health/detailed') return json({ status: 'ok', version: '0.23.1', gateway_state: 'running', platforms: { api_server: { metrics: { active_runs: 1 } } } });
    if (path === '/api/sessions' && (init?.method ?? 'GET') === 'GET') {
      const limit = Number(url.searchParams.get('limit') ?? 50), offset = Number(url.searchParams.get('offset') ?? 0);
      const all = sessions[profile] ?? [];
      return json({ object: 'list', data: all.slice(offset, offset + limit), limit, offset, has_more: offset + limit < all.length });
    }
    if (path === '/api/sessions' && init?.method === 'POST') { const input = JSON.parse(body ?? '{}') as Row; const session = { id: 'api_new_1', source: 'api_server', title: input.title, started_at: 1794700000, ended_at: null, last_active: 1794700000, message_count: 0, tool_call_count: 0 }; (sessions[profile] ??= []).push(session); messages[session.id] = []; return json({ object: 'hermes.session', session }); }
    const one = /^\/api\/sessions\/([^/]+)$/.exec(path);
    if (one) {
      const session = (sessions[profile] ?? []).find((s) => s.id === decodeURIComponent(one[1]!));
      if (!session) return json({ error: { message: 'Session not found' } }, 404);
      if (init?.method === 'PATCH') { Object.assign(session, JSON.parse(body ?? '{}')); return json({ object: 'hermes.session', session }); }
      if (init?.method === 'DELETE') { sessions[profile] = sessions[profile]!.filter((s) => s !== session); return json({ object: 'hermes.session.deleted', id: session.id, deleted: true }); }
      return json(session);
    }
    const history = /^\/api\/sessions\/([^/]+)\/messages$/.exec(path);
    if (history) {
      const rows = [...(messages[decodeURIComponent(history[1]!)] ?? [])].sort((a, b) => Number(b.id) - Number(a.id));
      const limit = Number(url.searchParams.get('limit') ?? 500), offset = Number(url.searchParams.get('offset') ?? 0);
      const pageRows = rows.slice(offset, offset + limit);
      return json({ object: 'list', session_id: history[1], data: pageRows, pagination: { limit, offset, order: 'latest', returned: pageRows.length } });
    }
    const chat = /^\/api\/sessions\/([^/]+)\/chat\/stream$/.exec(path);
    if (chat) {
      const input = JSON.parse(body ?? '{}') as Row;
      const sid = decodeURIComponent(chat[1]!);
      const text = typeof input.message === 'string' ? input.message : JSON.stringify(input.message);
      const next = (messages[sid]?.length ?? 0) + 100;
      const stored = [
        { id: next, role: 'user', content: text, timestamp: 1794700001, display_kind: 'internal_notification' },
        { id: next + 1, role: 'assistant', content: `Echo: ${text} (never say sk-abcdefghijklmnopqrstuv)`, timestamp: 1794700002, finish_reason: 'stop' },
      ];
      (messages[sid] ??= []).push(...stored);
      const frames = [
        ['run.started', { user_message: { role: 'user', content: text }, run_id: 'run_1', seq: 1 }],
        ['message.started', { message: { id: 'msg_1', role: 'assistant' }, run_id: 'run_1', seq: 2 }],
        ['tool.started', { message_id: 'msg_1', tool_name: 'terminal', preview: 'curl -H "Authorization: Bearer sk-abcdefghijklmnopqrstuv"', args: { command: 'curl' }, run_id: 'run_1', seq: 3 }],
        ['approval.request', { request_id: 'req_1', command: 'rm -rf build', choices: ['once', 'deny'], run_id: 'run_1', seq: 4 }],
        ['clarify.request', { prompt_id: 'clar_1', question: 'Which build?', choices: ['debug', 'release'], multi_select: false, execution_generation: 3, run_id: 'run_1', seq: 5 }],
        ['tool.completed', { message_id: 'msg_1', tool_name: 'terminal', run_id: 'run_1', seq: 6 }],
        ['assistant.delta', { message_id: 'msg_1', delta: 'Echo: ', run_id: 'run_1', seq: 7 }],
        ['assistant.completed', { message_id: 'msg_1', content: stored[1]!.content, completed: true, run_id: 'run_1', seq: 8 }],
        ['run.completed', { message_id: 'msg_1', completed: true, messages: stored, run_id: 'run_1', seq: 9 }],
        ['done', { run_id: 'run_1', seq: 10 }],
      ] as const;
      const stream = new ReadableStream<Uint8Array>({ start(controller) {
        const encoder = new TextEncoder();
        controller.enqueue(encoder.encode(': keepalive\n\n'));
        for (const [event, data] of frames) controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
        controller.close();
      } });
      return new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } });
    }
    const run = /^\/v1\/runs\/([^/]+)(?:\/(stop|steer|approval|clarify))?$/.exec(path);
    if (run) {
      if (!run[2]) return json({ id: run[1], status: 'completed' });
      return json({ run_id: run[1], action: run[2], received: JSON.parse(body ?? '{}') });
    }
    return json({ error: { message: 'Not found' } }, 404);
  };
  return { transport, requests, sessions, messages, kanban };
}

