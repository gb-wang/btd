import { recognizeCapture, type CaptureRecognition } from '@btd/shared/capture';
import { resolveTaskDate, taskUrgency } from '@btd/shared/grammar';

const tokenSource = (node: Node): string | undefined => node instanceof HTMLElement ? node.dataset.captureSource : undefined;
export function captureText(node: Node): string {
  const token = tokenSource(node);
  if (token !== undefined) return token;
  if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? '';
  if (node.nodeName === 'BR') return '\n';
  return Array.from(node.childNodes, captureText).join('');
}

type Snapshot = { nodes: Node[]; start: number; end: number };

/** The DOM is the draft. Tokens carry only their canonical capture source. */
export function createCaptureEditor(onChange: () => void, onSubmit: () => void) {
  const element = document.createElement('div');
  element.className = 'btd-capture-editor';
  element.contentEditable = 'true';
  element.setAttribute('role', 'textbox');
  element.setAttribute('aria-label', 'Add a task');
  element.setAttribute('aria-multiline', 'false');
  element.dataset.placeholder = 'Add a task to Backlog';
  element.spellcheck = false;
  let composing = false;
  let relocating = false;
  let pending: Snapshot | null = null;
  const undo: Snapshot[] = [];
  const redo: Snapshot[] = [];
  const value = () => captureText(element);

  function point(offset: number): [Node, number] {
    let remaining = offset;
    function walk(node: Node): [Node, number] | null {
      const source = tokenSource(node);
      if (source !== undefined) {
        if (remaining <= source.length) {
          const parent = node.parentNode!;
          const index = Array.from(parent.childNodes).indexOf(node as ChildNode);
          return [parent, index + (remaining > 0 ? 1 : 0)];
        }
        remaining -= source.length;
      } else if (node.nodeType === Node.TEXT_NODE) {
        if (remaining <= (node.textContent?.length ?? 0)) return [node, remaining];
        remaining -= node.textContent?.length ?? 0;
      } else {
        for (const child of node.childNodes) { const found = walk(child); if (found) return found; }
      }
      return null;
    }
    return walk(element) ?? [element, element.childNodes.length];
  }
  function offset(node: Node, at: number, edge: 'start' | 'end' = 'start'): number {
    // A native selection may end inside a noneditable token's visible text.
    // Never measure a partial clone: its data attribute still holds the WHOLE source.
    let block: Node | null = node;
    while (block && block !== element && tokenSource(block) === undefined) block = block.parentNode;
    if (block && block !== element) {
      const parent = block.parentNode!;
      return offset(parent, Array.from(parent.childNodes).indexOf(block as ChildNode))
        + (edge === 'end' ? captureText(block).length : 0);
    }
    let total = 0;
    let found = false;
    function walk(current: Node) {
      if (found) return;
      if (current === node) {
        total += current.nodeType === Node.TEXT_NODE ? at : Array.from(current.childNodes).slice(0, at).reduce((n, child) => n + captureText(child).length, 0);
        found = true;
      } else if (current.contains(node)) {
        current.childNodes.forEach(walk);
      } else total += captureText(current).length;
    }
    walk(element);
    return total;
  }
  function selection(): [number, number] {
    const sel = window.getSelection();
    if (!sel?.rangeCount || !element.contains(sel.anchorNode) || !element.contains(sel.focusNode)) return [value().length, value().length];
    const range = sel.getRangeAt(0);
    const start = offset(range.startContainer, range.startOffset, range.collapsed ? 'end' : 'start');
    return [start, range.collapsed ? start : offset(range.endContainer, range.endOffset, 'end')];
  }
  function select(start: number, end = start) {
    const range = document.createRange();
    range.setStart(...point(start)); range.setEnd(...point(end));
    const sel = window.getSelection(); sel?.removeAllRanges(); sel?.addRange(range);
  }
  function snapshot(): Snapshot {
    const [start, end] = selection();
    return { nodes: Array.from(element.childNodes, n => n.cloneNode(true)), start, end };
  }
  function remember(state = snapshot()) { undo.push(state); if (undo.length > 100) undo.shift(); redo.length = 0; }
  function restore(state: Snapshot) {
    element.replaceChildren(...state.nodes.map(n => n.cloneNode(true)));
    element.querySelectorAll('.is-new').forEach(n => n.classList.remove('is-new'));
    select(state.start, state.end); onChange();
  }
  function history(back: boolean) {
    const from = back ? undo : redo, to = back ? redo : undo;
    const state = from.pop(); if (!state) return;
    to.push(snapshot()); restore(state);
  }
  function range(from: number, to: number) {
    const r = document.createRange(); r.setStart(...point(from)); r.setEnd(...point(to)); return r;
  }
  function token(span: CaptureRecognition) {
    const node = document.createElement('span');
    const date = /^due:(\S+)/.exec(span.canonical.trim())?.[1];
    const urgency = taskUrgency({ due: date ? resolveTaskDate(date) ?? null : null, status: 'open' });
    node.className = `btd-capture-token is-${span.kind} is-urgency-${urgency} is-new`;
    node.contentEditable = 'false';
    // Semantic boundaries belong to the atomic unit, not deletable DOM separators.
    node.dataset.captureSource = ` ${span.canonical.trim()} `;
    node.setAttribute('role', 'img'); node.setAttribute('aria-label', span.label);
    if (span.kind === 'importance') {
      const bars = document.createElement('span');
      bars.className = `btd-imp is-${span.source.length}`;
      bars.setAttribute('aria-hidden', 'true');
      bars.append(...Array.from({ length: 3 }, () => document.createElement('i')));
      node.append(bars);
    } else node.textContent = span.source.startsWith('due:') ? span.label : span.source;
    node.addEventListener('animationend', () => node.classList.remove('is-new'), { once: true });
    return node;
  }
  function normalize(blur = false) {
    if (composing || relocating) return;
    const text = value();
    const [start, end] = selection();
    const spans = recognizeCapture(text).filter(s => (blur || /\s/.test(text[s.to] ?? '')) && !Array.from(element.querySelectorAll('[data-capture-source]')).some(n => {
      const from = offset(n.parentNode!, Array.from(n.parentNode!.childNodes).indexOf(n));
      return s.from < from + captureText(n).length && s.to > from;
    }));
    if (!spans.length) return;
    remember();
    let a = start, b = end;
    for (const span of spans.reverse()) {
      const r = range(span.from, span.to); r.deleteContents();
      const block = token(span); r.insertNode(block);
      const delta = captureText(block).length - (span.to - span.from);
      if (start >= span.to) a += delta;
      if (end >= span.to) b += delta;
    }
    if (document.activeElement === element) select(a, b);
    onChange();
  }
  function replace(text: string) {
    const [a, b] = selection(); remember();
    const r = range(a, b); r.deleteContents();
    const inserted = document.createTextNode(text); r.insertNode(inserted);
    if (!value()) {
      // Native IME/Enter may leave empty wrapper elements. Keep an empty draft
      // genuinely empty so Chromium has an editable insertion position.
      element.replaceChildren(); select(0);
    } else {
      r.setStart(inserted, text.length); r.collapse(true);
      const sel = window.getSelection(); sel?.removeAllRanges(); sel?.addRange(r);
    }
    onChange();
  }
  element.addEventListener('beforeinput', e => {
    if (e.inputType === 'historyUndo' || e.inputType === 'historyRedo') { e.preventDefault(); history(e.inputType === 'historyUndo'); return; }
    const [a, b] = selection();
    if (a !== b && !composing && !e.isComposing && (e.inputType === 'insertText' || e.inputType === 'insertReplacementText' || e.inputType.startsWith('delete'))) {
      // Chromium's native target range can still point inside contenteditable=false
      // even after changing Selection. Own replacement of atomic selections.
      e.preventDefault(); replace(e.inputType.startsWith('delete') ? '' : e.data ?? ''); normalize(); return;
    }
    if (a !== b) select(a, b);
    pending = snapshot();
  });
  element.addEventListener('input', () => {
    if (pending) { remember(pending); pending = null; }
    onChange();
    if (!composing) normalize();
  });
  element.addEventListener('compositionstart', () => { composing = true; });
  element.addEventListener('compositionend', () => { composing = false; onChange(); });
  element.addEventListener('blur', () => normalize(true));
  element.addEventListener('keydown', e => {
    if (composing || e.isComposing || e.keyCode === 229) return;
    if ((e.metaKey || e.ctrlKey) && (e.key.toLowerCase() === 'z' || e.key.toLowerCase() === 'y')) {
      e.preventDefault(); history(e.key.toLowerCase() === 'z' && !e.shiftKey); return;
    }
    const [a, b] = selection();
    // Make native key editing start in the editable parent rather than inside
    // the token (where Chromium otherwise suppresses beforeinput entirely).
    if (a !== b) select(a, b);
    if (e.key === 'Enter') { e.preventDefault(); onSubmit(); return; }
    if (e.key !== 'Backspace' && e.key !== 'Delete') return;
    if (a !== b) return;
    for (const node of element.querySelectorAll('[data-capture-source]')) {
      const from = offset(node.parentNode!, Array.from(node.parentNode!.childNodes).indexOf(node));
      const to = from + captureText(node).length;
      if ((e.key === 'Backspace' && a === to) || (e.key === 'Delete' && a === from)) {
        e.preventDefault(); remember(); node.remove(); select(from); onChange(); break;
      }
    }
  });
  element.addEventListener('paste', e => {
    e.preventDefault(); replace((e.clipboardData?.getData('text/plain') ?? '').replace(/[\r\n]+/g, ' ')); normalize();
  });
  // Drop never imports markup or bypasses the canonical source boundary.
  element.addEventListener('drop', e => { e.preventDefault(); });
  element.addEventListener('copy', e => {
    const [a, b] = selection(); if (a === b) return;
    e.preventDefault(); e.clipboardData?.setData('text/plain', value().slice(a, b));
  });
  element.addEventListener('cut', e => {
    const [a, b] = selection(); if (a === b) return;
    e.preventDefault(); e.clipboardData?.setData('text/plain', value().slice(a, b)); replace('');
  });
  return {
    element, value,
    /** Freeze completed relative expressions before the first request, never during IME. */
    commit() { if (composing) return false; normalize(true); return true; },
    setValue(text: string) {
      remember();
      const old = value();
      let prefix = 0;
      while (prefix < old.length && prefix < text.length && old[prefix] === text[prefix]) prefix++;
      // Keep existing inline units when the arrow query alone changes.
      for (const node of element.querySelectorAll('[data-capture-source]')) {
        const from = offset(node.parentNode!, Array.from(node.parentNode!.childNodes).indexOf(node));
        if (prefix > from && prefix < from + captureText(node).length) prefix = from;
      }
      const r = range(prefix, old.length);
      r.deleteContents(); r.insertNode(document.createTextNode(text.slice(prefix)));
      element.focus(); select(text.length); onChange();
    },
    clear() { element.replaceChildren(); undo.length = redo.length = 0; onChange(); },
    /** Dashboard reuses this exact DOM; save its range before it is reparented. */
    preserveFocus() {
      if (document.activeElement !== element) return;
      const [a, b] = selection(); relocating = true;
      queueMicrotask(() => { relocating = false; if (element.isConnected) { element.focus(); select(a, b); } });
    },
  };
}
