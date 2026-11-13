/**
 * The composer: a message and its attachments. Any file attaches, by the picker, by
 * pasting, or by dropping it anywhere on the chat. Images travel inline; short text files
 * and long pasted text are inlined into the turn as `<file>` blocks the bot reads at once;
 * everything else is kept on btd's server and linked as `[Attached file: <url>]` for the bot
 * to fetch (the same conventions hermes-desktop uses). Enter sends, Shift+Enter breaks a
 * line; Stop ends a running turn and a note sent meanwhile becomes a steer.
 */
import { useEffect, useRef, useState, type DragEvent, type FormEvent, type KeyboardEvent } from 'react';
import { AttachOutline, CloseOutline, FileOutline, SendOutline, StopCircleOutline } from '@makeplane/propel/icons';
import type { BtdClient } from '../../api';
import { Button, IconButton } from '../primitives';
import { LoadingDots } from '../geist';
import { isActive, type LiveRun } from './model';
import { textPreview } from './markdown';
import type { AgentsStore } from './store';

export type Attachment = { id: string; name: string; size: number; mime: string; kind: 'image' | 'text' | 'file'; dataUrl?: string; text?: string; blob?: Blob };

/** Images ride inside the turn, so Hermes's 10 MB request cap bounds them together. */
const MAX_IMAGE = 6 * 1024 * 1024, MAX_IMAGES_TOTAL = 8 * 1024 * 1024, MAX_ATTACHMENTS = 10;
/** Text this long or shorter is inlined; longer text is kept as a file the bot fetches. */
const INLINE_TEXT = 256 * 1024;
/** Pasted text at least this long becomes a file instead of filling the box. */
const PASTE_AS_FILE_CHARS = 1500, PASTE_AS_FILE_LINES = 20;
const TEXT_EXTENSIONS = new Set(['txt', 'md', 'markdown', 'log', 'csv', 'tsv', 'json', 'yaml', 'yml', 'toml', 'ini', 'xml', 'html', 'css', 'js', 'ts', 'tsx', 'jsx', 'py', 'rb', 'go', 'rs', 'java', 'c', 'h', 'cpp', 'hpp', 'sh', 'sql', 'swift', 'kt', 'php', 'diff', 'patch', 'env', 'cfg', 'conf']);

export const formatSize = (bytes: number) => bytes < 1024 ? `${bytes} B` : bytes < 1024 * 1024 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
const looksText = (bytes: Uint8Array) => { const n = Math.min(bytes.length, 4096); for (let i = 0; i < n; i++) if (bytes[i] === 0) return false; return true; };

/** The attachment a file becomes: an image inline, a small text file inlined, anything else kept and linked. */
export async function attachmentFor(file: File): Promise<Attachment> {
  const base = { id: crypto.randomUUID(), name: file.name || 'attachment', size: file.size, mime: file.type || 'application/octet-stream' };
  if (/^image\/(png|jpeg|gif|webp)$/.test(file.type) && file.size <= MAX_IMAGE) {
    const dataUrl = await new Promise<string>((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(String(r.result)); r.onerror = () => reject(r.error); r.readAsDataURL(file); });
    return { ...base, kind: 'image', dataUrl };
  }
  const extension = file.name.split('.').pop()?.toLowerCase() ?? '';
  if (file.size <= INLINE_TEXT && (file.type.startsWith('text/') || TEXT_EXTENSIONS.has(extension) || file.type === 'application/json')) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (looksText(bytes)) return { ...base, kind: 'text', mime: file.type || 'text/plain', text: new TextDecoder().decode(bytes) };
  }
  return { ...base, kind: 'file', blob: file };
}
/** Long pasted text as a text attachment. */
export function pastedTextAttachment(text: string, index: number): Attachment {
  return { id: crypto.randomUUID(), name: index ? `pasted-text-${index + 1}.txt` : 'pasted-text.txt', size: new TextEncoder().encode(text).length, mime: 'text/plain', kind: 'text', text };
}
export const shouldAttachPaste = (text: string) => text.length >= PASTE_AS_FILE_CHARS || text.split('\n').length > PASTE_AS_FILE_LINES;

/** The turn's text: the message, then inlined files, then links to kept files. */
export function composeMessage(text: string, attachments: Attachment[], links: Record<string, string>): string {
  const parts: string[] = [];
  if (text.trim()) parts.push(text);
  for (const a of attachments) if (a.kind === 'text' && a.text !== undefined) parts.push(`<file name="${a.name.replace(/"/g, "'")}" mime="${a.mime.replace(/"/g, '')}">\n${a.text}\n</file>`);
  const linked = attachments.filter((a) => a.kind === 'file' && links[a.id]).map((a) => `[Attached file: ${links[a.id]}]`);
  if (linked.length) parts.push(linked.join('\n'));
  return parts.join('\n\n');
}

type Props = { store: AgentsStore; api: () => BtdClient; run: LiveRun | null; profileName: string; profileLabel: string };

