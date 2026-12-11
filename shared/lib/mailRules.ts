import { z } from 'zod';
import { isNoReply } from './classify';
import type { Thread } from './mail';

const entries = z.array(z.string().trim().min(1).max(320)).max(1000);
export const folderRule = z.object({
  name: z.string().trim().min(1).max(80), slug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).optional(),
  addresses: entries.default([]), senders: entries.default([]), words: entries.default([]),
});
export const rulesSchema = z.object({ folders: z.array(folderRule).max(100), mute: entries, codeWords: entries });
export type MailRules = z.infer<typeof rulesSchema>;
export const folderSlug = (name: string) => name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
export function defaultRules(): MailRules {
  return {
    folders: ['People','Codes','Travel','Purchases','Dev','Personal','Utils','Other'].map(name =>
      ({ name, slug: folderSlug(name), addresses: [], senders: [], words: [] })),
    mute: [], codeWords: ['code','verification','verify','security alert','new sign-in','passkey','authenticator','confirm your email','API key','OAuth'],
  };
}

const address = (s: string) => s.trim().toLowerCase();
const recipient = (s: string) => address(s).replace(/\+[^@]*@/, '@');
function senderMatches(email: string, entry: string) {
  const rule = address(entry);
  if (rule.includes('@')) return email === rule;
  const domain = email.split('@')[1];
  return domain === rule || domain?.endsWith('.' + rule);
}
function hasWord(subject: string, words: string[]) {
  return words.some(word => {
    const start = subject.indexOf(word.toLowerCase());
    return start >= 0 && new RegExp('(?:^|[^a-z0-9])' + word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?:$|[^a-z0-9])', 'i').test(subject);
  });
}
type Sortable = Thread & { pinned?: boolean; dueNow?: boolean; noReply?: boolean };
export function sortThread(t: Sortable, rules: MailRules, selfEmails: string[], now: Date) {
  const messages = [...t.messages].sort((a,b) => Date.parse(a.date) - Date.parse(b.date));
  const self = new Set(selfEmails.map(recipient));
  const mine = (m: Thread['messages'][number]) => m.labelIds.includes('SENT') || self.has(recipient(m.from.email));
  const inbound = messages.filter(m => !mine(m));
  const source = inbound.at(-1);
  const sender = address(source?.from.email ?? '');
  const hidden = !!source && rules.mute.some(entry => senderMatches(sender, entry));
  const excluded = t.labelIds.some(l => l === 'SPAM' || l === 'TRASH');
  if (hidden || excluded) return { folder: null, hidden, important: false, why: hidden ? 'muted sender' : 'spam or trash' };
  const subject = (source?.subject ?? t.subject).toLowerCase();
  const received = new Set([...(source?.to ?? []), ...(source?.cc ?? []), ...(source?.deliveredTo ?? [])].map(a => recipient(a.email)));
  const newest = messages.at(-1)!;
  const ownerWrote = messages.some(mine);
  const newsletter = t.kind === 'newsletter' || !!source?.listUnsubscribe;
  const humanSender = source && !isNoReply(sender)
    && !/no[._-]?reply|do[._-]?not[._-]?reply/.test(sender.split('@')[0]!)
    && !/\S\s+via\s+\S/i.test(source.from.name ?? '');
  const person = humanSender && (ownerWrote || (t.kind === 'people' && !newsletter));
  const find = (predicate: (f: MailRules['folders'][number]) => boolean) => rules.folders.find(predicate);
  const slug = (f: MailRules['folders'][number]) => f.slug ?? folderSlug(f.name);
  const match = (person && find(f => slug(f) === 'people'))
    || (source && hasWord(subject, rules.codeWords) && find(f => slug(f) === 'codes'))
    || find(f => f.senders.some(e => address(e) === sender))
    || find(f => f.senders.some(e => senderMatches(sender,e)) || hasWord(subject,f.words))
    || find(f => f.addresses.some(e => received.has(recipient(e))));
  const folder = match ? slug(match) : 'other';
  const age = now.valueOf() - Date.parse(source?.date ?? newest.date);
  const unread = messages.some(m => m.unread);
  const why = (folder === 'people' && !mine(newest) && (unread || ownerWrote) && 'person awaiting reply')
    || (folder === 'codes' && age < 86400000 && 'recent code')
    || (folder === 'travel' && unread && age < 14 * 86400000 && 'recent travel')
    || (!newsletter && hasWord(subject,['action required','action advised','activate','expires','payment failed','past due']) && 'action requested')
    || (t.labelIds.includes('STARRED') && 'starred') || (t.pinned && 'pinned') || (t.dueNow && 'due') || (t.noReply && 'reminder');
  return { folder, hidden: false, important: !!why && t.labelIds.includes('INBOX'), why: why || folder };
}
