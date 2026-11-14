/** The Agents proxy against the synthetic Hermes (synthetic.ts). Nothing here reaches a real Hermes. */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { TaskDatabase } from '../store';
import { application } from '../app';
import { AgentsConfig } from './config';
import { redactSecrets } from './redact';
import { cleanUserText, normalizeMessage, normalizeMessages } from './messages';
import { AgentsRoutes, memoryEntries, sseTransform } from './routes';
import { HermesUpstream } from './upstream';
import { AgentFiles } from './files';
import { RakazoStatusSource } from '../rakazo/status';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import { SYNTHETIC_DASHBOARD_TOKEN as DASHBOARD, SYNTHETIC_KEYS as KEYS, syntheticHermes } from './synthetic';

const encoded = await Bun.password.hash('synthetic-password');
let now = new Date('2026-11-13T12:00:00Z');
let store: TaskDatabase, app: ReturnType<typeof application>, hermes: ReturnType<typeof syntheticHermes>, config: AgentsConfig;
async function call(path: string, body?: unknown, token = 'sk-demo-test', method?: string) {
  return app(new Request(`http://127.0.0.1${path}`, { method: method ?? (body === undefined ? 'GET' : 'POST'), headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'X-Btd-Platform': 'web' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }));
}
beforeEach(() => {
  now = new Date('2026-11-13T12:00:00Z');
  store = new TaskDatabase(':memory:', () => now);
  store.db.query('INSERT INTO accounts(id,name,password) VALUES (?,?,?)').run(1, 'synthetic-owner', encoded);
  store.mint(1, 'sk-demo-test'); store.mint(1, 'sk-demo-reader', undefined, ['agents:read']); store.mint(1, 'sk-demo-tasks', undefined, ['tasks:read']);
  hermes = syntheticHermes();
  config = new AgentsConfig(store, { HERMES_API_URL: 'http://127.0.0.1:8642', HERMES_API_KEY: KEYS.default, HERMES_API_KEY_REDAR: KEYS.redar, HERMES_DASHBOARD_URL: 'http://127.0.0.1:9119', HERMES_DASHBOARD_SESSION_TOKEN: DASHBOARD, HERMES_MEDIA_ROOTS: '/home/synthetic/.hermes' });
  app = application(store, { agentsConfig: config, hermesTransport: hermes.transport });
});
afterEach(() => store.close());

