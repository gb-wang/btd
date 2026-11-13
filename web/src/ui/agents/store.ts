/**
 * The browser's view of the Hermes bots: the profiles, the chat list, the open chat's
 * history with its cursor, and the live turn. Hermes is the source of truth: history is
 * read on open and polled while the chat is open (turns that happen on Telegram arrive
 * that way), a turn sent here streams its events and then reconciles with what Hermes
 * stored. Nothing is kept across reloads but the chosen bot filter.
 */
import type { AgentMessage, AgentProfile, AgentSession, AgentsStatus } from '@btd/shared/agents';
import type { BtdClient } from '../../api';
import { applyEvent, isActive, isLive, newRun, type LiveRun } from './model';

export type AgentsState = {
  status: AgentsStatus | null;
  profiles: AgentProfile[];
  /** The bot the list is narrowed to; null shows every bot. */
  filter: string | null;
  sessions: AgentSession[]; sessionsLoading: boolean; sessionsError: string | null; sessionErrors: { profile: string; message: string }[];
  current: { profile: string; id: string } | null;
  session: AgentSession | null;
  /** Oldest first. */
  messages: AgentMessage[]; hasOlder: boolean; nextOffset: number; cursor: number | null; messagesLoading: boolean; messagesError: string | null;
  run: LiveRun | null;
  /** The last activity seen per chat (`profile/id` → Unix seconds); a chat newer than its mark is unread. */
  seen: Record<string, number>;
};
const message = (error: unknown) => error instanceof Error ? error.message : String(error);
/** Turns streaming in this tab, across stores; the updater must not reload the page while one runs. */
export const turnsInFlight = { count: 0 };
const FILTER_KEY = 'btd.agents.filter';
const SEEN_KEY = 'btd.agents.seen';
const key = (profile: string, id: string) => `${profile}/${id}`;
const PAGE = 120;

export class AgentsStore {
  private state: AgentsState;
  private listeners = new Set<() => void>();
  private generation = 0;
  private turn: AbortController | null = null;
  /** What this tab sent, so a row stored as an internal notification still reads as ours. */
  readonly ownSent = new Set<string>();
  /** Chats this tab started, so an empty one still shows until something is said. */
  readonly created = new Set<string>();
  onError: (message: string) => void = () => {};

  constructor(private readonly api: () => BtdClient) {
    let filter: string | null = null, seen: Record<string, number> = {};
    try { filter = localStorage.getItem(FILTER_KEY); seen = JSON.parse(localStorage.getItem(SEEN_KEY) ?? '{}') as Record<string, number>; } catch { /* private window */ }
    this.state = { status: null, profiles: [], filter, sessions: [], sessionsLoading: false, sessionsError: null, sessionErrors: [], current: null, session: null,
      messages: [], hasOlder: false, nextOffset: 0, cursor: null, messagesLoading: false, messagesError: null, run: null, seen };
  }
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  snapshot = () => this.state;
  private set(patch: Partial<AgentsState>) { this.state = { ...this.state, ...patch }; for (const l of this.listeners) l(); }

  // ── Unread ─────────────────────────────────────────────────────────────

  /** A chat is unread when it moved since it was last open here; one never opened counts only while live. */
  isUnread(session: AgentSession): boolean {
    const mark = this.state.seen[key(session.profile, session.id)];
    if (mark === undefined) return isLive(session);
    return session.lastActive > mark + 1;
  }
  /** Records the chat as seen up to its latest activity. */
  markSeen(profile: string, id: string, lastActive: number) {
    const k = key(profile, id);
    if ((this.state.seen[k] ?? 0) >= lastActive) return;
    const seen = { ...this.state.seen, [k]: lastActive };
    // Keep the record small: the newest two hundred chats.
    const trimmed = Object.fromEntries(Object.entries(seen).sort((a, b) => b[1] - a[1]).slice(0, 200));
    this.set({ seen: trimmed });
    try { localStorage.setItem(SEEN_KEY, JSON.stringify(trimmed)); } catch { /* fine */ }
  }
  /** The open chat has been read up to now. */
  private seeCurrent() {
    const { current, session, sessions, messages } = this.state;
    if (!current) return;
    const row = session ?? sessions.find((s) => s.profile === current.profile && s.id === current.id);
    const latest = Math.max(row?.lastActive ?? 0, messages.length ? messages[messages.length - 1]!.timestamp : 0, Date.now() / 1000);
    this.markSeen(current.profile, current.id, latest);
  }

  // ── Bots and the list ──────────────────────────────────────────────────

