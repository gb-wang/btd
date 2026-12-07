// Card 24: the HTML sanitizer (an allowlist on Bun's HTMLRewriter). Synthetic fixtures only.
import { describe, expect, test } from 'bun:test';
import { randomBytes } from 'node:crypto';
import { DARK_HTML, HOSTILE_HTML, NEWSLETTER_HTML } from './fixtures';
import { imagePath, verifyImage } from './imageProxy';
import { BLANK_GIF, sanitizeHtml, withoutImages } from './sanitize';

const key = randomBytes(32);
const clean = (html: string) => sanitizeHtml(html, (u) => imagePath(key, u));
const host = 'http://127.0.0.1:4100';
const proxied = (html: string) => [...html.matchAll(/\/api\/v1\/mail\/image\?s=([\w-]+)&(?:amp;)?u=([\w%.~-]+)/g)].map((m) => ({ s: m[1]!, u: decodeURIComponent(m[2]!) }));

describe('sanitizeHtml', () => {
  test('the hostile fixture: every item is removed or neutered', () => {
    const out = clean(HOSTILE_HTML.replaceAll('{{IMAGES}}', host));
    for (const gone of ['<script', 'alert(1)', 'onclick', 'onerror', 'javascript', '&colon;', '<iframe', '<form', '<input', '<button', 'formaction', '<meta', 'refresh', '<base', '<link',
      '@import', '<svg', '<circle', 'expression(', '<object', '<embed', '<noscript', 'cid:', 'evil.example', 'position:fixed']) expect(out, gone).not.toContain(gone);
    // Children of form stay; noscript goes with its content (card 24 round 2, D1); fixed becomes static.
    expect(out).toContain('<span>form text</span>');
    expect(out).not.toContain('no script text');
    expect(out).toContain('position:static');
    expect(out).toContain('<p>Claim your prize.</p>');
    // Links without a safe scheme keep their text but lose the href.
    expect(out).toContain('<a target="_blank" rel="noopener noreferrer">claim</a>');
    // cid: keeps alt and size, without a source.
    expect(out).toMatch(/<img alt="inline" width="40" height="20">/);
    // Remote images to the metadata and private hosts go through the proxy, which refuses them when fetched.
    expect(proxied(out).map((p) => p.u)).toEqual(['http://169.254.169.254/latest/meta-data/', 'http://10.0.0.7/admin.png']);
  });

  test('the newsletter keeps its tables, styles and links; images point at the proxy with a valid signature', () => {
    const out = clean(NEWSLETTER_HTML.replaceAll('{{IMAGES}}', host));
    expect(out).toContain('<table class="wrap" width="600" cellpadding="0" cellspacing="0" border="0" align="center">');
    expect(out).toContain('<style>.wrap{width:600px;margin:0 auto;font-family:Arial,sans-serif}');
    expect(out).toContain('style="padding:24px;font-size:18px"');
    expect(out).toContain('<a class="cta" href="https://northwind.example/sale" target="_blank" rel="noopener noreferrer">Shop now</a>');
    expect(out).not.toContain('<title>');
    const images = proxied(out);
    // The hero background (CSS) and three img; the 1x1 tracker is dropped.
    expect(images.map((p) => p.u)).toEqual([`${host}/images/hero.png`, `${host}/images/logo.png`, `${host}/images/banner.png`, `${host}/images/footer.png`]);
    expect(out).not.toContain('open.gif');
    for (const p of images) expect(verifyImage(key, p.u, p.s)).toBe(true);
    expect(verifyImage(randomBytes(32), images[0]!.u, images[0]!.s)).toBe(false);
  });

  test('attribute and CSS edge cases', () => {
    const out = clean(`<a href="mailto:a@example.test">m</a><a href="tel:+100">t</a><a href="/relative">r</a><a href="vbscript:x">v</a>
      <img src="data:image/png;base64,iVBORw0KGgo=" alt="d"><img src="data:text/html,<b>x</b>" alt="t"><img src="https://img.example.test/a.png" srcset="https://img.example.test/b.png 2x" style="width:2px">
      <img src="//img.example.test/c.png" width="300"><p style="background:url('ftp://x.example/y')" xmlns:o="urn:x" title="data:x">x</p><x-custom>kept</x-custom>
      <style>.a{behavior:url(x.htc);-moz-binding:url(x.xml)}</style><td background="https://img.example.test/bg.png">c</td><!-- a comment --><textarea>t</textarea><select><option>o</option></select>`);
    expect(out).toContain('href="mailto:a@example.test"');
    expect(out).toContain('href="tel:+100"');
    expect(out).toContain('<a target="_blank" rel="noopener noreferrer">r</a>');
    expect(out).toContain('<a target="_blank" rel="noopener noreferrer">v</a>');
    expect(out).toContain('src="data:image/png;base64,iVBORw0KGgo="');
    expect(out).not.toContain('data:text/html');
    expect(out).not.toContain('a.png');
    expect(out).not.toContain('srcset');
    expect(proxied(out).map((p) => p.u)).toEqual(['https://img.example.test/c.png', 'https://img.example.test/bg.png']);
    expect(out).not.toContain('ftp:');
    expect(out).not.toContain('xmlns');
    expect(out).not.toContain('title=');
    expect(out).toContain('kept');
    expect(out).not.toContain('<x-custom>');
    for (const gone of ['behavior:', '-moz-binding', 'a comment', '<textarea', '<select', '<option']) expect(out, gone).not.toContain(gone);
  });

  test('card 24 F: the color-scheme meta is the one meta kept, only with known values', () => {
    const out = clean(DARK_HTML);
    expect(out).toContain('<meta name="color-scheme" content="light dark">');
    expect(out).not.toContain('supported-color-schemes');
    expect(clean('<meta name="color-scheme" content="dark" http-equiv="refresh" onload="x()">')).toBe('<meta name="color-scheme" content="dark">');
    expect(clean('<meta name="Color-Scheme" content="javascript:x()">')).toBe('');
    expect(clean('<meta http-equiv="refresh" content="0;url=https://evil.example/">')).toBe('');
  });

  test('card 24 F: @media (prefers-color-scheme: dark) rules stay', () => {
    expect(clean(DARK_HTML)).toContain('@media (prefers-color-scheme: dark){body{background:#000000;color:#f5f5f5}a{color:#8ab4f8}}');
  });

  test('withoutImages: proxied images become a blank GIF and CSS urls none', () => {
    const out = clean(NEWSLETTER_HTML.replaceAll('{{IMAGES}}', host));
    const blank = withoutImages(out);
    expect(proxied(blank)).toEqual([]);
    expect(blank).toContain(`<img src="${BLANK_GIF}" width="600" height="240" alt="Winter layers, 30% off">`);
    expect(blank).toContain('background:none #1d3557');
  });
});