describe('redaction and cleaning', () => {
  test('credential shapes and known secrets are cut, prefixes kept', () => {
    const text = 'token 123456789:AAHFakeTokenValue0123456789abcdefghijk key sk-abcdefghijklmnopqrstuv Authorization: Bearer abc.def OPENAI_API_KEY=xyz123 plain words ' + KEYS.redar;
    const out = redactSecrets(text, [KEYS.redar]);
    expect(out).not.toContain('AAHFake'); expect(out).not.toContain('sk-abcdef'); expect(out).not.toContain('abc.def'); expect(out).not.toContain('xyz123'); expect(out).not.toContain(KEYS.redar);
    expect(out).toContain('Authorization: Bearer [redacted]'); expect(out).toContain('OPENAI_API_KEY=[redacted]'); expect(out).toContain('plain words');
    expect(redactSecrets('-----BEGIN RSA PRIVATE KEY-----\nabc\n-----END RSA PRIVATE KEY-----')).toBe('[redacted]');
  });
  test('user text loses memory context, system notes and out-of-band wrappers', () => {
    expect(cleanUserText('hello <memory-context>x</memory-context> there\n\n[System: skills changed.]')).toBe('hello  there');
    expect(cleanUserText('[OUT-OF-BAND USER MESSAGE sent while running] stop that [/OUT-OF-BAND USER MESSAGE]')).toBe('stop that');
    expect(cleanUserText('[System: a]\nreal [System: b] [System: c]')).toBe('[System: a]\nreal');
  });
  test('rows are normalized: hidden and meta dropped, tool output cut, failures carry their surface', () => {
    const rows = normalizeMessages([{ id: 2, role: 'tool', content: 'y'.repeat(30_000), tool_call_id: 't', tool_name: 'terminal', timestamp: 1 }, { id: 1, role: 'session_meta', content: null }, { id: 3, role: 'assistant', content: 'x', display_kind: 'hidden' },
      { id: 4, role: 'assistant', content: 'failed', display_kind: 'failed_turn', display_metadata: { error: 'Overloaded', error_surface: { retryable: false, provider: 'p' } } }]);
    expect(rows.map((r) => r.id)).toEqual([2, 4]);
    expect(rows[0]!.truncated).toBe(true); expect(rows[0]!.content.length).toBe(20_000);
    expect(rows[1]!.error).toEqual({ message: 'Overloaded', retryable: false, provider: 'p', model: null });
    expect(normalizeMessage({ id: 5, role: 'user', content: [{ type: 'text', text: 'see' }, { type: 'image_url', image_url: { url: 'data:image/png;base64,AA==' } }] })?.content).toBe('see\n[image]');
  });
  test('a long tool envelope keeps its shape when cut', () => {
    const [row] = normalizeMessages([{ id: 1, role: 'tool', content: JSON.stringify({ output: 'z'.repeat(30_000), exit_code: 0, error: null }), timestamp: 1 }]);
    expect(row!.truncated).toBe(true); expect(row!.content.length).toBeLessThanOrEqual(20_000);
    expect(JSON.parse(row!.content)).toMatchObject({ exit_code: 0, error: null });
  });
  test('stored rows on any stream event are normalized; rows without an id are dropped', () => {
    const routes = new AgentsRoutes(config, new HermesUpstream(config, hermes.transport), async () => ({}));
    const failed = routes.cleanEvent('run.failed', { completed: false, messages: [{ role: 'assistant', content: 'Your request was not processed.', timestamp: 1, display_kind: 'failed_turn' }] }, []);
    expect(failed.messages).toEqual([]);
    const done = routes.cleanEvent('run.completed', { messages: [{ id: 7, role: 'assistant', content: 'ok sk-abcdefghijklmnopqrstuv', timestamp: 1 }] }, []);
    expect((done.messages as { id: number; content: string }[])[0]).toMatchObject({ id: 7, content: 'ok [redacted]' });
  });
  test('memory entries split on § or on list items', () => {
    expect(memoryEntries('a\n§\nb\n§\n').map((e) => e.content)).toEqual(['a', 'b']);
    expect(memoryEntries('- one\n- two').map((e) => e.content)).toEqual(['- one', '- two']);
  });
  test('the SSE transform re-emits parsed events through the cleaner and keeps keepalives', async () => {
    const seen: string[] = [];
    const out = new ReadableStream<string>({ start(c) { c.enqueue(': ping\n\nevent: a\ndata: {"x":1,\r\n'); c.enqueue('data: "y":2}\n\nevent: b\ndata: not json\n\ndata: {"z":3}'); c.close(); } })
      .pipeThrough(sseTransform((event, data) => { seen.push(event); return { ...data, cleaned: true }; }));
    let text = ''; const reader = out.getReader();
    for (;;) { const { value, done } = await reader.read(); if (done) break; text += value; }
    expect(seen).toEqual(['a', 'message']);
    expect(text).toBe(': keepalive\n\nevent: a\ndata: {"x":1,"y":2,"cleaned":true}\n\nevent: message\ndata: {"z":3,"cleaned":true}\n\n');
  });
});

