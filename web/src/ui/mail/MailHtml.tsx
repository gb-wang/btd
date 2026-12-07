/**
 * Card 25: one HTML message in a locked frame (html.ts): sanitized by the server, CSP and sandbox here,
 * dark by default (darkColor.ts), fit to the pane, images through btd's proxy or Ask first, and the
 * Mail keys still work after a click inside it.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '../primitives';
import { SANDBOX, alwaysImagesFor, darken, fit, forceScheme, forwardKey, htmlPrefs, setAlwaysImages, srcdocFor, supportsDark } from './html';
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
    {gmail && <a className="btd-button btd-button-quiet justify-self-start" href={gmailUrl(message.threadId)} target="_blank" rel="noopener noreferrer">Open in Gmail ↗</a>}
  </>;
}

export function MailHtml({ api, message, editorOpen }: { api: Api; message: MailMessage; editorOpen: boolean }) {
  const [prefs, setPrefs] = useState(htmlPrefs);
  const [colors, setColors] = useState<'dark' | 'original' | null>(null);
  const [plain, setPlain] = useState(false);
  const [shown, setShown] = useState(false);
  const [answer, setAnswer] = useState<HtmlAnswer | 'error' | null>(null);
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
  const mode = colors ?? prefs.colors;
  const look = mode === 'original' ? 'original' : ok && supportsDark(ok.html!) ? 'own' : 'dark';

  const measure = useCallback(() => {
    const f = frame.current, doc = f?.contentDocument, pane = box.current?.clientWidth ?? 0;
    if (!f || !doc?.body) return;
    f.style.width = `${pane}px`; f.style.transform = '';
    const width = Math.max(doc.documentElement.scrollWidth, doc.body.scrollWidth);
    const size = fit(width, 0, pane);
    f.style.width = `${size.width}px`;
    const s = doc.defaultView!.getComputedStyle(doc.body);
    // The root box also holds margins that collapse through the body (a first h1, a last p).
    const height = Math.ceil(Math.max(doc.body.scrollHeight + (Number.parseFloat(s.marginTop) || 0) + (Number.parseFloat(s.marginBottom) || 0), doc.documentElement.getBoundingClientRect().height));
    const done = fit(width, height, pane);
    f.style.height = `${done.height}px`;
    f.style.transform = done.scale < 1 ? `scale(${done.scale})` : '';
    box.current!.style.height = `${done.outer}px`;
  }, []);
  useEffect(() => {
    if (!box.current || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => measure()); ro.observe(box.current); return () => ro.disconnect();
  }, [measure, ok]);
  const loaded = () => {
    const doc = frame.current?.contentDocument;
    if (!doc?.body) return;
    if (look === 'dark') darken(doc); else doc.documentElement.style.setProperty('color-scheme', look === 'own' ? 'dark' : 'light', 'important');
    doc.addEventListener('keydown', (e) => forwardKey(e, editor.current));
    for (const img of doc.querySelectorAll('img')) if (!img.complete) { img.addEventListener('load', measure); img.addEventListener('error', measure); }
    const View = doc.defaultView as (Window & { ResizeObserver?: typeof ResizeObserver }) | null;
    const RO = View?.ResizeObserver ?? (typeof ResizeObserver === 'undefined' ? undefined : ResizeObserver);
    if (RO) new RO(() => measure()).observe(doc.body);
    measure();
    frame.current!.dataset.ready = '';
  };

  if (!answer) return <p className="text-caption-sm-regular text-tertiary">Loading message…</p>;
  if (!ok) return <PlainBody message={message} gmail />;
  const sender = message.from.name ?? message.from.email;
  return <div className="btd-mail-html-wrap">
    <div className="btd-mail-html-bar">
      {plain ? <Button tone="quiet" onClick={() => setPlain(false)}>HTML</Button> : <>
        {mode === 'original' ? <Button tone="quiet" onClick={() => setColors('dark')}>Dark</Button>
          : <Button tone="quiet" onClick={() => setColors('original')}>Original colors</Button>}
        <Button tone="quiet" onClick={() => setPlain(true)}>Plain text</Button>
      </>}
    </div>
    {plain ? <PlainBody message={message} /> : <>
      {!images && ok.images > 0 && <p role="status" className="btd-mail-images text-caption-sm-regular text-secondary">
        <span>Images hidden</span><span aria-hidden> · </span>
        <Button tone="quiet" onClick={() => setShown(true)}>Show images</Button><span aria-hidden> · </span>
        <Button tone="quiet" onClick={() => { setAlwaysImages(message.from.email); setShown(true); }}>{`Always for ${message.from.email}`}</Button>
      </p>}
      <div ref={box} className="btd-mail-html" data-colors={look} data-no-tip="">
        <iframe key={`${look}:${images ? 1 : 0}`} ref={frame} data-colors={look} title={`Mail from ${sender}: ${message.subject || '(no subject)'}`}
          sandbox={SANDBOX} referrerPolicy="no-referrer" srcDoc={srcdocFor(look === 'dark' ? ok.html! : forceScheme(ok.html!, look === 'own' ? 'dark' : 'light'))} onLoad={loaded} />
      </div>
    </>}
  </div>;
}
