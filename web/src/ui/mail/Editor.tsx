/**
 * Card 27: the rich text editor on Tiptap (pigeon DESIGN.md 7, "Reply box and formatting bar").
 * The formatting bar sits above the text and opens from the Aa button its parent owns; a selection
 * bubble (B I U | link, quote) shows only with a fine pointer while the bar is closed. ⌘ or Ctrl
 * B, I, U and K format; ⌘ Enter is left to the editor's parent (send). Files dropped or pasted on
 * the text go to onFiles, never into the text.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { EditorContent, Extension, useEditor, type Editor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Link from '@tiptap/extension-link';
import Underline from '@tiptap/extension-underline';

const fine = () => typeof matchMedia === 'function' && matchMedia('(pointer: fine)').matches;
/** A typed address becomes a link only with a web or mail scheme; a bare host gets https. */
export function linkHref(raw: string): string | null {
  const t = raw.trim(); if (!t) return null;
  if (/^(https?:|mailto:)/i.test(t)) return t;
  if (/^[a-z][a-z0-9+.-]*:/i.test(t)) return null;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(t) ? `mailto:${t}` : `https://${t}`;
}

type Tool = { label: string; text: ReactNode; run: (e: Editor) => void; active?: string };
// Card 41: the Link button was an emoji; an inline SVG chain keeps GOAL-ui check 3 (no emoji) on the home and /raw.
const linkIcon = <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
  <path d="M6.5 9.5a3 3 0 0 0 4.2 0l2.1-2.1a3 3 0 0 0-4.2-4.2l-.7.7" /><path d="M9.5 6.5a3 3 0 0 0-4.2 0L3.2 8.6a3 3 0 0 0 4.2 4.2l.7-.7" /></svg>;
// Card 50: "1." as visible text did not match the name "Numbered list" (axe label-content-name-mismatch); an icon instead.
const numberedIcon = <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
  <path d="M7 4h7M7 8h7M7 12h7" /><path d="M2.5 3.2 3.5 2.5v3" /><path d="M2.4 9.3c.3-.6 1.7-.6 1.7.3 0 .6-1.7 1.4-1.7 2.1h1.8" /></svg>;
const tools = (link: () => void): Tool[][] => [
  [{ label: 'Bold', text: 'B', run: (e) => e.chain().focus().toggleBold().run(), active: 'bold' },
    { label: 'Italic', text: 'I', run: (e) => e.chain().focus().toggleItalic().run(), active: 'italic' },
    { label: 'Underline', text: 'U', run: (e) => e.chain().focus().toggleUnderline().run(), active: 'underline' }],
  [{ label: 'Link', text: linkIcon, run: link, active: 'link' }, { label: 'Code', text: '</>', run: (e) => e.chain().focus().toggleCode().run(), active: 'code' }],
  [{ label: 'Bulleted list', text: '•', run: (e) => e.chain().focus().toggleBulletList().run(), active: 'bulletList' },
    { label: 'Numbered list', text: numberedIcon, run: (e) => e.chain().focus().toggleOrderedList().run(), active: 'orderedList' },
    { label: 'Quote', text: '❝', run: (e) => e.chain().focus().toggleBlockquote().run(), active: 'blockquote' }],
];

function Tools({ editor, groups, label, className, at }: { editor: Editor; groups: Tool[][]; label: string; className: string; at?: { top: number; left: number } }) {
  return <div role="toolbar" aria-label={label} className={className} style={at} onMouseDown={(e) => e.preventDefault()}>
    {groups.map((g, i) => <span key={i} className="btd-mail-format-group">{g.map((t) => <button key={t.label} type="button" aria-label={t.label} title={t.label}
      aria-pressed={t.active ? editor.isActive(t.active) : undefined} className="btd-mail-format-button" onClick={() => t.run(editor)}><span aria-hidden>{t.text}</span></button>)}</span>)}
  </div>;
}

