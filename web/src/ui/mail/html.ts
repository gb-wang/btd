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

const hasImage = (s: CSSStyleDeclaration) => /url\(|gradient\(/i.test(s.backgroundImage ?? '');
type FrameWindow = Window & typeof globalThis;
/** A getter or method found on the object's real prototype chain, never on the object itself (D2: `<img name="body">`
 * and the like shadow document properties). Object.getPrototypeOf is not affected by named properties. */
function own<T>(obj: object, key: string, kind: 'get' | 'value'): T {
  for (let p = Object.getPrototypeOf(obj); p; p = Object.getPrototypeOf(p)) {
    const d = Object.getOwnPropertyDescriptor(p, key);
    if (d) return (kind === 'get' ? d.get!.call(obj) : (d.value as (...a: unknown[]) => unknown).bind(obj)) as T;
  }
  throw new Error(`no ${key}`);
}
/** The frame document read only through prototype getters and methods. */
export function frameDom(doc: Document) {
  return {
    root: own<HTMLElement>(doc, 'documentElement', 'get'), body: own<HTMLElement | null>(doc, 'body', 'get'),
    url: own<string>(doc, 'URL', 'get'), readyState: own<DocumentReadyState>(doc, 'readyState', 'get'),
    all: (selector: string) => [...own<(s: string) => NodeListOf<HTMLElement>>(doc, 'querySelectorAll', 'value')(selector)],
    on: (type: string, fn: (e: Event) => void) => own<EventTarget['addEventListener']>(doc, 'addEventListener', 'value')(type, fn),
  };
}

/**
 * Darkens a loaded frame's document in place, from the page (no script runs in the frame). Reads every
 * computed color first, then writes inline !important colors. Images and anything on a background image keep theirs.
 * `win` is the frame's contentWindow; nothing is read through document named properties.
 */
export function darken(win: FrameWindow, doc: Document) {
  const dom = frameDom(doc), root = dom.root, body = dom.body;
  if (!body) return;
  type Seen = { el: HTMLElement; bg: RGB | null; fg: RGB | null; border: RGB | null; image: boolean; large: boolean; parent: Seen | null };
  const seen = new Map<Element, Seen>();
  seen.set(root, { el: root, bg: null, fg: null, border: null, image: false, large: false, parent: null });
  for (const el of [body, ...dom.all('body *')]) {
    if (el.localName === 'img') continue;
    const s = win.getComputedStyle(el), parent = seen.get(el.parentElement!) ?? seen.get(root)!;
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
    if (g.at && fitted.bg !== g.c) mapped.set(g.at, fitted.bg);
  }
  for (const [n, c] of mapped) if (!n.image && n.parent) writes.push([n.el, 'background-color', css(c)]);
  for (const [el, prop, value] of writes) el.style.setProperty(prop, value, 'important');
  root.style.setProperty('color-scheme', 'dark', 'important');
  root.style.setProperty('background-color', css(BG), 'important');
  root.style.setProperty('color', css(TEXT), 'important');
}

/** D3: show the frame once its document is parsed (DOMContentLoaded), or after 1.5 s; never wait for images. */
export const readyToShow = (s: { url: string; readyState: string; hasBody: boolean; elapsed: number }) =>
  s.url === 'about:srcdoc' && s.hasBody && (s.readyState !== 'loading' || s.elapsed >= 1500);

/** Colors, keys and resizing for a parsed frame. False when darkening failed (the caller then shows Original colors). */
export function setupFrame(win: FrameWindow, doc: Document, look: 'dark' | 'own' | 'original', hooks: { onKey: (e: KeyboardEvent) => void; onResize: () => void }) {
  const dom = frameDom(doc);
  dom.on('keydown', (e) => hooks.onKey(e as KeyboardEvent));
  for (const img of dom.all('img')) { img.addEventListener('load', hooks.onResize); img.addEventListener('error', hooks.onResize); }
  const RO = win.ResizeObserver;
  if (RO && dom.body) new RO(() => hooks.onResize()).observe(dom.body);
  if (look !== 'dark') { dom.root.style.setProperty('color-scheme', look === 'own' ? 'dark' : 'light', 'important'); return true; }
  try { darken(win, doc); return true; } catch { return false; }
}
