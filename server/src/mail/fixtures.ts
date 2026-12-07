// Ported from pigeon (github.com/hax429/pigeon at 52ae6a6), from pigeon, same owner.
// Synthetic mail in Gmail's JSON shape, converted from the Page prototype
// (Shared/artifacts/pigeon-page/lib/data.js). Every name and address is invented.

export interface GmailHeader { name: string; value: string }
export interface GmailPart {
  partId: string;
  mimeType: string;
  filename: string;
  headers: GmailHeader[];
  body: { size: number; data?: string };
  parts?: GmailPart[];
}
export interface GmailMessage {
  id: string;
  threadId: string;
  labelIds: string[];
  snippet: string;
  historyId: string;
  internalDate: string;
  sizeEstimate: number;
  payload: GmailPart;
}

export const FIXTURE_ACCOUNTS = [
  { id: "home", name: "Personal", email: "me@home.example" },
  { id: "work", name: "Work", email: "me@work.example" },
] as const;
export type FixtureAccountId = (typeof FIXTURE_ACCOUNTS)[number]["id"];

type Kind = "people" | "news" | "notif";
export interface Seed {
  id: string;
  kind: Kind;
  account: FixtureAccountId;
  from: string;
  email: string;
  subject: string;
  body: string[];
  unread?: boolean;
  pinned?: boolean;
  count?: number;
  oneClick?: boolean;
  /** Joins the thread of another seed. */
  thread?: string;
  minutesAgo: number;
}

export const SEEDS: Seed[] = [
  { id: "m1", kind: "people", account: "work", pinned: true, unread: true, count: 3, from: "Maya Okafor", email: "maya@okafor.example", minutesAgo: 30,
    subject: "Grant summary draft, can you look by Friday?",
    body: ["Hi! The summary is down to two pages now. The budget table moved to the appendix, and section 3 reads much better.", "Could you check the methods paragraph and tell me if the timeline feels realistic? The portal closes Friday at 17:00.", "Thanks, Maya"] },
  { id: "m2", kind: "people", account: "home", pinned: true, unread: true, from: "Leah Cohen", email: "leah@cohen.example", minutesAgo: 55,
    subject: "Photos from the weekend",
    body: ["Uploaded 40 photos to the shared album. The one of the lake at sunrise is my favorite.", "Dinner at ours next Sunday? Bring the good bread."] },
  { id: "m3", kind: "people", account: "home", unread: true, count: 2, from: "Theo Lindqvist", email: "theo@lindqvist.example", minutesAgo: 97,
    subject: "Saturday climbing? 10:00 at the north wall",
    body: ["Booked the north wall for Saturday 10:00. Two ropes, so we can bring one more person.", "In or out? I need to confirm by Thursday night."] },
  { id: "m4", kind: "people", account: "work", count: 4, from: "Priya Raman", email: "priya@raman.example", minutesAgo: 1500,
    subject: "Notes from today’s review and two open questions",
    body: ["Notes are below. Two things are still open:", "1. Do we keep the weekly export or move to on demand?", "2. Who owns the onboarding copy after the handoff?", "No rush, but an answer before Tuesday would help."] },
  { id: "m5", kind: "people", account: "home", from: "Ana Ruiz", email: "ana.ruiz@building.example", minutesAgo: 1600,
    subject: "Water shut off on Tuesday, 9:00 to 12:00",
    body: ["Hello everyone, the plumbers replace the main valve on Tuesday. Water will be off from 9:00 to 12:00.", "Please keep the basement door unlocked that morning. Thank you, Ana"] },
  { id: "m6", kind: "people", account: "work", from: "Sam Ortiz", email: "sam@ortiz.example", minutesAgo: 4000,
    subject: "Intro: you and Kai should talk",
    body: ["Kai runs the data team at a small studio and is fighting the same sync problems you described.", "I think 30 minutes would save you both a week."] },
  { id: "g1", kind: "people", account: "work", unread: true, from: "Hana Mori", email: "hana@uni.example", minutesAgo: 20,
    subject: "Question about your talk on local first apps",
    body: ["I saw your talk and have a question about conflict resolution for offline edits. Do you have ten minutes next week?"] },
  { id: "g2", kind: "people", account: "work", unread: true, from: "Ravi at Cloudnest", email: "ravi@cloudnest.example", minutesAgo: 52,
    subject: "Quick question about your stack",
    body: ["Teams like yours cut hosting costs by 40 percent. Worth a 15 minute call?"] },
  { id: "n1", kind: "news", account: "home", unread: true, oneClick: true, from: "The Slow Web", email: "issues@slowweb.example", minutesAgo: 130,
    subject: "Issue 88: Quiet interfaces", body: ["This week: why calm software wins on the tenth use, not the first."] },
  { id: "n2", kind: "news", account: "home", unread: true, from: "Field Notes Weekly", email: "hello@fieldnotes.example", minutesAgo: 218,
    subject: "Five maps of rivers you have never seen", body: ["Rivers drawn by hand, by satellite and by sound."] },
  { id: "n3", kind: "news", account: "home", from: "Bread and Method", email: "bake@breadmethod.example", minutesAgo: 1700,
    subject: "Rye season starts now", body: ["A 70 percent rye that forgives a cold kitchen."] },
  { id: "u1", kind: "notif", account: "home", unread: true, from: "Ledger Bank", email: "no-reply@ledger.example", minutesAgo: 159,
    subject: "Your November statement is ready", body: ["Your statement for November is ready in online banking."] },
  { id: "u2", kind: "notif", account: "home", unread: true, from: "Parcelpost", email: "no-reply@parcelpost.example", minutesAgo: 176,
    subject: "Your package is out for delivery", body: ["Arriving today between 13:00 and 15:00."] },
  { id: "u3", kind: "notif", account: "work", unread: true, from: "Repo Bot", email: "no-reply@repo.example", minutesAgo: 210,
    subject: "3 checks passed on pull request #18", body: ["All checks passed. Ready to merge."] },
  { id: "u4", kind: "notif", account: "home", from: "TrainCo", email: "no-reply@trainco.example", minutesAgo: 1800,
    subject: "Your ticket: Berlin to Prague, Dec 12, 08:46", body: ["Coach 7, seat 64. Show the QR code on your phone."] },
  { id: "u5", kind: "notif", account: "work", from: "Repo Bot", email: "no-reply@repo.example", minutesAgo: 4100,
    subject: "Pull request #17 was merged", body: ["Merged into main."] },
];