export function Composer({ store, api, run, profileName, profileLabel }: Props) {
  const [text, setText] = useState('');
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [warning, setWarning] = useState<string | null>(null);
  const [uploading, setUploading] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const active = isActive(run);
  const canSteer = active && !!run?.runId;
  useEffect(() => { const el = field.current; if (el) { el.style.height = 'auto'; el.style.height = `${Math.min(el.scrollHeight, 240)}px`; } }, [text]);

  const add = async (files: Iterable<File>) => {
    const list = [...files];
    if (!list.length) return;
    const next: Attachment[] = [];
    for (const file of list) {
      if (attachments.length + next.length >= MAX_ATTACHMENTS) { setWarning(`At most ${MAX_ATTACHMENTS} attachments per message.`); break; }
      if (!file.size) { setWarning(`${file.name || 'That file'} is empty.`); continue; }
      try { next.push(await attachmentFor(file)); } catch { setWarning(`${file.name} could not be read.`); }
    }
    setAttachments((list) => [...list, ...next]);
  };
  const addPastedText = (pasted: string) => setAttachments((list) => [...list, pastedTextAttachment(pasted, list.filter((a) => a.name.startsWith('pasted-text')).length)]);
  // Anything dropped on the chat attaches; the window listener covers the thread and the composer alike.
  useEffect(() => {
    let depth = 0;
    const enter = (e: globalThis.DragEvent) => { if (!e.dataTransfer?.types.includes('Files')) return; depth++; setDragging(true); };
    const leave = () => { depth = Math.max(0, depth - 1); if (!depth) setDragging(false); };
    const over = (e: globalThis.DragEvent) => { if (e.dataTransfer?.types.includes('Files')) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } };
    const drop = (e: globalThis.DragEvent) => { depth = 0; setDragging(false); if (!e.dataTransfer?.files.length) return; e.preventDefault(); void add(e.dataTransfer.files); };
    window.addEventListener('dragenter', enter); window.addEventListener('dragleave', leave); window.addEventListener('dragover', over); window.addEventListener('drop', drop);
    return () => { window.removeEventListener('dragenter', enter); window.removeEventListener('dragleave', leave); window.removeEventListener('dragover', over); window.removeEventListener('drop', drop); };
  }, [attachments.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const send = async (e?: FormEvent) => {
    e?.preventDefault();
    const value = text.trim();
    if (uploading) return;
    if (active) { if (canSteer && value) { void store.steer(value); setText(''); } return; }
    if (!value && !attachments.length) return;
    const images = attachments.filter((a) => a.kind === 'image');
    if (images.reduce((n, a) => n + a.size, 0) > MAX_IMAGES_TOTAL) { setWarning('Images add up to more than 8 MB; attach fewer at once.'); return; }
    const links: Record<string, string> = {};
    try {
      for (const a of attachments) {
        if (a.kind !== 'file' || !a.blob) continue;
        setUploading(a.name);
        links[a.id] = (await api().uploadAgentFile(profileName, a.blob, a.name)).url;
      }
    } catch (error) { setWarning(`Upload failed: ${error instanceof Error ? error.message : String(error)}`); setUploading(null); return; }
    setUploading(null);
    void store.send(composeMessage(value, attachments, links), images.map((a) => a.dataUrl!));
    setText(''); setAttachments([]); setWarning(null);
  };
  const key = (e: KeyboardEvent<HTMLTextAreaElement>) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); } };
  const paste = (e: React.ClipboardEvent) => {
    if (e.clipboardData.files.length) { e.preventDefault(); void add(e.clipboardData.files); return; }
    const pasted = e.clipboardData.getData('text/plain');
    if (pasted && shouldAttachPaste(pasted)) { e.preventDefault(); addPastedText(pasted); }
  };
  const stopDrag = (e: DragEvent) => e.preventDefault();

  return <form className="btd-composer" data-dragging={dragging || undefined} onSubmit={send} onPaste={paste} onDragOver={stopDrag}>
    {dragging && <div className="btd-dropzone" aria-hidden>Drop to attach</div>}
    {warning && <p className="btd-composer-warning" role="status">{warning} <button type="button" onClick={() => setWarning(null)}>Dismiss</button></p>}
    {attachments.length > 0 && <ul className="btd-composer-files" aria-label="Attachments">
      {attachments.map((a) => <li key={a.id} className="btd-chip" data-kind={a.kind}>
        {a.kind === 'image' ? <img src={a.dataUrl} alt="" /> : <FileOutline className="size-4 shrink-0" aria-hidden />}
        <span className="btd-chip-text"><span className="btd-chip-name">{a.name}</span>
          <span className="btd-chip-detail">{a.kind === 'text' && a.text ? textPreview(a.text, 2, 70) : formatSize(a.size)}{uploading === a.name ? ' · uploading…' : ''}</span></span>
        <IconButton label={`Remove ${a.name}`} onClick={() => setAttachments((list) => list.filter((x) => x.id !== a.id))}><CloseOutline /></IconButton>
      </li>)}
    </ul>}
    <div className="btd-composer-row">
      <label className="btd-composer-attach" title="Attach files"><AttachOutline className="size-4" aria-hidden /><span className="sr-only">Attach files</span>
        <input type="file" multiple hidden onChange={(e) => { void add(e.target.files ?? []); e.target.value = ''; }} /></label>
      <textarea ref={field} className="btd-field btd-textarea" rows={1} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={key} aria-label={`Message ${profileLabel}`}
        placeholder={active ? (canSteer ? `${profileLabel} is working… send a note mid-reply` : `${profileLabel} is working…`) : `Message ${profileLabel}`} />
      {active ? <Button tone="danger" aria-label="Stop the turn" onClick={() => void store.stop()}><StopCircleOutline className="size-4" aria-hidden /><span className="btd-wide-label hidden sm:inline">Stop</span></Button>
        : <Button tone="primary" type="submit" busy={!!uploading} disabled={!text.trim() && !attachments.length} aria-label="Send"><SendOutline className="size-4" aria-hidden /><span className="btd-wide-label hidden sm:inline">{uploading ? <LoadingDots size={3}>Uploading</LoadingDots> : 'Send'}</span></Button>}
    </div>
    <p className="btd-composer-hint">Enter sends, Shift+Enter for a new line. Drop, paste or attach files of any kind; long pasted text becomes a file.</p>
  </form>;
}
