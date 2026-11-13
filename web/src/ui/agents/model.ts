/**
 * The Agents panel's pure model: stored rows folded into a readable thread (user and bot
 * bubbles, tool groups, failed turns, day marks), a live turn built from Hermes's stream
 * events, and the chat list grouped by day. No DOM, no fetch; model.test.ts covers it.
 */
import type { AgentMessage, AgentSession, AgentStreamEvent } from '@btd/shared/agents';

// ── The thread ───────────────────────────────────────────────────────────

export type ToolStep = { callId: string; name: string; args: string; output: string | null; truncated: boolean; blocked: boolean; failed: boolean; at: number };
export type ThreadItem =
  | { kind: 'day'; key: string; label: string }
  | { kind: 'user'; key: string; message: AgentMessage; steer: boolean; notice: boolean }
  /** A scheduled job's output, which Hermes stores as a user row prefixed `[Cron delivery: <job>]`. */
  | { kind: 'delivery'; key: string; message: AgentMessage; job: string; text: string }
  | { kind: 'assistant'; key: string; message: AgentMessage }
  | { kind: 'tools'; key: string; steps: ToolStep[] }
  | { kind: 'failed'; key: string; message: AgentMessage };

const dayKey = (unix: number) => new Date(unix * 1000).toDateString();
const DELIVERY = /^\s*\[Cron delivery:\s*([^\]]+)\]\s*/;
/** The job name and text of a scheduled delivery, or null for an ordinary message. */
export function cronDelivery(content: string): { job: string; text: string } | null {
  const match = DELIVERY.exec(content);
  return match ? { job: match[1]!.trim(), text: content.slice(match[0].length) } : null;
}