  async refreshStatus(): Promise<void> {
    try { this.set({ status: await this.api().agentsStatus() }); } catch (error) { this.set({ sessionsError: message(error) }); }
  }
  async refreshProfiles(): Promise<void> {
    try { const { profiles } = await this.api().agentProfiles(); this.set({ profiles }); } catch (error) { this.set({ sessionsError: message(error) }); }
  }
  setFilter(filter: string | null) {
    this.set({ filter });
    try { if (filter) localStorage.setItem(FILTER_KEY, filter); else localStorage.removeItem(FILTER_KEY); } catch { /* fine */ }
    void this.refreshSessions();
  }
  async refreshSessions(): Promise<void> {
    const generation = this.generation;
    this.set({ sessionsLoading: true });
    try {
      const page = await this.api().agentSessions({ ...(this.state.filter ? { profile: this.state.filter } : {}), limit: 60 });
      if (generation !== this.generation) return;
      this.set({ sessions: page.sessions, sessionErrors: page.errors, sessionsError: null });
      this.seeCurrent();
    } catch (error) { if (generation === this.generation) this.set({ sessionsError: message(error) }); }
    finally { if (generation === this.generation) this.set({ sessionsLoading: false }); }
  }

  // ── The open chat ──────────────────────────────────────────────────────

  /** Opens a chat and reads its newest page. The previous chat's turn, if any, keeps running on Hermes. */
  async open(profile: string, id: string): Promise<void> {
    if (this.state.current?.profile === profile && this.state.current.id === id) return;
    this.turn?.abort(); this.turn = null;
    const generation = ++this.generation;
    const known = this.state.sessions.find((s) => s.profile === profile && s.id === id) ?? null;
    this.set({ current: { profile, id }, session: known, messages: [], hasOlder: false, nextOffset: 0, cursor: null, messagesLoading: true, messagesError: null, run: null });
    try {
      const [page, detail] = await Promise.all([this.api().agentMessages(profile, id, { limit: PAGE }), known ? Promise.resolve(null) : this.api().agentSession(profile, id).catch(() => null)]);
      if (generation !== this.generation) return;
      this.set({ messages: page.messages, hasOlder: page.hasOlder, nextOffset: page.nextOffset, cursor: page.cursor, messagesError: null, ...(detail ? { session: detail.session } : {}) });
      this.seeCurrent();
    } catch (error) { if (generation === this.generation) this.set({ messagesError: message(error) }); }
    finally { if (generation === this.generation) this.set({ messagesLoading: false }); }
  }
  close() { this.turn?.abort(); this.turn = null; ++this.generation; this.set({ current: null, session: null, messages: [], run: null, messagesError: null }); }

  async loadOlder(): Promise<void> {
    const { current, hasOlder, nextOffset, messagesLoading } = this.state;
    if (!current || !hasOlder || messagesLoading) return;
    const generation = this.generation;
    this.set({ messagesLoading: true });
    try {
      const page = await this.api().agentMessages(current.profile, current.id, { limit: PAGE, offset: nextOffset });
      if (generation !== this.generation) return;
      const have = new Set(this.state.messages.map((m) => m.id));
      this.set({ messages: [...page.messages.filter((m) => !have.has(m.id)), ...this.state.messages], hasOlder: page.hasOlder, nextOffset: page.nextOffset });
    } catch (error) { if (generation === this.generation) this.onError(message(error)); }
    finally { if (generation === this.generation) this.set({ messagesLoading: false }); }
  }

  /** Appends rows newer than the cursor; what happened on Telegram shows up this way. */
  async poll(): Promise<void> {
    const { current, cursor } = this.state;
    if (!current || cursor === null || isActive(this.state.run)) return;
    const generation = this.generation;
    try {
      const page = await this.api().agentMessages(current.profile, current.id, { after: cursor, limit: PAGE });
      if (generation !== this.generation || !page.messages.length) return;
      this.merge(page.messages, page.cursor);
    } catch { /* The next poll tries again. */ }
  }
  private merge(rows: AgentMessage[], cursor: number | null) {
    const have = new Set(this.state.messages.map((m) => m.id));
    const fresh = rows.filter((m) => typeof m.id === 'number' && !have.has(m.id));
    if (!fresh.length && cursor === this.state.cursor) return;
    this.set({ messages: [...this.state.messages, ...fresh].sort((a, b) => a.id - b.id), cursor: Math.max(cursor ?? 0, this.state.cursor ?? 0) || cursor });
    if (!document.hidden) this.seeCurrent();
  }

  /** Follows the open chat and the list until `signal` aborts. */
  async follow(signal: AbortSignal): Promise<void> {
    let tick = 0;
    while (!signal.aborted) {
      await new Promise((resolve) => setTimeout(resolve, 8000));
      if (signal.aborted) return;
      if (document.hidden) continue;
      await this.poll();
      if (++tick % 4 === 0) await this.refreshSessions();
    }
  }

  // ── A turn ─────────────────────────────────────────────────────────────

