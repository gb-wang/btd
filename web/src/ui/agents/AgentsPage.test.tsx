import { useDom } from '../../test/dom';
import { describe, expect, test } from 'bun:test';
import { act, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { AgentMessage, AgentProfile, AgentSession, AgentStreamEvent } from '@btd/shared/agents';
import type { BtdClient } from '../../api';
import { AgentsStore } from './store';
import { AgentsPage } from './AgentsPage';

useDom();

const profiles: AgentProfile[] = [{ name: 'default', label: 'Chief', description: 'Runs the house', color: '#0072f5', hasKey: true }, { name: 'redar', label: 'Redar', description: 'Scans the world', color: '#ffb224', hasKey: true }];
const now = Date.now() / 1000;
const session = (profile: string, id: string, title: string, lastActive: number): AgentSession => ({ profile, id, source: 'telegram', title, preview: null, startedAt: lastActive - 600, endedAt: null, endReason: null, lastActive, messageCount: 3, toolCallCount: 1, model: null, parentSessionId: null, pinned: false, archived: false, estimatedCostUsd: null, inputTokens: 0, outputTokens: 0 });
const row = (id: number, role: AgentMessage['role'], content: string, over: Partial<AgentMessage> = {}): AgentMessage => ({ id, role, content, toolCalls: [], toolCallId: null, toolName: null, timestamp: now - 100 + id, finishReason: null, reasoning: null, displayKind: null, error: null, truncated: false, ...over });

function fakeClient(sent: { message: string }[]) {
  const history: Record<string, AgentMessage[]> = { s1: [row(1, 'user', 'Status?'), row(2, 'assistant', '', { toolCalls: [{ id: 'c1', name: 'terminal', arguments: '{"command":"uptime"}' }] }), row(3, 'tool', '{"output":"up 3 days","exit_code":0}', { toolCallId: 'c1', toolName: 'terminal' }), row(4, 'assistant', 'All **good**: up 3 days.')] };
  const client = {
    agentsStatus: async () => ({ configured: true, apiUrl: 'x', dashboardUrl: null, dashboardToken: false, mediaRoots: [], profiles: [], dashboard: null }),
    agentProfiles: async () => ({ profiles }),
    agentSessions: async (q: { profile?: string }) => ({ sessions: [session('default', 's1', 'Server status', now - 60), session('redar', 's2', 'News scan', now - 7200)].filter((s) => !q.profile || s.profile === q.profile), hasMore: false, offset: 0, errors: [] }),
    agentSession: async (profile: string, id: string) => ({ session: session(profile, id, 'Server status', now - 60) }),
    agentMessages: async (_p: string, id: string, q: { after?: number } = {}) => { const all = history[id] ?? []; const messages = q.after !== undefined ? all.filter((m) => m.id > q.after!) : all; return { profile: _p, sessionId: id, messages, hasOlder: false, nextOffset: all.length, cursor: all.length ? all[all.length - 1]!.id : null }; },
    agentChat: async (input: { message: string }, onEvent: (e: AgentStreamEvent) => void) => {
      sent.push({ message: input.message });
      const stored = [row(5, 'user', input.message), row(6, 'assistant', 'Echo: ' + input.message)];
      history.s1 = [...history.s1!, ...stored];
      for (const [event, data] of [['run.started', { run_id: 'r1' }], ['tool.started', { tool_name: 'terminal', preview: 'echo' }], ['approval.request', { request_id: 'a1', command: 'rm -rf build', description: 'Delete the build folder', choices: ['once', 'deny'] }],
        ['tool.completed', { tool_name: 'terminal' }], ['assistant.delta', { delta: 'Echo: ' }], ['assistant.completed', { content: 'Echo: ' + input.message }], ['run.completed', { messages: stored }]] as const) {
        onEvent({ event, data: data as Record<string, unknown> }); await new Promise((r) => setTimeout(r, 1));
      }
    },
    answerAgentApproval: async () => ({ ok: true }),
    agentMedia: async () => new Blob(),
  };
  return client as unknown as BtdClient;
}

describe('AgentsPage', () => {
  test('lists every bot\'s chats, opens one as a thread with its tool group, and streams a turn with an approval card', async () => {
    const sent: { message: string }[] = [];
    const client = fakeClient(sent);
    const store = new AgentsStore(() => client);
    let route: { profile: string | null; session: string | null } = { profile: null, session: null };
    const opened: typeof route[] = [];
    const ui = (r: typeof route) => <AgentsPage store={store} api={() => client} route={r} onOpen={(profile, s) => { opened.push({ profile, session: s }); }} />;
    await act(async () => { await store.refreshProfiles(); await store.refreshSessions(); });
    const screen = render(ui(route));
    expect(screen.getByRole('tab', { name: /Chief/ })).toBeTruthy();
    expect(screen.getByText('Server status')).toBeTruthy(); expect(screen.getByText('News scan')).toBeTruthy();
    const user = userEvent.setup();
    await user.click(screen.getByText('Server status'));
    expect(opened.at(-1)).toEqual({ profile: 'default', session: 's1' });
    route = { profile: 'default', session: 's1' };
    screen.rerender(ui(route));
    await waitFor(() => expect(screen.getByText('Status?')).toBeTruthy());
    expect(screen.getByText('Used 1 tool')).toBeTruthy();
    expect(screen.getByText('good').tagName).toBe('STRONG');
    const box = screen.getByRole('textbox', { name: 'Message Chief' });
    await user.type(box, 'ping{Enter}');
    await waitFor(() => expect(sent).toEqual([{ message: 'ping' }]));
    await waitFor(() => expect(screen.getByText('Echo: ping')).toBeTruthy());
    expect(screen.getByRole('group', { name: 'Approval request' })).toBeTruthy();
    expect(screen.getByText('Delete the build folder')).toBeTruthy();
  });
});
