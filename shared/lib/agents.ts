/**
 * The Agents panel's shapes, shared by the server proxy (server/src/agents) and the
 * browser (web/src/ui/agents). Hermes is the engine: each profile on the Hermes host is
 * one bot with its own sessions, memory and kanban board. btd's server holds the keys
 * and proxies both Hermes surfaces, the API server (sessions, turns, runs) and the
 * dashboard (kanban, memory, SOUL, skills, cron); nothing here reaches a browser
 * unredacted. See docs/HERMES.md.
 */

/** One Hermes profile as a bot: the name is the profile, the label is what the owner calls it. */
export type AgentProfile = {
  name: string;
  label: string;
  description: string;
  /** A Geist 700 colour step for the bot's mark. */
  color: string;
  /** Whether an API key is stored for this profile; without one its sessions cannot be read. */
  hasKey: boolean;
};

/** A session as Hermes stores it; times are Unix seconds. */
export type AgentSession = {
  profile: string;
  id: string;
  source: string;
  title: string | null;
  preview: string | null;
  startedAt: number;
  endedAt: number | null;
  endReason: string | null;
  lastActive: number;
  messageCount: number;
  toolCallCount: number;
  model: string | null;
  parentSessionId: string | null;
  pinned: boolean;
  archived: boolean;
  estimatedCostUsd: number | null;
  inputTokens: number;
  outputTokens: number;
};

export type AgentToolCall = { id: string; name: string; arguments: string };

export type AgentDisplayKind = 'steer' | 'failed_turn' | 'internal_notification' | null;

/** A stored message after cleaning: injected context stripped, credentials redacted, long tool output cut. */
export type AgentMessage = {
  id: number;
  role: 'user' | 'assistant' | 'tool';
  content: string;
  toolCalls: AgentToolCall[];
  toolCallId: string | null;
  toolName: string | null;
  timestamp: number;
  finishReason: string | null;
  reasoning: string | null;
  displayKind: AgentDisplayKind;
  /** Set on a failed turn, from Hermes's error surface when the API exposes it. */
  error: { message: string; retryable: boolean | null; provider: string | null; model: string | null } | null;
  truncated: boolean;
};

export type AgentMessagesPage = {
  profile: string;
  sessionId: string;
  /** Oldest first. */
  messages: AgentMessage[];
  /** More history exists before `messages[0]`; page it with `offset`. */
  hasOlder: boolean;
  /** The offset of the next older page. */
  nextOffset: number;
  /** The highest id in the session as far as this page knows. */
  cursor: number | null;
};

/** One server-sent event from a turn, as Hermes names them (run.started, assistant.delta, …). */
export type AgentStreamEvent = { event: string; data: Record<string, unknown> };

export type KanbanTask = {
  id: string;
  title: string;
  body: string | null;
  assignee: string | null;
  status: string;
  priority: number;
  createdAt: number | null;
  startedAt: number | null;
  completedAt: number | null;
  result: string | null;
  latestSummary: string | null;
  blockReason: string | null;
};
export type KanbanBoardInfo = { slug: string; name: string; description: string | null; isCurrent: boolean; archived: boolean; total: number; counts: Record<string, number> };
export type KanbanBoard = { profile: string; boards: KanbanBoardInfo[]; board: string | null; columns: { status: string; label: string; tasks: KanbanTask[] }[]; assignees: string[] };
export type KanbanComment = { id: number; author: string | null; body: string; createdAt: number };
export type KanbanRun = { id: number; profile: string | null; status: string | null; outcome: string | null; summary: string | null; error: string | null; startedAt: number | null; endedAt: number | null };
export type KanbanTaskDetail = { task: KanbanTask; comments: KanbanComment[]; runs: KanbanRun[]; parents: string[]; children: string[] };
export type KanbanWorker = { runId: number; taskId: string; taskTitle: string; profile: string | null; startedAt: number | null; lastHeartbeatAt: number | null };

/** The kanban statuses Hermes ships, in column order. */
export const KANBAN_COLUMNS: { status: string; label: string }[] = [
  { status: 'triage', label: 'Triage' }, { status: 'todo', label: 'To do' }, { status: 'scheduled', label: 'Scheduled' }, { status: 'ready', label: 'Ready' },
  { status: 'running', label: 'Running' }, { status: 'blocked', label: 'Blocked' }, { status: 'review', label: 'Review' }, { status: 'done', label: 'Done' },
];
/** Where a card may be moved by hand from each status (hermes_cli/kanban_workflow.py). */
export const KANBAN_MOVES: Record<string, string[]> = {
  triage: ['todo', 'ready'], todo: ['triage', 'scheduled', 'ready'], scheduled: ['triage', 'todo', 'ready'],
  ready: ['triage', 'todo', 'scheduled', 'blocked', 'review', 'done'], running: ['triage', 'todo', 'scheduled', 'ready', 'blocked', 'review', 'done'],
  blocked: ['triage', 'todo', 'scheduled', 'ready', 'done'], review: ['triage', 'todo', 'ready', 'done'], done: ['todo', 'ready'],
};

export type MemoryEntry = { index: number; content: string };
export type AgentMemory = {
  profile: string;
  provider: string | null;
  providers: { name: string; active: boolean; installed: boolean }[];
  memory: { content: string; exists: boolean; entries: MemoryEntry[]; bytes: number };
  user: { content: string; exists: boolean; bytes: number };
  soul: { content: string; exists: boolean };
  /** Hermes exposes memory files read only over its dashboard; SOUL.md can be written. */
  readOnly: true;
};

export type AgentSkill = { name: string; description: string; source: string | null; enabled: boolean };
export type AgentCronJob = { id: string; name: string; schedule: string; enabled: boolean; nextRunAt: number | null; lastRunAt: number | null; lastStatus: string | null };

/** What a bot is doing now: live sessions, running API turns, kanban workers and its schedule. */
export type AgentActivity = {
  profile: string;
  checkedAt: string;
  api: { reachable: boolean; version: string | null; activeRuns: number | null; gateway: string | null; error: string | null };
  dashboard: { reachable: boolean; error: string | null };
  liveSessions: AgentSession[];
  workers: KanbanWorker[];
  cron: AgentCronJob[];
};

export type AgentsStatus = {
  configured: boolean;
  apiUrl: string | null;
  dashboardUrl: string | null;
  dashboardToken: boolean;
  mediaRoots: string[];
  profiles: (AgentProfile & { api: { ok: boolean; model: string | null; error: string | null } | null })[];
  dashboard: { reachable: boolean; authenticated: boolean; error: string | null } | null;
};

/** The settings page's view of the connection; keys and the token are write only. */
export type AgentsSettings = {
  apiUrl: { value: string; source: 'settings' | 'server' | null };
  dashboardUrl: { value: string; source: 'settings' | 'server' | null };
  dashboardToken: { set: boolean; preview: string | null; source: 'settings' | 'server' | null };
  mediaRoots: { value: string[]; source: 'settings' | 'server' | null };
  profiles: (AgentProfile & { keyPreview: string | null; keySource: 'settings' | 'server' | null })[];
};

/** The Geist 700 steps bots cycle through; the same set projects choose from. */
export const AGENT_COLORS = ['#0072f5', '#ffb224', '#45a557', '#ea3e83', '#12a594', '#8e4ec6', '#e5484d', '#8f8f8f'];

/** Sources a chat list shows unless asked for everything. */
export const DEFAULT_SESSION_SOURCES = ['telegram', 'api_server', 'tui'];
