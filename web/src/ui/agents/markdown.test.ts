// The shell viewer's Markdown page (shell/src-tauri/src/markdown.js), run against a stand-in document.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../../../../shell/src-tauri/src/markdown.js', import.meta.url), 'utf8');
function show(text: string, contentType: string, path = '/artifact/redar/report.md') {
  const article = { innerHTML: '' };
  const doc = { contentType, readyState: 'complete', body: { innerText: text }, documentElement: { innerHTML: '' }, title: '', querySelector: () => article };
  new Function('document', 'location', 'addEventListener', source)(doc, { pathname: path }, () => {});
  return { html: article.innerHTML, title: doc.title, replaced: doc.documentElement.innerHTML !== '' };
}

describe('Markdown in the viewer', () => {
  test('a Markdown file becomes a page, escaped, with only safe links', () => {
    const page = show('# Redar report\n\nSome **bold** <script>x</script> and [a link](https://example.test)\n\n- one\n- two\n\n1. first\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n```\n<b>raw</b>\n```\n\n[bad](javascript:alert)', 'text/markdown');
    expect(page.title).toBe('Redar report');
    expect(page.html).toContain('<h1>Redar report</h1>');
    expect(page.html).toContain('<strong>bold</strong> &lt;script&gt;x&lt;/script&gt;');
    expect(page.html).toContain('<a href="https://example.test">a link</a>');
    expect(page.html).toContain('<ul><li>one</li><li>two</li></ul>');
    expect(page.html).toContain('<ol><li>first</li></ol>');
    expect(page.html).toContain('<td>1</td><td>2</td>');
    expect(page.html).toContain('<pre><code>&lt;b&gt;raw&lt;/b&gt;</code></pre>');
    expect(page.html).toContain('<a href="#">bad</a>');
  });
  test('plain text shows as a page only under a .md name, and HTML pages are left alone', () => {
    expect(show('# x', 'text/plain').replaced).toBe(true);
    expect(show('# x', 'text/plain', '/notes.txt').replaced).toBe(false);
    expect(show('# x', 'text/html').replaced).toBe(false);
  });
});
