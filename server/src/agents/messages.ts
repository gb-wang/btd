/**
 * Stored Hermes messages, made fit for a browser: the context Hermes appends to user turns
 * is stripped, credentials are redacted, tool output is cut at 20 KB, and rows that are
 * never shown (`session_meta`, `hidden`) are dropped. The shapes follow the Hermes client
 * spec (docs/HERMES.md#stored-messages).
 */
import type { AgentDisplayKind, AgentMessage, AgentSession, AgentToolCall } from '../../../shared/lib/agents';
import { redactSecrets } from './redact';

/** Tool output longer than this is cut; the row says so. */
export const TOOL_OUTPUT_LIMIT = 20_000;

/** Removes recalled memory, trailing system notes and out-of-band wrappers from a user turn. */
export function cleanUserText(text: string): string {
  let out = text.replace(/<memory-context>[\s\S]*?<\/memory-context>/g, '');
  // An out-of-band (steer) wrapper: keep only the inner text.
  const oob = /\[OUT-OF-BAND USER MESSAGE[^\]]*\]\s*([\s\S]*?)\s*\[\/OUT-OF-BAND USER MESSAGE\]/i.exec(out);
  if (oob) out = oob[1] ?? '';
  else out = out.replace(/^\s*\[OUT-OF-BAND USER MESSAGE[^\]]*\]\s*/i, '');
  // Trailing [System: …] notes, possibly several.
  for (;;) {
    const next = out.replace(/\s*\[System:[^\]]*\]\s*$/, '');
    if (next === out) break;
    out = next;
  }
  return out.trim();
}

type Raw = Record<string, unknown>;
const str = (v: unknown): string | null => typeof v === 'string' ? v : v === null || v === undefined ? null : typeof v === 'number' ? String(v) : null;
const num = (v: unknown): number | null => typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() && Number.isFinite(Number(v)) ? Number(v) : null;

/** Content as Hermes stores it: a string, or content parts. Text parts join; images become a marker. */
export function contentText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content.map((part) => {
      if (typeof part === 'string') return part;
      const p = part as Raw;
      if (p.type === 'text' && typeof p.text === 'string') return p.text;
      if (p.type === 'image_url' || p.type === 'image') return '[image]';
      return '';
    }).filter(Boolean).join('\n');
  }
  if (content && typeof content === 'object') { try { return JSON.stringify(content); } catch { return ''; } }
  return '';
}

function toolCalls(value: unknown, known: Iterable<string>): AgentToolCall[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((call) => {
    if (!call || typeof call !== 'object') return [];
    const c = call as Raw, fn = (c.function ?? {}) as Raw;
    const name = str(fn.name) ?? str(c.name) ?? 'tool';
    const args = typeof fn.arguments === 'string' ? fn.arguments : fn.arguments ? JSON.stringify(fn.arguments) : '';
    return [{ id: str(c.id) ?? str(c.call_id) ?? '', name, arguments: redactSecrets(args.slice(0, 8000), known) }];
  });
}

function failure(row: Raw): AgentMessage['error'] {
  if (row.display_kind !== 'failed_turn') return null;
  let meta: Raw | null = null;
  const raw = row.display_metadata;
  if (typeof raw === 'string') { try { meta = JSON.parse(raw) as Raw; } catch { meta = null; } }
  else if (raw && typeof raw === 'object') meta = raw as Raw;
  const surface = (meta?.error_surface ?? {}) as Raw;
  return { message: str(meta?.error) ?? (contentText(row.content) || 'The turn failed'), retryable: typeof surface.retryable === 'boolean' ? surface.retryable : null,
    provider: str(surface.provider_label) ?? str(surface.provider), model: str(surface.model) };
}

/** One stored row, or null when it is never rendered. */
export function normalizeMessage(row: unknown, known: Iterable<string> = []): AgentMessage | null {
  if (!row || typeof row !== 'object') return null;
  const r = row as Raw;
  const role = r.role;
  if (role !== 'user' && role !== 'assistant' && role !== 'tool') return null;
  const kind = str(r.display_kind);
  if (kind === 'hidden' || kind === 'internal' || kind === 'reasoning') return null;
  const id = num(r.id);
  if (id === null) return null;
  let content = contentText(r.content);
  if (role === 'user') content = cleanUserText(content);
  let truncated = false;
  if (role === 'tool' && content.length > TOOL_OUTPUT_LIMIT) ({ content, truncated } = cutToolOutput(content));
  content = redactSecrets(content, known);
  const reasoning = str(r.reasoning) ?? str(r.reasoning_content);
  const displayKind: AgentDisplayKind = kind === 'steer' || kind === 'failed_turn' || kind === 'internal_notification' ? kind : null;
  return {
    id, role, content, toolCalls: toolCalls(r.tool_calls, known), toolCallId: str(r.tool_call_id), toolName: str(r.tool_name),
    timestamp: num(r.timestamp) ?? 0, finishReason: str(r.finish_reason), reasoning: reasoning ? redactSecrets(reasoning, known) : null,
    displayKind, error: failure(r), truncated,
  };
}

/**
 * Long tool output cut to the limit. A `{"output": …}` envelope keeps its shape, so the
 * browser can still unwrap it; anything else is cut as text.
 */
export function cutToolOutput(content: string): { content: string; truncated: boolean } {
  try {
    const parsed = JSON.parse(content) as Raw;
    if (parsed && typeof parsed === 'object' && typeof parsed.output === 'string') {
      const rest = JSON.stringify({ ...parsed, output: '' }).length;
      return { content: JSON.stringify({ ...parsed, output: parsed.output.slice(0, Math.max(0, TOOL_OUTPUT_LIMIT - rest)) }), truncated: true };
    }
  } catch { /* not an envelope */ }
  return { content: content.slice(0, TOOL_OUTPUT_LIMIT), truncated: true };
}

/** Rows oldest first, without the ones that are never shown. */
export function normalizeMessages(rows: unknown, known: Iterable<string> = []): AgentMessage[] {
  if (!Array.isArray(rows)) return [];
  return rows.map((row) => normalizeMessage(row, known)).filter((m): m is AgentMessage => m !== null).sort((a, b) => a.id - b.id);
}

/** A session row from Hermes's list, with its profile attached. */
export function normalizeSession(row: unknown, profile: string, known: Iterable<string> = []): AgentSession | null {
  if (!row || typeof row !== 'object') return null;
  const r = row as Raw;
  const id = str(r.id);
  if (!id) return null;
  const clean = (v: unknown) => { const s = str(v); return s && s !== 'None' ? redactSecrets(cleanUserText(s), known).slice(0, 200) : null; };
  return {
    profile, id, source: str(r.source) ?? 'unknown', title: clean(r.title), preview: clean(r.preview), startedAt: num(r.started_at) ?? 0,
    endedAt: num(r.ended_at), endReason: str(r.end_reason), lastActive: num(r.last_active) ?? num(r.started_at) ?? 0,
    messageCount: num(r.message_count) ?? 0, toolCallCount: num(r.tool_call_count) ?? 0, model: str(r.model), parentSessionId: str(r.parent_session_id),
    pinned: r.pinned === true, archived: r.archived === true, estimatedCostUsd: num(r.estimated_cost_usd), inputTokens: num(r.input_tokens) ?? 0, outputTokens: num(r.output_tokens) ?? 0,
  };
}