/** Held back from the mailbox; the incremental sync test adds it. */
export const HELD_BACK: Seed = {
  id: "m7", thread: "m3", kind: "people", account: "home", unread: true, from: "Theo Lindqvist", email: "theo@lindqvist.example", minutesAgo: 1,
  subject: "Ropes are booked", body: ["Got a third rope, so bring anyone you like."],
};

const NOW = Date.parse("2026-12-05T10:00:00.000Z");
const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64url");
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function textPart(partId: string, mimeType: string, text: string): GmailPart {
  return { partId, mimeType, filename: "", headers: [{ name: "Content-Type", value: `${mimeType}; charset="UTF-8"` }], body: { size: Buffer.byteLength(text), data: b64(text) } };
}

/** Builds the Gmail messages for one seed: `count` messages, the last one from the sender. */
export function seedToMessages(seed: Seed, historyId: number): GmailMessage[] {
  const me = FIXTURE_ACCOUNTS.find((a) => a.id === seed.account)!;
  const sender = `${seed.from} <${seed.email}>`;
  const count = seed.count ?? 1;
  const out: GmailMessage[] = [];
  for (let i = 0; i < count; i++) {
    const last = i === count - 1;
    const fromSender = (count - 1 - i) % 2 === 0;
    const paragraphs = last ? seed.body : [`Earlier note ${i + 1} in this thread.`];
    const text = paragraphs.join("\n\n");
    const html = paragraphs.map((p) => `<p>${esc(p)}</p>`).join("");
    const at = NOW - (seed.minutesAgo + (count - 1 - i) * 90) * 60_000;
    const headers: GmailHeader[] = [
      { name: "From", value: fromSender ? sender : `${me.name} <${me.email}>` },
      { name: "To", value: fromSender ? `${me.name} <${me.email}>` : sender },
      { name: "Subject", value: i === 0 ? seed.subject : `Re: ${seed.subject}` },
      { name: "Date", value: new Date(at).toUTCString() },
      { name: "Message-ID", value: `<${seed.id}.${i}@fixtures.example>` },
    ];
    if (seed.kind === "news") {
      headers.push({ name: "List-Id", value: `<${seed.email.split("@")[1]}>` });
      headers.push({ name: "List-Unsubscribe", value: `<mailto:leave@${seed.email.split("@")[1]}>, <https://${seed.email.split("@")[1]}/leave>` });
      if (seed.oneClick) headers.push({ name: "List-Unsubscribe-Post", value: "List-Unsubscribe=One-Click" });
    }
    const category = { people: "CATEGORY_PERSONAL", news: "CATEGORY_PROMOTIONS", notif: "CATEGORY_UPDATES" }[seed.kind];
    const labelIds = fromSender ? ["INBOX", category] : ["SENT"];
    if (fromSender && last && seed.unread) labelIds.push("UNREAD");
    if (fromSender && seed.pinned) labelIds.push("STARRED");
    out.push({
      id: count === 1 ? seed.id : `${seed.id}-${i + 1}`,
      threadId: `t-${seed.thread ?? seed.id}`,
      labelIds,
      snippet: text.slice(0, 100),
      historyId: String(historyId),
      internalDate: String(at),
      sizeEstimate: text.length + html.length,
      payload: {
        partId: "",
        mimeType: "multipart/alternative",
        filename: "",
        headers,
        body: { size: 0 },
        parts: [textPart("0", "text/plain", text), textPart("1", "text/html", html)],
      },
    });
  }
  return out;
}
