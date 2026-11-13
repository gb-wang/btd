import { describe, expect, test } from 'bun:test';
import type { AgentMessage, AgentSession } from '@btd/shared/agents';
import { applyEvent, argsPreview, buildThread, groupSessions, isActive, newRun, sessionTitle, toolOutputText } from './model';

const row = (over: Partial<AgentMessage> & { id: number; role: AgentMessage['role'] }): AgentMessage => ({ content: '', toolCalls: [], toolCallId: null, toolName: null, timestamp: 1_794_543_600 + over.id, finishReason: null, reasoning: null, displayKind: null, error: null, truncated: false, ...over });

describe('buildThread', () => {
  test('folds tool rounds into one group before the reply, attaches outputs by call id, marks blocked and failed', () => {
    const items = buildThread([
      row({ id: 1, role: 'user', content: 'Run it' }),
      row({ id: 2, role: 'assistant', toolCalls: [{ id: 'a', name: 'terminal', arguments: '{"command":"ls"}' }], finishReason: 'tool_calls' }),
      row({ id: 3, role: 'tool', toolCallId: 'a', toolName: 'terminal', content: '{"output":"file.txt","exit_code":0,"error":null}' }),
      row({ id: 4, role: 'assistant', toolCalls: [{ id: 'b', name: 'terminal', arguments: '{"command":"rm -rf /"}' }, { id: 'c', name: 'read_file', arguments: '{"path":"/x"}' }] }),
      row({ id: 5, role: 'tool', toolCallId: 'b', toolName: 'terminal', content: 'BLOCKED: denied by the owner' }),
      row({ id: 6, role: 'tool', toolCallId: 'c', toolName: 'read_file', content: '{"output":"","exit_code":1,"error":"No such file"}', truncated: true }),
      row({ id: 7, role: 'assistant', content: 'Done.' }),
    ]);
    expect(items.map((i) => i.kind)).toEqual(['day', 'user', 'tools', 'assistant']);
    const tools = items[2] as Extract<typeof items[number], { kind: 'tools' }>;
    expect(tools.steps.map((s) => [s.name, s.output, s.blocked, s.failed, s.truncated])).toEqual([['terminal', 'file.txt', false, false, false], ['terminal', 'BLOCKED: denied by the owner', true, false, false], ['read_file', 'Error: No such file', false, true, true]]);
  });
  test('a reply with text and calls shows the text then the group; a tool result without a call still shows', () => {
    const items = buildThread([row({ id: 1, role: 'assistant', content: 'Let me look', toolCalls: [{ id: 'a', name: 'web_search', arguments: '{"query":"x"}' }] }), row({ id: 2, role: 'tool', toolCallId: 'zzz', toolName: 'other', content: 'y' })]);
    expect(items.map((i) => i.kind)).toEqual(['day', 'assistant', 'tools']);
    expect((items[2] as Extract<typeof items[number], { kind: 'tools' }>).steps.map((s) => s.name)).toEqual(['web_search', 'other']);
  });
  test('steers, notices, failed turns and day breaks', () => {
    const items = buildThread([
      row({ id: 1, role: 'user', content: 'also check disk', displayKind: 'steer' }),
      row({ id: 2, role: 'user', content: '[Scheduled reminder fired]', displayKind: 'internal_notification' }),
      row({ id: 3, role: 'user', content: 'hello from the app', displayKind: 'internal_notification' }),
      row({ id: 4, role: 'assistant', content: 'nope', displayKind: 'failed_turn', error: { message: 'Rate limited', retryable: true, provider: null, model: null } }),
      row({ id: 5, role: 'user', content: 'next day', timestamp: 1_794_543_600 + 5 + 86_400 * 2 }),
    ]);
    expect(items.map((i) => i.kind)).toEqual(['day', 'user', 'user', 'user', 'failed', 'day', 'user']);
    const users = items.filter((i) => i.kind === 'user') as Extract<typeof items[number], { kind: 'user' }>[];
    expect(users.map((u) => [u.steer, u.notice])).toEqual([[true, false], [false, true], [false, false], [false, false]]);
  });
  test('a scheduled delivery stored as a user row becomes the bot\'s delivery', () => {
    const items = buildThread([row({ id: 1, role: 'user', content: '[Cron delivery: Redar Daily News] ## Headlines\n- one' })]);
    expect(items[1]).toMatchObject({ kind: 'delivery', job: 'Redar Daily News', text: '## Headlines\n- one' });
  });
  test('tool output text unwraps the JSON envelope', () => {
    expect(toolOutputText('{"output":"hi","exit_code":0,"error":null}')).toEqual({ text: 'hi', failed: false });
    expect(toolOutputText('{"output":"","exit_code":2,"error":"boom"}')).toEqual({ text: 'Error: boom', failed: true });
    expect(toolOutputText('plain')).toEqual({ text: 'plain', failed: false });
  });
  test('argument previews pick the command, path or query', () => {
    expect(argsPreview('{"command":"echo  hi"}')).toBe('echo hi');
    expect(argsPreview({ path: '/a/b' })).toBe('/a/b');
    expect(argsPreview('not json')).toBe('not json');
  });
});

