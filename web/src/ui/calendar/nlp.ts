/**
 * Natural-language events: "Lunch with Sam tomorrow 1pm for 90 min @ Café" becomes a title,
 * times, a place and guests (docs/CALENDAR.md, Natural language). Dates and times are read by
 * chrono in the person's language first, then in every other one it knows (English, German,
 * French, Spanish, Italian, Portuguese, Dutch, Swedish, Finnish, Russian, Ukrainian, Japanese,
 * Chinese, Vietnamese, Indonesian, Arabic), keeping whichever reads the most of the text.
 * Pure, so nlp.test.ts checks it directly.
 */
import * as chrono from 'chrono-node';

export type ParsedEvent = {
  title: string;
  /** Null when no date or time was found. */
  start: Date | null; end: Date | null; allDay: boolean;
  location: string | null; guests: string[]; meet: boolean;
  kind: 'focusTime' | 'outOfOffice' | null;
  /** The pieces of the text that were read as something other than the title, for the preview. */
  matched: string[];
};

type Parser = { parse: (text: string, ref?: Date, option?: { forwardDate?: boolean }) => chrono.ParsedResult[] };
const LOCALES: Record<string, Parser> = {
  en: chrono.en, de: chrono.de, fr: chrono.fr, es: chrono.es, it: chrono.it, pt: chrono.pt, nl: chrono.nl, sv: chrono.sv, fi: chrono.fi,
  ru: chrono.ru, uk: chrono.uk, ja: chrono.ja, zh: chrono.zh, vi: chrono.vi, id: chrono.id, ar: chrono.ar,
} as unknown as Record<string, Parser>;
export const NLP_LANGUAGES = Object.keys(LOCALES);

/** The person's languages first, then English, then the rest. */
export function languageOrder(preferred: readonly (string | undefined)[] = typeof navigator === 'undefined' ? [] : navigator.languages?.length ? navigator.languages : [navigator.language]): string[] {
  const first = preferred.filter((l): l is string => typeof l === 'string').map((l) => l.toLowerCase().split('-')[0]!).filter((l) => l in LOCALES);
  return [...new Set([...first, 'en', ...NLP_LANGUAGES])];
}

