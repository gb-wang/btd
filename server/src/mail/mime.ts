// Card 26: outgoing mail as MIME, and a small MIME reader for fake Gmail and tests.
// Plain text alone stays today's single text/plain part; HTML adds multipart/alternative; files wrap it in multipart/mixed.
import { randomBytes } from 'node:crypto';
import type { Address } from '../../../shared/lib/mail';

export type OutFile = { name: string; type: string; data: Uint8Array };
export type Outgoing = { from: string | null; to: Address[]; cc: Address[]; bcc: Address[]; subject: string; text: string; html?: string | null; files?: OutFile[];
  inReplyTo?: string; references?: string; /** Card 39: btd's own Message-ID, so a retry can find the message in Sent. */ messageId?: string };

/** RFC 2047 for anything outside printable ASCII, in encoded words of whole characters that fit a folded line (card 28). */
function word(s: string) {
  if (/^[\x20-\x7e]*$/.test(s)) return s;
  const out: string[] = [];
  let cur = '';
  for (const ch of s) {
    if (Buffer.byteLength(cur + ch) > 45) { out.push(cur); cur = ''; }
    cur += ch;
  }
  return [...out, cur].map((w) => `=?UTF-8?B?${Buffer.from(w).toString('base64')}?=`).join(' ');
}
/** Card 28: a header folded at spaces so lines stay within 78 characters (RFC 5322); unfolding gives the value back. */
export function fold(line: string) {
  const out: string[] = [];
  let cur = '';
  for (const token of line.split(' ')) {
    if (cur && cur.length + 1 + token.length > 78) { out.push(cur); cur = token; } else cur = cur ? `${cur} ${token}` : token;
  }
  return [...out, cur].join('\r\n ');
}
/** Card 28: bidi controls and invisible format characters, removed from every file name (stored, listed and sent). */
export const safeName = (name: string) => name.replace(/[\u200E\u200F\u202A-\u202E\u2066-\u2069\u061C]/g, '');
const ascii = (name: string) => name.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^\x20-\x7e]|["\\]/g, '_');
const mailbox = (a: Address) => !a.name ? a.email : /^[\x20-\x7e]*$/.test(a.name) ? `"${a.name.replace(/["\\]/g, '\\$&')}" <${a.email}>` : `${word(a.name)} <${a.email}>`;
const base64 = (data: string | Uint8Array) => Buffer.from(data).toString('base64').replace(/.{76}(?!$)/g, '$&\r\n');
/** RFC 2231 and RFC 6266: an ASCII fallback, then the UTF-8 name percent encoded. */
const pct = (s: string) => encodeURIComponent(s).replace(/['()*!]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
export function fileParams(name: string) {
  const clean = safeName(name);
  return `filename="${ascii(clean)}"; filename*=UTF-8''${pct(clean)}`;
}
/** In MIME: the ASCII fallback (kept short, with its extension) and RFC 2231 continuations of whole characters, so every line folds. */
function mimeFileParams(name: string) {
  const clean = safeName(name), fallback = ascii(clean), ext = fallback.match(/\.[\w-]{1,10}$/)?.[0] ?? '';
  const parts: string[] = [];
  let cur = '';
  for (const ch of clean) { if ((cur + pct(ch)).length > 54) { parts.push(cur); cur = ''; } cur += pct(ch); }
  parts.push(cur);
  const star = parts.length === 1 ? [`filename*=UTF-8''${parts[0]}`] : parts.map((p, i) => `filename*${i}*=${i ? '' : "UTF-8''"}${p}`);
  return [`filename="${fallback.length > 60 ? fallback.slice(0, 60 - ext.length) + ext : fallback}"`, ...star].join('; ');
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
  if (m.files?.length) root = multi('mixed', [root, ...m.files.map((f) => leaf(safeType(f.type), f.data, [fold(`Content-Disposition: attachment; ${mimeFileParams(f.name)}`)]))]);
  const headers = [m.from ? `From: ${m.from}` : '', m.to.length ? `To: ${list(m.to)}` : '', m.cc.length ? `Cc: ${list(m.cc)}` : '', m.bcc.length ? `Bcc: ${list(m.bcc)}` : '',
    `Subject: ${word(m.subject)}`, m.inReplyTo ? `In-Reply-To: ${m.inReplyTo}` : '', m.references ? `References: ${m.references}` : '', m.messageId ? `Message-ID: ${m.messageId}` : '', 'MIME-Version: 1.0', ...root.headers].filter(Boolean).map(fold);
  return Buffer.from(`${headers.join('\r\n')}\r\n\r\n${root.body}`).toString('base64url');
}

export type MimeNode = { headers: Record<string, string>; type: string; filename: string | null; body: Buffer; parts: MimeNode[] };
/** Header parameters (boundary, name, filename, filename*). */
function params(value: string) {
  const out: Record<string, string> = {};
  for (const m of value.matchAll(/;\s*([\w*-]+)\s*=\s*("(?:[^"\\]|\\.)*"|[^;]*)/g)) out[m[1]!.toLowerCase()] = m[2]!.trim().replace(/^"|"$/g, '').replace(/\\(.)/g, '$1');
  // RFC 2231 continuations (name*0*, name*1*...) join into name*.
  const cont = Object.keys(out).map((k) => k.match(/^(.+)\*(\d+)\*?$/)).filter((m) => m !== null).sort((a, b) => Number(a[2]) - Number(b[2]));
  for (const m of cont) out[`${m[1]}*`] = (m[2] === '0' ? '' : out[`${m[1]}*`] ?? '') + out[m[0]];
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
