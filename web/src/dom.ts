/**
 * A very small view layer: elements, text and events, without a framework.
 *
 * The browser client is meant to be thin, so the DOM is built directly.
 * `el` makes an element, `mount` puts it in a parent, and `text` sets a
 * string. Nothing here talks to the server or holds state.
 */

type Attributes = Record<string, string | number | boolean | null | undefined | EventListener>;

/** Creates an element. `class` and `text` are the two shortcuts worth having. */
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attributes: Attributes = {},
  children: (Node | string | null | undefined)[] = [],
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attributes)) {
    if (value === null || value === undefined || value === false) continue;
    if (key === 'class') node.className = String(value);
    else if (key === 'text') node.textContent = String(value);
    else if (key === 'html') node.innerHTML = String(value);
    else if (key.startsWith('on') && typeof value === 'function') {
      node.addEventListener(key.slice(2).toLowerCase(), value as EventListener);
    } else if (value === true) node.setAttribute(key, '');
    else node.setAttribute(key, String(value));
  }
  for (const child of children) {
    if (child === null || child === undefined) continue;
    node.append(typeof child === 'string' ? document.createTextNode(child) : child);
  }
  return node;
}

/** Replaces a node's children with new ones. */
export function mount(parent: HTMLElement, ...children: (Node | string | null | undefined)[]): void {
  parent.replaceChildren();
  for (const child of children) {
    if (child === null || child === undefined) continue;
    parent.append(typeof child === 'string' ? document.createTextNode(child) : child);
  }
}

/** A glass panel with a header and a body. */
export function panel(title: string, options: { count?: string | null; action?: Node | null } = {}) {
  const header = el('div', { class: 'btd-panel-header' }, [
    el('h2', { class: 'btd-panel-title', text: title }),
    options.count !== undefined && options.count !== null
      ? el('span', { class: 'btd-panel-count', text: options.count })
      : null,
    el('div', { class: 'btd-header-spacer' }),
    options.action ?? null,
  ]);
  const body = el('div', { class: 'btd-panel-body' });
  const root = el('section', { class: 'btd-panel btd-glass' }, [header, body]);
  return { root, header, body };
}

/** A figure: a label, a value and one detail line. */
export function figure(label: string, value: string | number, detail?: string, options: { tone?: string; onClick?: EventListener } = {}) {
  const valueNode = el('div', {
    class: `btd-figure-value${options.tone ? ` is-${options.tone}` : ''}`,
    text: String(value),
  });
  return el('div', {
    class: `btd-figure btd-glass${options.onClick ? ' is-clickable' : ''}`,
    onclick: options.onClick,
  }, [
    el('div', { class: 'btd-figure-label', text: label }),
    valueNode,
    detail ? el('div', { class: 'btd-figure-detail', text: detail }) : null,
  ]);
}

/** A segmented switcher. */
export function segmented<T extends string>(options: { value: T; label: string }[], value: T, onChange: (value: T) => void) {
  const root = el('div', { class: 'btd-segmented' });
  for (const option of options) {
    root.append(el('button', {
      type: 'button',
      class: option.value === value ? 'is-active' : undefined,
      text: option.label,
      onclick: () => onChange(option.value),
    }));
  }
  return root;
}

/** The stage ring: a small circle that reads the task's stage at a glance. */
export function stageRing(stage: BtdTaskStage, urgent: boolean) {
  const classes = ['btd-ring', `is-${stage}`];
  if (urgent && stage !== 'done') classes.push('is-urgent');
  return el('span', { class: classes.join(' '), 'aria-hidden': 'true' });
}

/** The importance bars: three rising bars, `level` of them lit. */
export function importanceBars(level: number) {
  if (!level) return null;
  return el('span', { class: `btd-imp is-${level}`, role: 'img', 'aria-label': `Importance ${level}` }, [
    el('i', {}), el('i', {}), el('i', {}),
  ]);
}

type BtdTaskStage = 'backlog' | 'todo' | 'doing' | 'done';
