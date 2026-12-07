// MailProvider over the Gmail REST API. Ported from pigeon, same owner. Card 19 adds the gmail.modify calls: labels, trash, drafts and send.
// The base URL, fetch and token are injected; tests point it at the loopback fake.
import type { Address, Changes, Label, MailKind, MailProvider, Message, SyncCursor, Thread, ThreadIdPage } from '../../../shared/lib/mail';
import type { Fetch } from '../google';
import type { GmailMessage, GmailPart } from './fixtures';

export const GMAIL_BASE_URL = 'https://gmail.googleapis.com';

export class GmailApiError extends Error {
  override name = 'GmailApiError';
  constructor(readonly status: number, message: string) { super(message); }
}
export class HistoryExpiredError extends Error {
  override name = 'HistoryExpiredError';
}

export interface GmailProviderOptions {
  accountId: string;
  getToken: () => Promise<string>;
  baseUrl?: string;
  fetcher?: Fetch;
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

/** Gmail's message as btd keeps it: headers, plain text body, snippet, labels and date. Never HTML. */
export function mapMessage(m: GmailMessage): Message {
  const header = (name: string) => m.payload.headers.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value;
  const plain = findPart(m.payload, 'text/plain');
  const html = findPart(m.payload, 'text/html');
  const bodyText = plain?.body.data ? decodeBase64Url(plain.body.data) : html?.body.data ? htmlToText(decodeBase64Url(html.body.data)) : '';
  return {
    id: m.id,
    threadId: m.threadId,
    from: parseAddresses(header('From'))[0] ?? { email: 'unknown@invalid.example' },
    to: parseAddresses(header('To')),
    cc: parseAddresses(header('Cc')),
    subject: header('Subject') ?? '',
    snippet: htmlToText(m.snippet),
    bodyText,
    date: new Date(Number(m.internalDate)).toISOString(),
    labelIds: m.labelIds,
    unread: m.labelIds.includes('UNREAD'),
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
  constructor(private readonly opts: GmailProviderOptions) {
    this.base = `${opts.baseUrl ?? GMAIL_BASE_URL}/gmail/v1/users/me/`;
  }

  private async call<T>(path: string, params: Record<string, string | string[] | undefined> = {}, method = 'GET', payload?: unknown): Promise<T> {
    const url = new URL(path, this.base);
    for (const [k, v] of Object.entries(params)) for (const one of [v].flat()) if (one !== undefined) url.searchParams.append(k, one);
    const res = await (this.opts.fetcher ?? fetch)(url.toString(), { method, signal: AbortSignal.timeout(20_000),
      headers: { authorization: `Bearer ${await this.opts.getToken()}`, ...(payload === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(payload === undefined ? {} : { body: JSON.stringify(payload) }) });
    if (res.status === 204) return {} as T;
    const body = (await res.json().catch(() => ({}))) as T & { error?: { message?: string } };
    if (!res.ok) throw new GmailApiError(res.status, body.error?.message ?? `HTTP ${res.status}`);
    return body;
  }

  async listLabels(): Promise<Label[]> {
    const { labels } = await this.call<{ labels: { id: string; name: string; type: string; color?: { backgroundColor?: string } }[] }>('labels');
    return labels.map((l) => ({ id: l.id, name: l.name, system: l.type === 'system', color: l.color?.backgroundColor ?? null }));
  }

  /** `query` is Gmail search (newer_than:30d); `labelIds` narrows to INBOX. */
  async listThreadIds(opts: { pageToken?: string; pageSize?: number; query?: string; labelIds?: string[] } = {}): Promise<ThreadIdPage> {
    const r = await this.call<{ threads?: { id: string }[]; nextPageToken?: string }>('threads', {
      pageToken: opts.pageToken, maxResults: opts.pageSize ? String(opts.pageSize) : undefined, q: opts.query, labelIds: opts.labelIds,
    });
    return { ids: (r.threads ?? []).map((t) => t.id), ...(r.nextPageToken ? { nextPageToken: r.nextPageToken } : {}) };
  }

  async getThread(id: string): Promise<Thread> {
    const { messages } = await this.call<{ messages: GmailMessage[] }>(`threads/${encodeURIComponent(id)}`, { format: 'full' });
    const mapped = messages.map(mapMessage);
    return {
      id,
      accountId: this.opts.accountId,
      subject: mapped[0]!.subject.replace(/^(re|fwd?):\s*/i, ''),
      kind: kindOf(messages),
      labelIds: [...new Set(messages.flatMap((m) => m.labelIds))],
      messages: mapped,
    };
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
  /** `raw` is base64url RFC 2822. Returns the draft id and the thread it sits in. */
  async saveDraft(raw: string, threadId: string | null, id?: string) {
    const message = { raw, ...(threadId ? { threadId } : {}) };
    const d = id ? await this.call<{ id: string; message: { threadId: string } }>(`drafts/${encodeURIComponent(id)}`, {}, 'PUT', { id, message })
      : await this.call<{ id: string; message: { threadId: string } }>('drafts', {}, 'POST', { message });
    return { id: d.id, threadId: d.message.threadId };
  }
  async deleteDraft(id: string) { await this.call(`drafts/${encodeURIComponent(id)}`, {}, 'DELETE'); }
  async send(raw: string, threadId: string | null) {
    return this.call<{ id: string; threadId: string }>('messages/send', {}, 'POST', { raw, ...(threadId ? { threadId } : {}) });
  }
}
