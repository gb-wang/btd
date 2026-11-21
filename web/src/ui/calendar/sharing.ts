/**
 * Shared availability: a booking link's address, and open times as text to paste into a
 * message ("Mon, Nov 23: 9:00 – 11:30 AM, 2:00 – 5:00 PM"). The open times come from the
 * server (booking.ts), which works them out from the calendar without telling anyone why
 * the rest is taken. Pure, so sharing.test.ts checks it directly.
 */
export const bookingUrl = (slug: string, origin = typeof location === 'undefined' ? '' : location.origin) => `${origin}/book/${slug}`;

/** Open starts of `minutes` each, joined where they touch or overlap, by day in `zone`. */
export function openRanges(slots: string[], minutes: number, zone: string): { day: string; ranges: [number, number][] }[] {
  const out: { day: string; ranges: [number, number][] }[] = [];
  const dayOf = (at: number) => new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
  for (const start of [...slots].map(Date.parse).sort((a, b) => a - b)) {
    const end = start + minutes * 60_000, day = dayOf(start);
    const last = out.at(-1);
    if (last?.day !== day) { out.push({ day, ranges: [[start, end]] }); continue; }
    const range = last.ranges.at(-1)!;
    if (start <= range[1]) range[1] = Math.max(range[1], end); else last.ranges.push([start, end]);
  }
  return out;
}

/** Up to `days` days of open times as lines of text, in `zone`, ending with the zone's name. */
export function openingsText(slots: string[], minutes: number, zone: string, days = 5, locale?: string): string {
  const groups = openRanges(slots, minutes, zone).slice(0, days);
  if (!groups.length) return '';
  const time = (at: number) => new Date(at).toLocaleTimeString(locale, { timeZone: zone, hour: 'numeric', minute: '2-digit' });
  const lines = groups.map(({ day, ranges }) => `${new Date(day + 'T12:00:00Z').toLocaleDateString(locale, { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' })}: ${ranges.map(([a, b]) => `${time(a)} – ${time(b)}`).join(', ')}`);
  const name = new Intl.DateTimeFormat(locale, { timeZone: zone, timeZoneName: 'short' }).formatToParts(Date.parse(slots[0]!)).find((p) => p.type === 'timeZoneName')?.value ?? zone;
  return [...lines, `(${name})`].join('\n');
}
