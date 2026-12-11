// Ported from pigeon (github.com/hax429/pigeon at 52ae6a6), from pigeon, same owner.
// Fake Gmail API on loopback, serving synthetic fixtures in Gmail's JSON shape.
// Each account is its own mailbox, chosen by the bearer token.
// Card 19: it also changes labels, trashes, keeps drafts and sends (recording the raw message), as gmail.modify allows.
import { deflateSync } from "node:zlib";
import { FILE_SEEDS, FIXTURE_ACCOUNTS, SEEDS, TRIAGE_SEEDS, seedToMessages, type FixtureAccountId, type GmailMessage, type GmailPart, type Seed } from "./fixtures";
import { parseMime, type MimeNode } from "./mime";

const SYSTEM_LABELS = ["INBOX", "UNREAD", "STARRED", "IMPORTANT", "SENT", "DRAFT", "SPAM", "TRASH",
  "CATEGORY_PERSONAL", "CATEGORY_SOCIAL", "CATEGORY_PROMOTIONS", "CATEGORY_UPDATES", "CATEGORY_FORUMS"];
/** User labels every mailbox has, with Gmail's colour shape. */
const USER_LABELS = [{ id: "Label_1", name: "Projects", type: "user", color: { backgroundColor: "#16a766", textColor: "#ffffff" } },
  { id: "Label_2", name: "Travel", type: "user", color: { backgroundColor: "#4a86e8", textColor: "#ffffff" } }];
const KNOWN = new Set([...SYSTEM_LABELS, ...USER_LABELS.map((l) => l.id)]);
/** History ids below this are "expired" and answer 404, as Gmail does for old ids. */
const OLDEST_HISTORY = 1000;

interface Mailbox {
  email: string;
  messages: GmailMessage[];
  historyId: number;
  history: { id: string; type: "messagesAdded" | "labelsAdded" | "labelsRemoved" | "messagesDeleted"; message: { id: string; threadId: string; labelIds: string[] }; labelIds?: string[] }[];
  drafts: { id: string; message: GmailMessage; raw: string }[];
  sent: { raw: string; threadId: string }[];
  sendAttempts: number;
}

/** A raw message (base64url) as Gmail stores it: headers decoded, MIME parts as Gmail's part tree; files get an attachmentId (card 26). */
function fromRaw(raw: string, id: string, threadId: string, labelIds: string[], historyId: number, at: number): GmailMessage {
  const text = Buffer.from(raw, "base64url").toString("latin1"), root = parseMime(text);
  const decode = (v: string) => v.replace(/\?=\s+=\?/g, "?==?").replace(/(?:=\?UTF-8\?B\?[^?]*\?=)+/gi, (w) => Buffer.concat([...w.matchAll(/=\?UTF-8\?B\?([^?]*)\?=/gi)].map((x) => Buffer.from(x[1]!, "base64"))).toString("utf8"));
  const part = (n: MimeNode, partId: string): GmailPart => {
    const headers = Object.entries(n.headers).map(([name, value]) => ({ name, value: decode(value) }));
    if (n.parts.length) return { partId, mimeType: n.type, filename: "", headers, body: { size: 0 }, parts: n.parts.map((c, i) => part(c, partId ? `${partId}.${i}` : String(i))) };
    return { partId, mimeType: n.type, filename: n.filename ?? "", headers, body: { size: n.body.length, data: n.body.toString("base64url"), ...(n.filename ? { attachmentId: `att-${id}-${partId}` } : {}) } };
  };
  const leaves = (n: MimeNode): MimeNode[] => n.parts.length ? n.parts.flatMap(leaves) : [n];
  const body = leaves(root).find((n) => n.type === "text/plain" && !n.filename)?.body.toString("utf8") ?? "";
  return { id, threadId, labelIds, snippet: body.slice(0, 100), historyId: String(historyId), internalDate: String(at), sizeEstimate: text.length, payload: part(root, "") };
}
/** As Gmail answers: a file part has its attachmentId and no data. */
const served = (m: GmailMessage): GmailMessage => {
  const strip = (p: GmailPart): GmailPart => ({ ...p, body: p.body.attachmentId ? { size: p.body.size, attachmentId: p.body.attachmentId } : p.body, ...(p.parts ? { parts: p.parts.map(strip) } : {}) });
  return { ...m, payload: strip(m.payload) };
};
const findAttachment = (p: GmailPart, id: string): GmailPart | undefined => p.body.attachmentId === id ? p : p.parts?.map((c) => findAttachment(c, id)).find(Boolean);