describe('settings', () => {
  test('secrets never come back; saved values win over the environment and clear back to it', async () => {
    let settings = await (await call('/api/v1/settings/agents')).json();
    expect(settings.apiUrl).toEqual({ value: 'http://127.0.0.1:8642', source: 'server' });
    expect(settings.dashboardToken).toEqual({ set: true, preview: '…0003', source: 'server' });
    expect(settings.profiles.map((p: { name: string }) => p.name)).toEqual(['default', 'redar']);
    expect(JSON.stringify(settings)).not.toContain(KEYS.redar);
    settings = await (await call('/api/v1/settings/agents', { apiUrl: 'http://10.0.0.5:8642' })).json();
    expect(settings.apiUrl).toEqual({ value: 'http://10.0.0.5:8642', source: 'settings' });
    settings = await (await call('/api/v1/settings/agents', { apiUrl: null })).json();
    expect(settings.apiUrl.source).toBe('server');
    expect((await call('/api/v1/settings/agents', { apiUrl: 'ftp://x' })).status).toBe(400);
    settings = await (await call('/api/v1/settings/agents/profile', { name: 'luke', label: 'Luke', description: 'Everyday help', color: '#12a594', key: 'synthetic-luke-key-0004' })).json();
    const luke = settings.profiles.find((p: { name: string }) => p.name === 'luke');
    expect(luke).toMatchObject({ label: 'Luke', hasKey: true, keyPreview: '…0004', keySource: 'settings', color: '#12a594' });
    settings = await (await call('/api/v1/settings/agents/profile/remove', { name: 'luke' })).json();
    expect(settings.profiles.some((p: { name: string }) => p.name === 'luke')).toBe(false);
    expect((await call('/api/v1/settings/agents/profile', { name: 'Bad Name' })).status).toBe(400);
    expect((await call('/api/v1/settings/agents', undefined, 'sk-demo-reader')).status).toBe(403);
  });
});

describe('rakazo', () => {
  test('the Agents tab learns where the rakazo front is, with the agents:read scope', async () => {
    expect(await (await call('/api/v1/agents/rakazo')).json()).toMatchObject({ configured: false, url: null });
    const rakazo = new RakazoStatusSource({ upstream: 'https://rakazo.synthetic.test', publicUrl: 'https://agents.synthetic.test' }, async () => new Response('20261111172034'));
    app = application(store, { agentsConfig: config, hermesTransport: hermes.transport, rakazo });
    expect(await (await call('/api/v1/agents/rakazo', undefined, 'sk-demo-reader')).json()).toMatchObject({ configured: true, url: 'https://agents.synthetic.test', reachable: true, build: '20261111172034', newer: false });
    expect((await call('/api/v1/agents/rakazo', undefined, 'sk-demo-tasks')).status).toBe(403);
  });
});

