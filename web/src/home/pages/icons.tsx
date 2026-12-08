/** Card 48: 16 px line icons for the A5 mail list (header, bulk bar, hover actions). Paths only, no emoji. */
const PATHS = {
  archive: 'M2.5 4.5h11v2h-11zM3.5 6.5v6.5h9V6.5M6.5 9h3',
  snooze: 'M8 14A5.5 5.5 0 1 0 8 3a5.5 5.5 0 0 0 0 11zM8 5.5V8.5l2 1.5',
  read: 'M2 5l6 4 6-4M2 4h12v8.5H2z',
  unread: 'M2 4h12v8.5H2zM2 5l6 4 6-4M12.5 2.5a1.5 1.5 0 1 1 0 .01',
  trash: 'M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.5 8.5h6l.5-8.5',
  more: 'M3.5 8h.01M8 8h.01M12.5 8h.01',
  search: 'M7 12A5 5 0 1 0 7 2a5 5 0 0 0 0 10zM10.5 10.5L14 14',
  settings: 'M2.5 4.5h7M12.5 4.5h1M2.5 11.5h1M6.5 11.5h7M11 3v3M5 10v3',
  compose: 'M8 3v10M3 8h10',
  check: 'M3.5 8.5l3 3 6-7',
  down: 'M4.5 6.5L8 10l3.5-3.5',
} as const;
export type IconName = keyof typeof PATHS;
export function Icon({ name, size = 16 }: { name: IconName; size?: number }) {
  const bold = name === 'more';
  return <svg aria-hidden="true" viewBox="0 0 16 16" width={size} height={size} fill="none" stroke="currentColor" strokeWidth={bold ? 2.6 : 1.5} strokeLinecap="round" strokeLinejoin="round"><path d={PATHS[name]} /></svg>;
}