/** `true` when a tool's stored output says the call was refused by an approval. */
export const isBlocked = (output: string | null) => !!output && /^\s*(\{"output"\s*:\s*")?BLOCKED:/i.test(output);
/** A tool row's `content` is usually `{"output": "...", "exit_code": 0, "error": null}`; show the output itself. */
export function toolOutputText(content: string): { text: string; failed: boolean } {
  try {
    const parsed = JSON.parse(content) as Record<string, unknown>;
    if (parsed && typeof parsed === 'object') {
      const error = typeof parsed.error === 'string' && parsed.error ? parsed.error : null;
      const output = typeof parsed.output === 'string' ? parsed.output : typeof parsed.result === 'string' ? parsed.result : typeof parsed.content === 'string' ? parsed.content : null;
      const exit = typeof parsed.exit_code === 'number' ? parsed.exit_code : null;
      const text = [output, error ? `Error: ${error}` : null].filter(Boolean).join('\n') || content;
      return { text, failed: !!error || (exit !== null && exit !== 0) };
    }
  } catch { /* plain text */ }
  return { text: content, failed: false };
}

/**
 * Stored rows, oldest first, as thread items. Consecutive tool-only bot rows and their tool
 * results fold into one group; a user row stored as an internal notification is a notice
 * unless this tab sent it (`ownSent`) or it reads like a plain message.
 */
export function buildThread(messages: AgentMessage[], ownSent: ReadonlySet<string> = new Set()): ThreadItem[] {
  const items: ThreadItem[] = [];
  let tools: Extract<ThreadItem, { kind: 'tools' }> | null = null;
  let day: string | null = null;
  for (const m of messages) {
    if (!m || typeof m.id !== 'number' || typeof m.content !== 'string') continue;
    const key = dayKey(m.timestamp ?? 0);
    if (key !== day) { day = key; tools = null; items.push({ kind: 'day', key: `day-${key}`, label: formatDay(m.timestamp) }); }
    if (m.role === 'tool') {
      if (!tools) { tools = { kind: 'tools', key: `tools-${m.id}`, steps: [] }; items.push(tools); }
      const { text, failed } = toolOutputText(m.content);
      const step = tools.steps.find((s) => s.callId && s.callId === m.toolCallId && s.output === null);
      if (step) { step.output = text; step.truncated = m.truncated; step.blocked = isBlocked(m.content); step.failed = failed && !step.blocked; }
      else tools.steps.push({ callId: m.toolCallId ?? '', name: m.toolName ?? 'tool', args: '', output: text, truncated: m.truncated, blocked: isBlocked(m.content), failed: failed && !isBlocked(m.content), at: m.timestamp });
      continue;
    }
    if (m.displayKind === 'failed_turn') { tools = null; items.push({ kind: 'failed', key: `m-${m.id}`, message: m }); continue; }
    if (m.role === 'user') {
      tools = null;
      const delivery = cronDelivery(m.content);
      if (delivery) { items.push({ kind: 'delivery', key: `m-${m.id}`, message: m, job: delivery.job, text: delivery.text }); continue; }
      const notice = m.displayKind === 'internal_notification' && !ownSent.has(m.content) && /^\s*[\[<]/.test(m.content);
      if (m.content.trim()) items.push({ kind: 'user', key: `m-${m.id}`, message: m, steer: m.displayKind === 'steer', notice });
      continue;
    }
    if (m.content.trim()) { tools = null; items.push({ kind: 'assistant', key: `m-${m.id}`, message: m }); }
    if (m.toolCalls?.length) {
      if (!tools) { tools = { kind: 'tools', key: `tools-${m.id}`, steps: [] }; items.push(tools); }
      for (const call of m.toolCalls) tools.steps.push({ callId: call.id, name: call.name, args: call.arguments, output: null, truncated: false, blocked: false, failed: false, at: m.timestamp });
    }
  }
  return items;
}

// ── A live turn ──────────────────────────────────────────────────────────

export type LiveTool = { id: string; name: string; preview: string | null; args: unknown; status: 'running' | 'done' | 'failed'; progress: string; error: string | null };
export type LiveApproval = { requestId: string; command: string; description: string; choices: string[]; answered: string | null };
export type LiveClarify = { requestId: string; question: string; choices: string[]; multiSelect: boolean; executionGeneration: number | null; answered: string | null };
export type LiveSubagent = { id: string; goal: string; status: string; summary: string | null; toolCount: number; childSessionId: string | null };
export type RunStatus = 'sending' | 'queued' | 'running' | 'stopping' | 'completed' | 'failed' | 'cancelled' | 'interrupted';
export type LiveRun = {
  runId: string | null; status: RunStatus; messageId: string | null;
  /** The reply so far; `final` once assistant.completed replaced the deltas. */
  text: string; final: boolean;
  tools: LiveTool[]; commentary: string[]; approvals: LiveApproval[]; clarifies: LiveClarify[]; subagents: LiveSubagent[];
  reasoning: string; steers: string[]; error: string | null;
  /** The turn's stored rows, from run.completed; the thread reconciles with them. */
  messages: AgentMessage[] | null;
  userText: string; startedAt: number;
};
export const TERMINAL: ReadonlySet<RunStatus> = new Set(['completed', 'failed', 'cancelled', 'interrupted']);
export const isActive = (run: LiveRun | null): boolean => !!run && !TERMINAL.has(run.status);

export function newRun(userText: string, now = Date.now()): LiveRun {
  return { runId: null, status: 'sending', messageId: null, text: '', final: false, tools: [], commentary: [], approvals: [], clarifies: [], subagents: [], reasoning: '', steers: [], error: null, messages: null, userText, startedAt: now };
}

const s = (v: unknown): string | null => typeof v === 'string' ? v : typeof v === 'number' ? String(v) : null;
const hasErrorField = (d: Record<string, unknown>) => !!(d.error || d.message || d.reason);
/** Rows the server normalized: only ones with a numeric id are stored rows the thread can hold. */
const storedRows = (v: unknown): AgentMessage[] | null => Array.isArray(v) ? (v as AgentMessage[]).filter((m) => m && typeof m.id === 'number' && typeof m.content === 'string') : null;
const errorText = (d: Record<string, unknown>): string => {
  const e = d.error;
  if (typeof e === 'string') return e;
  if (e && typeof e === 'object') return s((e as Record<string, unknown>).message) ?? JSON.stringify(e);
  return s(d.message) ?? s(d.reason) ?? 'The turn failed';
};

/** The run after one event. Unknown events leave it as it was. */
export function applyEvent(run: LiveRun, { event, data }: AgentStreamEvent): LiveRun {
  const runId = s(data.run_id) ?? run.runId;
  const next: LiveRun = { ...run, runId };
  switch (event) {
    case 'run.queued': return { ...next, status: 'queued' };
    case 'run.started': return { ...next, status: 'running' };
    case 'message.started': return { ...next, messageId: s((data.message as Record<string, unknown> | undefined)?.id) ?? next.messageId };
    case 'assistant.delta': case 'message.delta': return next.final ? next : { ...next, text: next.text + (s(data.delta) ?? s(data.text) ?? '') };
    case 'assistant.completed': return { ...next, text: s(data.content) ?? next.text, final: true };
    case 'reasoning.available': case 'reasoning.delta': return { ...next, reasoning: event === 'reasoning.delta' ? next.reasoning + (s(data.delta) ?? s(data.text) ?? '') : (s(data.reasoning) ?? s(data.text) ?? next.reasoning) };
    case 'tool.started': {
      const id = s(data.tool_call_id) ?? s(data.call_id) ?? `${s(data.tool_name) ?? 'tool'}-${next.tools.length}`;
      return { ...next, tools: [...next.tools, { id, name: s(data.tool_name) ?? 'tool', preview: s(data.preview), args: data.args ?? null, status: 'running', progress: '', error: null }] };
    }
    case 'tool.progress': {
      const name = s(data.tool_name);
      if (name === '_thinking') return next;
      return { ...next, tools: patchLastTool(next.tools, name, (t) => ({ ...t, progress: (t.progress + (s(data.delta) ?? '')).slice(-2000) })) };
    }
    case 'tool.completed': return { ...next, tools: patchLastTool(next.tools, s(data.tool_name), (t) => ({ ...t, status: 'done' })) };
    case 'tool.failed': return { ...next, tools: patchLastTool(next.tools, s(data.tool_name), (t) => ({ ...t, status: 'failed', error: errorText(data) })) };
    case 'message.interim': case 'assistant.commentary': {
      if (data.already_streamed === true) return next;
      const text = s(data.text);
      return text ? { ...next, commentary: [...next.commentary, text] } : next;
    }
    case 'approval.request': {
      const requestId = s(data.request_id) ?? s(data.prompt_id) ?? s(data.id) ?? `approval-${next.approvals.length}`;
      if (next.approvals.some((a) => a.requestId === requestId)) return next;
      const choices = Array.isArray(data.choices) ? data.choices.filter((c): c is string => typeof c === 'string') : ['once', 'deny'];
      return { ...next, approvals: [...next.approvals, { requestId, command: s(data.command) ?? '', description: s(data.description) ?? '', choices, answered: null }] };
    }
    case 'approval.responded': case 'approval.settled': {
      const id = s(data.request_id) ?? s(data.prompt_id);
      return { ...next, approvals: next.approvals.map((a) => (!id || a.requestId === id) && !a.answered ? { ...a, answered: s(data.choice) ?? 'answered' } : a) };
    }
    case 'clarify.request': {
      const requestId = s(data.prompt_id) ?? s(data.request_id) ?? s(data.id) ?? `clarify-${next.clarifies.length}`;
      if (next.clarifies.some((c) => c.requestId === requestId)) return next;
      const choices = Array.isArray(data.choices) ? data.choices.filter((c): c is string => typeof c === 'string') : [];
      const generation = typeof data.execution_generation === 'number' ? data.execution_generation : null;
      return { ...next, clarifies: [...next.clarifies, { requestId, question: s(data.question) ?? s(data.message) ?? '', choices, multiSelect: data.multi_select === true, executionGeneration: generation, answered: null }] };
    }
    case 'clarify.settled': case 'clarify.expire': {
      const id = s(data.prompt_id) ?? s(data.request_id);
      return { ...next, clarifies: next.clarifies.map((c) => (!id || c.requestId === id) && !c.answered ? { ...c, answered: event === 'clarify.expire' ? 'expired' : 'answered' } : c) };
    }
    case 'subagent.start': case 'subagent.progress': case 'subagent.tool': case 'subagent.complete': {
      const id = s(data.subagent_id) ?? s(data.delegation_id) ?? s(data.child_session_id) ?? `sub-${next.subagents.length}`;
      const existing = next.subagents.find((x) => x.id === id);
      const patch: LiveSubagent = { id, goal: s(data.goal) ?? existing?.goal ?? '', status: event === 'subagent.complete' ? (s(data.status) ?? 'completed') : (s(data.status) ?? existing?.status ?? 'running'),
        summary: s(data.summary) ?? existing?.summary ?? null, toolCount: typeof data.tool_count === 'number' ? data.tool_count : (existing?.toolCount ?? 0) + (event === 'subagent.tool' ? 1 : 0), childSessionId: s(data.child_session_id) ?? existing?.childSessionId ?? null };
      return { ...next, subagents: existing ? next.subagents.map((x) => x.id === id ? patch : x) : [...next.subagents, patch] };
    }
    case 'run.steered': return { ...next, steers: [...next.steers, s(data.message) ?? s(data.text) ?? ''] };
    case 'run.stopping': return { ...next, status: 'stopping' };
    case 'run.completed': return { ...next, status: 'completed', final: true, messages: storedRows(data.messages) ?? next.messages };
    // A failed run still stores rows (the failed_turn card). Hermes puts the reason in the reply
    // text it completed just before (assistant.completed), not in this event, so that text is the error.
    case 'run.failed': return { ...next, status: 'failed', error: hasErrorField(data) ? errorText(data) : (next.text.trim() || 'The turn failed'), text: '', messages: storedRows(data.messages) ?? next.messages };
    case 'run.cancelled': return { ...next, status: 'cancelled' };
    case 'run.interrupted': return { ...next, status: 'interrupted' };
    default: return next;
  }
}
function patchLastTool(tools: LiveTool[], name: string | null, patch: (t: LiveTool) => LiveTool): LiveTool[] {
  for (let i = tools.length - 1; i >= 0; i--) {
    const t = tools[i]!;
    if (t.status === 'running' && (!name || t.name === name)) return [...tools.slice(0, i), patch(t), ...tools.slice(i + 1)];
  }
  return tools;
}

// ── The chat list ────────────────────────────────────────────────────────

/** Today, Yesterday, Previous 7 days, Previous 30 days, then month and year. */
export function groupLabel(unix: number, now = new Date()): string {
  const d = new Date(unix * 1000), day = 86_400_000;
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (d.getTime() >= start) return 'Today';
  if (d.getTime() >= start - day) return 'Yesterday';
  if (d.getTime() >= start - 6 * day) return 'Previous 7 days';
  if (d.getTime() >= start - 29 * day) return 'Previous 30 days';
  return d.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
}
export function groupSessions(sessions: AgentSession[], now = new Date()): { label: string; sessions: AgentSession[] }[] {
  const groups: { label: string; sessions: AgentSession[] }[] = [];
  for (const session of [...sessions].sort((a, b) => b.lastActive - a.lastActive)) {
    const label = groupLabel(session.lastActive, now);
    const last = groups[groups.length - 1];
    if (last && last.label === label) last.sessions.push(session); else groups.push({ label, sessions: [session] });
  }
  return groups;
}

/** A session's title, or its first line, or a name for the source. */
export const sessionTitle = (session: AgentSession) => session.title?.trim() || session.preview?.trim().split('\n')[0] || (session.source === 'api_server' ? 'New chat' : 'Conversation');
/** `true` when the session is still open and spoke within the last quarter hour. */
export const isLive = (session: AgentSession, nowSeconds = Date.now() / 1000) => session.endedAt === null && session.lastActive > nowSeconds - 15 * 60;
export const SOURCE_LABELS: Record<string, string> = { telegram: 'Telegram', api_server: 'Web', tui: 'Terminal', cron: 'Schedule', oneshot: 'One shot', subagent: 'Subagent' };

// ── Time ─────────────────────────────────────────────────────────────────

export const formatTime = (unix: number) => new Date(unix * 1000).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
export function formatDay(unix: number, now = new Date()): string {
  const d = new Date(unix * 1000);
  return d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', ...(d.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }) });
}
export function relativeTime(unix: number, now = Date.now()): string {
  const minutes = Math.round((now - unix * 1000) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  if (minutes < 1440) return `${Math.round(minutes / 60)}h ago`;
  return `${Math.round(minutes / 1440)}d ago`;
}
/** A short argument preview for a tool step: the command, path, query or url when there is one. */
export function argsPreview(args: string | unknown): string {
  let parsed: unknown = args;
  if (typeof args === 'string') { try { parsed = JSON.parse(args); } catch { return args.slice(0, 160); } }
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
    const p = parsed as Record<string, unknown>;
    for (const key of ['command', 'cmd', 'path', 'file_path', 'query', 'url', 'pattern', 'question', 'goal', 'content', 'text', 'message']) {
      if (typeof p[key] === 'string' && (p[key] as string).trim()) return (p[key] as string).replace(/\s+/g, ' ').slice(0, 160);
    }
    const first = Object.values(p).find((v) => typeof v === 'string' && v.trim());
    if (typeof first === 'string') return first.replace(/\s+/g, ' ').slice(0, 160);
  }
  return typeof args === 'string' ? args.slice(0, 160) : '';
}
