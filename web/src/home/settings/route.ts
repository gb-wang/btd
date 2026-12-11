/**
 * Card 44: where the new shell's Settings opens. `/#settings/<category>/<section>`; a bare `#settings` with an old
 * `?settings=&section=` query (saved links, mail's Connect Gmail) maps through the old page's own rules.
 */
import { CATEGORIES, settingsTarget } from './SettingsPage';

/** Card 49: A5's sections, plus Blocked senders. */
export const MAIL_TABS = [{ value: 'mail', label: 'Mail' }, { value: 'folders', label: 'Folders' }, { value: 'reading', label: 'Reading' }, { value: 'writing', label: 'Writing' },
  { value: 'keyboard', label: 'Keyboard' }, { value: 'account', label: 'Account' }, { value: 'blocked', label: 'Blocked senders' }];
/** Card 44's Mail sections, so their links still land. */
const MAIL_OLD: Record<string, string> = { gmail: 'account', signature: 'writing', inbox: 'mail' };
/** The old categories plus Mail, in the order the list shows them. */
export const SETTINGS = [
  ...CATEGORIES.slice(0, 1).map((c) => ({ id: c.id as string, label: c.label, tabs: c.tabs })),
  { id: 'mail', label: 'Mail', tabs: MAIL_TABS },
  { id: 'views', label: 'Views', tabs: ['calendar','tasks','screen','timer'].map(value => ({ value, label: value === 'screen' ? 'Screen time' : value[0]!.toUpperCase() + value.slice(1) })) },
  ...CATEGORIES.slice(1).map((c) => ({ id: c.id as string, label: c.label, tabs: c.tabs })),
];

/** Card 51: only `#settings` and `#settings/...` are Settings addresses; `#mail` and the rest belong to other slots. */
export const isSettingsHash = (hash: string) => /^#\/?settings(\/|$)/.test(hash);

/** A bare `#settings` with no old query opens Mail (A5's entry). */
export function settingsAddress(hash: string, search = ''): [string, string] {
  const [, cat, sec] = hash.replace(/^#\/?/, '').split('/');
  const query = new URLSearchParams(search);
  const [c, s] = cat ? [cat, sec ?? null] : settingsTarget(query.get('settings'), query.get('section'), ['mail', '']);
  const category = SETTINGS.find((x) => x.id === c) ?? SETTINGS[0]!;
  const want = category.id === 'mail' && s ? MAIL_OLD[s] ?? s : s;
  const tab = category.tabs.find((t) => t.value === want)?.value ?? category.tabs[0]?.value ?? '';
  return [category.id, tab];
}

export const settingsHash = (category: string, tab: string) => `#settings/${category}${tab ? `/${tab}` : ''}`;
