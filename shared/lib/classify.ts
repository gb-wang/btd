// Ported from pigeon (github.com/hax429/pigeon at 52ae6a6), from pigeon, same owner.
// Pure classification of a thread into people, newsletter or notification.
// Provider specifics (which label ids are categories, whether a list header was seen)
// come in as options so this stays provider neutral.
import type { MailKind, Thread } from "./mail";

export interface ClassifyOptions {
  /** Provider label id to the kind that label stands for. */
  categoryLabels?: Record<string, MailKind>;
  /** The provider saw a mailing list header (List-Unsubscribe) on the thread. */
  listUnsubscribe?: boolean;
  /** The account's own addresses; their messages do not count as the sender. */
  selfEmails?: string[];
}

const NO_REPLY = /^(no[-_.]?reply|do[-_.]?not[-_.]?reply|donotreply|notifications?|mailer-daemon|bounces?)([+-].*)?@/i;
export const isNoReply = (email: string) => NO_REPLY.test(email);

const lower = (s: string) => s.toLowerCase();

/** Messages written by someone other than the account owner. */
function inbound(thread: Thread, selfEmails: string[] = []) {
  const self = new Set(selfEmails.map(lower));
  const msgs = thread.messages.filter((m) => !self.has(lower(m.from.email)));
  return msgs.length ? msgs : thread.messages;
}

export function classify(thread: Thread, opts: ClassifyOptions = {}): MailKind {
  const sender = inbound(thread, opts.selfEmails).at(-1)!.from.email;
  const noReply = isNoReply(sender);
  // A list header is strong evidence (mailing lists use real looking addresses), so it counts twice.
  const votes: Record<MailKind, number> = { people: noReply ? 0 : 1, newsletter: opts.listUnsubscribe ? 2 : 0, notification: noReply ? 1 : 0 };
  for (const id of thread.labelIds) {
    const kind = opts.categoryLabels?.[id];
    if (kind) votes[kind] += 1;
  }
  const top = Math.max(votes.people, votes.newsletter, votes.notification);
  if (votes.people === top && !noReply) return "people";
  if (votes.newsletter === top) return "newsletter";
  if (votes.notification === top) return "notification";
  return "people";
}

export function isPinned(thread: Thread, prioritySenders: string[], selfEmails: string[] = []): boolean {
  const pinned = new Set(prioritySenders.map(lower));
  return inbound(thread, selfEmails).some((m) => pinned.has(lower(m.from.email)));
}
