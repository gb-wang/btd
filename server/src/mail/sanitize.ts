// Card 24: mail HTML as btd keeps it. An allowlist on Bun's HTMLRewriter: known layout elements and attributes stay,
// scripts, frames, forms and plugins go, links open in a new tab, remote images go through btd's signed proxy (imageProxy.ts).
/** Removed with everything inside. HTMLRewriter reads the raw text containers (noscript, noembed, noframes, xmp, plaintext, iframe,
 * textarea, title, template content) as text, while a browser with scripting off builds markup from some of them, so none is kept. */
const DROP = new Set(['script', 'noscript', 'iframe', 'frame', 'frameset', 'object', 'embed', 'applet', 'svg', 'math', 'audio', 'video', 'template', 'link', 'meta', 'base', 'title',
  'input', 'button', 'textarea', 'select', 'option', 'optgroup', 'datalist', 'noembed', 'noframes', 'xmp', 'plaintext', 'canvas', 'portal', 'dialog', 'slot']);
/** Kept with their allowed attributes; anything else (form, unknown) is unwrapped: the element goes, its children stay. */
const KEEP = new Set(['html', 'head', 'body', 'style', 'div', 'span', 'p', 'br', 'hr', 'a', 'img', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th', 'caption', 'colgroup', 'col',
  'center', 'font', 'b', 'i', 'u', 's', 'strike', 'strong', 'em', 'small', 'big', 'sub', 'sup', 'tt', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li', 'dl', 'dt', 'dd',
  'blockquote', 'pre', 'code', 'kbd', 'samp', 'var', 'section', 'article', 'header', 'footer', 'main', 'nav', 'aside', 'figure', 'figcaption', 'abbr', 'address', 'cite', 'del',
  'ins', 'mark', 'q', 'wbr', 'label', 'details', 'summary', 'time', 'bdi', 'bdo']);
const ATTRS = new Set(['style', 'class', 'id', 'dir', 'lang', 'title', 'align', 'valign', 'width', 'height', 'bgcolor', 'color', 'face', 'size', 'border', 'cellpadding',
  'cellspacing', 'colspan', 'rowspan', 'nowrap', 'role', 'alt', 'href', 'src', 'background', 'span', 'start', 'type', 'reversed', 'scope', 'headers', 'abbr', 'datetime', 'open',
  'hspace', 'vspace', 'frame', 'rules', 'summary', 'clear', 'noshade']);
// No name or form attribute: a named element would clobber properties of the frame document that the web's script walks.
const IMAGE_DATA = /^data:image\/(png|gif|jpeg|webp)[;,]/i;
const BAD_VALUE = /^(javascript|vbscript|data):/i;
const LINKS = new Set(['http:', 'https:', 'mailto:', 'tel:']);
/** What images=0 shows in place of a proxied image: a transparent 1x1 GIF, so the layout keeps its size. */
export const BLANK_GIF = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
/** A proxied image in sanitized HTML (imageProxy.imagePath writes these). */
export const PROXIED = /\/api\/v1\/mail\/image\?s=[\w-]+&(?:amp;)?u=[\w%.~-]+/g;

const NAMED: Record<string, string> = { colon: ':', tab: '\t', newline: '\n', sol: '/', lpar: '(', rpar: ')', period: '.', comma: ',', excl: '!', quest: '?', semi: ';',
  amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: '\u00a0', bsol: '\\', num: '#', percnt: '%', equals: '=' };
/** An attribute value as the browser reads it: numeric and the named entities that matter for schemes and CSS. */
export function decodeEntities(v: string) {
  return v.replace(/&#x([0-9a-f]+);?|&#(\d+);?|&([a-z]+);?/gi, (all, hex, dec, name) => {
    if (hex || dec) { const n = parseInt(hex ?? dec, hex ? 16 : 10); return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ''; }
    return NAMED[name.toLowerCase()] ?? all;
  });
}
/** Whitespace and control characters browsers skip inside a scheme. */
const squeeze = (v: string) => v.replace(/[\u0000-\u0020\u007f-\u00a0\u200b-\u200f\ufeff]/g, '');
/** An absolute http(s) URL (a //host one counts as https), or null. */
function remote(raw: string) {
  const v = squeeze(raw);
  try {
    const u = new URL(v.startsWith('//') ? `https:${v}` : v);
    return (u.protocol === 'http:' || u.protocol === 'https:') && u.hostname ? u.href : null;
  } catch { return null; }
}
const safeDecode = (v: string) => { try { return decodeURIComponent(v); } catch { return v; } };
const px = (v: string | null | undefined) => v == null ? null : /^\s*(\d+(?:\.\d+)?)(px)?\s*$/i.test(v) ? Number.parseFloat(v) : null;