export function RichEditor({ initial, label, barOpen, autoFocus, onChange, onFiles, children }: { initial: string; label: string; barOpen: boolean; autoFocus?: boolean
  onChange: (html: string) => void; onFiles?: (files: File[]) => void; children?: ReactNode }) {
  const [linking, setLinking] = useState<string | null>(null);
  const [, setTick] = useState(0);
  const change = useRef(onChange); change.current = onChange;
  const askLink = useRef<() => void>(() => {});
  const editor = useEditor({
    extensions: [StarterKit.configure({ heading: false, codeBlock: false, horizontalRule: false, link: false, underline: false }), Underline,
      Link.configure({ openOnClick: false, autolink: true, protocols: ['mailto'], HTMLAttributes: { rel: 'noopener noreferrer', target: '_blank' } }),
      Extension.create({ name: 'btdMailKeys', priority: 1000, addKeyboardShortcuts: () => ({ 'Mod-k': () => { askLink.current(); return true; }, 'Mod-Enter': () => true }) })],
    content: initial,
    // Card 41: tiptap's autofocus runs its focus command, which on Android focuses the DOM inside the command; the
    // focus makes ProseMirror apply a change first, so the command's own transaction no longer matches ("Applying a
    // mismatched transaction" after send and undo at 390). The effect below focuses the view outside any command.
    autofocus: false,
    editorProps: { attributes: { 'aria-label': label, role: 'textbox', 'aria-multiline': 'true', class: 'btd-mail-editor-text' } },
    onUpdate: ({ editor: e }) => change.current(e.isEmpty ? '' : e.getHTML()),
    onTransaction: () => setTick((t) => t + 1),
    onFocus: () => setTick((t) => t + 1), onBlur: () => setTick((t) => t + 1),
  });
  askLink.current = () => { if (editor) setLinking(editor.getAttributes('link').href ?? ''); };
  useEffect(() => () => editor?.destroy(), [editor]);
  useEffect(() => {
    if (!editor || !autoFocus) return;
    const t = setTimeout(() => { if (!editor.isDestroyed) try { editor.view.focus(); } catch { /* not mounted */ } }, 0);
    return () => clearTimeout(t);
  }, [editor]); // once per editor, as tiptap's autofocus did
  if (!editor) return null;

  const apply = () => {
    const href = linkHref(linking ?? '');
    const chain = editor.chain().focus().extendMarkRange('link');
    if (href) chain.setLink({ href }).run(); else chain.unsetLink().run();
    setLinking(null);
  };
  const groups = tools(() => askLink.current());
  const { from, to, empty } = editor.state.selection;
  let bubble: { top: number; left: number } | null = null;
  if (!barOpen && !empty && editor.isFocused && fine()) {
    try {
      const a = editor.view.coordsAtPos(from), b = editor.view.coordsAtPos(to);
      const box = editor.view.dom.closest('.btd-mail-editor')!.getBoundingClientRect();
      // Above the selection, or below it near the top; never past the editor's sides (the strip is about 180 px wide).
      const top = Math.min(a.top, b.top) - box.top - 44;
      bubble = { top: top >= 0 ? top : Math.max(a.bottom, b.bottom) - box.top + 6, left: Math.min(Math.max((a.left + b.right) / 2 - box.left, 92), Math.max(92, box.width - 92)) };
    } catch { bubble = null; }
  }
  const files = (list: FileList | null | undefined, e: { preventDefault(): void; stopPropagation(): void }) => {
    if (!onFiles || !list?.length) return false;
    e.preventDefault(); e.stopPropagation(); onFiles([...list]); return true;
  };
  return <div className="btd-mail-editor"
    onDragOverCapture={(e) => { if (onFiles && [...(e.dataTransfer?.types ?? [])].includes('Files')) e.preventDefault(); }}
    onDropCapture={(e) => { files(e.dataTransfer?.files, e); }}
    onPasteCapture={(e) => { if (!e.clipboardData?.getData('text/plain')) files(e.clipboardData?.files, e); }}>
    {barOpen && <Tools editor={editor} groups={groups} label="Formatting" className="btd-mail-format" />}
    {linking !== null && <div className="btd-mail-link">
      <input aria-label="Link address" className="btd-field" autoFocus placeholder="https://" value={linking} onChange={(e) => setLinking(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); apply(); } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setLinking(null); editor.commands.focus(); } }} />
      <button type="button" className="btd-button btd-button-secondary" onClick={apply}>Apply</button>
    </div>}
    <div className="btd-mail-editor-scroll"><EditorContent editor={editor} /></div>
    {bubble && <Tools editor={editor} label="Selection" className="btd-mail-bubble" at={bubble}
      groups={[[groups[0]![0]!, groups[0]![1]!, groups[0]![2]!], [groups[1]![0]!, groups[2]![2]!]]} />}
    {children}
  </div>;
}
