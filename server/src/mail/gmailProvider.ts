// MailProvider over the Gmail REST API. Ported from pigeon, same owner. Card 19 adds the gmail.modify calls: labels, trash, drafts and send.
// The base URL, fetch and token are injected; tests point it at the loopback fake.
import type { Address, Changes, Label, MailKind, MailProvider, Message, SyncCursor, Thread, ThreadIdPage } from '../../../shared/lib/mail';
import type { Fetch } from '../google';
import type { GmailMessage, GmailPart } from './fixtures';
import { attachmentsOf } from './attachments';

export const GMAIL_BASE_URL = 'https://gmail.googleapis.com';

export class GmailApiError extends Error {
  override name = 'GmailApiError';
  /** `reason`: Google's errors[0].reason (or details' reason, or status), e.g. accessNotConfigured; `message` is cleaned (cleanGmailMessage). */
  /** `retryAfter`: Google's Retry-After header, in seconds. */
  constructor(readonly status: number, message: string, readonly reason = '', readonly retryAfter?: number) { super(cleanGmailMessage(message)); }
  /** Card 23: a rate limit ends the sync run and pauses it (mail.ts); it is not retried in the call. */
  get rateLimited() { return this.status === 429 || RATE_REASONS.has(this.reason); }
}
/** Google's message as btd keeps it: no addresses or tokens, at most 200 characters. */
export const cleanGmailMessage = (s: string) => s.replace(/[^\s@<>"']+@[^\s@<>"']+/g, '[address]').replace(/\bya29\.[\w.-]+/g, '[token]')
  .replace(/\bBearer\s+\S+/gi, 'Bearer [token]').replace(/\b[\w-]{32,}\b/g, '[token]').slice(0, 200);
const RATE_REASONS = new Set(['rateLimitExceeded', 'userRateLimitExceeded', 'RATE_LIMIT_EXCEEDED', 'RESOURCE_EXHAUSTED']);
/** Card 23: only 5xx retries in the call; rate limits pause the sync instead. */
export const retryable = (status: number, reason: string) => status >= 500 && !RATE_REASONS.has(reason);
/** Gmail's quota units per call (developers.google.com/workspace/gmail/api/reference/quota). */
export function gmailCost(method: string, path: string, format?: string) {
  if (method === 'GET') {
    if (path === 'profile' || path === 'labels') return 1;
    if (path === 'history') return 2;
    if (path === 'threads' || path === 'messages') return 10;
    if (path === 'drafts') return 5;
    if (path.startsWith('threads/')) return format === 'full' ? 120 : 10;
    if (path.startsWith('messages/')) return format === 'full' ? 60 : 20;
    return 5;
  }
  if (path === 'messages/send') return 100;
  if (path === 'messages/batchModify') return 50;
  if (path.startsWith('messages/')) return 5;
  if (path.startsWith('drafts')) return method === 'PUT' ? 15 : 10;
  return 10;
}
/** Backoff between tries, in seconds; at most GMAIL_TRIES tries per call. */
const BACKOFF = [1, 2, 4, 8, 16];
export const GMAIL_TRIES = 5;
/** Card 26: a raw message over this goes through Gmail's multipart upload endpoint (the uploads guide suggests simple requests up to about 5 MB). */
export const GMAIL_UPLOAD_OVER = 4 * 1024 * 1024;
export class HistoryExpiredError extends Error {
  override name = 'HistoryExpiredError';
}

export interface GmailProviderOptions {
  accountId: string;
  getToken: () => Promise<string>;
  baseUrl?: string;
  fetcher?: Fetch;
  sleep?: (ms: number) => Promise<void>;
}

export const decodeBase64Url = (s: string) => Buffer.from(s, 'base64url').toString('utf8');

export function parseAddresses(value: string | undefined): Address[] {
  if (!value) return [];
  const out: Address[] = [];
  for (const m of value.matchAll(/\s*(?:"?([^"<,]*?)"?\s*<([^>]+)>|([^\s,<>]+@[^\s,<>]+))\s*(?:,|$)/g)) {
    const email = (m[2] ?? m[3] ?? '').trim();
    const name = m[1]?.trim();
    if (email) out.push(name ? { name, email } : { email });
  }
  return out;
}

/** HTML as plain text: scripts, styles and every tag (images included) go; nothing remote is kept. */
export function htmlToText(html: string) {
  return html.replace(/<(script|style|head)\b[\s\S]*?<\/\1\s*>/gi, '').replace(/<br\s*\/?>|<\/p>|<\/div>|<\/li>|<\/tr>/gi, '\n').replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
    .replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

function findPart(p: GmailPart, mime: string): GmailPart | undefined {
  if (p.mimeType === mime && p.body.data) return p;
  for (const c of p.parts ?? []) {
    const hit = findPart(c, mime);
    if (hit) return hit;
  }
}

/** The text/html part as Gmail sent it, or null; mail.ts sanitizes it (sanitize.ts) before keeping it. */
export function rawHtml(m: GmailMessage) {
  const html = findPart(m.payload, 'text/html');
  return html?.body.data ? decodeBase64Url(html.body.data) : null;
}
/** Gmail's message as btd keeps it: headers, plain text body, snippet, labels and date. Its HTML comes from rawHtml. */
export function mapMessage(m: GmailMessage): Message {
  const header = (name: string) => m.payload.headers.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value;
  const plain = findPart(m.payload, 'text/plain');
  const html = rawHtml(m);
  const bodyText = plain?.body.data ? decodeBase64Url(plain.body.data) : html ? htmlToText(html) : '';
  return {
    id: m.id,
    threadId: m.threadId,
    from: parseAddresses(header('From'))[0] ?? { email: 'unknown@invalid.example' },
    to: parseAddresses(header('To')),
    cc: parseAddresses(header('Cc')),
    deliveredTo: parseAddresses(header('Delivered-To')),
    listUnsubscribe: !!header('List-Unsubscribe'),
    subject: header('Subject') ?? '',
    snippet: htmlToText(m.snippet),
    bodyText,
    date: new Date(Number(m.internalDate)).toISOString(),
    labelIds: m.labelIds,
    unread: m.labelIds.includes('UNREAD'),
    hasHtml: html !== null,
    attachments: attachmentsOf(m.payload),
  };
}

export function kindOf(messages: GmailMessage[]): MailKind {
  const inbound = messages.filter((m) => !m.labelIds.includes('SENT'));
  const latest = inbound.at(-1) ?? messages.at(-1)!;
  const hasList = latest.payload.headers.some((h) => h.name.toLowerCase() === 'list-unsubscribe');
  if (latest.labelIds.includes('CATEGORY_PROMOTIONS') || hasList) return 'newsletter';
  if (latest.labelIds.includes('CATEGORY_UPDATES')) return 'notification';
  return 'people';
}

export class GmailProvider implements MailProvider {
  private readonly base: string;
  private readonly uploadBase: string;
  /** Card 23: charges each call's units to the account's budget (mail.ts); a sync's meter waits for room. */
  meter: ((units: number) => Promise<void>) | null = null;
  constructor(private readonly opts: GmailProviderOptions) {
    this.base = `${opts.baseUrl ?? GMAIL_BASE_URL}/gmail/v1/users/me/`;
    this.uploadBase = `${opts.baseUrl ?? GMAIL_BASE_URL}/upload/gmail/v1/users/me/`;
  }

  /** media: a multipart/related body for Gmail's upload endpoint (card 26), instead of a JSON payload. */
  private async call<T>(path: string, params: Record<string, string | string[] | undefined> = {}, method = 'GET', payload?: unknown, media?: { type: string; body: Uint8Array }): Promise<T> {
    const url = new URL(path, media ? this.uploadBase : this.base);
    if (media) url.searchParams.set('uploadType', 'multipart');
    for (const [k, v] of Object.entries(params)) for (const one of [v].flat()) if (one !== undefined) url.searchParams.append(k, one);
    // A send or a new draft Gmail may have taken on a 5xx is not tried again; the outbox has its own tries.
    const once = method === 'POST' && (path === 'messages/send' || path === 'drafts');
    for (let attempt = 1; ; attempt++) {
      await this.meter?.(gmailCost(method, path, typeof params.format === 'string' ? params.format : undefined));
      const res = await (this.opts.fetcher ?? fetch)(url.toString(), { method, signal: AbortSignal.timeout(20_000),
        headers: { authorization: `Bearer ${await this.opts.getToken()}`, ...(media ? { 'content-type': media.type } : payload === undefined ? {} : { 'content-type': 'application/json' }) },
        ...(media ? { body: media.body as BodyInit } : payload === undefined ? {} : { body: JSON.stringify(payload) }) });
      if (res.status === 204) return {} as T;
      type GoogleError = { message?: string; status?: string; errors?: { reason?: string }[]; details?: { reason?: string }[] };
      const body = (await res.json().catch(() => ({}))) as T & { error?: GoogleError };
      if (res.ok) return body;
      const e = body.error, reason = e?.errors?.[0]?.reason ?? e?.details?.find((d) => d.reason)?.reason ?? e?.status ?? '';
      const after = Number(res.headers.get('retry-after'));
      if (attempt >= GMAIL_TRIES || !retryable(res.status, reason) || once) throw new GmailApiError(res.status, e?.message ?? `HTTP ${res.status}`, reason, after > 0 ? after : undefined);
      await this.sleep((Number.isFinite(after) && after > 0 ? Math.min(after, 60) : BACKOFF[attempt - 1]!) * 1000);
    }
  }
  private sleep(ms: number) { return (this.opts.sleep ?? Bun.sleep)(ms); }

  async listLabels(): Promise<Label[]> {
    const { labels } = await this.call<{ labels: { id: string; name: string; type: string; color?: { backgroundColor?: string } }[] }>('labels');
    return labels.map((l) => ({ id: l.id, name: l.name, system: l.type === 'system', color: l.color?.backgroundColor ?? null }));
  }

  /** `query` is Gmail search (newer_than:30d); `labelIds` narrows to INBOX. */
  /** historyIds: each thread's Gmail historyId, so a full sync can skip threads it already holds unchanged. */
  async listThreadIds(opts: { pageToken?: string; pageSize?: number; query?: string; labelIds?: string[]; includeSpamTrash?: boolean } = {}): Promise<ThreadIdPage & { total?:number; historyIds: Record<string, string> }> {
    const r = await this.call<{ threads?: { id: string; historyId?: string }[]; nextPageToken?: string; resultSizeEstimate?:number }>('threads', {
      pageToken: opts.pageToken, maxResults: opts.pageSize ? String(opts.pageSize) : undefined, q: opts.query, labelIds: opts.labelIds, includeSpamTrash:opts.includeSpamTrash ? 'true' : undefined,
    });
    const historyIds = Object.fromEntries((r.threads ?? []).flatMap((t) => t.historyId ? [[t.id, t.historyId]] : []));
    return { total:r.resultSizeEstimate, ids: (r.threads ?? []).map((t) => t.id), historyIds, ...(r.nextPageToken ? { nextPageToken: r.nextPageToken } : {}) };
  }

  async getThread(id: string): Promise<Thread> { return (await this.getThreadWithHtml(id)).thread; }
  /** Card 24: the thread plus each message's raw text/html part by message id (null without one), for mail.ts to sanitize and keep apart. */
  async getThreadWithHtml(id: string): Promise<{ thread: Thread; html: Record<string, string | null> }> {
    const { messages } = await this.call<{ messages: GmailMessage[] }>(`threads/${encodeURIComponent(id)}`, { format: 'full' });
    const mapped = messages.map(mapMessage);
    return { html: Object.fromEntries(messages.map((m) => [m.id, rawHtml(m)])), thread: {
      id,
      accountId: this.opts.accountId,
      subject: mapped[0]!.subject.replace(/^(re|fwd?):\s*/i, ''),
      kind: kindOf(messages),
      labelIds: [...new Set(messages.flatMap((m) => m.labelIds))],
      messages: mapped,
    } };
  }

  /** The mailbox's address and its history point now. */
  async profile(): Promise<{ email: string; cursor: SyncCursor }> {
    const { emailAddress, historyId } = await this.call<{ emailAddress: string; historyId: string }>('profile');
    return { email: emailAddress, cursor: { value: historyId } };
  }

  async latestCursor(): Promise<SyncCursor> { return (await this.profile()).cursor; }

  async changesSince(cursor: SyncCursor): Promise<Changes> {
    const ids = new Set<string>();
    let pageToken: string | undefined;
    let historyId = cursor.value;
    do {
      type Ref = { message: { threadId: string } }[];
      let r: { history?: { messagesAdded?: Ref; labelsAdded?: Ref; labelsRemoved?: Ref; messagesDeleted?: Ref }[]; historyId: string; nextPageToken?: string };
      try {
        // Gmail side changes too: read elsewhere, archived on the phone, labelled, deleted.
        r = await this.call('history', { startHistoryId: cursor.value, historyTypes: ['messageAdded', 'labelAdded', 'labelRemoved', 'messageDeleted'], pageToken });
      } catch (e) {
        if (e instanceof GmailApiError && e.status === 404) throw new HistoryExpiredError(`history ${cursor.value} expired; full sync needed`);
        throw e;
      }
      for (const h of r.history ?? []) for (const a of [...h.messagesAdded ?? [], ...h.labelsAdded ?? [], ...h.labelsRemoved ?? [], ...h.messagesDeleted ?? []]) ids.add(a.message.threadId);
      historyId = r.historyId;
      pageToken = r.nextPageToken;
    } while (pageToken);
    return { threadIds: [...ids], cursor: { value: historyId } };
  }

  /** threads.modify changes every message of the thread; messages.modify one. */
  async modifyThread(id: string, add: string[], remove: string[]) {
    await this.call(`threads/${encodeURIComponent(id)}/modify`, {}, 'POST', { addLabelIds: add, removeLabelIds: remove });
  }
  /** Card 28: one call for up to 1000 messages (50 units), for bulk changes that only move labels. */
  async batchModify(ids: string[], add: string[], remove: string[]) {
    await this.call('messages/batchModify', {}, 'POST', { ids, addLabelIds: add, removeLabelIds: remove });
  }
  async modifyMessage(id: string, add: string[], remove: string[]) {
    await this.call(`messages/${encodeURIComponent(id)}/modify`, {}, 'POST', { addLabelIds: add, removeLabelIds: remove });
  }
  /** Trash is recoverable for 30 days; btd never deletes for good (that needs full Gmail access, which btd never asks for). */
  async trashThread(id: string, trash: boolean) { await this.call(`threads/${encodeURIComponent(id)}/${trash ? 'trash' : 'untrash'}`, {}, 'POST', {}); }
  /** A message's headers by lower case name, for Message-ID and References on replies. */
  async headers(id: string) {
    const m = await this.call<GmailMessage>(`messages/${encodeURIComponent(id)}`, { format: 'metadata' });
    return Object.fromEntries(m.payload.headers.map((h) => [h.name.toLowerCase(), h.value])) as Record<string, string>;
  }
  /** A raw message over GMAIL_UPLOAD_OVER as Gmail's multipart upload: the JSON metadata first, then the message as message/rfc822. */
  private media(meta: unknown, raw: string) {
    if (raw.length * 3 / 4 <= GMAIL_UPLOAD_OVER) return undefined;
    const b = `btd-${crypto.randomUUID()}`;
    return { type: `multipart/related; boundary=${b}`, body: Buffer.concat([Buffer.from(`--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${b}\r\nContent-Type: message/rfc822\r\n\r\n`),
      Buffer.from(raw, 'base64url'), Buffer.from(`\r\n--${b}--`)]) };
  }
  /** `raw` is base64url RFC 2822. Returns the draft id, the thread it sits in and the Gmail message that holds it. */
  async saveDraft(raw: string, threadId: string | null, id?: string) {
    const message = { raw, ...(threadId ? { threadId } : {}) }, meta = { ...(id ? { id } : {}), message: threadId ? { threadId } : {} };
    type Saved = { id: string; message: { id: string; threadId: string } };
    const d = id ? await this.call<Saved>(`drafts/${encodeURIComponent(id)}`, {}, 'PUT', { id, message }, this.media(meta, raw))
      : await this.call<Saved>('drafts', {}, 'POST', { message }, this.media(meta, raw));
    return { id: d.id, threadId: d.message.threadId, messageId: d.message.id ?? null };
  }
  async deleteDraft(id: string) { await this.call(`drafts/${encodeURIComponent(id)}`, {}, 'DELETE'); }
  /** Card 39: a sent message by its Message-ID header (rfc822msgid search, 5 units), or null. */
  async findSent(messageId: string): Promise<{ id: string; threadId: string } | null> {
    const page = await this.call<{ messages?: { id: string; threadId: string }[] }>('messages', { q: `rfc822msgid:${messageId}`, labelIds: ['SENT'], maxResults: '1' });
    return page.messages?.[0] ?? null;
  }
  async send(raw: string, threadId: string | null) {
    const meta = threadId ? { threadId } : {};
    return this.call<{ id: string; threadId: string }>('messages/send', {}, 'POST', { raw, ...meta }, this.media(meta, raw));
  }
  /** Card 26: one file's bytes by btd's part id (p plus Gmail's partId): messages.get full (60 units) finds the part; a file Gmail did not
   * inline in body.data then comes from messages.attachments.get (20 units). Gmail's attachmentIds change between fetches, so none is kept. */
  async attachment(messageId: string, partId: string) {
    const m = await this.call<GmailMessage>(`messages/${encodeURIComponent(messageId)}`, { format: 'full' });
    const find = (p: GmailPart): GmailPart | undefined => p.partId === partId ? p : p.parts?.map(find).find(Boolean);
    const part = find(m.payload);
    if (!part) throw new GmailApiError(404, 'No such attachment');
    if (part.body.data || !part.body.attachmentId) return Buffer.from(part.body.data ?? '', 'base64url');
    const a = await this.call<{ data?: string }>(`messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(part.body.attachmentId)}`);
    return Buffer.from(a.data ?? '', 'base64url');
  }
}