describe('bots, sessions and messages', () => {
  test('status asks each profile with its own key and the dashboard with the token', async () => {
    const status = await (await call('/api/v1/agents/status')).json();
    expect(status.configured).toBe(true);
    expect(status.profiles.map((p: { name: string; api: { ok: boolean; model: string } }) => [p.name, p.api.ok, p.api.model])).toEqual([['default', true, 'Chief'], ['redar', true, 'Redar']]);
    expect(status.dashboard).toEqual({ reachable: true, authenticated: true, error: null });
    const redar = hermes.requests.find((r) => r.url.includes('/p/redar/v1/capabilities'));
    expect(redar?.headers.get('authorization')).toBe(`Bearer ${KEYS.redar}`);
    expect(hermes.requests.find((r) => r.url.endsWith(':8642/v1/capabilities'))?.headers.get('authorization')).toBe(`Bearer ${KEYS.default}`);
  });
  test('a wrong key is reported as Hermes refusing it, never as a btd sign-in problem', async () => {
    await call('/api/v1/settings/agents/profile', { name: 'redar', key: 'wrong-key-00000000' });
    const status = await (await call('/api/v1/agents/status')).json();
    expect(status.profiles[1].api.ok).toBe(false); expect(status.profiles[1].api.error).toContain('refused the key');
    const response = await call('/api/v1/agents/sessions?profile=redar');
    expect(response.status).toBe(200);
    expect((await response.json()).errors[0]).toMatchObject({ profile: 'redar' });
  });
  test('profiles take the description Hermes knows when the owner wrote none', async () => {
    const { profiles } = await (await call('/api/v1/agents/profiles')).json();
    expect(profiles[1]).toMatchObject({ name: 'redar', label: 'Redar', description: 'Scans the world', hasKey: true });
    expect(JSON.stringify(profiles)).not.toContain('key');
  });
  test('sessions merge across bots, hide internal children and odd sources, and redact titles', async () => {
    const { sessions, errors } = await (await call('/api/v1/agents/sessions')).json();
    expect(errors).toEqual([]);
    expect(sessions.map((s: { id: string }) => s.id)).toEqual(['r_1', '20261112_173612_05a02cfd']);
    expect(sessions[0].title).toBe('Scan with key [redacted]');
    const all = await (await call('/api/v1/agents/sessions?profile=default&sources=all')).json();
    expect(all.sessions.map((s: { id: string }) => s.id)).toEqual(['20261112_173612_05a02cfd', 'cron_1']);
  });
  test('messages are cleaned, oldest first, with the session_meta and hidden rows gone', async () => {
    const page = await (await call('/api/v1/agents/messages?profile=default&id=20261112_173612_05a02cfd')).json();
    expect(page.messages.map((m: { id: number }) => m.id)).toEqual([10, 11, 12, 13, 15, 16]);
    expect(page.messages[0].content).toBe('Run echo hi');
    expect(page.messages[1].toolCalls[0]).toMatchObject({ id: 'toolu_1', name: 'terminal' });
    expect(page.messages[1].toolCalls[0].arguments).not.toContain('sk-abc');
    expect(page.messages[2].truncated).toBe(true);
    expect(page.messages[3].content).toBe('done, the bot token is [redacted]');
    expect(page.messages[4]).toMatchObject({ displayKind: 'steer', content: 'also check disk' });
    expect(page.messages[5].error).toMatchObject({ message: 'Rate limited', retryable: true, provider: 'Synthetic' });
    expect(page.cursor).toBe(16); expect(page.hasOlder).toBe(false);
  });
  test('polling with a cursor returns only newer rows and pages back until it passes the cursor', async () => {
    for (let i = 0; i < 30; i++) hermes.messages['20261112_173612_05a02cfd']!.push({ id: 100 + i, role: 'assistant', content: `row ${i}`, timestamp: 1794544000 + i });
    const fresh = await (await call('/api/v1/agents/messages?profile=default&id=20261112_173612_05a02cfd&after=16&limit=10')).json();
    expect(fresh.messages.length).toBe(30);
    expect(fresh.messages[0].id).toBe(100); expect(fresh.messages[29].id).toBe(129); expect(fresh.cursor).toBe(129);
    const older = await (await call('/api/v1/agents/messages?profile=default&id=20261112_173612_05a02cfd&limit=10&offset=10')).json();
    expect(older.hasOlder).toBe(true); expect(older.nextOffset).toBe(20);
  });
  test('create, rename and delete go to the right profile', async () => {
    const created = await (await call('/api/v1/agents/sessions/create', { profile: 'redar', title: 'Plan the week' })).json();
    expect(created.session).toMatchObject({ profile: 'redar', id: 'api_new_1', title: 'Plan the week' });
    expect(hermes.requests.at(-1)?.url).toContain('/p/redar/api/sessions');
    const renamed = await (await call('/api/v1/agents/sessions/update', { profile: 'redar', id: 'api_new_1', title: 'Week plan' })).json();
    expect(renamed.session.title).toBe('Week plan');
    expect(hermes.requests.at(-1)?.method).toBe('PATCH');
    expect(await (await call('/api/v1/agents/sessions/delete', { profile: 'redar', id: 'api_new_1' })).json()).toEqual({ ok: true });
    expect((await call('/api/v1/agents/session?profile=redar&id=api_new_1')).status).toBe(404);
  });
});