/** CSS from a style element or attribute: no imports, expressions, bindings or scripts; url()s through the proxy; fixed becomes static. */
export function sanitizeCss(css: string, image: (url: string) => string) {
  let s = css.replace(/\/\*[\s\S]*?(\*\/|$)/g, '').replace(/\\([0-9a-f]{1,6})\s?/gi, (_, h) => { const n = parseInt(h, 16); return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ''; })
    .replace(/\\(.)/g, '$1').replace(/[<\u0000]/g, '');
  s = s.replace(/@import[^;]*;?/gi, '').replace(/(?:-webkit-)?image-set\([^)]*\)/gi, 'none')
    // An unclosed url( runs to the end of the CSS in a browser, so it is read the same way here.
    .replace(/url\(\s*(["']?)([^)]*?)\1\s*(?:\)|$)/gi, (_, _q, u: string) => {
      const href = remote(u);
      return href ? `url('${image(href)}')` : IMAGE_DATA.test(squeeze(u)) && !/["'\\]/.test(u) ? `url('${squeeze(u)}')` : 'none';
    })
    .replace(/expression\s*\([^;}]*/gi, '').replace(/behaviou?r\s*:[^;}]*/gi, '').replace(/-moz-binding\s*:[^;}]*/gi, '').replace(/(java|vb)script\s*:[^;}]*/gi, '')
    .replace(/position\s*:\s*fixed/gi, 'position:static')
    // Any url( left that is not one of ours (an odd spelling the pattern above missed) stops being a url.
    .replace(/url\((?!'(?:\/api\/v1\/mail\/image\?|data:image\/))/gi, 'none(');
  return s;
}

/** Sanitized mail HTML. `image` turns a remote image URL into its proxy path; `cid` (card 26) turns an img's cid: into btd's attachment
 * route, or null (the src goes). */
export function sanitizeHtml(html: string, image: (url: string) => string, cid?: (contentId: string) => string | null): string {
  let css = '';
  const rewriter = new HTMLRewriter()
    .onDocument({ comments: (c) => { c.remove(); }, doctype: () => {} })
    .on('*', { element(e) {
      const tag = e.tagName.toLowerCase();
      // Card 24 F: the one meta kept is color-scheme, so the web knows the mail has its own dark look. Only its known values pass.
      if (tag === 'meta' && (e.getAttribute('name') ?? '').toLowerCase() === 'color-scheme') {
        const value = decodeEntities(e.getAttribute('content') ?? '').toLowerCase().split(/\s+/).filter((v) => ['light', 'dark', 'only', 'normal'].includes(v)).join(' ');
        for (const [name] of [...e.attributes]) e.removeAttribute(name);
        if (!value) return void e.remove();
        e.setAttribute('name', 'color-scheme'); e.setAttribute('content', value);
        return;
      }
      if (DROP.has(tag)) return void e.remove();
      if (!KEEP.has(tag)) return void e.removeAndKeepContent();
      const attrs = [...e.attributes] as [string, string][];
      for (const [name] of attrs) e.removeAttribute(name);
      const get = (name: string) => attrs.find(([n]) => n.toLowerCase() === name)?.[1];
      if (tag === 'img') {
        const style = decodeEntities(get('style') ?? '');
        const size = (n: 'width' | 'height') => px(get(n)) ?? px(style.match(new RegExp(`(?:^|[;\\s])${n}\\s*:\\s*([^;]+)`, 'i'))?.[1]);
        const w = size('width'), h = size('height');
        if ((w !== null && w <= 2) || (h !== null && h <= 2)) return void e.remove();
      }
      for (const [rawName, rawValue] of attrs) {
        const name = rawName.toLowerCase(), value = decodeEntities(rawValue);
        if (!ATTRS.has(name) || BAD_VALUE.test(squeeze(value)) && !(tag === 'img' && name === 'src' && IMAGE_DATA.test(squeeze(value)))) continue;
        if (name === 'href') {
          if (tag !== 'a') continue;
          const v = squeeze(value);
          if (/^[a-z][a-z0-9+.-]*:/i.test(v)) try { const u = new URL(v); if (LINKS.has(u.protocol)) e.setAttribute('href', u.href); } catch { /* dropped */ }
        } else if (name === 'src' || name === 'background') {
          if (name === 'src' && tag !== 'img') continue;
          const local = name === 'src' && cid && /^cid:/i.test(squeeze(value)) ? cid(safeDecode(squeeze(value).slice(4))) : null;
          if (local) { e.setAttribute('src', local); continue; }
          const href = remote(value);
          if (href) e.setAttribute(name, image(href));
          else if (name === 'src' && IMAGE_DATA.test(squeeze(value))) e.setAttribute('src', squeeze(value));
        } else if (name === 'style') e.setAttribute('style', sanitizeCss(value, image));
        else e.setAttribute(name, rawValue);
      }
      if (tag === 'a') { e.setAttribute('target', '_blank'); e.setAttribute('rel', 'noopener noreferrer'); }
    } })
    .on('style', { text(t) {
      css += t.text;
      if (!t.lastInTextNode) return void t.remove();
      t.replace(sanitizeCss(css, image), { html: true });
      css = '';
    } });
  return rewriter.transform(html);
}

/** images=0: proxied images become BLANK_GIF (img keeps its size) and proxied CSS urls none. */
export function withoutImages(html: string) {
  const path = PROXIED.source;
  return html.replace(new RegExp(`url\\(\\s*["']?${path}["']?\\s*\\)`, 'g'), 'none').replace(PROXIED, BLANK_GIF);
}
