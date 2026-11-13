import { useDom } from '../../test/dom';
import { describe, expect, test } from 'bun:test';
import { MEDIA_ATTR, VOICE_ATTR, enhance, mediaKind, plainText, renderMarkdown } from './markdown';

useDom();

describe('renderMarkdown', () => {
  test('GFM: headings, task lists, tables, strikethrough and autolinks that open in a new tab', () => {
    const html = renderMarkdown('# Title\n\n- [x] done\n- [ ] open\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n~~gone~~ see https://example.com');
    expect(html).toContain('<h1>Title</h1>'); expect(html).toContain('<table>'); expect(html).toContain('<s>gone</s>');
    expect(html).toContain('href="https://example.com"'); expect(html).toContain('target="_blank"'); expect(html).toContain('rel="noopener noreferrer"');
  });
  test('raw HTML and event handlers never survive', () => {
    const root = document.createElement('div');
    root.innerHTML = renderMarkdown('<img src=x onerror=alert(1)> <script>alert(1)</script> [x](javascript:alert(1)) <a href="https://a" onclick="x">a</a> ![pic](https://img.example/a.png)');
    expect(root.querySelector('script, img[onerror], [onclick]')).toBeNull();
    expect([...root.querySelectorAll('a')].every((a) => a.getAttribute('href')?.startsWith('https://'))).toBe(true);
    expect([...root.querySelectorAll('*')].flatMap((el) => [...el.attributes].map((a) => a.name)).some((name) => name.startsWith('on'))).toBe(false);
    // Markdown's own image syntax still renders.
    expect(root.querySelector('img[src="https://img.example/a.png"]')).toBeTruthy();
  });
  test('math renders, but a $ inside code is left alone', () => {
    const html = renderMarkdown('Price `$5 and $6` then $x^2$ and\n\n$$\\int_0^1 x$$\n\n```sh\necho $HOME $PATH\n```');
    expect(html).toContain('class="katex"'); expect(html).toContain('<code>$5 and $6</code>'); expect(html).toContain('echo $HOME $PATH');
    expect((html.match(/class="katex"/g) ?? []).length).toBe(2);
  });
  test('spoilers, unicode bullets, mermaid fences, media lines and the voice tag', () => {
    const html = renderMarkdown('• one\n• two\n\nThe answer is ||42||.\n\n```mermaid\ngraph TD; A-->B\n```\n\nMEDIA:/home/u/.hermes/out/pic.png\n[[audio_as_voice]]\nMEDIA:/home/u/.hermes/out/note.ogg');
    expect(html).toContain('<li>one</li>'); expect(html).toContain('<li>two</li>');
    expect(html).toContain('class="btd-spoiler"'); expect(html).toContain('>42</span>');
    expect(html).toContain('class="btd-mermaid"'); expect(html).toContain('data-mermaid="graph%20TD');
    expect(html).toContain(`${MEDIA_ATTR}="/home/u/.hermes/out/pic.png"`); expect(html).toContain(`${MEDIA_ATTR}="/home/u/.hermes/out/note.ogg"`);
    expect(html).toContain(VOICE_ATTR); expect(html).not.toContain('audio_as_voice');
  });
  test('fenced code keeps its language class for highlighting', () => {
    expect(renderMarkdown('```python\nprint(1)\n```')).toContain('class="language-python"');
  });
  test('plain text strips Markdown for previews', () => {
    expect(plainText('**Bold** [link](https://x) `code` MEDIA:/a/b.png\n- item')).toBe('Bold link code [file] item');
    expect(mediaKind('/a/b.MP4')).toBe('video'); expect(mediaKind('/a/b.pdf')).toBe('file');
  });
});

describe('enhance', () => {
  test('wraps code in a box with Copy, and resolves media cards through the loader', async () => {
    const root = document.createElement('div');
    root.innerHTML = renderMarkdown('```js\nlet a = 1\n```\n\nMEDIA:/home/u/.hermes/out/pic.png\n\nMEDIA:/home/u/.hermes/out/doc.pdf\n\nMEDIA:/home/u/.hermes/out/missing.png');
    const seen: string[] = [];
    await enhance(root, async (path) => { seen.push(path); if (path.endsWith('missing.png')) throw new Error('403'); return new Blob(['x'], { type: path.endsWith('pdf') ? 'application/pdf' : 'image/png' }); });
    expect(root.querySelector('.btd-codebox .btd-codehead button')?.textContent).toBe('Copy');
    expect(root.querySelector('code.hljs')).toBeTruthy();
    expect(seen).toEqual(['/home/u/.hermes/out/pic.png', '/home/u/.hermes/out/doc.pdf', '/home/u/.hermes/out/missing.png']);
    const cards = [...root.querySelectorAll<HTMLElement>('.btd-media-card')];
    expect(cards.map((c) => c.dataset.kind)).toEqual(['image', 'file', 'unavailable']);
    expect(cards[0]!.querySelector('img')?.getAttribute('alt')).toBe('pic.png');
    expect(cards[1]!.querySelector('a')?.getAttribute('download')).toBe('doc.pdf');
    expect(cards[2]!.textContent).toContain('403');
    expect(root.querySelector(`[${MEDIA_ATTR}]`)).toBeNull();
  });
});
