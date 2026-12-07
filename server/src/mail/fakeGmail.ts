// Ported from pigeon (github.com/hax429/pigeon at 52ae6a6), from pigeon, same owner.
// Fake Gmail API on loopback, serving synthetic fixtures in Gmail's JSON shape.
// Each account is its own mailbox, chosen by the bearer token.
import { FIXTURE_ACCOUNTS, SEEDS, seedToMessages, type FixtureAccountId, type GmailMessage, type Seed } from "./fixtures";

const SYSTEM_LABELS = ["INBOX", "UNREAD", "STARRED", "IMPORTANT", "SENT", "DRAFT", "SPAM", "TRASH",
  "CATEGORY_PERSONAL", "CATEGORY_SOCIAL", "CATEGORY_PROMOTIONS", "CATEGORY_UPDATES", "CATEGORY_FORUMS"];
/** History ids below this are "expired" and answer 404, as Gmail does for old ids. */
const OLDEST_HISTORY = 1000;

interface Mailbox {
  email: string;
  messages: GmailMessage[];
  historyId: number;
  history: { id: string; messageId: string }[];
}

export interface FakeGmail {
  url: string;
  tokenFor(account: FixtureAccountId): string;
  addMessage(account: FixtureAccountId, seed: Seed): GmailMessage;
  stop(): void;
}

const err = (code: number, status: string, message: string) =>
  Response.json({ error: { code, message, status, errors: [{ message, domain: "global", reason: status.toLowerCase() }] } }, { status: code });

export function startFakeGmail(): FakeGmail {
  const boxes = new Map<string, Mailbox>();
  for (const a of FIXTURE_ACCOUNTS) {
    const box: Mailbox = { email: a.email, messages: [], historyId: OLDEST_HISTORY, history: [] };
    for (const seed of SEEDS.filter((s) => s.account === a.id)) box.messages.push(...seedToMessages(seed, ++box.historyId));
    boxes.set(`fake-token-${a.id}`, box);
  }
  const sorted = (box: Mailbox) => [...box.messages].sort((x, y) => Number(y.internalDate) - Number(x.internalDate));

  const metadataOnly = (m: GmailMessage): GmailMessage => {
    const strip = (p: GmailMessage["payload"]): GmailMessage["payload"] => ({
      ...p, body: { size: p.body.size }, ...(p.parts ? { parts: p.parts.map(strip) } : {}),
    });
    return { ...m, payload: strip(m.payload) };
  };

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
      return Response.json({ labels: SYSTEM_LABELS.map((id) => ({ id, name: id, type: "system" })) });
    }
    if (path === "messages") {
      const want = q.getAll("labelIds");
      const items = sorted(box).filter((m) => want.every((l) => m.labelIds.includes(l)));
      const { items: slice, next } = page(items);
      return Response.json({ messages: slice.map(({ id, threadId }) => ({ id, threadId })), nextPageToken: next, resultSizeEstimate: items.length });
    }
    if (path === "threads") {
      // labelIds narrows to threads with a message carrying every label, as Gmail does.
      const want = q.getAll("labelIds");
      const ids = [...new Set(sorted(box).filter((m) => want.every((l) => m.labelIds.includes(l))).map((m) => m.threadId))];
      const { items, next } = page(ids);
      return Response.json({ threads: items.map((id) => ({ id, historyId: String(box.historyId) })), nextPageToken: next, resultSizeEstimate: ids.length });
    }
    let match = path.match(/^messages\/([^/]+)$/);
    if (match) {
      const m = box.messages.find((x) => x.id === match![1]);
      if (!m) return err(404, "NOT_FOUND", "Requested entity was not found.");
      return Response.json(q.get("format") === "metadata" ? metadataOnly(m) : m);
    }
    match = path.match(/^threads\/([^/]+)$/);
    if (match) {
      const msgs = box.messages.filter((x) => x.threadId === match![1]);
      if (!msgs.length) return err(404, "NOT_FOUND", "Requested entity was not found.");
      msgs.sort((x, y) => Number(x.internalDate) - Number(y.internalDate));
      return Response.json({ id: match[1], historyId: String(box.historyId), messages: q.get("format") === "metadata" ? msgs.map(metadataOnly) : msgs });
    }
    if (path === "history") {
      const start = Number(q.get("startHistoryId"));
      if (!Number.isFinite(start) || start < OLDEST_HISTORY) return err(404, "NOT_FOUND", "Requested entity was not found.");
      const records = box.history.filter((h) => Number(h.id) > start).map((h) => {
        const m = box.messages.find((x) => x.id === h.messageId)!;
        const ref = { id: m.id, threadId: m.threadId, labelIds: m.labelIds };
        return { id: h.id, messages: [ref], messagesAdded: [{ message: ref }] };
      });
      const { items, next } = page(records);
      return Response.json({ history: items.length ? items : undefined, historyId: String(box.historyId), nextPageToken: next });
    }
    return err(404, "NOT_FOUND", "Unknown method.");
  }

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(req) {
      const url = new URL(req.url);
      const prefix = "/gmail/v1/users/me/";
      if (req.method !== "GET" || !url.pathname.startsWith(prefix)) return err(404, "NOT_FOUND", "Unknown method.");
      const token = req.headers.get("authorization")?.match(/^Bearer (.+)$/)?.[1];
      const box = token ? boxes.get(token) : undefined;
      if (!box) return err(401, "UNAUTHENTICATED", "Request is missing valid authentication credential.");
      return route(box, url.pathname.slice(prefix.length), url.searchParams);
    },
  });

  return {
    url: `http://127.0.0.1:${server.port}`,
    tokenFor: (account) => `fake-token-${account}`,
    addMessage(account, seed) {
      const box = boxes.get(`fake-token-${account}`)!;
      const [m] = seedToMessages({ ...seed, count: 1 }, ++box.historyId);
      box.messages.push(m!);
      box.history.push({ id: String(box.historyId), messageId: m!.id });
      return m!;
    },
    stop: () => server.stop(true),
  };
}
