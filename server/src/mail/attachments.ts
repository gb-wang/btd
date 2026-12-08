// Card 26: attachments both ways. Received files: metadata from Gmail's parts (no bytes kept), streamed from Gmail with headers that keep them inert.
// Uploads for writing wait in the data directory's uploads folder (0700), named by a random id, tied to the account, until sent or for 24 h.
import type { Database } from 'bun:sqlite';
import { randomBytes } from 'node:crypto';
import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Attachment } from '../../../shared/lib/mail';
import { HttpError } from '../contract';
import type { GmailPart } from './fixtures';
import { fileParams, safeName, safeType } from './mime';

/** Gmail's limit, per message: new uploads plus kept (forwarded or draft) files. */
export const ATTACH_MAX = 25 * 1024 * 1024;
export const OVER_LIMIT = "Attachments are over Gmail's 25 MB limit";
export const UPLOAD_TTL_MS = 24 * 3600_000;
export const ATTACHMENT_CSP = "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox";
/** On every answer of the attachment route, errors too. */
export const ATTACHMENT_HEADERS = { 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': ATTACHMENT_CSP, 'Cache-Control': 'private, max-age=3600' };
/** Shown in the browser only when the first bytes say the same type; anything else (SVG, HTML, XML too) downloads. */
const INLINE = new Set(['image/png', 'image/gif', 'image/jpeg', 'image/webp', 'application/pdf']);

/** Each part with a filename or an attachmentId (unnamed text bodies aside). The id is btd's own: p plus Gmail's partId, stable across fetches. */
export function attachmentsOf(p: GmailPart, out: Attachment[] = []): Attachment[] {
  const header = (name: string) => p.headers?.find((h) => h.name.toLowerCase() === name)?.value ?? '';
  const type = p.mimeType.toLowerCase();
  if (!type.startsWith('multipart/') && (p.filename || (p.body.attachmentId && !/^text\/(plain|html)$/.test(type)))) {
    const cid = header('content-id').trim().replace(/^<|>$/g, '') || null, disposition = header('content-disposition').trim().toLowerCase();
    out.push({ id: `p${p.partId}`, name: safeName(p.filename).trim() || 'attachment', type, size: p.body.size, inline: disposition.startsWith('inline') || (!!cid && !disposition.startsWith('attachment')), cid });
  }
  for (const c of p.parts ?? []) attachmentsOf(c, out);
  return out;
}

/** The type the first bytes show, for the types btd may show inline. */
export function sniff(b: Uint8Array) {
  const s = Buffer.from(b.subarray(0, 12)), ascii = s.toString('latin1');
  if (s.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (ascii.startsWith('GIF87a') || ascii.startsWith('GIF89a')) return 'image/gif';
  if (s[0] === 0xff && s[1] === 0xd8 && s[2] === 0xff) return 'image/jpeg';
  if (ascii.startsWith('RIFF') && ascii.slice(8, 12) === 'WEBP') return 'image/webp';
  if (ascii.startsWith('%PDF-')) return 'application/pdf';
  return null;
}
/** inline=1 shows a sniffed image or PDF; everything else is an octet-stream download. */
export function attachmentResponse(bytes: Uint8Array, a: { name: string; type: string }, inline: boolean) {
  const declared = a.type === 'image/jpg' ? 'image/jpeg' : a.type, show = inline && INLINE.has(declared) && sniff(bytes) === declared;
  // Card 28: Chrome shows no PDF under a CSP sandbox, so a sniffed PDF opened inline (its own tab) goes without that one directive.
  const csp = show && declared === 'application/pdf' ? { 'Content-Security-Policy': ATTACHMENT_CSP.replace('; sandbox', '') } : {};
  return new Response(bytes as BodyInit, { headers: { ...ATTACHMENT_HEADERS, ...csp, 'Content-Type': show ? declared : 'application/octet-stream',
    'Content-Disposition': `${show ? 'inline' : 'attachment'}; ${fileParams(a.name)}` } });
}
export const attachmentError = (e: HttpError) => Response.json({ error: e.message }, { status: e.status, headers: ATTACHMENT_HEADERS });

export type Upload = { id: string; name: string; type: string; size: number };
/** A file name as the user's, minus path separators and control characters. */
/** Card 28: a blank name becomes "attachment" plus the extension of its type. */
const EXT: Record<string, string> = { 'application/pdf': 'pdf', 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'text/plain': 'txt', 'application/zip': 'zip', 'text/csv': 'csv' };
const cleanName = (name: string, type: string) => safeName(name).replace(/[\\/\x00-\x1f\x7f]/g, '_').trim().slice(0, 255) || (EXT[type] ? `attachment.${EXT[type]}` : 'attachment');

export class Uploads {
  /** Card 39 (audit 15): the folder is made with the first file, so a MailService that never takes one leaves nothing behind. */
  private made = false;
  constructor(private readonly db: Database, readonly dir: string, private readonly now: () => number) {
    db.exec('CREATE TABLE IF NOT EXISTS mail_uploads(id TEXT PRIMARY KEY,account INTEGER NOT NULL,name TEXT NOT NULL,type TEXT NOT NULL,size INTEGER NOT NULL,created_at INTEGER NOT NULL)');
  }
  async add(account: number, file: File): Promise<Upload> {
    if (file.size > ATTACH_MAX) throw new HttpError(413, OVER_LIMIT);
    // A part without a file name may also lose its type (Bun drops both): the first bytes say it then.
    const bytes = new Uint8Array(await file.arrayBuffer()), declared = safeType(file.type?.split(';')[0] ?? ''), type = declared === 'application/octet-stream' ? sniff(bytes) ?? declared : declared;
    const up = { id: randomBytes(16).toString('hex'), name: cleanName(file.name ?? '', type), type, size: file.size };
    if (!this.made) { mkdirSync(this.dir, { recursive: true, mode: 0o700 }); chmodSync(this.dir, 0o700); this.made = true; }
    writeFileSync(join(this.dir, up.id), bytes, { mode: 0o600 });
    this.db.query('INSERT INTO mail_uploads VALUES (?,?,?,?,?,?)').run(up.id, account, up.name, up.type, up.size, this.now());
    return up;
  }
  /** Only the account that made it; 404 for anyone else. */
  get(account: number, id: string): Upload {
    const row = this.db.query('SELECT id,name,type,size FROM mail_uploads WHERE id=? AND account=?').get(id, account) as Upload | null;
    if (!row) throw new HttpError(404, 'No such upload');
    return row;
  }
  read(up: Upload) { return readFileSync(join(this.dir, up.id)); }
  remove(account: number, id: string) {
    this.get(account, id);
    this.drop(id);
  }
  private drop(id: string) {
    rmSync(join(this.dir, id), { force: true });
    this.db.query('DELETE FROM mail_uploads WHERE id=?').run(id);
  }
  /** The timer: uploads older than 24 h go. */
  sweep() {
    for (const { id } of this.db.query('SELECT id FROM mail_uploads WHERE created_at<=?').all(this.now() - UPLOAD_TTL_MS) as { id: string }[]) this.drop(id);
  }
}
