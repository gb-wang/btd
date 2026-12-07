// Ported from pigeon (github.com/hax429/pigeon at 52ae6a6), from pigeon, same owner.
// Provider neutral mail model. No Gmail, IMAP or Outlook names here:
// each provider maps its own shapes onto these.
import { z } from "zod";

const isoDate = z.string().refine((s) => !Number.isNaN(Date.parse(s)) && /^\d{4}-\d{2}-\d{2}T/.test(s), {
  message: "expected an ISO 8601 date time",
});

export const AddressSchema = z.object({
  name: z.string().optional(),
  email: z.email(),
});
export type Address = z.infer<typeof AddressSchema>;

export const MailKindSchema = z.enum(["people", "newsletter", "notification"]);
export type MailKind = z.infer<typeof MailKindSchema>;

export const AccountSchema = z.object({
  id: z.string().min(1),
  provider: z.string().min(1),
  address: AddressSchema,
  displayName: z.string().optional(),
});
export type Account = z.infer<typeof AccountSchema>;

export const LabelSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  system: z.boolean(),
  /** Gmail's background colour, or null. */
  color: z.string().nullable().optional(),
});
export type Label = z.infer<typeof LabelSchema>;

/** Card 26: a file on a received message. id is btd's own (p plus Gmail's part id), for GET /api/v1/mail/messages/:id/attachments/:attId.
 * inline: shown inside the mail (cid is its Content-ID, which the HTML's cid: images point at). No bytes are kept. */
export const AttachmentSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  type: z.string(),
  size: z.number().int().nonnegative(),
  inline: z.boolean(),
  cid: z.string().nullable(),
  /** On thread and draft answers: the route signed for this file (?s=), which img tags and links load without a token; add &inline=1 to show it. */
  url: z.string().optional(),
});
export type Attachment = z.infer<typeof AttachmentSchema>;

export const MessageSchema = z.object({
  id: z.string().min(1),
  threadId: z.string().min(1),
  from: AddressSchema,
  to: z.array(AddressSchema),
  cc: z.array(AddressSchema),
  subject: z.string(),
  snippet: z.string(),
  bodyText: z.string(),
  // bodyText is always plain text. Card 24: hasHtml says the mail has an HTML part, which btd keeps sanitized and serves
  // only from GET /api/v1/mail/messages/:id/html (never over MCP).
  hasHtml: z.boolean(),
  attachments: z.array(AttachmentSchema),
  date: isoDate,
  labelIds: z.array(z.string()),
  unread: z.boolean(),
});
export type Message = z.infer<typeof MessageSchema>;

export const ThreadSchema = z.object({
  id: z.string().min(1),
  accountId: z.string().min(1),
  subject: z.string(),
  kind: MailKindSchema,
  labelIds: z.array(z.string()),
  messages: z.array(MessageSchema).min(1),
});
export type Thread = z.infer<typeof ThreadSchema>;

/** Opaque provider token marking a point in the mailbox history. */
export const SyncCursorSchema = z.object({ value: z.string().min(1) });
export type SyncCursor = z.infer<typeof SyncCursorSchema>;

export interface ThreadIdPage {
  ids: string[];
  nextPageToken?: string;
}

export interface Changes {
  threadIds: string[];
  cursor: SyncCursor;
}

export interface MailProvider {
  listLabels(): Promise<Label[]>;
  listThreadIds(opts?: { pageToken?: string; pageSize?: number }): Promise<ThreadIdPage>;
  getThread(id: string): Promise<Thread>;
  /** Cursor for the mailbox as it is now; a full sync stores it. */
  latestCursor(): Promise<SyncCursor>;
  /** Threads changed after `cursor`, and the cursor to use next time. */
  changesSince(cursor: SyncCursor): Promise<Changes>;
}

// Response shapes of btd's mail routes (/api/v1/mail), as pigeon's api.ts had them. Server and web share them.
export const InboxRowSchema = z.object({
  id: z.string().min(1),
  accountId: z.string().min(1),
  from: AddressSchema,
  subject: z.string(),
  snippet: z.string(),
  /** ISO time of the newest message. */
  time: z.string(),
  count: z.number().int().positive(),
  labels: z.array(z.string()),
  unread: z.boolean(),
  pinned: z.boolean(),
  kind: MailKindSchema,
  /** Card 19: Gmail's STARRED, the snooze time (or null) and every Gmail label id on the thread. */
  starred: z.boolean(),
  snoozedUntil: z.string().nullable(),
  labelIds: z.array(z.string()),
});
export type InboxRow = z.infer<typeof InboxRowSchema>;

export const InboxResponseSchema = z.object({
  pinned: z.array(InboxRowSchema),
  people: z.array(InboxRowSchema),
  newsletters: z.array(InboxRowSchema),
  notifications: z.array(InboxRowSchema),
});
export type InboxResponse = z.infer<typeof InboxResponseSchema>;

export const ThreadResponseSchema = z.object({
  id: z.string().min(1),
  accountId: z.string().min(1),
  subject: z.string(),
  kind: MailKindSchema,
  labels: z.array(z.string()),
  messages: z.array(MessageSchema).min(1),
  starred: z.boolean(),
  snoozedUntil: z.string().nullable(),
  labelIds: z.array(z.string()),
});
export type ThreadResponse = z.infer<typeof ThreadResponseSchema>;

// Card 19: drafts and the outbox. Addresses are { name?, email }; requests may also send a bare address string.
export const DraftSchema = z.object({
  id: z.string().min(1),
  threadId: z.string().nullable(),
  replyTo: z.string().nullable(),
  to: z.array(AddressSchema),
  cc: z.array(AddressSchema),
  bcc: z.array(AddressSchema),
  subject: z.string(),
  body: z.string(),
  /** Card 26: the rich text (sanitized) or null, the Gmail message holding the draft, and its files (kept in Gmail). */
  html: z.string().nullable(),
  messageId: z.string().nullable(),
  attachments: z.array(AttachmentSchema),
  updatedAt: z.string(),
});
export type Draft = z.infer<typeof DraftSchema>;

export const OutboxItemSchema = z.object({
  id: z.string().min(1),
  /** scheduled waits for sendAt (10 s for undo send); failed holds the last error after 3 tries or a cut off send. */
  status: z.enum(["scheduled", "sending", "failed"]),
  sendAt: z.string(),
  threadId: z.string().nullable(),
  replyTo: z.string().nullable(),
  draftId: z.string().nullable(),
  to: z.array(AddressSchema),
  cc: z.array(AddressSchema),
  bcc: z.array(AddressSchema),
  subject: z.string(),
  body: z.string(),
  attempts: z.number().int(),
  error: z.string().nullable(),
});
export type OutboxItem = z.infer<typeof OutboxItemSchema>;
export const MAIL_FOLDERS = ["trash", "archive", "starred", "sent", "drafts", "scheduled", "snoozed"] as const;

/** Card 26: POST /api/v1/mail/uploads answers this; send and drafts take its id in attachments. */
export const UploadSchema = z.object({ id: z.string().min(1), name: z.string(), type: z.string(), size: z.number().int().nonnegative() });
export type Upload = z.infer<typeof UploadSchema>;
/** Card 26: GET /api/v1/mail/contacts?q= (at most 8). count: messages the owner sent them. */
export const ContactSchema = z.object({ name: z.string().nullable(), email: z.string(), count: z.number().int(), lastAt: z.string() });
export type Contact = z.infer<typeof ContactSchema>;