  /** Sends one turn and streams its events into `run`; afterwards the stored rows replace the live text. */
  async send(text: string, images: string[] = []): Promise<void> {
    const current = this.state.current;
    if (!current || isActive(this.state.run)) return;
    const generation = this.generation;
    const controller = new AbortController();
    this.turn = controller;
    this.ownSent.add(text);
    const seenCursor = this.state.cursor;
    this.set({ run: newRun(text) });
    turnsInFlight.count++;
    try {
      await this.api().agentChat({ profile: current.profile, id: current.id, message: text, ...(images.length ? { images } : {}), idempotencyKey: crypto.randomUUID() }, (event) => {
        if (generation !== this.generation || !this.state.run) return;
        this.set({ run: applyEvent(this.state.run, event) });
      }, controller.signal);
      if (generation !== this.generation) return;
      const run = this.state.run;
      if (run && isActive(run)) this.set({ run: { ...run, status: 'interrupted', error: run.error ?? 'The stream ended before the turn finished' } });
    } catch (error) {
      if (generation !== this.generation) return;
      const run = this.state.run;
      if (!controller.signal.aborted) this.set({ run: run ? { ...run, status: 'failed', error: message(error) } : null });
    } finally {
      turnsInFlight.count--;
      if (this.turn === controller) this.turn = null;
      if (generation === this.generation) await this.reconcile(seenCursor);
    }
  }
  /** After a turn: Hermes's stored rows for it, then the live run is let go. */
  private async reconcile(after: number | null) {
    const current = this.state.current;
    if (!current) return;
    const generation = this.generation;
    const run = this.state.run;
    try {
      if (run?.messages?.length) this.merge(run.messages, run.messages[run.messages.length - 1]!.id);
      const page = after === null ? await this.api().agentMessages(current.profile, current.id, { limit: PAGE }) : await this.api().agentMessages(current.profile, current.id, { after, limit: PAGE });
      if (generation !== this.generation) return;
      if (after === null) this.set({ messages: page.messages, hasOlder: page.hasOlder, nextOffset: page.nextOffset, cursor: page.cursor });
      else this.merge(page.messages, page.cursor);
    } catch { /* The live text stays until the next poll. */ }
    if (generation !== this.generation) return;
    const final = this.state.run;
    // A failed or interrupted run stays visible as a card until the next turn; a finished one is in the history now.
    if (final && (final.status === 'completed' || final.status === 'cancelled')) this.set({ run: null });
    void this.refreshSessions();
  }
  async stop(): Promise<void> {
    const { current, run } = this.state;
    if (!current || !run?.runId) { this.turn?.abort(); return; }
    try { await this.api().stopAgentRun(current.profile, run.runId); this.set({ run: { ...run, status: 'stopping' } }); } catch (error) { this.onError(message(error)); }
  }
  async steer(text: string): Promise<void> {
    const { current, run } = this.state;
    if (!current || !run?.runId) return;
    try { await this.api().steerAgentRun(current.profile, run.runId, text); this.set({ run: { ...run, steers: [...run.steers, text] } }); } catch (error) { this.onError(message(error)); }
  }
  async approve(requestId: string, choice: 'once' | 'session' | 'always' | 'deny'): Promise<void> {
    const { current, run } = this.state;
    if (!current || !run?.runId) return;
    try {
      await this.api().answerAgentApproval(current.profile, run.runId, choice, requestId);
      this.set({ run: { ...run, approvals: run.approvals.map((a) => a.requestId === requestId ? { ...a, answered: choice } : a) } });
    } catch (error) { this.onError(message(error)); }
  }
  async clarify(requestId: string, answer: string, executionGeneration: number | null): Promise<void> {
    const { current, run } = this.state;
    if (!current || !run?.runId) return;
    try {
      await this.api().answerAgentClarify(current.profile, run.runId, requestId, answer, executionGeneration ?? undefined);
      this.set({ run: { ...run, clarifies: run.clarifies.map((c) => c.requestId === requestId ? { ...c, answered: answer } : c) } });
    } catch (error) { this.onError(message(error)); }
  }
  dismissRun() { if (!isActive(this.state.run)) this.set({ run: null }); }

  // ── Chats ──────────────────────────────────────────────────────────────

  async newChat(profile: string, title?: string): Promise<AgentSession | null> {
    try {
      const { session } = await this.api().createAgentSession(profile, title);
      this.created.add(session.id);
      this.set({ sessions: [session, ...this.state.sessions] });
      return session;
    } catch (error) { this.onError(message(error)); return null; }
  }
  async rename(title: string): Promise<void> {
    const { current } = this.state;
    if (!current) return;
    try {
      const { session } = await this.api().updateAgentSession(current.profile, current.id, { title });
      this.set({ session, sessions: this.state.sessions.map((s) => s.id === session.id && s.profile === session.profile ? session : s) });
    } catch (error) { this.onError(message(error)); }
  }
  async remove(profile: string, id: string): Promise<boolean> {
    try {
      await this.api().deleteAgentSession(profile, id);
      this.set({ sessions: this.state.sessions.filter((s) => !(s.id === id && s.profile === profile)) });
      if (this.state.current?.id === id && this.state.current.profile === profile) this.close();
      return true;
    } catch (error) { this.onError(message(error)); return false; }
  }
}
