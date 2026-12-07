/**
 * Card 27: files. Chips under a received message (icon by type, name, size, download; images show
 * a thumbnail from the inline route), a preview layer for images and PDFs (a PDF in a sandboxed
 * frame with no scripts), and the editor's chips for uploads and forwarded files. Links use the
 * signed URLs of card 26 B, which load without a token; the server decides what may show inline.
 */
import { useEffect, useRef } from 'react';
import { formatSize, previewable, type FileInfo } from './rich';

const KIND: [RegExp, string][] = [[/^image\//, 'IMG'], [/pdf$/, 'PDF'], [/(zip|compressed|tar|gzip)/, 'ZIP'], [/^text\//, 'TXT'], [/(sheet|excel|csv)/, 'XLS'],
  [/(word|document)/, 'DOC'], [/(presentation|powerpoint)/, 'PPT'], [/^(audio|video)\//, 'AV']];
const kind = (type: string) => KIND.find(([r]) => r.test(type.toLowerCase()))?.[1] ?? 'FILE';
export const inlineUrl = (url: string) => `${url}${url.includes('?') ? '&' : '?'}inline=1`;
const THUMB = /^image\/(png|gif|jpeg|webp)$/;

export function FileChips({ files, href, onPreview }: { files: FileInfo[]; href: (f: FileInfo) => string; onPreview: (index: number) => void }) {
  if (!files.length) return null;
  return <ul aria-label="Files" className="btd-mail-files">
    {files.map((f, i) => <li key={f.id} className="btd-mail-file">
      {THUMB.test(f.type.toLowerCase()) ? <img className="btd-mail-file-icon" alt={f.name} src={inlineUrl(href(f))} loading="lazy" referrerPolicy="no-referrer" />
        : <span className="btd-mail-file-icon" aria-hidden>{kind(f.type)}</span>}
      {previewable(f) ? <button type="button" className="btd-mail-file-name" aria-label={`Preview ${f.name}`} onClick={() => onPreview(i)}>{f.name || 'Untitled'}</button>
        : <span className="btd-mail-file-name">{f.name || 'Untitled'}</span>}
      <span className="btd-mail-file-size">{formatSize(f.size)}</span>
      <a className="btd-mail-file-get" href={href(f)} download={f.name || true} aria-label={`Download ${f.name}`} rel="noopener noreferrer">↓</a>
    </li>)}
  </ul>;
}

/** The preview layer: Escape closes, left and right arrows move through the message's files. */
export function Preview({ files, index, href, onIndex, onClose }: { files: FileInfo[]; index: number; href: (f: FileInfo) => string; onIndex: (i: number) => void; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const back = useRef<Element | null>(document.activeElement);
  useEffect(() => { box.current?.focus(); const was = back.current; return () => { if (was instanceof HTMLElement) was.focus(); }; }, []);
  const f = files[index]!;
  const step = (d: number) => onIndex((index + d + files.length) % files.length);
  return <div className="btd-mail-preview-scrim" onClick={onClose}>
    <div ref={box} role="dialog" aria-modal="true" aria-label={f.name || 'Untitled'} tabIndex={-1} className="btd-mail-preview" onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (e.key === 'Escape') onClose(); else if (e.key === 'ArrowRight') step(1); else if (e.key === 'ArrowLeft') step(-1); else return;
        e.preventDefault(); e.stopPropagation();
      }}>
      <header className="btd-mail-compose-bar">
        <h2 className="truncate text-body-sm-medium text-primary flex-1">{f.name || 'Untitled'} <span className="text-tertiary">{formatSize(f.size)}{files.length > 1 ? ` · ${index + 1} of ${files.length}` : ''}</span></h2>
        {files.length > 1 && <><button type="button" className="btd-button btd-button-quiet" aria-label="Previous file" onClick={() => step(-1)}>←</button>
          <button type="button" className="btd-button btd-button-quiet" aria-label="Next file" onClick={() => step(1)}>→</button></>}
        <a className="btd-button btd-button-secondary" href={href(f)} download={f.name || true} rel="noopener noreferrer">Download</a>
        <button type="button" className="btd-button btd-button-quiet" onClick={onClose}>Close</button>
      </header>
      <div className="btd-mail-preview-body">
        {!previewable(f) ? <p className="text-secondary">No preview for this file. Download it to open it.</p>
          : f.type.toLowerCase() === 'application/pdf' ? <>
            <iframe title={f.name} sandbox="" referrerPolicy="no-referrer" src={inlineUrl(href(f))} />
            {/* The frame runs no scripts, so some browsers (Chrome among them) show no PDF viewer in it. */}
            <p className="text-caption-sm-regular text-tertiary">No preview showing? Download opens the PDF.</p></>
          : <img alt={f.name} src={inlineUrl(href(f))} referrerPolicy="no-referrer" />}
      </div>
    </div>
  </div>;
}

export type UploadChip = { key: string; name: string; size: number; progress?: number; error?: string; id?: string; kept?: boolean };
/** The editor's files: uploading (progress), uploaded, forwarded (kept) or refused (error, never uploaded). */
export function UploadChips({ items, onRemove }: { items: UploadChip[]; onRemove: (c: UploadChip) => void }) {
  if (!items.length) return null;
  return <ul aria-label="Attachments" className="btd-mail-files">
    {items.map((c) => <li key={c.key} className="btd-mail-file" data-error={c.error ? '' : undefined}>
      <span className="btd-mail-file-name">{c.name}</span>
      <span className="btd-mail-file-size">{formatSize(c.size)}</span>
      {c.error ? <span className="btd-mail-file-error" role="alert">{c.error}</span>
        : !c.id && !c.kept && <progress aria-label={`Uploading ${c.name}`} max={1} value={c.progress ?? 0} />}
      <button type="button" className="btd-mail-file-get" aria-label={`Remove ${c.name}`} onClick={() => onRemove(c)}>×</button>
    </li>)}
  </ul>;
}
