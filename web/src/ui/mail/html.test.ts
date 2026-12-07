import { useDom } from '../../test/dom';
import { beforeEach, describe, expect, test } from 'bun:test';
import { CSP, SANDBOX, alwaysImagesFor, darken, fit, forceScheme, forwardKey, readyToShow, setupFrame, htmlPrefs, setAlwaysImages, setHtmlPrefs, srcdocFor, supportsDark } from './html';

useDom();
beforeEach(() => localStorage.clear());

describe('HTML mail frame (card 25)', () => {
  test('srcdoc starts with the CSP meta, then base target, then the mail', () => {
    const doc = srcdocFor('<table><tr><td>Hi</td></tr></table>');
    expect(doc.startsWith(`<meta http-equiv="Content-Security-Policy" content="${CSP}">`)).toBe(true);
    expect(CSP).toBe("default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; font-src data:");
    expect(doc).toContain('<base target="_blank"><table>');
    expect(doc.indexOf('<base')).toBeLessThan(doc.indexOf('<table>'));
  });

  test('the sandbox never allows scripts, forms or top navigation', () => {
    expect(SANDBOX).toBe('allow-same-origin allow-popups allow-popups-to-escape-sandbox');
    for (const bad of ['allow-scripts', 'allow-forms', 'allow-top-navigation', 'allow-modals']) expect(SANDBOX).not.toContain(bad);
  });

  test('wide mail scales down to the pane and the height follows; narrow mail is not scaled up', () => {
    expect(fit(600, 1200, 390)).toEqual({ scale: 0.65, width: 600, height: 1200, outer: 780 });
    expect(fit(500, 800, 700)).toEqual({ scale: 1, width: 700, height: 800, outer: 800 });
    expect(fit(390, 300, 390)).toEqual({ scale: 1, width: 390, height: 300, outer: 300 });
    expect(fit(600, 100, 0).scale).toBe(1);
  });

  test('Images and HTML colors settings live in localStorage; Always for a sender too', () => {
    expect(htmlPrefs()).toEqual({ images: 'show', colors: 'dark' });
    setHtmlPrefs({ images: 'ask' });
    expect(htmlPrefs()).toEqual({ images: 'ask', colors: 'dark' });
    setHtmlPrefs({ colors: 'original' });
    expect(htmlPrefs()).toEqual({ images: 'ask', colors: 'original' });
    expect(alwaysImagesFor('Deals@Northwind.example')).toBe(false);
    setAlwaysImages('deals@northwind.example');
    expect(alwaysImagesFor('Deals@Northwind.example')).toBe(true);
    localStorage.setItem('btd.mail.html.v1', '{nope');
    expect(htmlPrefs()).toEqual({ images: 'show', colors: 'dark' });
  });

  test('keys forward from the frame to the page, never while the editor is open', () => {
    const got: string[] = [];
    const page = new EventTarget();
    page.addEventListener('keydown', (e) => got.push((e as KeyboardEvent).key));
    const key = (k: string, extra: KeyboardEventInit = {}) => new KeyboardEvent('keydown', { key: k, ...extra });
    expect(forwardKey(key('j'), false, page)).toBe(true);
    expect(forwardKey(key('Escape'), false, page)).toBe(true);
    expect(forwardKey(key('j'), true, page)).toBe(false);
    expect(forwardKey(key('x'), false, page)).toBe(false);
    expect(forwardKey(key('c', { metaKey: true }), false, page)).toBe(false);
    expect(got).toEqual(['j', 'Escape']);
  });

  test('a mail with its own dark styles is left as it is', () => {
    expect(supportsDark('<meta name="color-scheme" content="light dark"><p>x</p>')).toBe(true);
    expect(supportsDark('<style>@media (prefers-color-scheme: dark) { body { background: #111 } }</style>')).toBe(true);
    expect(supportsDark('<style>@media screen and (prefers-color-scheme:dark){.a{color:#fff}}</style>')).toBe(true);
    expect(supportsDark('<meta name="color-scheme" content="light"><style>@media (prefers-color-scheme: light){}</style>')).toBe(false);
    expect(supportsDark('<p>prefers-color-scheme: dark in the text</p>')).toBe(false);
  });

  test('the Dark or Original choice, not the device, picks which of the mail own color rules apply', () => {
    const html = '<style>body{background:#fff}@media (prefers-color-scheme: dark){body{background:#000}}@media screen and (prefers-color-scheme:light){a{color:blue}}</style><p>prefers-color-scheme: dark</p>';
    const dark = forceScheme(html, 'dark');
    expect(dark).toContain('@media (min-width: 0px){body{background:#000}}');
    expect(dark).toContain('@media screen and (min-width: 100000px){a{color:blue}}');
    expect(dark).toContain('<p>prefers-color-scheme: dark</p>');
    const light = forceScheme(html, 'light');
    expect(light).toContain('@media (min-width: 100000px){body{background:#000}}');
    expect(light).toContain('@media screen and (min-width: 0px){a{color:blue}}');
  });

  test('D2: a document whose names are clobbered by the mail is still darkened through the real prototypes', () => {
    document.body.innerHTML = '<p id="c" style="color:#000;background:#fff">clobber text</p>';
    const fake = { tagName: 'IMG' };
    // documentElement and querySelectorAll stay: happy-dom's own getters and getComputedStyle call them through the document, which a browser does not.
    const names = ['defaultView', 'body', 'addEventListener', 'readyState', 'URL', 'images'];
    for (const n of names) Object.defineProperty(document, n, { value: fake, configurable: true });
    try {
      darken(window as never, document);
      let key = 0;
      expect(setupFrame(window as never, document, 'own', { onKey: () => { key++; }, onResize: () => {} })).toBe(true);
      for (const n of names) delete (document as unknown as Record<string, unknown>)[n];
      const p = document.getElementById('c')!;
      expect(p.style.getPropertyValue('color')).toBe('rgb(237, 237, 237)');
      expect(p.style.getPropertyValue('background-color')).toBe('rgb(10, 10, 10)');
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'j' }));
      expect(key).toBe(1);
    } finally {
      for (const n of names) delete (document as unknown as Record<string, unknown>)[n];
      document.body.innerHTML = ''; document.documentElement.removeAttribute('style');
    }
  });

  test('D2: when the dark walk fails, setupFrame says so and the caller shows Original colors', () => {
    document.body.innerHTML = '<p>x</p>';
    const broken = new Proxy(window, { get: (t, k) => k === 'getComputedStyle' ? () => { throw new Error('boom'); } : Reflect.get(t, k) });
    expect(setupFrame(broken as never, document, 'dark', { onKey: () => {}, onResize: () => {} })).toBe(false);
    document.body.innerHTML = ''; document.documentElement.removeAttribute('style');
  });

  test('D3: the frame shows at DOMContentLoaded or after 1.5 s, never waiting on a failing image', () => {
    expect(readyToShow({ url: 'about:blank', readyState: 'complete', hasBody: true, elapsed: 5000 })).toBe(false);
    expect(readyToShow({ url: 'about:srcdoc', readyState: 'loading', hasBody: true, elapsed: 100 })).toBe(false);
    // picture-source, body-background, css-remote-bg: images still pending (load not fired) once parsing is done.
    expect(readyToShow({ url: 'about:srcdoc', readyState: 'interactive', hasBody: true, elapsed: 30 })).toBe(true);
    expect(readyToShow({ url: 'about:srcdoc', readyState: 'loading', hasBody: true, elapsed: 1500 })).toBe(true);
    expect(readyToShow({ url: 'about:srcdoc', readyState: 'loading', hasBody: false, elapsed: 1600 })).toBe(false);
  });
});
