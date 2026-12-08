import { useDom } from '../test/dom';
import { describe, expect, test } from 'bun:test';
import { typingIn } from './model';

useDom();
// Card 41: the home's one key shortcuts (1, 2, 3, m, t, g, s, c, z, j, k) must not fire while a reply is typed in
// MailReader's rich editor, a contenteditable div; "3" in a reply jumped to the home's To review list.
describe('typingIn', () => {
  test('inputs, textareas and selects count as typing', () => {
    for (const tag of ['input', 'textarea', 'select']) expect(typingIn(document.createElement(tag))).toBe(true);
  });
  test('a contenteditable editor and its children count as typing', () => {
    const editor = document.createElement('div'); editor.contentEditable = 'true';
    const p = document.createElement('p'); editor.append(p); document.body.append(editor);
    expect(typingIn(editor)).toBe(true);
    expect(typingIn(p)).toBe(true);
    editor.remove();
  });
  test('rows, buttons and the window do not', () => {
    expect(typingIn(document.createElement('button'))).toBe(false);
    expect(typingIn(document.createElement('div'))).toBe(false);
    expect(typingIn(window)).toBe(false);
    expect(typingIn(null)).toBe(false);
  });
});
