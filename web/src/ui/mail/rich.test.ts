import { useDom } from '../../test/dom';
import { describe, expect, test } from 'bun:test';
import { ATTACH_LIMIT, chipsShown, formatSize, htmlToText, messageHtml, overLimit, pastedAddresses, quoteToHtml, suggestKey, textToHtml } from './rich';

useDom();

describe('card 27: rich text', () => {
  test('HTML to text: paragraphs, breaks, lists, quotes, links and marks', () => {
    expect(htmlToText('<p>Hi <strong>Ada</strong>,</p><p>line one<br>line two</p>')).toBe('Hi Ada,\n\nline one\nline two');
    expect(htmlToText('<ul><li><p>one</p></li><li><p>two</p></li></ul><ol><li><p>first</p></li><li><p>second</p></li></ol>')).toBe('- one\n- two\n\n1. first\n2. second');
    expect(htmlToText('<p>See <a href="https://example.test/a">the plan</a> and <a href="https://example.test/b">https://example.test/b</a></p>'))
      .toBe('See the plan (https://example.test/a) and https://example.test/b');
    expect(htmlToText('<p>On Mon, Ada wrote:</p><blockquote><p>first<br>second</p></blockquote>')).toBe('On Mon, Ada wrote:\n\n> first\n> second');
    expect(htmlToText('<p><code>x &lt; 2</code> &amp; <em>so</em> <u>on</u></p>')).toBe('x < 2 & so on');
    expect(htmlToText('<p></p>')).toBe('');
  });

  test('text to HTML escapes and keeps lines', () => {
    expect(textToHtml('a <b> & c\nnext\n\npara')).toBe('<p>a &lt;b&gt; &amp; c<br>next</p><p>para</p>');
    expect(textToHtml('')).toBe('');
  });

  test('the quoted original is sent as a blockquote', () => {
    expect(quoteToHtml('On Dec 1, Ada <ada@example.test> wrote:\n> hi\n> there')).toBe('<p>On Dec 1, Ada &lt;ada@example.test&gt; wrote:</p><blockquote><p>hi<br>there</p></blockquote>');
    expect(quoteToHtml('---------- Forwarded message ---------\nFrom: Ada\n\nBody')).toBe('<blockquote><p>---------- Forwarded message ---------<br>From: Ada</p><p>Body</p></blockquote>');
    expect(quoteToHtml('')).toBe('');
  });

  test('signature: at the end of new mail, above the quoted text in replies and forwards, gone when switched off', () => {
    const sig = '<p>Syn Owner</p>';
    expect(messageHtml({ body: '<p>Hello</p>', signature: sig, quote: '' })).toBe('<p>Hello</p><div data-signature=""><p>-- </p><p>Syn Owner</p></div>');
    const reply = messageHtml({ body: '<p>Thanks</p>', signature: sig, quote: 'On Dec 1, Ada wrote:\n> hi' });
    expect(reply.indexOf('Syn Owner')).toBeGreaterThan(reply.indexOf('Thanks'));
    expect(reply.indexOf('Syn Owner')).toBeLessThan(reply.indexOf('<blockquote>'));
    expect(messageHtml({ body: '<p>Thanks</p>', signature: null, quote: 'On Dec 1, Ada wrote:\n> hi' })).toBe('<p>Thanks</p><p>On Dec 1, Ada wrote:</p><blockquote><p>hi</p></blockquote>');
    expect(messageHtml({ body: '<p>x</p>', signature: '', quote: '' })).toBe('<p>x</p>');
  });

  test('sizes and the 25 MB limit over all files of a message', () => {
    expect(formatSize(900)).toBe('900 B');
    expect(formatSize(2048)).toBe('2 KB');
    expect(formatSize(3.5 * 1024 * 1024)).toBe('3.5 MB');
    expect(overLimit([10 * 1024 * 1024, 10 * 1024 * 1024], 5 * 1024 * 1024)).toBe(false);
    expect(overLimit([10 * 1024 * 1024, 10 * 1024 * 1024], 5 * 1024 * 1024 + 1)).toBe(true);
    expect(overLimit([], ATTACH_LIMIT + 1)).toBe(true);
  });

  test('received files: inline cid images are not repeated as chips unless they have a name', () => {
    const a = (id: string, name: string, inline: boolean) => ({ id, name, type: 'image/png', size: 1, inline, cid: inline ? id : null });
    expect(chipsShown([a('p1', 'report.pdf', false), a('p2', '', true), a('p3', 'logo.png', true)]).map((x) => x.id)).toEqual(['p1', 'p3']);
  });

  test('suggestion keys: arrows wrap, Enter or Tab pick, Escape closes; closed lists ignore keys', () => {
    expect(suggestKey('ArrowDown', 0, 3)).toEqual({ index: 1 });
    expect(suggestKey('ArrowDown', 2, 3)).toEqual({ index: 0 });
    expect(suggestKey('ArrowUp', 0, 3)).toEqual({ index: 2 });
    expect(suggestKey('Enter', 1, 3)).toEqual({ index: 1, pick: true });
    expect(suggestKey('Tab', 2, 3)).toEqual({ index: 2, pick: true });
    expect(suggestKey('Escape', 1, 3)).toEqual({ index: -1, close: true });
    expect(suggestKey('ArrowDown', 0, 0)).toBeNull();
    expect(suggestKey('a', 0, 3)).toBeNull();
  });

  test('pasted address lists become chips; plain text stays text', () => {
    expect(pastedAddresses('a@b.com, Name <c@d.com>')).toEqual(['a@b.com', 'Name <c@d.com>']);
    expect(pastedAddresses('hello there')).toBeNull();
  });
});