export interface FakeGmail {
  url: string;
  tokenFor(account: FixtureAccountId): string;
  addMessage(account: FixtureAccountId, seed: Seed): GmailMessage;
  /** Labels on any message of a thread, as Gmail holds them now. */
  threadLabels(account: FixtureAccountId, threadId: string): string[];
  messageLabels(account: FixtureAccountId, messageId: string): string[];
  /** A change made in Gmail itself (another app or the phone); it shows in history. */
  modifyThread(account: FixtureAccountId, threadId: string, add: string[], remove: string[]): void;
  deleteThread(account: FixtureAccountId, threadId: string): void;
  /** Messages Gmail accepted for sending, raw as decoded RFC 2822 text. */
  sent(account: FixtureAccountId): { raw: string; threadId: string }[];
  sendAttempts(account: FixtureAccountId): number;
  drafts(account: FixtureAccountId): { id: string; threadId: string; raw: string }[];
  /** The next `count` sends answer 500. */
  failSends(count: number): void;
  /** Card 39: the next `count` sends are delivered and then answer 500, as Gmail may after it took the message. */
  failSendsAfterDelivery(count: number): void;
  /** Card 22: after `skip` requests whose path starts with `prefix` pass, the next ones answer these Google errors in order. */
  fail(prefix: string, answers: FakeError[], skip?: number): void;
  /** Requests so far whose path starts with `prefix`. */
  hits(prefix: string): number;
  stop(): void;
}

export type FakeError = { status: number; reason: string; message?: string; retryAfter?: number };

/** A 1x1 PNG in a colour picked from the name; the mail's width and height attributes scale it. */
function pixel(name: string) {
  const [r, g, b] = [...Bun.hash.crc32(name).toString(16).padStart(8, "0").slice(0, 6).match(/../g)!].map((h) => parseInt(h, 16));
  const chunk = (type: string, data: Uint8Array) => {
    const out = Buffer.alloc(12 + data.length), body = Buffer.concat([Buffer.from(type), data]);
    out.writeUInt32BE(data.length, 0); body.copy(out, 4); out.writeUInt32BE(Bun.hash.crc32(body), 8 + data.length);
    return out;
  };
  const ihdr = Buffer.from([0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0]);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(new Uint8Array([0, r!, g!, b!]))), chunk("IEND", new Uint8Array())]);
}

const err = (code: number, status: string, message: string) =>
  Response.json({ error: { code, message, status, errors: [{ message, domain: "global", reason: status.toLowerCase() }] } }, { status: code });

