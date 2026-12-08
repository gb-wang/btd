/**
 * Card 25: one HTML message in a locked frame (html.ts): sanitized by the server, CSP and sandbox here,
 * dark by default (darkColor.ts), fit to the pane, images through btd's proxy or Ask first, and the
 * Mail keys still work after a click inside it.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '../primitives';
import { SANDBOX, alwaysImagesFor, fit, forceScheme, forwardKey, frameDom, readyToShow, setupFrame, htmlPrefs, setAlwaysImages, srcdocFor, supportsDark } from './html';
import { gmailUrl, linkParts, type MailMessage } from './model';

export type HtmlAnswer = { html: string | null; tooBig: boolean; images: number };
type Api = { mailHtml(id: string, images: boolean): Promise<HtmlAnswer> };
/** Per message and images choice, for the session. */
const cache = new Map<string, Promise<HtmlAnswer>>();
export const clearHtmlCache = () => cache.clear();
function load(api: Api, id: string, images: boolean) {
  const key = `${id}:${images ? 1 : 0}`;
  let p = cache.get(key);
  if (!p) { p = api.mailHtml(id, images); cache.set(key, p); p.catch(() => cache.delete(key)); }
  return p;
}

export function PlainBody({ message, gmail }: { message: MailMessage; gmail?: boolean }) {
  return <>
    <div className="btd-mail-text">{linkParts(message.bodyText).map((p, i) => p.href
      ? <a key={i} href={p.href} target="_blank" rel="noopener noreferrer">{p.text}</a> : <span key={i}>{p.text}</span>)}</div>
    {gmail && <a className="btd-button btd-button-quiet justify-self-start" href={gmailUrl(message.threadId)} target="_blank" rel="noopener noreferrer">Open in Gmail <svg aria-hidden="true" viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M6 3h7v7M13 3 4 12" /></svg></a>}
  </>;
}

/** Card 45 and 47: bare (the calm reader) drops the colors and plain text row and shows hidden images as one "Images hidden · Show"
 *  line; colors (htmlPrefs() or the reader's per thread choice from More) overrides this message's own switch. */
export function MailHtml({ api, message, editorOpen, bare = false, plain: plainView, colors: colorsView }: { api: Api; message: MailMessage; editorOpen: boolean; bare?: boolean; plain?: boolean; colors?: 'dark' | 'original' }) {
  const [prefs, setPrefs] = useState(htmlPrefs);
  const [colors, setColors] = useState<'dark' | 'original' | null>(null);
  const [plainOwn, setPlain] = useState(false);
  const plain = plainView ?? plainOwn;
  const [shown, setShown] = useState(false);
  const [answer, setAnswer] = useState<HtmlAnswer | 'error' | null>(null);
  /** D2: darkening failed for this message, so it shows in its original colors. */
  const [broken, setBroken] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const editor = useRef(editorOpen); editor.current = editorOpen;
  const images = shown || prefs.images === 'show' || alwaysImagesFor(message.from.email);

  useEffect(() => { const again = () => setPrefs(htmlPrefs()); addEventListener('btd:mail-prefs', again); return () => removeEventListener('btd:mail-prefs', again); }, []);
  useEffect(() => {
    let live = true;
    load(api, message.id, images).then((a) => live && setAnswer(a), () => live && setAnswer('error'));
    return () => { live = false; };
  }, [message.id, images]);

  const ok = answer && answer !== 'error' && answer.html && !answer.tooBig ? answer : null;
  const mode = colorsView ?? colors ?? prefs.colors;
  const look = mode === 'original' || broken ? 'original' : ok && supportsDark(ok.html!) ? 'own' : 'dark';

  const measure = useCallback(() => {
    const f = frame.current, doc = f?.contentDocument, win = f?.contentWindow, pane = box.current?.clientWidth ?? 0;
    if (!f || !doc || !win) return;
    const { root, body } = frameDom(doc);
    if (!body) return;
    f.style.width = `${pane}px`; f.style.transform = '';
    const width = Math.max(root.scrollWidth, body.scrollWidth);
    const size = fit(width, 0, pane);
    f.style.width = `${size.width}px`;
    const s = win.getComputedStyle(body);
    // The root box also holds margins that collapse through the body (a first h1, a last p).
    const height = Math.ceil(Math.max(body.scrollHeight + (Number.parseFloat(s.marginTop) || 0) + (Number.parseFloat(s.marginBottom) || 0), root.getBoundingClientRect().height));
    const done = fit(width, height, pane);
    f.style.height = `${done.height}px`;
    f.style.transform = done.scale < 1 ? `scale(${done.scale})` : '';
    box.current!.style.height = `${done.outer}px`;
  }, []);
  useEffect(() => {
    if (!box.current || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => measure()); ro.observe(box.current); return () => ro.disconnect();
  }, [measure, ok]);
  // D3: set up once the frame's document is parsed (DOMContentLoaded) or after 1.5 s, never on the load event, which
  // waits for every image; late images resize the frame as they arrive.
  const frameKey = ok && !plain ? `${message.id}:${look}:${images ? 1 : 0}` : null;
  useEffect(() => {
    if (!frameKey) return;
    const start = Date.now();
    const t = setInterval(() => {
      const f = frame.current, doc = f?.contentDocument, win = f?.contentWindow as (Window & typeof globalThis) | null | undefined;
      if (!f || !doc || !win) return;
      try {
        const dom = frameDom(doc);
        if (!readyToShow({ url: dom.url, readyState: dom.readyState, hasBody: !!dom.body, elapsed: Date.now() - start })) return;
        clearInterval(t);
        if (!setupFrame(win, doc, look, { onKey: (e) => forwardKey(e, editor.current), onResize: measure })) { setBroken(true); return; }
      } catch { clearInterval(t); if (look === 'dark') { setBroken(true); return; } }
      try { measure(); } catch { /* sized again by the next resize */ }
      f.dataset.ready = '';
    }, 30);
    return () => clearInterval(t);
  }, [frameKey]);

  if (!answer) return <p className="text-caption-sm-regular text-tertiary">Loading message…</p>;
  if (!ok) return <PlainBody message={message} gmail={!bare} />;
  const sender = message.from.name ?? message.from.email;
  return <div className="btd-mail-html-wrap">
    {!bare && <div className="btd-mail-html-bar">
      {plain ? <Button tone="quiet" onClick={() => setPlain(false)}>HTML</Button> : <>
        {mode === 'original' ? <Button tone="quiet" onClick={() => setColors('dark')}>Dark</Button>
          : <Button tone="quiet" onClick={() => setColors('original')}>Original colors</Button>}
        <Button tone="quiet" onClick={() => setPlain(true)}>Plain text</Button>
      </>}
    </div>}
    {plain ? <PlainBody message={message} /> : <>
      {!images && ok.images > 0 && <p role="status" className="btd-mail-images text-caption-sm-regular text-secondary">
        <span>Images hidden</span><span aria-hidden> · </span>
        {bare ? <Button tone="quiet" onClick={() => setShown(true)}>Show</Button> : <>
        <Button tone="quiet" onClick={() => setShown(true)}>Show images</Button><span aria-hidden> · </span>
        <Button tone="quiet" onClick={() => { setAlwaysImages(message.from.email); setShown(true); }}>{`Always for ${message.from.email}`}</Button></>}
      </p>}
      {broken && <p role="status" className="text-caption-sm-regular text-tertiary">Shown in original colors</p>}
      <div ref={box} className="btd-mail-html" data-colors={look} data-no-tip="">
        <iframe key={`${look}:${images ? 1 : 0}`} ref={frame} data-colors={look} title={`Mail from ${sender}: ${message.subject || '(no subject)'}`}
          sandbox={SANDBOX} referrerPolicy="no-referrer" srcDoc={srcdocFor(look === 'dark' ? ok.html! : forceScheme(ok.html!, look === 'own' ? 'dark' : 'light'))} onLoad={measure} />
      </div>
    </>}
  </div>;
}
