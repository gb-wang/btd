// btd's script for rakazo (server/src/rakazo/skin/skin.js) in a synthetic framed chat: the
// right-click menu on a message, its Markdown, and files dropped outside the composer.
import { useDom } from '../../test/dom';
import { beforeAll, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

useDom();
const source = readFileSync(new URL('../../../../server/src/rakazo/skin/skin.js', import.meta.url), 'utf8');
const posted: unknown[] = [];
const clicks: string[] = [];
let saved: { name: string; text: Promise<string> } | null = null;

const parent = { postMessage: (m: unknown) => posted.push(m) };
beforeAll(() => {
  const framed = new Proxy(window, { get: (t, k) => k === 'parent' ? parent : (v => typeof v === 'function' ? v.bind(t) : v)(Reflect.get(t, k)) });
  URL.createObjectURL = (blob: Blob) => { saved = { name: '', text: blob.text() }; return 'blob:test'; };
  URL.revokeObjectURL = () => {};
  HTMLAnchorElement.prototype.click = function () { if (saved) saved.name = this.download; };
  document.title = 'Chief · rakazo';
  new Function('window', source)(framed);
});

function chat() {
  document.body.innerHTML = `
    <div data-message-id="m1"><time datetime="2026-11-15T09:05:00"></time>
      <div data-testid="message-bot-bubble"><div>
        <h3>Checked</h3>
        <p>Run <code>certbot</code> on <strong>both</strong> servers. See <a href="https://example.test/doc">the doc</a>.</p>
        <ul><li>One<ul><li>Nested</li></ul></li><li>Two</li></ul>
        <div class="rk-chat-markdown-pre-wrap"><pre><code class="language-sh">echo hi
</code></pre><button aria-label="Copy code">c</button></div>
        <div class="rk-table-card"><div class="rk-table-head"><button>Sort</button></div>
          <table><thead><tr><th><button>Name</button></th><th>Value</th></tr></thead><tbody><tr><td>a|b</td><td>1</td></tr></tbody></table>
          <div class="rk-table-footer">2 rows</div></div>
      </div></div>
      <div data-testid="message-hover-rail"><div data-testid="message-hover-actions">
        <button id="react">r</button><button id="reply">p</button><button id="more">m</button>
      </div></div>
    </div>
    <fieldset><div data-testid="composer-bar"><input type="file" multiple><div data-testid="composer-field" tabindex="0"></div></div></fieldset>`;
  document.getElementById('reply')!.onclick = () => clicks.push('reply');
  document.getElementById('react')!.onclick = () => {
    const pop = document.createElement('div'); pop.setAttribute('role', 'dialog');
    for (const e of ['👍', '🎉']) { const b = document.createElement('button'); b.setAttribute('aria-label', e); b.onclick = () => { clicks.push(`react ${e}`); pop.remove(); }; pop.append(b); }
    document.body.append(pop);
  };
  document.getElementById('more')!.onclick = () => {
    const menu = document.createElement('div'); menu.setAttribute('role', 'menu');
    for (const l of ['Reply', 'Mark as unread', 'Copy']) { const i = document.createElement('div'); i.setAttribute('role', 'menuitem'); i.textContent = l; i.onclick = () => { clicks.push(l); menu.remove(); }; menu.append(i); }
    document.body.append(menu);
  };
}

const menuFor = (target: Element) => {
  target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 20, clientY: 20 }));
  const menu = document.querySelector('[data-btd-menu]')!;
  return { menu, items: [...menu.querySelectorAll('[role="menuitem"]')] as HTMLElement[] };
};
const pick = (target: Element, label: string) => menuFor(target).items.find((i) => (i.getAttribute('aria-label') ?? i.textContent!.replace(/⌘.*$/, '').trim()) === label)!.click();
const settle = () => new Promise((r) => setTimeout(r, 120));

describe('a message’s right-click menu', () => {
  test('holds the hover row’s actions, then copy and download', () => {
    chat();
    const { items } = menuFor(document.querySelector('p')!);
    expect(items.map((i) => i.getAttribute('aria-label') ?? i.textContent)).toEqual(['👍', '👎', '❤️', '😂', '🎉', '😮', 'Reply', 'Mark as Unread', 'Copy Message', 'Download as Markdown']);
  });

  test('Reply, React and Mark as Unread go through rakazo’s own buttons', async () => {
    chat(); clicks.length = 0;
    pick(document.querySelector('p')!, 'Reply');
    pick(document.querySelector('p')!, '🎉'); await settle();
    pick(document.querySelector('p')!, 'Mark as Unread'); await settle();
    expect(clicks).toEqual(['reply', 'react 🎉', 'Mark as unread']);
    expect(document.documentElement.dataset.btdQuiet).toBeUndefined();
  });

  test('downloads the message as Markdown, named for the chat and the time', async () => {
    chat();
    pick(document.querySelector('p')!, 'Download as Markdown');
    expect(saved!.name).toBe('Chief 2026-11-15 09.05.md');
    expect(await saved!.text).toBe([
      '### Checked',
      'Run `certbot` on **both** servers. See [the doc](https://example.test/doc).',
      '- One\n  - Nested\n- Two',
      '```sh\necho hi\n```',
      '| Name | Value |\n| --- | --- |\n| a\\|b | 1 |',
    ].join('\n\n') + '\n');
  });
});

describe('a file dropped on the chat', () => {
  test('goes to the composer’s file field', () => {
    chat();
    const input = document.querySelector('input[type=file]') as HTMLInputElement;
    let changed = 0;
    input.addEventListener('change', () => changed++);
    const file = new File(['hi'], 'notes.txt', { type: 'text/plain' });
    const files = Object.assign([file], { item: (i: number) => [file][i] ?? null });
    const drag = (type: string) => {
      const event = new Event(type, { bubbles: true, cancelable: true });
      Object.defineProperty(event, 'dataTransfer', { value: { types: ['Files'], files, dropEffect: 'none' } });
      document.querySelector('p')!.dispatchEvent(event);
      return event;
    };
    drag('dragenter');
    expect(document.documentElement.dataset.btdDropping).toBe('Drop to attach');
    expect(drag('dragover').defaultPrevented).toBe(true);
    let assigned: unknown = null;
    Object.defineProperty(input, 'files', { set: (v) => { assigned = v; }, get: () => assigned, configurable: true });
    expect(drag('drop').defaultPrevented).toBe(true);
    expect(assigned).toBe(files);
    expect(changed).toBe(1);
    expect(document.documentElement.dataset.btdDropping).toBeUndefined();
  });

  test('rakazo\'s notifications go to btd, and btd\'s click runs rakazo\'s handler', () => {
    const Shim = (window as unknown as { Notification: { permission: string; new (title: string, options?: { body?: string; tag?: string }): { onclick: (() => void) | null; id: string } } }).Notification;
    expect(Shim.permission).toBe('granted');
    posted.length = 0;
    const shown = new Shim('Chief', { body: 'Done with the report', tag: 't1' });
    expect(posted).toEqual([{ source: 'btd-rakazo', notification: { id: shown.id, title: 'Chief', body: 'Done with the report', tag: 't1' } }]);
    let opened = 0;
    shown.onclick = () => { opened++; };
    const message = new MessageEvent('message', { data: { source: 'btd', notificationClick: shown.id } });
    Object.defineProperty(message, 'source', { value: parent });
    window.dispatchEvent(message);
    expect(opened).toBe(1);
  });
});