describe('applyEvent', () => {
  const feed = (events: [string, Record<string, unknown>][]) => events.reduce((run, [event, data]) => applyEvent(run, { event, data }), newRun('echo hi', 0));
  test('one tool turn from queued to completed, deltas replaced by the completed text', () => {
    const run = feed([
      ['run.queued', { run_id: 'run_1' }], ['run.started', { run_id: 'run_1', user_message: { role: 'user', content: 'echo hi' } }],
      ['message.started', { message: { id: 'msg_1', role: 'assistant' } }],
      ['tool.started', { tool_name: 'terminal', preview: 'echo hi', args: { command: 'echo hi' } }], ['tool.progress', { tool_name: 'terminal', delta: 'h' }], ['tool.progress', { tool_name: '_thinking', delta: 'x' }], ['tool.completed', { tool_name: 'terminal' }],
      ['assistant.commentary', { text: 'Checking', already_streamed: false }], ['message.interim', { text: 'streamed already', already_streamed: true }],
      ['assistant.delta', { delta: 'do' }], ['assistant.delta', { delta: 'ne' }], ['assistant.completed', { content: 'done!' }],
      ['run.completed', { messages: [{ id: 1, role: 'user', content: 'echo hi' }, { id: 2, role: 'assistant', content: 'done!' }] }], ['done', {}],
    ]);
    expect(run.runId).toBe('run_1'); expect(run.status).toBe('completed'); expect(run.messageId).toBe('msg_1');
    expect(run.text).toBe('done!'); expect(run.final).toBe(true);
    expect(run.tools).toEqual([{ id: 'terminal-0', name: 'terminal', preview: 'echo hi', args: { command: 'echo hi' }, status: 'done', progress: 'h', error: null }]);
    expect(run.commentary).toEqual(['Checking']);
    expect(run.messages?.length).toBe(2);
    expect(isActive(run)).toBe(false);
  });
  test('approvals and clarify questions arrive once and settle; failures and stops end the run', () => {
    let run = feed([['run.started', { run_id: 'r' }], ['approval.request', { request_id: 'a1', command: 'rm x', description: 'Delete', choices: ['once', 'deny'] }], ['approval.request', { request_id: 'a1', command: 'rm x' }],
      ['clarify.request', { prompt_id: 'c1', question: 'Which?', choices: ['debug', 'release'], multi_select: false, execution_generation: 2 }]]);
    expect(run.approvals).toEqual([{ requestId: 'a1', command: 'rm x', description: 'Delete', choices: ['once', 'deny'], answered: null }]);
    expect(run.clarifies[0]).toMatchObject({ requestId: 'c1', question: 'Which?', choices: ['debug', 'release'], executionGeneration: 2, answered: null });
    expect(isActive(run)).toBe(true);
    run = applyEvent(run, { event: 'approval.responded', data: { request_id: 'a1', choice: 'once' } });
    run = applyEvent(run, { event: 'clarify.settled', data: { prompt_id: 'c1' } });
    expect(run.approvals[0]!.answered).toBe('once'); expect(run.clarifies[0]!.answered).toBe('answered');
    run = applyEvent(run, { event: 'tool.started', data: { tool_name: 'terminal' } });
    run = applyEvent(run, { event: 'tool.failed', data: { tool_name: 'terminal', error: { message: 'exit 1' } } });
    expect(run.tools[0]).toMatchObject({ status: 'failed', error: 'exit 1' });
    run = applyEvent(run, { event: 'run.stopping', data: {} });
    expect(run.status).toBe('stopping');
    run = applyEvent(run, { event: 'run.failed', data: { error: 'Provider down', messages: [{ id: 9, role: 'assistant', content: 'x' }] } });
    expect(run.status).toBe('failed'); expect(run.error).toBe('Provider down'); expect(run.messages?.length).toBe(1);
    // Hermes's own shape: the reason was the completed reply text, and the rows have no ids.
    const limited = feed([['run.started', { run_id: 'r2' }], ['assistant.completed', { content: 'Rate-limited: you hit your 5-hour limit' }], ['run.failed', { completed: false, messages: [{ role: 'assistant', content: 'Your request was not processed.' }] }]]);
    expect(limited).toMatchObject({ status: 'failed', error: 'Rate-limited: you hit your 5-hour limit', text: '', messages: [] });
    expect(buildThread([{ id: 1, role: 'assistant', content: 'ok' } as never, { role: 'assistant', content: 'no id' } as never]).map((i) => i.kind)).toEqual(['day', 'assistant']);
    expect(applyEvent(newRun('x'), { event: 'run.cancelled', data: {} }).status).toBe('cancelled');
  });
  test('subagents are one row each, updated in place', () => {
    const run = feed([['subagent.start', { subagent_id: 's1', goal: 'Research', status: 'running' }], ['subagent.tool', { subagent_id: 's1', tool_name: 'web_search' }], ['subagent.complete', { subagent_id: 's1', status: 'completed', summary: 'Found 3', child_session_id: 'child_9' }]]);
    expect(run.subagents).toEqual([{ id: 's1', goal: 'Research', status: 'completed', summary: 'Found 3', toolCount: 1, childSessionId: 'child_9' }]);
  });
});