const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
// "@ Café", "📍 Room 4": the rest of the text is the place.
const PLACE = /(?:^|\s)(?:@|📍)\s*([^@]+?)\s*$/u;
const UNITS: [RegExp, number][] = [
  [/^(?:h|hr|hrs|hours?|std\.?|stunden?|heures?|horas?|ore|uur|tim(?:mar|me)?|tuntia?|час(?:а|ов)?|годин[аи]?|小时|小時|時間|giờ|jam|ساعة|ساعات)$/iu, 60],
  [/^(?:m|min|mins|minutes?|minuten?|minutos?|minuti|minuter|minuuttia|минут[аы]?|хвилин[аи]?|分钟|分鐘|分|phút|menit|دقيقة|دقائق)$/iu, 1],
];
// "for 90 min", "1.5h", "30 Minuten", "2時間": a length, in any of the units above.
const LENGTH = /(?:^|\s)(?:for|pendant|durante|für|per|voor|i|на|протягом|持续|用)?\s*(\d+(?:[.,]\d+)?)\s*(h|hrs?|hours?|std\.?|stunden?|heures?|horas?|ore|uur|tim(?:mar|me)?|tuntia?|час(?:а|ов)?|годин[аи]?|小时|小時|時間|giờ|jam|m(?![a-z])|mins?|minutes?|minuten?|minutos?|minuti|minuter|minuuttia|минут[аы]?|хвилин[аи]?|分钟|分鐘|分|phút|menit)(?=$|[\s,.;!?)])/iu;
const JOIN = '(?:and|&|,|und|et|y|e|en|och|и|і|和|と)';
const GUEST_RUN = new RegExp(`(?:\\s(?:with|mit|avec|con|com|met|med|с|з|和|と))?\\s*\u0001(?:\\s*${JOIN}?\\s*\u0001)*`, 'giu');
const MEET = /(?:^|\s)(?:#meet|(?:on|via|over|with|per|mit|avec|con|por)\s+(?:google\s+)?meet)(?=$|[\s:,.;!?])/iu;
const FOCUS = /(?:^|\s)(?:#focus|focus\s+time|deep\s+work)(?=$|[\s:,.;!?])/iu;
const AWAY = /(?:^|\s)(?:#ooo|ooo|out\s+of\s+(?:the\s+)?office|pto)(?=$|[\s:,.;!?])/iu;
/** Little words left at the edge of the title once its date is taken out ("Dinner on" Friday, "Cena el" viernes). */
const DANGLING = /(?:\s+|^)(?:at|on|from|by|starting|um|am|ab|à|a|le|la|les|el|las|los|de|du|en|op|om|in|в|во|на|о|alle|il|kl\.?|klo|lúc|pada|jam|の|に|在|于)$/iu;

/** Reads an event out of a line of text, against `ref` (now) and the person's languages. */
export function parseEvent(text: string, ref: Date = new Date(), languages: string[] = languageOrder()): ParsedEvent {
  const matched: string[] = [];
  let rest = ` ${text.replace(/\s+/g, ' ').trim()} `;
  const take = (pattern: RegExp) => {
    const found = rest.match(pattern);
    if (!found) return null;
    matched.push(found[0].trim());
    rest = rest.slice(0, found.index) + ' ' + rest.slice(found.index! + found[0].length);
    return found;
  };

  const guests = [...new Set((rest.match(EMAIL) ?? []).map((e) => e.toLowerCase()))];
  if (guests.length) {
    matched.push(...guests);
    // "with ada@… and lin@…" goes whole: "Sync with ada@example.com" is "Sync".
    rest = rest.replace(EMAIL, '\u0001').replace(GUEST_RUN, ' ');
  }
  const meet = !!take(MEET);
  const kind = take(AWAY) ? 'outOfOffice' as const : take(FOCUS) ? 'focusTime' as const : null;
  const place = rest.match(PLACE);
  let location: string | null = null;
  if (place) { location = place[1]!.trim() || null; matched.push(place[0].trim()); rest = rest.slice(0, place.index) + ' '; }
  const length = take(LENGTH);
  const minutes = length ? Math.round(Number(length[1]!.replace(',', '.')) * (UNITS.find(([unit]) => unit.test(length[2]!))?.[1] ?? 60)) : null;

  // The language that reads the most of what is left.
  let best: chrono.ParsedResult | null = null;
  for (const language of languages) {
    const found = LOCALES[language]?.parse(rest, ref, { forwardDate: true })[0];
    if (found && (!best || found.text.length > best.text.length)) best = found;
  }
  let start: Date | null = null, end: Date | null = null, allDay = false;
  if (best) {
    matched.push(best.text);
    rest = rest.slice(0, best.index) + ' ' + rest.slice(best.index + best.text.length);
    const timed = best.start.isCertain('hour');
    allDay = !timed;
    start = best.start.date();
    if (allDay) start = new Date(start.getFullYear(), start.getMonth(), start.getDate());
    if (best.end) {
      end = best.end.date();
      if (allDay) end = new Date(end.getFullYear(), end.getMonth(), end.getDate());
      if (end < start) end = timed ? new Date(end.getTime() + 86_400_000) : start;
    }
    if (timed && minutes) end = new Date(start.getTime() + minutes * 60_000);
    else if (timed && !end) end = new Date(start.getTime() + 3600_000);
    else if (!timed && !end) end = start;
  }

  let title = rest.replace(/\s+/g, ' ').trim();
  for (let i = 0; i < 3 && DANGLING.test(title); i++) title = title.replace(DANGLING, '').trim();
  title = title.replace(/^[\s,;:–—-]+|[\s,;:–—-]+$/g, '').trim();
  return { title, start, end, allDay, location, guests, meet, kind, matched };
}