describe('a turn', () => {
  async function events(response: Response) {
    const text = await response.text();
    return text.split('\n\n').filter((b) => b.startsWith('event:')).map((b) => { const [e, d] = b.split('\n'); return { event: e!.slice(7), data: JSON.parse(d!.slice(6)) as Record<string, unknown> }; });
  }
  test('streams every Hermes event, redacted, with the final rows in our stored shape', async () => {
    const response = await call('/api/v1/agents/chat', { profile: 'default', id: '20261112_173612_05a02cfd', message: 'echo hi', idempotencyKey: 'turn-1' });
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('text/event-stream');
    const list = await events(response);
    expect(list.map((e) => e.event)).toEqual(['run.started', 'message.started', 'tool.started', 'approval.request', 'clarify.request', 'tool.completed', 'assistant.delta', 'assistant.completed', 'run.completed', 'done']);
    expect((list[2]!.data.preview as string)).toBe('curl -H "Authorization: Bearer [redacted]"');
    expect(list[7]!.data.content).toBe('Echo: echo hi (never say [redacted])');
    const stored = list[8]!.data.messages as { id: number; role: string; displayKind: string | null }[];
    expect(stored.map((m) => [m.role, m.displayKind])).toEqual([['user', 'internal_notification'], ['assistant', null]]);
    const upstream = hermes.requests.find((r) => r.url.includes('/chat/stream'));
    expect(upstream?.headers.get('idempotency-key')).toBe('turn-1');
    expect(upstream?.headers.get('accept')).toBe('text/event-stream');
    expect(JSON.parse(upstream?.body ?? '{}')).toEqual({ message: 'echo hi' });
  });
  test('images become content parts and an empty turn is refused', async () => {
    await call('/api/v1/agents/chat', { profile: 'default', id: '20261112_173612_05a02cfd', message: 'look', images: ['data:image/png;base64,iVBORw0KGgo='] });
    const sent = JSON.parse(hermes.requests.at(-1)?.body ?? '{}');
    expect(sent.message).toEqual([{ type: 'text', text: 'look' }, { type: 'image_url', image_url: { url: 'data:image/png;base64,iVBORw0KGgo=' } }]);
    expect((await call('/api/v1/agents/chat', { profile: 'default', id: '20261112_173612_05a02cfd', message: '   ' })).status).toBe(400);
  });
  test('stop, steer, approval and clarify answer the run on the API server', async () => {
    expect((await (await call('/api/v1/agents/run/stop', { profile: 'redar', runId: 'run_1' })).json()).action).toBe('stop');
    expect(hermes.requests.at(-1)?.url).toContain('/p/redar/v1/runs/run_1/stop');
    const steer = await (await call('/api/v1/agents/run/steer', { profile: 'default', runId: 'run_1', message: 'also disk' })).json();
    expect(steer.received).toEqual({ message: 'also disk' });
    const approval = await (await call('/api/v1/agents/run/approval', { profile: 'default', runId: 'run_1', requestId: 'req_1', choice: 'once' })).json();
    expect(approval.received).toEqual({ choice: 'once', request_id: 'req_1' });
    expect((await call('/api/v1/agents/run/approval', { profile: 'default', runId: 'run_1', choice: 'maybe' })).status).toBe(400);
    const clarify = await (await call('/api/v1/agents/run/clarify', { profile: 'default', runId: 'run_1', requestId: 'clar_1', executionGeneration: 3, answer: 'release' })).json();
    expect(clarify.received).toEqual({ request_id: 'clar_1', execution_generation: 3, answer: 'release' });
    expect((await (await call('/api/v1/agents/run?profile=default&runId=run_1')).json()).status).toBe('completed');
  });
  test('writes need agents:write; reads need agents:read', async () => {
    expect((await call('/api/v1/agents/chat', { profile: 'default', id: 'x_1234', message: 'hi' }, 'sk-demo-reader')).status).toBe(403);
    expect((await call('/api/v1/agents/sessions', undefined, 'sk-demo-reader')).status).toBe(200);
    expect((await call('/api/v1/agents/sessions', undefined, 'sk-demo-tasks')).status).toBe(403);
  });
});

