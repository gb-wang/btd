/**
 * Message text as Hermes writes it, rendered safely: CommonMark and GFM through
 * markdown-it with HTML off, math through KaTeX with code protected first, fenced code
 * highlighted with a copy button, Mermaid drawn lazily under its strict security level,
 * Telegram `||spoilers||`, `•` bullets as list items, `MEDIA:/path` lines as media cards
 * and `[[audio_as_voice]]` as a voice note. Every result passes DOMPurify, including
 * Mermaid's SVG. Ported from the Hermes host's own chats viewer (docs/REFERENCE.md).
 */
import MarkdownIt from 'markdown-it';
import DOMPurify from 'dompurify';
import katex from 'katex';
import hljs from 'highlight.js/lib/core';
import bash from 'highlight.js/lib/languages/bash';
import c from 'highlight.js/lib/languages/c';
import cpp from 'highlight.js/lib/languages/cpp';
import css from 'highlight.js/lib/languages/css';
import diff from 'highlight.js/lib/languages/diff';
import go from 'highlight.js/lib/languages/go';
import ini from 'highlight.js/lib/languages/ini';
import java from 'highlight.js/lib/languages/java';
import javascript from 'highlight.js/lib/languages/javascript';
import json from 'highlight.js/lib/languages/json';
import markdown from 'highlight.js/lib/languages/markdown';
import python from 'highlight.js/lib/languages/python';
import rust from 'highlight.js/lib/languages/rust';
import sql from 'highlight.js/lib/languages/sql';
import swift from 'highlight.js/lib/languages/swift';
import typescript from 'highlight.js/lib/languages/typescript';
import xml from 'highlight.js/lib/languages/xml';
import yaml from 'highlight.js/lib/languages/yaml';

for (const [name, language] of Object.entries({ bash, sh: bash, zsh: bash, shell: bash, c, cpp, 'c++': cpp, css, diff, go, ini, toml: ini, java, javascript, js: javascript, jsx: javascript, json, markdown, md: markdown, python, py: python, rust, sql, swift, typescript, ts: typescript, tsx: typescript, xml, html: xml, yaml, yml: yaml })) {
  if (!hljs.getLanguage(name)) hljs.registerLanguage(name, language);
}

