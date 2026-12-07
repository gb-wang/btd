/**
 * Card 25: how btd shows HTML mail. The server sanitizes it (cards/24.md B); here it goes into a
 * sandboxed srcdoc frame behind a CSP meta, so nothing loads except btd's image proxy and data
 * images, and no script runs. Pure helpers, so tested.
 */
import { mailAction } from './model';
import { BG, TEXT, contrast, css, darkColor, fitContrast, parseColor, type RGB } from './darkColor';

export const CSP = "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; font-src data:";
/** Never allow-scripts, allow-forms or allow-top-navigation. Same origin only so the page can measure, darken and hear keys. */
export const SANDBOX = 'allow-same-origin allow-popups allow-popups-to-escape-sandbox';
export const srcdocFor = (html: string) => `<meta http-equiv="Content-Security-Policy" content="${CSP}"><base target="_blank">${html}`;

/** Mail wider than the pane scales down to fit (a CSS transform); the outer box takes the scaled height. Never scaled up. */
export function fit(contentWidth: number, contentHeight: number, paneWidth: number) {
  if (paneWidth <= 0 || contentWidth <= paneWidth) return { scale: 1, width: Math.max(paneWidth, 0) || contentWidth, height: contentHeight, outer: contentHeight };
  const scale = Math.floor((paneWidth / contentWidth) * 1000) / 1000;
  return { scale, width: contentWidth, height: contentHeight, outer: Math.ceil(contentHeight * scale) };
}

export type HtmlPrefs = { images: 'show' | 'ask'; colors: 'dark' | 'original' };
const PREFS = 'btd.mail.html.v1', ALWAYS = 'btd.mail.images.always.v1';
function read<T>(key: string): Partial<T> {
  try { const v = JSON.parse(localStorage.getItem(key) ?? 'null'); return v && typeof v === 'object' ? v : {}; } catch { return {}; }
}
/** The Mail settings "Images" and "HTML mail colors". */
export function htmlPrefs(): HtmlPrefs {
  const p = read<HtmlPrefs>(PREFS);
  return { images: p.images === 'ask' ? 'ask' : 'show', colors: p.colors === 'original' ? 'original' : 'dark' };
}
export function setHtmlPrefs(p: Partial<HtmlPrefs>) {
  localStorage.setItem(PREFS, JSON.stringify({ ...htmlPrefs(), ...p }));
  dispatchEvent(new Event('btd:mail-prefs'));
}
const senders = () => { const v = read<Record<string, true>>(ALWAYS); return v as Record<string, true>; };
export const alwaysImagesFor = (email: string) => !!senders()[email.toLowerCase()];
export const setAlwaysImages = (email: string) => localStorage.setItem(ALWAYS, JSON.stringify({ ...senders(), [email.toLowerCase()]: true }));

/** A key pressed inside a frame, passed to the page's Mail keys; never while the editor is open. True when forwarded. */
export function forwardKey(e: KeyboardEvent, editorOpen: boolean, page: EventTarget = window) {
  if (editorOpen || !mailAction(e)) return false;
  const copy = new KeyboardEvent('keydown', { key: e.key, code: e.code, metaKey: e.metaKey, ctrlKey: e.ctrlKey, altKey: e.altKey, shiftKey: e.shiftKey, bubbles: true, cancelable: true });
  if (!page.dispatchEvent(copy)) e.preventDefault();
  return true;
}

/** The mail brings its own dark styles: a color-scheme meta with dark, or an @media (prefers-color-scheme: dark) rule. */
export function supportsDark(html: string) {
  const meta = /<meta\b[^>]*\bname\s*=\s*["']?color-scheme\b[^>]*>/i.exec(html)?.[0];
  if (meta && /\bcontent\s*=\s*["'][^"']*\bdark\b/i.test(meta)) return true;
  return [...html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].some((m) => /@media[^{]*prefers-color-scheme\s*:\s*dark/i.test(m[1]!));
}

/** Inside a frame, prefers-color-scheme follows the device, not the frame (Chromium); so the Dark or Original choice rewrites the
 * mail's own scheme queries in its style elements to always or never match. Only media conditions change. */
export function forceScheme(html: string, scheme: 'dark' | 'light') {
  return html.replace(/(<style\b[^>]*>)([\s\S]*?)(<\/style>)/gi, (_, open: string, css: string, close: string) => open + css.replace(/@media([^{]*)\{/gi, (rule: string, cond: string) =>
    `@media${cond.replace(/\(\s*prefers-color-scheme\s*:\s*(dark|light)\s*\)/gi, (_m: string, s: string) => s.toLowerCase() === scheme ? '(min-width: 0px)' : '(min-width: 100000px)')}{`) + close);
}

const hasImage = (s: CSSStyleDeclaration) => !!s.backgroundImage && s.backgroundImage !== 'none';
/**
 * Darkens a loaded frame's document in place, from the page (no script runs in the frame). Reads every
 * computed color first, then writes inline !important colors. Images and anything on a background image keep theirs.
 */
export function darken(doc: Document) {
  const view = doc.defaultView; if (!view || !doc.body) return;
  type Seen = { el: HTMLElement; bg: RGB | null; fg: RGB | null; border: RGB | null; image: boolean; large: boolean; parent: Seen | null };
  const seen = new Map<Element, Seen>();
  for (const el of [doc.documentElement, doc.body, ...doc.body.querySelectorAll('*')] as HTMLElement[]) {
    if (el === doc.documentElement) { seen.set(el, { el, bg: null, fg: null, border: null, image: false, large: false, parent: null }); continue; }
    if (el instanceof view.HTMLImageElement) continue;
    const s = view.getComputedStyle(el), parent = seen.get(el.parentElement!) ?? seen.get(doc.documentElement)!;
    const size = Number.parseFloat(s.fontSize) || 16, bold = Number(s.fontWeight) >= 700;
    seen.set(el, { el, bg: parseColor(s.backgroundColor), fg: parseColor(s.color), border: s.borderTopStyle !== 'none' ? parseColor(s.borderTopColor) : null,
      image: hasImage(s) || parent.image, large: size >= 24 || (bold && size >= 18.66), parent });
  }
  const mapped = new Map<Seen, RGB>();
  const ground = (n: Seen | null): { at: Seen | null; c: RGB } => {
    for (let p = n; p; p = p.parent) if (p.bg) { if (!mapped.has(p)) mapped.set(p, darkColor(p.bg, 'bg')); return { at: p, c: mapped.get(p)! }; }
    return { at: null, c: BG };
  };
  const writes: [HTMLElement, string, string][] = [];
  for (const n of seen.values()) {
    if (!n.parent || n.image) continue;
    if (n.border) writes.push([n.el, 'border-color', css(darkColor(n.border, 'border'))]);
    if (!n.fg) continue;
    const g = ground(n), fitted = fitContrast(darkColor(n.fg, 'text'), g.c, n.large ? 3 : 4.5);
    writes.push([n.el, 'color', css(fitted.fg)]);
    if (g.at && fitted.bg !== g.c && contrast(fitted.bg, g.c) > 1) mapped.set(g.at, fitted.bg);
  }
  for (const [n, c] of mapped) if (!n.image && n.parent) writes.push([n.el, 'background-color', css(c)]);
  for (const [el, prop, value] of writes) el.style.setProperty(prop, value, 'important');
  doc.documentElement.style.setProperty('color-scheme', 'dark', 'important');
  doc.documentElement.style.setProperty('background-color', css(BG), 'important');
  doc.documentElement.style.setProperty('color', css(TEXT), 'important');
}
