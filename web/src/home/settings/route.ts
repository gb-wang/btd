/**
 * Card 44: where the new shell's Settings opens. `/#settings/<category>/<section>`; a bare `#settings` with an old
 * `?settings=&section=` query (links from /raw, mail's Connect Gmail) maps through the old page's own rules.
 */
import { CATEGORIES, settingsTarget } from '../../ui/settings/SettingsPage';

export const MAIL_TABS = [{ value: 'gmail', label: 'Gmail' }, { value: 'signature', label: 'Signature' }, { value: 'inbox', label: 'Inbox' }, { value: 'blocked', label: 'Blocked senders' }];
/** The old categories plus Mail, in the order the list shows them. */
export const SETTINGS = [
  ...CATEGORIES.slice(0, 1).map((c) => ({ id: c.id as string, label: c.label, tabs: c.tabs })),
  { id: 'mail', label: 'Mail', tabs: MAIL_TABS },
  ...CATEGORIES.slice(1).map((c) => ({ id: c.id as string, label: c.label, tabs: c.tabs })),
];

export function settingsAddress(hash: string, search = ''): [string, string] {
  const [, cat, sec] = hash.replace(/^#\/?/, '').split('/');
  const query = new URLSearchParams(search);
  const [c, s] = cat ? [cat, sec ?? null] : settingsTarget(query.get('settings'), query.get('section'), ['connections', '']);
  const category = SETTINGS.find((x) => x.id === c) ?? SETTINGS[0]!;
  const tab = category.tabs.find((t) => t.value === s)?.value ?? category.tabs[0]?.value ?? '';
  return [category.id, tab];
}

export const settingsHash = (category: string, tab: string) => `#settings/${category}${tab ? `/${tab}` : ''}`;
