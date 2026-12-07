// Card 26: outgoing mail as MIME, and a small MIME reader for fake Gmail and tests.
// Plain text alone stays today's single text/plain part; HTML adds multipart/alternative; files wrap it in multipart/mixed.
import { randomBytes } from 'node:crypto';
import type { Address } from '../../../shared/lib/mail';

export type OutFile = { name: string; type: string; data: Uint8Array };
export type Outgoing = { from: string | null; to: Address[]; cc: Address[]; bcc: Address[]; subject: string; text: string; html?: string | null; files?: OutFile[];
  inReplyTo?: string; references?: string };

/** RFC 2047 for anything outside printable ASCII. */
const word = (s: string) => /^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s).toString('base64')}?=`;
const mailbox = (a: Address) => !a.name ? a.email : /^[\x20-\x7e]*$/.test(a.name) ? `"${a.name.replace(/["\\]/g, '\\$&')}" <${a.email}>` : `${word(a.name)} <${a.email}>`;
const base64 = (data: string | Uint8Array) => Buffer.from(data).toString('base64').replace(/.{76}(?!$)/g, '$&\r\n');
/** RFC 2231 and RFC 6266: an ASCII fallback, then the UTF-8 name percent encoded. */
export function fileParams(name: string) {
  const star = encodeURIComponent(name).replace(/['()*!]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `filename="${name.replace(/[^\x20-\x7e]|["\\]/g, '_')}"; filename*=UTF-8''${star}`;
}
/** A content type safe to put in a header, else application/octet-stream. */
export const safeType = (t: string) => /^[a-z0-9][\w.+-]*\/[\w.+-]+$/i.test(t) ? t.toLowerCase() : 'application/octet-stream';

type Part = { headers: string[]; body: string };
const leaf = (type: string, data: string | Uint8Array, extra: string[] = []): Part => ({ headers: [`Content-Type: ${type}`, 'Content-Transfer-Encoding: base64', ...extra], body: base64(data) });
function multi(kind: string, parts: Part[]): Part {
  const b = `btd-${randomBytes(12).toString('hex')}`;
  return { headers: [`Content-Type: multipart/${kind}; boundary="${b}"`], body: `${parts.map((p) => `--${b}\r\n${p.headers.join('\r\n')}\r\n\r\n${p.body}\r\n`).join('')}--${b}--` };
}

/** The message as Gmail's raw (base64url). Gmail reads Bcc and leaves it out of what it delivers. */
export function buildMime(m: Outgoing) {
  const list = (a: Address[]) => a.map(mailbox).join(', ');
  const crlf = (s: string) => s.replace(/\r?\n/g, '\r\n');
  let root = leaf('text/plain; charset=UTF-8', crlf(m.text));
  if (m.html) root = multi('alternative', [root, leaf('text/html; charset=UTF-8', crlf(m.html))]);
  if (m.files?.length) root = multi('mixed', [root, ...m.files.map((f) => leaf(safeType(f.type), f.data, [`Content-Disposition: attachment; ${fileParams(f.name)}`]))]);
  const headers = [m.from ? `From: ${m.from}` : '', m.to.length ? `To: ${list(m.to)}` : '', m.cc.length ? `Cc: ${list(m.cc)}` : '', m.bcc.length ? `Bcc: ${list(m.bcc)}` : '',
    `Subject: ${word(m.subject)}`, m.inReplyTo ? `In-Reply-To: ${m.inReplyTo}` : '', m.references ? `References: ${m.references}` : '', 'MIME-Version: 1.0', ...root.headers].filter(Boolean);
  return Buffer.from(`${headers.join('\r\n')}\r\n\r\n${root.body}`).toString('base64url');
}

export type MimeNode = { headers: Record<string, string>; type: string; filename: string | null; body: Buffer; parts: MimeNode[] };
/** Header parameters (boundary, name, filename, filename*). */
function params(value: string) {
  const out: Record<string, string> = {};
  for (const m of value.matchAll(/;\s*([\w*-]+)\s*=\s*("(?:[^"\\]|\\.)*"|[^;]*)/g)) out[m[1]!.toLowerCase()] = m[2]!.trim().replace(/^"|"$/g, '').replace(/\\(.)/g, '$1');
  return out;
}
/** A MIME message as text (bytes as latin1, so base64 and 8 bit bodies stay exact). */
export function parseMime(raw: string): MimeNode {
  const cut = raw.search(/\r?\n\r?\n/);
  const head = cut < 0 ? raw : raw.slice(0, cut), rest = cut < 0 ? '' : raw.slice(cut).replace(/^\r?\n\r?\n/, '');
  const headers: Record<string, string> = {};
  for (const line of head.replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/)) { const i = line.indexOf(':'); if (i > 0) headers[line.slice(0, i).trim().toLowerCase()] = line.slice(i + 1).trim(); }
  const ct = headers['content-type'] ?? 'text/plain', type = ct.split(';')[0]!.trim().toLowerCase(), p = { ...params(ct), ...params(headers['content-disposition'] ?? '') };
  const star = p['filename*']?.match(/^utf-8''(.*)$/i)?.[1];
  const filename = star ? decodeURIComponent(star) : p.filename ?? p.name ?? null;
  if (type.startsWith('multipart/') && p.boundary) {
    const chunks = rest.split(`--${p.boundary}`).slice(1);
    const parts = chunks.filter((c) => !c.startsWith('--')).map((c) => parseMime(c.replace(/^\r?\n/, '').replace(/\r?\n$/, '')));
    return { headers, type, filename, body: Buffer.alloc(0), parts };
  }
  const body = /base64/i.test(headers['content-transfer-encoding'] ?? '') ? Buffer.from(rest.replace(/\s+/g, ''), 'base64') : Buffer.from(rest, 'latin1');
  return { headers, type, filename, body, parts: [] };
}
