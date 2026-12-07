/**
 * Card 27: rich writing helpers. The editor's HTML as plain text, the quoted original as a
 * blockquote, where the signature goes, file sizes against Gmail's 25 MB, which received files
 * get a chip, and the suggestion list's keys. Pure (DOMParser only), so tested.
 */
import { parseAddresses } from './composeModel';

export const ATTACH_LIMIT = 25 * 1024 * 1024;
export const OVER_LIMIT = "Over Gmail's 25 MB limit";
export type FileInfo = { id: string; name: string; type: string; size: number; inline: boolean; cid: string | null; url?: string };

export const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Plain text as paragraphs: a blank line starts one, a single newline is a break. */
export function textToHtml(text: string): string {
  return text.split(/\n{2,}/).filter((p) => p.length).map((p) => `<p>${p.split('\n').map(escapeHtml).join('<br>')}</p>`).join('');
}

const BLOCK = new Set(['P', 'DIV', 'UL', 'OL', 'BLOCKQUOTE', 'PRE', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'TABLE']);
function inline(node: Node): string {
  if (node.nodeType === 3) return node.textContent ?? '';
  if (!(node instanceof Element)) return '';
  if (node.tagName === 'BR') return '\n';
  const text = [...node.childNodes].map(inline).join('');
  const href = node.tagName === 'A' ? node.getAttribute('href') : null;
  return href && href !== text && !/^mailto:/i.test(href) ? `${text} (${href})` : text;
}
/** Blocks of a container, each a string, joined by the caller. */
function blocks(parent: Node): string[] {
  const out: string[] = []; let run = '';
  const flush = () => { if (run.trim()) out.push(run.replace(/^\n+|\n+$/g, '')); run = ''; };
  for (const node of parent.childNodes) {
    if (!(node instanceof Element) || !BLOCK.has(node.tagName)) { run += inline(node); continue; }
    flush();
    if (node.tagName === 'UL' || node.tagName === 'OL') {
      const items = [...node.children].filter((c) => c.tagName === 'LI');
      out.push(items.map((li, i) => `${node.tagName === 'OL' ? `${i + 1}.` : '-'} ${blocks(li).join('\n')}`).join('\n'));
    } else if (node.tagName === 'BLOCKQUOTE') out.push(blocks(node).join('\n\n').split('\n').map((l) => l ? `> ${l}` : '>').join('\n'));
    else { const inner = node.tagName === 'P' || node.tagName === 'PRE' ? [inline(node)] : blocks(node); const t = inner.join('\n\n'); if (t.trim()) out.push(t); }
  }
  flush();
  return out;
}
/** The text part a reader without HTML sees; the server builds its own from the same HTML. */
export function htmlToText(html: string): string {
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
  return blocks(doc.body).join('\n\n').replace(/ /g, ' ').trim();
}

/** The original under a reply ("On … wrote:" then "> " lines) or a forward (header block, body), as a blockquote. */
export function quoteToHtml(quote: string): string {
  if (!quote) return '';
  const lines = quote.split('\n');
  if (lines.length > 1 && lines.slice(1).every((l) => l.startsWith('>'))) {
    return `<p>${escapeHtml(lines[0]!)}</p><blockquote>${textToHtml(lines.slice(1).map((l) => l.replace(/^> ?/, '')).join('\n'))}</blockquote>`;
  }
  return `<blockquote>${textToHtml(quote)}</blockquote>`;
}

/** The message: what was written, then the signature (unless switched off), then the quoted original. */
export function messageHtml({ body, signature, quote }: { body: string; signature: string | null; quote: string }): string {
  const sig = signature && signature.replace(/<[^>]*>/g, '').trim() ? `<div data-signature=""><p>-- </p>${signature}</div>` : '';
  return `${body}${sig}${quoteToHtml(quote)}`;
}

export function formatSize(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${Math.round(n / 1024 / 102.4) / 10} MB`;
}
/** Whether adding a file of this size puts the message over 25 MB. */
export const overLimit = (sizes: number[], add: number) => sizes.reduce((a, b) => a + b, 0) + add > ATTACH_LIMIT;

/** Received files with a chip: inline cid images already show in the mail, so only those with a file name repeat. */
export const chipsShown = <T extends FileInfo>(files: T[] = []) => files.filter((f) => !f.inline || !!f.name);
const PREVIEW = /^(image\/(png|gif|jpeg|webp)|application\/pdf)$/;
/** Types the server shows inline (card 26 B, sniffed there too); every other file downloads. */
export const previewable = (f: { type: string }) => PREVIEW.test(f.type.toLowerCase());

/** A key in a recipient field with suggestions open: the new highlighted index, a pick or a close; null when not ours. */
export function suggestKey(key: string, index: number, count: number): { index: number; pick?: true; close?: true } | null {
  if (!count) return null;
  if (key === 'ArrowDown') return { index: (index + 1) % count };
  if (key === 'ArrowUp') return { index: (index - 1 + count) % count };
  if ((key === 'Enter' || key === 'Tab') && index >= 0) return { index, pick: true };
  if (key === 'Escape') return { index: -1, close: true };
  return null;
}

/** Pasted text that is a list of valid addresses, as chips; anything else is typed text. */
export function pastedAddresses(text: string): string[] | null {
  const list = parseAddresses(text);
  return list.length && list.every((a) => a.valid) ? list.map((a) => a.text) : null;
}