/** files: also the card 26 mails with attachments (FILE_SEEDS); triage: card 28's (TRIAGE_SEEDS). */
export function startFakeGmail(opts: { files?: boolean; triage?: boolean } = {}): FakeGmail {
  const boxes = new Map<string, Mailbox>();
  const sorted = (box: Mailbox) => [...box.messages].sort((x, y) => Number(y.internalDate) - Number(x.internalDate));

  const metadataOnly = (m: GmailMessage): GmailMessage => {
    const strip = (p: GmailMessage["payload"]): GmailMessage["payload"] => ({
      ...p, body: { size: p.body.size }, ...(p.parts ? { parts: p.parts.map(strip) } : {}),
    });
    return { ...m, payload: strip(m.payload) };
  };

  let failing = 0, failAfter = 0, made = 0;
  const hits: string[] = [], failures: { prefix: string; answers: FakeError[]; skip: number }[] = [];
  const ref = (m: GmailMessage) => ({ id: m.id, threadId: m.threadId, labelIds: [...m.labelIds] });
  const record = (box: Mailbox, type: Mailbox["history"][number]["type"], m: GmailMessage, labelIds?: string[]) =>
    { box.history.push({ id: String(++box.historyId), type, message: ref(m), ...(labelIds ? { labelIds } : {}) }); m.historyId = String(box.historyId); };
  /** A thread's historyId is its newest change, as Gmail reports it. */
  const threadHistory = (box: Mailbox, id: string) => String(Math.max(0, ...box.messages.filter((m) => m.threadId === id).map((m) => Number(m.historyId))));
  /** Applies a label change to messages and records it in history, as Gmail does. */
  const modify = (box: Mailbox, msgs: GmailMessage[], add: string[], remove: string[]) => {
    for (const m of msgs) {
      const added = add.filter((l) => !m.labelIds.includes(l)), removed = remove.filter((l) => m.labelIds.includes(l));
      m.labelIds = [...m.labelIds.filter((l) => !removed.includes(l)), ...added];
      if (added.length) record(box, "labelsAdded", m, added);
      if (removed.length) record(box, "labelsRemoved", m, removed);
    }
  };
  const draftJson = (d: Mailbox["drafts"][number]) => ({ id: d.id, message: { id: d.message.id, threadId: d.message.threadId, labelIds: d.message.labelIds } });
  const newThread = () => `t-new-${++made}`;

  function change(box: Mailbox, method: string, path: string, body: any): Response | null {
    const labels = (b: any) => ({ add: (b?.addLabelIds ?? []) as string[], remove: (b?.removeLabelIds ?? []) as string[] });
    let match = path.match(/^(threads|messages)\/([^/]+)\/(modify|trash|untrash)$/);
    if (match && method === "POST") {
      const msgs = box.messages.filter((m) => (match![1] === "threads" ? m.threadId : m.id) === match![2]);
      if (!msgs.length) return err(404, "NOT_FOUND", "Requested entity was not found.");
      const { add, remove } = match[3] === "trash" ? { add: ["TRASH"], remove: [] } : match[3] === "untrash" ? { add: [], remove: ["TRASH"] } : labels(body);
      if ([...add, ...remove].some((l) => !KNOWN.has(l))) return err(400, "INVALID_ARGUMENT", "Invalid label");
      modify(box, msgs, add, remove);
      return Response.json(match[1] === "threads" ? { id: match[2], messages: msgs.map(ref) } : ref(msgs[0]!));
    }
    if (path === "messages/batchModify" && method === "POST") {
      const ids = new Set<string>(body?.ids ?? []), { add, remove } = labels(body);
      if (ids.size > 1000 || [...add, ...remove].some((l) => !KNOWN.has(l))) return err(400, "INVALID_ARGUMENT", "Invalid request");
      modify(box, box.messages.filter((m) => ids.has(m.id)), add, remove);
      return new Response(null, { status: 204 });
    }
    if (path === "messages/send" && method === "POST") {
      box.sendAttempts++;
      if (failing > 0) { failing--; return err(500, "INTERNAL", "Backend Error"); }
      const threadId = body?.threadId ?? newThread();
      const m = fromRaw(body.raw, `sent-${++made}`, threadId, ["SENT"], box.historyId, Date.now());
      box.messages.push(m);
      box.sent.push({ raw: Buffer.from(body.raw, "base64url").toString("utf8"), threadId });
      record(box, "messagesAdded", m);
      if (failAfter > 0) { failAfter--; return err(500, "INTERNAL", "Backend Error"); }
      return Response.json(ref(m));
    }
    if (path === "drafts" && method === "POST") {
      const m = fromRaw(body.message.raw, `draft-msg-${++made}`, body.message.threadId ?? newThread(), ["DRAFT"], box.historyId, Date.now());
      const d = { id: `r-${made}`, message: m, raw: body.message.raw as string };
      box.drafts.push(d); box.messages.push(m); record(box, "messagesAdded", m);
      return Response.json(draftJson(d));
    }
    match = path.match(/^drafts\/([^/]+)$/);
    if (match) {
      const d = box.drafts.find((x) => x.id === match![1]);
      if (!d) return err(404, "NOT_FOUND", "Requested entity was not found.");
      box.messages = box.messages.filter((m) => m.id !== d.message.id);
      record(box, "messagesDeleted", d.message);
      if (method === "DELETE") { box.drafts = box.drafts.filter((x) => x !== d); return new Response(null, { status: 204 }); }
      if (method !== "PUT") return null;
      d.raw = body.message.raw;
      d.message = fromRaw(body.message.raw, `draft-msg-${++made}`, body.message.threadId ?? d.message.threadId, ["DRAFT"], box.historyId, Date.now());
      box.messages.push(d.message); record(box, "messagesAdded", d.message);
      return Response.json(draftJson(d));
    }
    return null;
  }

  function route(box: Mailbox, path: string, q: URLSearchParams): Response {
    const page = <T>(items: T[]) => {
      const start = Number(q.get("pageToken") ?? 0);
      const max = Math.min(Number(q.get("maxResults") ?? 100), 500);
      const next = start + max < items.length ? String(start + max) : undefined;
      return { items: items.slice(start, start + max), next };
    };
    if (path === "profile") {
      return Response.json({ emailAddress: box.email, messagesTotal: box.messages.length, historyId: String(box.historyId) });
    }
    if (path === "labels") {
      return Response.json({ labels: [...SYSTEM_LABELS.map((id) => ({ id, name: id, type: "system" })), ...USER_LABELS] });
    }
    if (path === "messages") {
      const want = q.getAll("labelIds");
      // Card 39: Gmail search rfc822msgid:<id> finds a message by its Message-ID header.
      const msgid = q.get("q")?.match(/^rfc822msgid:(\S+)$/)?.[1];
      const items = sorted(box).filter((m) => want.every((l) => m.labelIds.includes(l))
        && (!msgid || m.payload.headers.some((h) => h.name.toLowerCase() === "message-id" && h.value === msgid)));
      const { items: slice, next } = page(items);
      return Response.json({ messages: slice.map(({ id, threadId }) => ({ id, threadId })), nextPageToken: next, resultSizeEstimate: items.length });
    }
    if (path === "threads") {
      // labelIds narrows to threads with a message carrying every label, as Gmail does.
      const want = q.getAll("labelIds");
      const ids = [...new Set(sorted(box).filter((m) => (q.get("includeSpamTrash") === "true" || !m.labelIds.some(l => l === "SPAM" || l === "TRASH")) && want.every((l) => m.labelIds.includes(l))).map((m) => m.threadId))];
      const { items, next } = page(ids);
      return Response.json({ threads: items.map((id) => ({ id, historyId: threadHistory(box, id) })), nextPageToken: next, resultSizeEstimate: ids.length });
    }
    const att = path.match(/^messages\/([^/]+)\/attachments\/([^/]+)$/);
    const part = att ? box.messages.find((x) => x.id === att[1]) : undefined, file = part && findAttachment(part.payload, att![2]!);
    if (att) return file ? Response.json({ size: file.body.size, data: file.body.data }) : err(404, "NOT_FOUND", "Requested entity was not found.");
    let match = path.match(/^messages\/([^/]+)$/);
    if (match) {
      const m = box.messages.find((x) => x.id === match![1]);
      if (!m) return err(404, "NOT_FOUND", "Requested entity was not found.");
      return Response.json(q.get("format") === "metadata" ? metadataOnly(m) : served(m));
    }
    match = path.match(/^threads\/([^/]+)$/);
    if (match) {
      const msgs = box.messages.filter((x) => x.threadId === match![1]);
      if (!msgs.length) return err(404, "NOT_FOUND", "Requested entity was not found.");
      msgs.sort((x, y) => Number(x.internalDate) - Number(y.internalDate));
      return Response.json({ id: match[1], historyId: threadHistory(box, match[1]!), messages: q.get("format") === "metadata" ? msgs.map(metadataOnly) : msgs.map(served) });
    }
    if (path === "history") {
      const start = Number(q.get("startHistoryId"));
      if (!Number.isFinite(start) || start < OLDEST_HISTORY) return err(404, "NOT_FOUND", "Requested entity was not found.");
      const types = q.getAll("historyTypes").map((t) => ({ messageAdded: "messagesAdded", labelAdded: "labelsAdded", labelRemoved: "labelsRemoved", messageDeleted: "messagesDeleted" })[t]);
      const records = box.history.filter((h) => Number(h.id) > start && (!types.length || types.includes(h.type)))
        .map((h) => ({ id: h.id, messages: [h.message], [h.type]: [{ message: h.message, ...(h.labelIds ? { labelIds: h.labelIds } : {}) }] }));
      const { items, next } = page(records);
      return Response.json({ history: items.length ? items : undefined, historyId: String(box.historyId), nextPageToken: next });
    }
    return err(404, "NOT_FOUND", "Unknown method.");
  }

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const url = new URL(req.url);
      // Card 24: the HTML fixtures' remote images, served on this loopback host without a token, as a sender's server would.
      const image = url.pathname.match(/^\/images\/(\w+)\.(png|gif)$/);
      if (image && req.method === "GET") { hits.push(url.pathname.slice(1)); return new Response(pixel(image[1]!), { headers: { "content-type": `image/${image[2]}` } }); }
      // Card 26: big messages come through Gmail's multipart upload (JSON metadata, then message/rfc822).
      const upload = url.pathname.startsWith("/upload/gmail/v1/users/me/"), prefix = upload ? "/upload/gmail/v1/users/me/" : "/gmail/v1/users/me/";
      if (!url.pathname.startsWith(prefix)) return err(404, "NOT_FOUND", "Unknown method.");
      const token = req.headers.get("authorization")?.match(/^Bearer (.+)$/)?.[1];
      const box = token ? boxes.get(token) : undefined;
      if (!box) return err(401, "UNAUTHENTICATED", "Request is missing valid authentication credential.");
      const path = url.pathname.slice(prefix.length);
      hits.push(upload ? `upload:${path}` : path);
      const f = failures.find((x) => path.startsWith(x.prefix) && (x.skip > 0 || x.answers.length > 0));
      if (f && f.skip > 0) f.skip--;
      else if (f?.answers.length) {
        const a = f.answers.shift()!, message = a.message ?? a.reason;
        return Response.json({ error: { code: a.status, message, status: a.status === 429 ? "RESOURCE_EXHAUSTED" : "PERMISSION_DENIED", errors: [{ message, domain: "global", reason: a.reason }] } },
          { status: a.status, headers: a.retryAfter ? { "retry-after": String(a.retryAfter) } : {} });
      }
      if (req.method === "GET" && path === "drafts") return Response.json({ drafts: box.drafts.map(draftJson) });
      if (req.method === "GET") return route(box, path, url.searchParams);
      let payload: any = req.method === "DELETE" || upload ? null : await req.json().catch(() => null);
      if (upload) {
        const [meta, message] = parseMime(`Content-Type: ${req.headers.get("content-type")}\r\n\r\n${Buffer.from(await req.arrayBuffer()).toString("latin1")}`).parts;
        const m = JSON.parse(meta!.body.toString()), raw = message!.body.toString("base64url");
        payload = path === "messages/send" ? { ...m, raw } : { ...m, message: { ...m.message, raw } };
      }
      return change(box, req.method, path, payload) ?? err(404, "NOT_FOUND", "Unknown method.");
    },
  });

  const base = `http://127.0.0.1:${server.port}`;
  for (const a of FIXTURE_ACCOUNTS) {
    const box: Mailbox = { email: a.email, messages: [], historyId: OLDEST_HISTORY, history: [], drafts: [], sent: [], sendAttempts: 0 };
    for (const seed of [...SEEDS, ...(opts.files ? FILE_SEEDS : []), ...(opts.triage ? TRIAGE_SEEDS : [])].filter((s) => s.account === a.id)) box.messages.push(...seedToMessages(seed, ++box.historyId, base));
    boxes.set(`fake-token-${a.id}`, box);
  }

  return {
    url: base,
    tokenFor: (account) => `fake-token-${account}`,
    addMessage(account, seed) {
      const box = boxes.get(`fake-token-${account}`)!;
      const [m] = seedToMessages({ ...seed, count: 1 }, ++box.historyId);
      box.messages.push(m!);
      box.history.push({ id: String(box.historyId), type: "messagesAdded", message: ref(m!) });
      return m!;
    },
    threadLabels: (account, threadId) => [...new Set(boxes.get(`fake-token-${account}`)!.messages.filter((m) => m.threadId === threadId).flatMap((m) => m.labelIds))],
    messageLabels: (account, id) => [...boxes.get(`fake-token-${account}`)!.messages.find((m) => m.id === id)!.labelIds],
    modifyThread(account, threadId, add, remove) {
      const box = boxes.get(`fake-token-${account}`)!;
      modify(box, box.messages.filter((m) => m.threadId === threadId), add, remove);
    },
    deleteThread(account, threadId) {
      const box = boxes.get(`fake-token-${account}`)!;
      for (const m of box.messages.filter((x) => x.threadId === threadId)) record(box, "messagesDeleted", m);
      box.messages = box.messages.filter((m) => m.threadId !== threadId);
    },
    sent: (account) => [...boxes.get(`fake-token-${account}`)!.sent],
    sendAttempts: (account) => boxes.get(`fake-token-${account}`)!.sendAttempts,
    drafts: (account) => boxes.get(`fake-token-${account}`)!.drafts.map((d) => ({ id: d.id, threadId: d.message.threadId, raw: Buffer.from(d.raw, "base64url").toString("utf8") })),
    failSends: (count) => { failing = count; },
    failSendsAfterDelivery: (count) => { failAfter = count; },
    fail: (prefix, answers, skip = 0) => { failures.push({ prefix, answers: [...answers], skip }); },
    hits: (prefix) => hits.filter((p) => p.startsWith(prefix)).length,
    stop: () => server.stop(true),
  };
}