describe('the chat list', () => {
  const session = (id: string, lastActive: number, over: Partial<AgentSession> = {}): AgentSession => ({ profile: 'default', id, source: 'telegram', title: null, preview: null, startedAt: lastActive - 100, endedAt: null, endReason: null, lastActive, messageCount: 1, toolCallCount: 0, model: null, parentSessionId: null, pinned: false, archived: false, estimatedCostUsd: null, inputTokens: 0, outputTokens: 0, ...over });
  test('groups by day relative to now, newest first', () => {
    const now = new Date(2026, 10, 13, 12, 0, 0);
    const t = (daysAgo: number) => now.getTime() / 1000 - daysAgo * 86_400;
    const groups = groupSessions([session('a', t(40)), session('b', t(0.1)), session('c', t(1)), session('d', t(3)), session('e', t(10))], now);
    expect(groups.map((g) => [g.label, g.sessions.map((s) => s.id)])).toEqual([['Today', ['b']], ['Yesterday', ['c']], ['Previous 7 days', ['d']], ['Previous 30 days', ['e']], ['October 2026', ['a']]]);
  });
  test('a title falls back to the preview, then the source', () => {
    expect(sessionTitle(session('a', 0, { title: ' Plan ' }))).toBe('Plan');
    expect(sessionTitle(session('a', 0, { preview: 'first line\nsecond' }))).toBe('first line');
    expect(sessionTitle(session('a', 0, { source: 'api_server' }))).toBe('New chat');
  });
});

describe('unread marks', () => {
  test('a chat is unread when it moved after it was last opened; one never opened counts only while live', async () => {
    const { AgentsStore } = await import('./store');
    const store = new AgentsStore(() => ({}) as never);
    const now = Date.now() / 1000;
    const s = (id: string, lastActive: number) => ({ profile: 'default', id, source: 'telegram', title: null, preview: null, startedAt: lastActive - 10, endedAt: null, endReason: null, lastActive, messageCount: 1, toolCallCount: 0, model: null, parentSessionId: null, pinned: false, archived: false, estimatedCostUsd: null, inputTokens: 0, outputTokens: 0 }) as AgentSession;
    expect(store.isUnread(s('a', now - 60))).toBe(true);
    expect(store.isUnread(s('b', now - 3600))).toBe(false);
    store.markSeen('default', 'a', now - 60);
    expect(store.isUnread(s('a', now - 60))).toBe(false);
    expect(store.isUnread(s('a', now))).toBe(true);
  });
});
