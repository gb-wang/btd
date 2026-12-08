/**
 * Card 47: local copy of card 49's web/src/home/prefs.ts (GOAL-mail2 contract) until btd-mail2 merges it:
 * localStorage btd.prefs.v1 = { afterArchive: 'next' | 'list', replyDefault: 'reply' | 'all', singleKeys: boolean }.
 */
export type ShellPrefs = { afterArchive: 'next' | 'list'; replyDefault: 'reply' | 'all'; singleKeys: boolean };
const KEY = 'btd.prefs.v1';
export function shellPrefs(): ShellPrefs {
  let p: Partial<ShellPrefs> = {};
  try { p = JSON.parse(localStorage.getItem(KEY) ?? '{}') ?? {}; } catch { /* defaults */ }
  return { afterArchive: p.afterArchive === 'list' ? 'list' : 'next', replyDefault: p.replyDefault === 'all' ? 'all' : 'reply', singleKeys: p.singleKeys !== false };
}