export const MEDIA_ATTR = 'data-btd-media';
export const VOICE_ATTR = 'data-btd-voice';
const MERMAID_ATTR = 'data-mermaid';
const MEDIA_LINE = /^[ \t]*MEDIA:(\/\S+)[ \t]*$/gm;
/** A text file inlined into a turn, as hermes-desktop and btd write it. */
const FILE_BLOCK = /<file name="([^"\n]*)"(?: mime="([^"\n]*)")?>\n?([\s\S]*?)\n?<\/file>/g;
/** A kept attachment the turn points at. */
const ATTACHED_LINE = /^[ \t]*\[Attached file: (https?:\/\/\S+?|\/\S+?)\][ \t]*$/gm;
const ATTACHMENT_ATTR = 'data-btd-attachment';

/** The first lines of a text, for an attachment card's summary. */
export function textPreview(text: string, lines = 2, width = 90): string {
  const first = text.split('\n').map((l) => l.trim()).filter(Boolean).slice(0, lines).join(' · ');
  return first.length > width ? first.slice(0, width - 1) + '…' : first;
}
function attachmentCard(name: string, detail: string, body: string | null): string {
  const head = `<span class="btd-attachment-name">${name}</span><span class="btd-attachment-detail">${escapeHtml(detail)}</span>`;
  if (body === null) return `<span class="btd-attachment" ${ATTACHMENT_ATTR}="link">${head}</span>`;
  return `<details class="btd-attachment" ${ATTACHMENT_ATTR}="text"><summary>${head}</summary><pre>${escapeHtml(body)}</pre></details>`;
}
const VOICE_TAG = /^[ \t]*\[\[audio_as_voice\]\][ \t]*$/gm;

let md: MarkdownIt | null = null;
function parser(): MarkdownIt {
  if (md) return md;
  md = new MarkdownIt({ html: false, linkify: true, breaks: true, typographer: false });
  const fence = md.renderer.rules.fence!;
  md.renderer.rules.fence = (tokens, i, options, env, self) => {
    const token = tokens[i]!, lang = (token.info || '').trim().split(/\s+/)[0] ?? '';
    if (lang === 'mermaid') return `<div class="btd-mermaid" ${MERMAID_ATTR}="${encodeURIComponent(token.content)}"></div>`;
    return fence(tokens, i, options, env, self);
  };
  const link = md.renderer.rules.link_open ?? ((tokens, i, options, _env, self) => self.renderToken(tokens, i, options));
  md.renderer.rules.link_open = (tokens, i, options, env, self) => {
    tokens[i]!.attrSet('target', '_blank'); tokens[i]!.attrSet('rel', 'noopener noreferrer');
    return link(tokens, i, options, env, self);
  };
  return md;
}

function renderMath(tex: string, display: boolean): string | null {
  try { return katex.renderToString(tex, { displayMode: display, throwOnError: false, output: 'htmlAndMathml', strict: 'ignore' }); } catch { return null; }
}

const PURIFY = { ADD_ATTR: ['target', MERMAID_ATTR, MEDIA_ATTR, VOICE_ATTR, ATTACHMENT_ATTR], ADD_TAGS: ['math', 'semantics', 'mrow', 'mi', 'mo', 'mn', 'msup', 'msub', 'mfrac', 'msqrt', 'mtext', 'annotation', 'mover', 'munder', 'msubsup', 'mtable', 'mtr', 'mtd', 'mspace', 'munderover', 'mroot', 'mstyle', 'mpadded', 'mphantom', 'menclose'],
  FORBID_TAGS: ['style', 'form', 'input', 'button', 'iframe', 'object', 'embed', 'textarea', 'select'], FORBID_ATTR: ['onerror', 'onload', 'onclick', 'style'] };

/**
 * Sanitized HTML for one message. Code is protected before math so `$` inside code is
 * never math; math is rendered first and spliced back after Markdown so markdown-it never
 * sees KaTeX's markup.
 */
export function renderMarkdown(source: string): string {
  const code: string[] = [], math: string[] = [];
  let text = source.replace(/\r\n/g, '\n');
  // Attachments: an inlined text file folds into a card with its first lines; a kept file becomes a link card.
  text = text.replace(FILE_BLOCK, (_m, name: string, _mime: string | undefined, raw: string) => {
    const body = raw.replace(/\s+$/, '');
    const count = body.split('\n').length;
    return `\nA${code.push(attachmentCard(escapeHtml(name || 'file.txt'), `${count} line${count === 1 ? '' : 's'} · ${textPreview(body)}`, body)) - 1}\n`;
  });
  text = text.replace(ATTACHED_LINE, (_m, target: string) => {
    let name = target.split('/').pop() ?? target;
    try { name = new URL(target).searchParams.get('name') ?? name; } catch { /* a host path */ }
    const web = /^https?:/.test(target);
    const label = web ? `<a href="${escapeHtml(target)}" target="_blank" rel="noopener noreferrer">${escapeHtml(name)}</a>` : escapeHtml(name);
    return `\nA${code.push(attachmentCard(label, web ? 'attached file' : target, null)) - 1}\n`;
  });
  // Media and voice lines become placeholders; the enhancer fetches the files with the token.
  text = text.replace(VOICE_TAG, '\nV\n');
  text = text.replace(MEDIA_LINE, (_m, path: string) => `\nF${code.push(path) - 1}\n`);
  text = text.replace(/^([ \t]*)[•·▪◦]\s+/gm, '$1- ');
  text = text.replace(/(^|\n)(```|~~~)[\s\S]*?(\n\2[^\n]*(?=\n|$)|$)/g, (m) => `C${code.push(m) - 1}`).replace(/`[^`\n]+`/g, (m) => `C${code.push(m) - 1}`);
  const put = (tex: string, display: boolean) => { const html = renderMath(tex.trim(), display); return html ? `M${math.push(html) - 1}` : null; };
  text = text.replace(/\$\$([\s\S]+?)\$\$/g, (m, t: string) => put(t, true) ?? m)
    .replace(/\\\[([\s\S]+?)\\\]/g, (m, t: string) => put(t, true) ?? m)
    .replace(/\\\((.+?)\\\)/g, (m, t: string) => put(t, false) ?? m)
    .replace(/(^|[^\\$\w])\$(?!\s)([^$\n]+?)(?<!\s)\$(?![\w$])/g, (m, pre: string, t: string) => { const r = put(t, false); return r ? pre + r : m; });
  // Spoilers: outside code, before Markdown so the marker survives emphasis parsing.
  text = text.replace(/\|\|([^|\n][^\n]*?)\|\|/g, (_m, inner: string) => `S${code.push(inner) - 1}`);
  text = text.replace(/C(\d+)/g, (_m, n: string) => code[Number(n)]!);
  let html = parser().render(text);
  html = html.replace(/M(\d+)/g, (_m, n: string) => math[Number(n)]!)
    .replace(/S(\d+)/g, (_m, n: string) => `<span class="btd-spoiler" tabindex="0" role="button" aria-label="Spoiler, press to reveal">${escapeHtml(code[Number(n)]!)}</span>`)
    .replace(/<p>F(\d+)<\/p>|F(\d+)/g, (_m, a: string | undefined, b: string | undefined) => `<div class="btd-media-card" ${MEDIA_ATTR}="${escapeHtml(code[Number(a ?? b)]!)}"></div>`)
    .replace(/<p>V<\/p>|V/g, `<span ${VOICE_ATTR}="1" hidden></span>`)
    .replace(/<p>A(\d+)<\/p>|A(\d+)/g, (_m, a: string | undefined, b: string | undefined) => code[Number(a ?? b)]!);
  return DOMPurify.sanitize(html, PURIFY);
}

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

/** The text of a message with its Markdown removed, for previews and titles. */
export function plainText(text: string): string {
  return text.replace(/<file name="([^"\n]*)"[^>]*>[\s\S]*?<\/file>/g, ' [$1] ').replace(/\[Attached file: [^\]]+\]/g, ' [file] ').replace(/```[\s\S]*?```/g, ' [code] ').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/https?:\/\/\S+/g, '[link]').replace(/MEDIA:\/\S+/g, '[file]')
    .replace(/\[\[audio_as_voice\]\]/g, '').replace(/[*_`#>|]+/g, '').replace(/^\s*[-•]\s+/gm, '').replace(/\s+/g, ' ').trim();
}

const KATEX_CSS = '/vendor/katex/katex.min.css';
const MERMAID_SCRIPT = '/vendor/mermaid.min.js';
let katexCss = false;
let mermaidLoading: Promise<void> | null = null;
let mermaidCount = 0;
type MermaidApi = { initialize: (config: Record<string, unknown>) => void; render: (id: string, text: string) => Promise<{ svg: string }> };
function loadMermaid(): Promise<void> {
  const existing = (window as unknown as { mermaid?: MermaidApi }).mermaid;
  if (existing) return Promise.resolve();
  return mermaidLoading ??= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = MERMAID_SCRIPT;
    script.onload = () => { (window as unknown as { mermaid: MermaidApi }).mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme: 'dark', fontFamily: 'Geist, ui-sans-serif, system-ui' }); resolve(); };
    script.onerror = () => { mermaidLoading = null; reject(new Error('Mermaid did not load')); };
    document.head.append(script);
  });
}

export type MediaLoader = (path: string) => Promise<Blob>;
export const MEDIA_KINDS: Record<string, 'image' | 'video' | 'audio'> = { png: 'image', jpg: 'image', jpeg: 'image', webp: 'image', gif: 'image', mp4: 'video', webm: 'video', mov: 'video', mp3: 'audio', ogg: 'audio', oga: 'audio', m4a: 'audio', wav: 'audio', opus: 'audio' };
export type MediaKind = 'image' | 'video' | 'audio' | 'file';
export const mediaKind = (path: string): MediaKind => MEDIA_KINDS[path.split('.').pop()?.toLowerCase() ?? ''] ?? 'file';

/**
 * After `renderMarkdown`'s HTML is in the document: highlight code and add Copy, load KaTeX's
 * stylesheet when math is present, draw Mermaid diagrams, and turn media cards into the
 * image, video, audio or download they stand for, fetched through `loadMedia`.
 */
export async function enhance(root: HTMLElement, loadMedia?: MediaLoader): Promise<void> {
  if (root.querySelector('.katex') && !katexCss) {
    katexCss = true;
    document.head.append(Object.assign(document.createElement('link'), { rel: 'stylesheet', href: KATEX_CSS }));
  }
  root.querySelectorAll<HTMLElement>('pre > code').forEach((code) => {
    const pre = code.parentElement!;
    if (pre.parentElement?.classList.contains('btd-codebox')) return;
    const lang = ([...code.classList].find((c) => c.startsWith('language-')) ?? '').slice(9);
    try {
      if (lang && hljs.getLanguage(lang)) { code.innerHTML = hljs.highlight(code.textContent ?? '', { language: lang }).value; code.classList.add('hljs'); }
      else if (!lang && (code.textContent ?? '').length < 4000) { code.innerHTML = hljs.highlightAuto(code.textContent ?? '').value; code.classList.add('hljs'); }
    } catch { /* leave it plain */ }
    const box = document.createElement('div'); box.className = 'btd-codebox';
    const head = document.createElement('div'); head.className = 'btd-codehead';
    const label = document.createElement('span'); label.textContent = lang || 'code';
    const copy = document.createElement('button'); copy.type = 'button'; copy.textContent = 'Copy'; copy.className = 'btd-button btd-button-quiet';
    copy.onclick = async () => { try { await navigator.clipboard.writeText(code.textContent ?? ''); copy.textContent = 'Copied'; } catch { copy.textContent = 'Copy failed'; } setTimeout(() => { copy.textContent = 'Copy'; }, 1400); };
    head.append(label, copy); pre.replaceWith(box); box.append(head, pre);
  });
  const voice = !!root.querySelector(`[${VOICE_ATTR}]`);
  const cards = [...root.querySelectorAll<HTMLElement>(`[${MEDIA_ATTR}]`)];
  for (const card of cards) {
    const path = card.getAttribute(MEDIA_ATTR) ?? '';
    card.removeAttribute(MEDIA_ATTR);
    const kind = mediaKind(path), name = path.split('/').pop() ?? path;
    card.dataset.kind = voice && kind === 'audio' ? 'voice' : kind;
    const caption = document.createElement('span'); caption.className = 'btd-media-name'; caption.textContent = name; caption.title = path;
    if (!loadMedia) { card.append(caption); continue; }
    try {
      const blob = await loadMedia(path);
      const url = URL.createObjectURL(blob);
      if (kind === 'image') { const img = document.createElement('img'); img.src = url; img.alt = name; img.loading = 'lazy'; card.append(img); }
      else if (kind === 'video') { const video = document.createElement('video'); video.src = url; video.controls = true; video.preload = 'metadata'; card.append(video); }
      else if (kind === 'audio') { const audio = document.createElement('audio'); audio.src = url; audio.controls = true; audio.preload = 'metadata'; card.append(audio); if (voice) caption.textContent = 'Voice note'; }
      else { const a = document.createElement('a'); a.href = url; a.download = name; a.textContent = 'Download'; a.className = 'btd-button btd-button-secondary'; card.append(a); }
      card.append(caption);
    } catch (error) {
      card.dataset.kind = 'unavailable';
      caption.textContent = `${name} · ${error instanceof Error ? error.message : 'not available'}`;
      card.append(caption);
    }
  }
  const diagrams = [...root.querySelectorAll<HTMLElement>(`[${MERMAID_ATTR}]`)];
  if (!diagrams.length) return;
  try { await loadMermaid(); } catch { for (const d of diagrams) fallbackDiagram(d); return; }
  const mermaid = (window as unknown as { mermaid: MermaidApi }).mermaid;
  for (const box of diagrams) {
    const text = decodeURIComponent(box.getAttribute(MERMAID_ATTR) ?? '');
    box.removeAttribute(MERMAID_ATTR);
    try { const { svg } = await mermaid.render(`btd-mmd-${++mermaidCount}`, text); box.innerHTML = DOMPurify.sanitize(svg, { USE_PROFILES: { svg: true, svgFilters: true, html: true } }); }
    catch { box.setAttribute(MERMAID_ATTR, encodeURIComponent(text)); fallbackDiagram(box); }
  }
}
function fallbackDiagram(box: HTMLElement) {
  const pre = document.createElement('pre'); pre.textContent = decodeURIComponent(box.getAttribute(MERMAID_ATTR) ?? '');
  box.removeAttribute(MERMAID_ATTR); box.replaceChildren(pre);
}
