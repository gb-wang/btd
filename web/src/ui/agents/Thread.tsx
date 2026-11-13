/**
 * One chat: the stored thread (model.ts buildThread) and, under it, the live turn with its
 * tool steps, commentary, approval and clarify cards and subagents, then the composer.
 * Messages render through markdown.ts; media files load through the server with the token.
 */
import { Component, memo, useEffect, useLayoutEffect, useRef, useState, type ErrorInfo, type FormEvent, type KeyboardEvent, type ReactNode } from 'react';
import { ChevronRightOutline, StopCircleOutline, SendOutline, AttachOutline, CloseOutline, WarningTriangleOutline, ToolOutline } from '@makeplane/propel/icons';
import type { AgentMessage, AgentProfile } from '@btd/shared/agents';
import type { BtdClient } from '../../api';
import { Button, IconButton } from '../primitives';
import { LoadingDots } from '../geist';
import { enhance, renderMarkdown } from './markdown';
import { argsPreview, buildThread, formatTime, isActive, type LiveRun, type ThreadItem, type ToolStep } from './model';
import type { AgentsStore } from './store';

/** Sanitized Markdown, enhanced once it is in the document. */
export const Markdown = memo(function Markdown({ text, profile, api, className = '' }: { text: string; profile: string; api: () => BtdClient; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const html = renderMarkdown(text);
  useEffect(() => { const root = ref.current; if (root) void enhance(root, (path) => api().agentMedia(profile, path)); }, [html, profile, api]);
  return <div ref={ref} className={`btd-prose ${className}`} dangerouslySetInnerHTML={{ __html: html }} />;
});

/** A bot's mark: its initial on its colour. */
export function BotMark({ profile, size = 24 }: { profile: Pick<AgentProfile, 'label' | 'color'> | undefined; size?: number }) {
  return <span className="btd-bot-mark" style={{ background: profile?.color ?? 'var(--geist-gray-500)', width: size, height: size, fontSize: Math.round(size / 2) }} aria-hidden>{(profile?.label ?? '?').slice(0, 1).toUpperCase()}</span>;
}

type Props = { store: AgentsStore; api: () => BtdClient; profile: AgentProfile | undefined; profileName: string; messages: AgentMessage[]; run: LiveRun | null; hasOlder: boolean; loading: boolean; error: string | null };

export function Thread({ store, api, profile, profileName, messages, run, hasOlder, loading, error }: Props) {
  const scroller = useRef<HTMLDivElement>(null);
  const [stick, setStick] = useState(true);
  const items = buildThread(messages, store.ownSent);
  // Stay at the bottom while new rows arrive, unless the reader scrolled up.
  useLayoutEffect(() => { const el = scroller.current; if (el && stick) el.scrollTop = el.scrollHeight; }, [messages.length, run?.text, run?.tools.length, run?.status, stick]);
  const onScroll = () => { const el = scroller.current; if (!el) return; setStick(el.scrollHeight - el.scrollTop - el.clientHeight < 80); if (el.scrollTop < 40 && hasOlder && !loading) void loadOlderKeepingPlace(); };
  const loadOlderKeepingPlace = async () => {
    const el = scroller.current; const before = el?.scrollHeight ?? 0;
    await store.loadOlder();
    requestAnimationFrame(() => { if (el) el.scrollTop += el.scrollHeight - before; });
  };
  return (
    <div className="btd-thread">
      <div ref={scroller} className="btd-thread-scroll" onScroll={onScroll}>
        {hasOlder && <div className="btd-thread-older"><Button tone="quiet" busy={loading} onClick={() => void loadOlderKeepingPlace()}>Load earlier messages</Button></div>}
        {error && <p className="btd-thread-error" role="alert">{error}</p>}
        {loading && !messages.length && !error && <p className="btd-thread-empty"><LoadingDots>Loading the conversation</LoadingDots></p>}
        {!loading && !messages.length && !error && !run && <p className="btd-thread-empty">Nothing here yet. Say something below.</p>}
        {items.map((item) => <Item key={item.key} item={item} profile={profile} profileName={profileName} api={api} />)}
        {run && <LiveTurn run={run} store={store} api={api} profile={profile} profileName={profileName} />}
      </div>
      <Composer store={store} run={run} profileLabel={profile?.label ?? profileName} />
    </div>
  );
}

function Item({ item, profile, profileName, api }: { item: ThreadItem; profile: AgentProfile | undefined; profileName: string; api: () => BtdClient }) {
  switch (item.kind) {
    case 'day': return <div className="btd-thread-day" role="separator">{item.label}</div>;
    case 'user': return item.notice
      ? <details className="btd-notice"><summary>System notice · {formatTime(item.message.timestamp)}</summary><pre>{item.message.content}</pre></details>
      : <div className="btd-msg btd-msg-user" data-steer={item.steer || undefined}>
          {item.steer && <span className="btd-msg-label">Sent mid-reply</span>}
          <Markdown text={item.message.content} profile={profileName} api={api} />
          <time className="btd-msg-time">{formatTime(item.message.timestamp)}</time>
        </div>;
    case 'assistant': return <div className="btd-msg btd-msg-bot">
        <div className="btd-msg-who"><BotMark profile={profile} size={20} />{profile?.label ?? profileName}</div>
        {item.message.reasoning && <details className="btd-thinking"><summary>Thinking</summary><pre>{item.message.reasoning}</pre></details>}
        <Markdown text={item.message.content} profile={profileName} api={api} />
        <time className="btd-msg-time">{formatTime(item.message.timestamp)}</time>
      </div>;
    case 'delivery': return <div className="btd-msg btd-msg-bot" data-delivery="1">
        <div className="btd-msg-who"><BotMark profile={profile} size={20} />{profile?.label ?? profileName}<span className="btd-msg-job">Scheduled · {item.job}</span></div>
        <Markdown text={item.text} profile={profileName} api={api} />
        <time className="btd-msg-time">{formatTime(item.message.timestamp)}</time>
      </div>;
    case 'tools': return <ToolGroup steps={item.steps} />;
    case 'failed': return <div className="btd-failed" role="alert">
        <WarningTriangleOutline className="size-4" aria-hidden />
        <div><strong>The turn failed</strong><p>{item.message.error?.message ?? item.message.content}</p>
          {(item.message.error?.provider || item.message.error?.retryable !== null) && <p className="btd-failed-meta">{[item.message.error?.provider, item.message.error?.model, item.message.error?.retryable ? 'can be retried' : item.message.error?.retryable === false ? 'not retryable' : null].filter(Boolean).join(' · ')}</p>}
        </div>
      </div>;
  }
}

/** Consecutive tool calls folded into one disclosure: "Used N tools". */
export function ToolGroup({ steps, live }: { steps: ToolStep[]; live?: boolean }) {
  const [open, setOpen] = useState(!!live);
  const count = steps.length;
  return <div className="btd-tools" data-live={live || undefined}>
    <button type="button" className="btd-tools-summary" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
      <ChevronRightOutline className="size-3.5 btd-chevron" aria-hidden /><ToolOutline className="size-3.5" aria-hidden />
      {live ? <LoadingDots size={3}>Working, {count} tool{count === 1 ? '' : 's'} so far</LoadingDots> : <>Used {count} tool{count === 1 ? '' : 's'}</>}
      {!open && !live && <span className="btd-tools-names">{[...new Set(steps.map((s) => s.name))].slice(0, 4).join(', ')}</span>}
    </button>
    {open && <ol className="btd-tools-list">{steps.map((step, i) => <ToolRow key={`${step.callId}-${i}`} step={step} />)}</ol>}
  </div>;
}
function ToolRow({ step }: { step: ToolStep }) {
  const [more, setMore] = useState(false);
  const limit = 1200;
  const output = step.output ?? '';
  return <li className="btd-tool" data-blocked={step.blocked || undefined} data-failed={step.failed || undefined}>
    <div className="btd-tool-head"><span className="btd-tool-name">{step.name}</span><span className="btd-tool-args" title={step.args}>{argsPreview(step.args)}</span>
      {step.blocked && <span className="btd-badge">Blocked</span>}{step.failed && <span className="btd-badge">Failed</span>}{step.output === null && <span className="btd-badge">No output</span>}</div>
    {output && <pre className="btd-tool-output">{more || output.length <= limit ? output : output.slice(0, limit) + '…'}</pre>}
    {(output.length > limit || step.truncated) && <button type="button" className="btd-tool-more" onClick={() => setMore((m) => !m)}>{more ? 'Show less' : step.truncated && more ? 'Output was cut at 20 KB' : 'Show more'}</button>}
  </li>;
}

// ── The live turn ────────────────────────────────────────────────────────

function LiveTurn({ run, store, api, profile, profileName }: { run: LiveRun; store: AgentsStore; api: () => BtdClient; profile: AgentProfile | undefined; profileName: string }) {
  const active = isActive(run);
  const steps: ToolStep[] = run.tools.map((t) => ({ callId: t.id, name: t.name, args: typeof t.args === 'string' ? t.args : t.args ? JSON.stringify(t.args) : t.preview ?? '', output: t.progress || t.error, truncated: false, blocked: false, failed: t.status === 'failed', at: run.startedAt / 1000 }));
  const settled = run.status === 'completed';
  return <div className="btd-live" data-status={run.status}>
    {run.status !== 'completed' && run.userText && !run.messages && <div className="btd-msg btd-msg-user" data-pending="1"><Markdown text={run.userText} profile={profileName} api={api} /></div>}
    {run.steers.map((s, i) => <div key={i} className="btd-msg btd-msg-user" data-steer="1"><span className="btd-msg-label">Sent mid-reply</span><p>{s}</p></div>)}
    {steps.length > 0 && <ToolGroup steps={steps} live={active} />}
    {run.subagents.length > 0 && <ul className="btd-subagents">{run.subagents.map((s) => <li key={s.id} data-status={s.status}><span className="btd-badge">{s.status}</span><span>{s.goal || 'Delegated work'}</span>{s.summary && <p>{s.summary}</p>}<span className="btd-subagent-meta">{s.toolCount} tool{s.toolCount === 1 ? '' : 's'}</span></li>)}</ul>}
    {run.commentary.map((c, i) => <p key={i} className="btd-commentary">{c}</p>)}
    {run.approvals.map((a) => <ApprovalCard key={a.requestId} approval={a} onAnswer={(choice) => void store.approve(a.requestId, choice)} />)}
    {run.clarifies.map((c) => <ClarifyCard key={c.requestId} clarify={c} onAnswer={(answer) => void store.clarify(c.requestId, answer, c.executionGeneration)} />)}
    {(run.text || (active && !steps.length)) && !settled && <div className="btd-msg btd-msg-bot" data-streaming={active || undefined}>
      <div className="btd-msg-who"><BotMark profile={profile} size={20} />{profile?.label ?? profileName}</div>
      {run.reasoning && <details className="btd-thinking"><summary>Thinking</summary><pre>{run.reasoning}</pre></details>}
      {run.text ? <Markdown text={run.text} profile={profileName} api={api} /> : <p className="btd-msg-waiting"><LoadingDots>{run.status === 'sending' ? 'Sending' : run.status === 'queued' ? 'Queued' : 'Thinking'}</LoadingDots></p>}
    </div>}
    {(run.status === 'failed' || run.status === 'interrupted') && <div className="btd-failed" role="alert"><WarningTriangleOutline className="size-4" aria-hidden />
      <div><strong>{run.status === 'failed' ? 'The turn failed' : 'The stream was interrupted'}</strong>
        <Markdown text={run.error ?? 'Hermes gave no reason.'} profile={profileName} api={api} className="btd-failed-reason" /></div>
      <IconButton label="Dismiss" onClick={() => store.dismissRun()}><CloseOutline /></IconButton></div>}
    {run.status === 'cancelled' && <p className="btd-commentary">Stopped.</p>}
  </div>;
}

function ApprovalCard({ approval, onAnswer }: { approval: LiveRun['approvals'][number]; onAnswer: (choice: 'once' | 'session' | 'always' | 'deny') => void }) {
  const labels: Record<string, string> = { once: 'Allow once', session: 'Allow this chat', always: 'Always allow', deny: 'Deny' };
  return <div className="btd-card" role="group" aria-label="Approval request">
    <p className="btd-card-title">{approval.description || 'The bot wants to run a tool'}</p>
    {approval.command && <pre className="btd-card-command">{approval.command}</pre>}
    {approval.answered ? <p className="btd-card-answer">{labels[approval.answered] ?? approval.answered}</p>
      : <div className="btd-card-actions">{approval.choices.map((c) => <Button key={c} tone={c === 'deny' ? 'danger' : c === 'once' ? 'primary' : 'secondary'} onClick={() => onAnswer(c as 'once')}>{labels[c] ?? c}</Button>)}</div>}
  </div>;
}

function ClarifyCard({ clarify, onAnswer }: { clarify: LiveRun['clarifies'][number]; onAnswer: (answer: string) => void }) {
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [other, setOther] = useState('');
  const done = clarify.answered !== null;
  const submit = (value: string) => { if (value.trim()) onAnswer(value.trim()); };
  return <div className="btd-card" role="group" aria-label="Question from the bot">
    <p className="btd-card-title">{clarify.question}</p>
    {done ? <p className="btd-card-answer">{clarify.answered === 'expired' ? 'Expired' : clarify.answered === 'answered' ? 'Answered' : clarify.answered}</p> : <>
      <div className="btd-card-actions">
        {clarify.choices.map((choice, i) => clarify.multiSelect
          ? <Button key={choice} aria-pressed={picked.has(choice)} onClick={() => setPicked((p) => { const n = new Set(p); if (n.has(choice)) n.delete(choice); else n.add(choice); return n; })}>{choice}</Button>
          : <Button key={choice} tone={i === 0 ? 'primary' : 'secondary'} onClick={() => submit(choice)}>{choice}{i === 0 && <span className="btd-card-recommended">Recommended</span>}</Button>)}
      </div>
      <form className="btd-card-other" onSubmit={(e) => { e.preventDefault(); submit(clarify.multiSelect ? [...picked, other.trim()].filter(Boolean).join(', ') : other); }}>
        <input className="btd-field" placeholder={clarify.choices.length ? 'Other…' : 'Your answer'} value={other} onChange={(e) => setOther(e.target.value)} aria-label="Your answer" />
        <Button type="submit" disabled={!other.trim() && !picked.size}>Answer</Button>
      </form>
    </>}
  </div>;
}

// ── The composer ─────────────────────────────────────────────────────────

const MAX_IMAGE = 6 * 1024 * 1024;
function Composer({ store, run, profileLabel }: { store: AgentsStore; run: LiveRun | null; profileLabel: string }) {
  const [text, setText] = useState('');
  const [images, setImages] = useState<string[]>([]);
  const [warning, setWarning] = useState<string | null>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const active = isActive(run);
  const canSteer = active && !!run?.runId;
  useEffect(() => { const el = field.current; if (el) { el.style.height = 'auto'; el.style.height = `${Math.min(el.scrollHeight, 240)}px`; } }, [text]);
  const send = (e?: FormEvent) => {
    e?.preventDefault();
    const value = text.trim();
    if (!value && !images.length) return;
    if (active) { if (canSteer && value) { void store.steer(value); setText(''); } return; }
    void store.send(value, images); setText(''); setImages([]);
  };
  const key = (e: KeyboardEvent<HTMLTextAreaElement>) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } };
  const addFiles = (files: FileList | null) => {
    if (!files) return;
    for (const file of [...files].slice(0, 4 - images.length)) {
      if (!/^image\/(png|jpeg|gif|webp)$/.test(file.type)) { setWarning('Only PNG, JPEG, GIF and WebP images can be attached.'); continue; }
      if (file.size > MAX_IMAGE) { setWarning('Images must be under 6 MB.'); continue; }
      const reader = new FileReader(); reader.onload = () => setImages((list) => list.length < 4 ? [...list, String(reader.result)] : list); reader.readAsDataURL(file);
    }
  };
  return <form className="btd-composer" onSubmit={send} onPaste={(e) => { if (e.clipboardData.files.length) { e.preventDefault(); addFiles(e.clipboardData.files); } }}>
    {warning && <p className="btd-composer-warning" role="status">{warning} <button type="button" onClick={() => setWarning(null)}>Dismiss</button></p>}
    {images.length > 0 && <div className="btd-composer-images">{images.map((src, i) => <span key={i}><img src={src} alt={`Attachment ${i + 1}`} /><IconButton label="Remove image" onClick={() => setImages((list) => list.filter((_, j) => j !== i))}><CloseOutline /></IconButton></span>)}</div>}
    <div className="btd-composer-row">
      <label className="btd-composer-attach"><AttachOutline className="size-4" aria-hidden /><span className="sr-only">Attach image</span><input type="file" accept="image/png,image/jpeg,image/gif,image/webp" multiple hidden onChange={(e) => { addFiles(e.target.files); e.target.value = ''; }} /></label>
      <textarea ref={field} className="btd-field btd-textarea" rows={1} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={key} aria-label={`Message ${profileLabel}`}
        placeholder={active ? (canSteer ? `${profileLabel} is working… send a note mid-reply` : `${profileLabel} is working…`) : `Message ${profileLabel}`} />
      {active ? <Button tone="danger" aria-label="Stop the turn" onClick={() => void store.stop()}><StopCircleOutline className="size-4" aria-hidden /><span className="btd-wide-label hidden sm:inline">Stop</span></Button>
        : <Button tone="primary" type="submit" disabled={!text.trim() && !images.length} aria-label="Send"><SendOutline className="size-4" aria-hidden /><span className="btd-wide-label hidden sm:inline">Send</span></Button>}
    </div>
    <p className="btd-composer-hint">Enter sends, Shift+Enter for a new line. Images paste or attach.</p>
  </form>;
}

/** A render fault in the thread shows what went wrong instead of an empty page. */
export class ThreadBoundary extends Component<{ children: ReactNode; onReset: () => void }, { error: string | null }> {
  state = { error: null as string | null };
  static getDerivedStateFromError(error: unknown) { return { error: error instanceof Error ? error.message : String(error) }; }
  componentDidCatch(error: unknown, info: ErrorInfo) { console.error('Agents thread failed to render', error, info.componentStack); }
  render() {
    if (this.state.error === null) return this.props.children;
    return <div className="btd-failed m-4" role="alert"><WarningTriangleOutline className="size-4" aria-hidden />
      <div><strong>This chat could not be drawn</strong><p>{this.state.error}</p></div>
      <Button onClick={() => { this.setState({ error: null }); this.props.onReset(); }}>Try again</Button></div>;
  }
}

export function Section({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return <section className="btd-panel-section"><header><h3>{title}</h3>{action}</header>{children}</section>;
}
