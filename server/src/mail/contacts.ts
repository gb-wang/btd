// Card 26: recipient suggestions from the addresses in the owner's own mail (from, to, cc, sent mail included). No address book, no Google contacts.
import type { Address } from '../../../shared/lib/mail';

export type Contact = { name: string | null; email: string; count: number; lastAt: string };
type Mail = { from: Address; to: Address[]; cc: Address[]; date: string; labelIds: string[] };
/** Lower case without accents, so "LÉ" finds Leah. */
const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
/** Machine senders nobody writes to. */
const MACHINE = /^(no-?reply|do-?not-?reply|mailer-daemon|postmaster)@/i;

/** At most `limit`: people the owner sent mail to first (count is how many messages), then the most recent; matched by prefix of the name, a word of it, or the address. */
export function suggest(mail: Mail[], self: string[], q: string, limit = 8): Contact[] {
  const own = new Set(self.map((s) => s.toLowerCase())), seen = new Map<string, Contact & { namedAt: string }>();
  for (const m of mail) {
    const sent = m.labelIds.includes('SENT') || own.has(m.from.email.toLowerCase());
    for (const a of [m.from, ...m.to, ...m.cc]) {
      const key = a.email.toLowerCase();
      if (own.has(key) || MACHINE.test(key)) continue;
      const c = seen.get(key) ?? { name: null, email: a.email, count: 0, lastAt: '', namedAt: '' };
      if (sent && a !== m.from) c.count++;
      if (m.date > c.lastAt) c.lastAt = m.date;
      if (a.name && m.date >= c.namedAt) { c.name = a.name; c.namedAt = m.date; }
      seen.set(key, c);
    }
  }
  const needle = fold(q.trim());
  const hit = (c: Contact) => !needle || fold(c.email).startsWith(needle) || (!!c.name && [fold(c.name), ...fold(c.name).split(/[\s.,'-]+/)].some((w) => w.startsWith(needle)));
  return [...seen.values()].filter(hit).sort((a, b) => b.count - a.count || b.lastAt.localeCompare(a.lastAt)).slice(0, limit)
    .map(({ name, email, count, lastAt }) => ({ name, email, count, lastAt }));
}