describe('attachments', () => {
  test('an upload is kept, linked without a token, served inline or as a download, and swept after thirty days', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'btd-agent-files-'));
    try {
      app = application(store, { agentsConfig: config, hermesTransport: hermes.transport, filesDir: dir });
      const upload = (name: string, type: string, body: string | Blob, token = 'sk-demo-test') => app(new Request(`http://127.0.0.1/api/v1/agents/upload?profile=default&name=${encodeURIComponent(name)}`,
        { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': type, 'X-Btd-Platform': 'web' }, body }));
      const response = await upload('notes final.txt', 'text/plain', 'hello from a test');
      expect(response.status).toBe(200);
      const { file } = await response.json();
      expect(file).toMatchObject({ name: 'notes final.txt', type: 'text/plain', size: 17 });
      expect(file.url).toBe(`http://127.0.0.1/api/v1/agents/file?id=${file.id}&name=notes%20final.txt`);
      // Fetched without any token, as Hermes will.
      const served = await app(new Request(file.url));
      expect(served.status).toBe(200); expect(served.headers.get('content-disposition')).toBe('inline; filename="notes final.txt"');
      expect(await served.text()).toBe('hello from a test');
      const bin = await (await upload('tool.bin', 'application/octet-stream', new Blob([new Uint8Array([1, 2, 3])]))).json();
      const download = await app(new Request(bin.file.url));
      expect(download.headers.get('content-disposition')).toBe('attachment; filename="tool.bin"');
      expect((await app(new Request('http://127.0.0.1/api/v1/agents/file?id=' + 'f'.repeat(64)))).status).toBe(404);
      expect((await upload('x.txt', 'text/plain', 'x', 'sk-demo-reader')).status).toBe(403);
      expect((await upload('empty.txt', 'text/plain', '')).status).toBe(400);
      now = new Date('2026-12-20T12:00:00Z');
      const files = new AgentFiles(store, dir);
      expect(await files.sweep()).toBe(2);
      expect((await app(new Request(file.url))).status).toBe(404);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  test('without a files directory an upload is refused with a reason', async () => {
    const response = await app(new Request('http://127.0.0.1/api/v1/agents/upload?profile=default&name=a.txt', { method: 'POST', headers: { Authorization: 'Bearer sk-demo-test', 'X-Btd-Platform': 'web' }, body: 'x' }));
    expect(response.status).toBe(409);
  });
});

describe('the dashboard: now, kanban, memory, skills and media', () => {
  test('activity joins the API health, live chats, kanban workers and cron', async () => {
    const activity = await (await call('/api/v1/agents/activity?profile=redar')).json();
    expect(activity.api).toMatchObject({ reachable: true, version: '0.23.1', activeRuns: 1, gateway: 'running' });
    expect(activity.liveSessions.map((s: { id: string }) => s.id)).toEqual(['r_1']);
    expect(activity.workers[0]).toMatchObject({ runId: 7, taskId: 'task_1', profile: 'redar' });
    expect(activity.cron[0]).toMatchObject({ id: 'job1', name: 'Morning scan', schedule: '0 8 * * *', enabled: true, nextRunAt: Date.parse('2026-11-13T08:00:00+00:00') / 1000, lastStatus: 'ok' });
    expect(hermes.requests.find((r) => r.url.includes('/api/cron/jobs'))?.url).toContain('profile=redar');
  });
  test('kanban: board columns in order, then create, move, comment and delete', async () => {
    const board = await (await call('/api/v1/agents/kanban?profile=redar')).json();
    expect(board.board).toBe('main'); expect(board.assignees).toEqual(['default', 'redar']);
    expect(board.columns.map((c: { status: string }) => c.status)).toEqual(['triage', 'todo', 'scheduled', 'ready', 'running', 'blocked', 'review', 'done']);
    expect(board.columns[1].tasks[0]).toMatchObject({ id: 'task_1', title: 'Write the report', assignee: 'redar' });
    const created = await (await call('/api/v1/agents/kanban/create', { profile: 'redar', title: 'Check feeds', priority: 2, assignee: 'redar' })).json();
    expect(created.task).toMatchObject({ id: 'task_2', status: 'todo', priority: 2 });
    expect(JSON.parse(hermes.requests.at(-1)?.body ?? '{}').idempotency_key).toBeTruthy();
    const moved = await (await call('/api/v1/agents/kanban/update', { profile: 'redar', id: 'task_2', status: 'ready' })).json();
    expect(moved.task.status).toBe('ready');
    expect(hermes.requests.at(-1)).toMatchObject({ method: 'PATCH' });
    const detail = await (await call('/api/v1/agents/kanban/comment', { profile: 'redar', id: 'task_1', body: 'Looks good' })).json();
    expect(detail.comments[0]).toMatchObject({ author: 'redar', body: 'On it' });
    expect(detail.runs[0]).toMatchObject({ id: 7, status: 'running' });
    expect(await (await call('/api/v1/agents/kanban/delete', { profile: 'redar', id: 'task_2' })).json()).toEqual({ ok: true });
    expect((await call('/api/v1/agents/kanban/task?profile=redar&id=task_2')).status).toBe(404);
  });
  test('memory reads the provider, the files under the profile home and SOUL, redacted and read only', async () => {
    const memory = await (await call('/api/v1/agents/memory?profile=redar')).json();
    expect(memory.provider).toBe('mem0');
    expect(memory.memory.entries.map((e: { content: string }) => e.content)).toEqual(['Likes brief answers', 'Bot token [redacted]']);
    expect(memory.user).toMatchObject({ content: 'Gabriel studies CS', exists: true });
    expect(memory.soul).toEqual({ content: 'You are Redar.', exists: true });
    expect(memory.readOnly).toBe(true);
    expect(hermes.requests.find((r) => r.url.includes('read-text'))?.url).toContain(encodeURIComponent('/home/synthetic/.hermes/profiles/redar/memories/MEMORY.md'));
    await call('/api/v1/agents/memory/soul', { profile: 'redar', content: 'You are Redar, briefer.' });
    const put = hermes.requests.find((r) => r.method === 'PUT' && r.url.includes('/api/profiles/redar/soul'));
    expect(JSON.parse(put?.body ?? '{}')).toEqual({ content: 'You are Redar, briefer.' });
    const { skills } = await (await call('/api/v1/agents/skills?profile=redar')).json();
    expect(skills).toEqual([{ name: 'web-search', description: 'Searches', source: null, enabled: true }]);
  });
  test('media streams only from allowed roots and never as HTML', async () => {
    const ok = await call(`/api/v1/agents/media?profile=default&path=${encodeURIComponent('/home/synthetic/.hermes/image_cache/a.png')}`);
    expect(ok.status).toBe(200); expect(ok.headers.get('content-type')).toBe('image/png'); expect(ok.headers.get('content-security-policy')).toContain('sandbox');
    expect((await call(`/api/v1/agents/media?profile=default&path=${encodeURIComponent('/etc/passwd')}`)).status).toBe(403);
    expect((await call(`/api/v1/agents/media?profile=default&path=${encodeURIComponent('/home/synthetic/.hermes/../.ssh/id')}`)).status).toBe(400);
    expect((await call(`/api/v1/agents/media?profile=default&path=${encodeURIComponent('/home/synthetic/.hermes-other/x')}`)).status).toBe(403);
  });
  test('without a dashboard token the dashboard features say so and the chat still works', async () => {
    config = new AgentsConfig(store, { HERMES_API_URL: 'http://127.0.0.1:8642', HERMES_API_KEY: KEYS.default, HERMES_DASHBOARD_URL: 'http://127.0.0.1:9119' });
    app = application(store, { agentsConfig: config, hermesTransport: hermes.transport });
    const kanban = await call('/api/v1/agents/kanban?profile=default');
    expect(kanban.status).toBe(409); expect((await kanban.json()).error).toContain('session token');
    expect((await call('/api/v1/agents/sessions?profile=default')).status).toBe(200);
    const status = await (await call('/api/v1/agents/status')).json();
    expect(status.dashboard.authenticated).toBe(false);
  });
});
