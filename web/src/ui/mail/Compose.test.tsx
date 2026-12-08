import { useDom } from '../../test/dom';
import { describe, expect, mock, test } from 'bun:test';
import { act, fireEvent, render, waitFor, within } from '@testing-library/react';
import type { Editor } from '@tiptap/react';
import type { BtdClient } from '../../api';
import { Compose, type ComposeState } from './Compose';
import { draftFor } from './composeModel';

useDom();
const MB = 1024 * 1024;
const editorOf = (root: HTMLElement) => (root.querySelector('.ProseMirror') as HTMLElement & { editor: Editor });
function fakeApi() {
  return {
    mailSaveDraft: mock(async (d: object) => ({ ...d, id: 'd1' })), mailDeleteDraft: mock(async () => ({})),
    mailSend: mock(async (_input: object) => ({ outboxId: 'o1', sendAt: new Date(Date.now() + 10_000).toISOString() })),
    mailUpload: mock(async (file: File, progress?: (n: number) => void) => { progress?.(0.5); return { id: `u-${file.name}`, name: file.name, type: file.type, size: file.size }; }),
    mailDeleteUpload: mock(async (_id: string) => ({ ok: true })),
    mailContacts: mock(async (_q: string) => [{ name: 'Leah Cohen', email: 'leah@example.test', count: 4, lastAt: '2026-12-01T10:00:00Z' },
      { name: 'Leo Park', email: 'leo@example.test', count: 1, lastAt: '2026-11-01T10:00:00Z' }]),
  };
}
function open(state: ComposeState, extra: { signature?: string; inline?: boolean } = {}) {
  const api = fakeApi();
  const onClose = mock(); const onSent = mock();
  const s = render(<Compose api={api as unknown as BtdClient} state={state} blocked={false} onClose={onClose} onSent={onSent} onScheduled={() => {}} {...extra} />);
  return { api, s, onClose, onSent };
}
/** React here sees a value change on the next key event, as in MailPage.test.tsx. */
function typeIn(el: HTMLElement, value: string) { fireEvent.change(el, { target: { value } }); fireEvent.keyUp(el, { key: 'Shift' }); }
const fresh = (): ComposeState => ({ mode: 'new', fields: { ...draftFor('new', null, ''), to: ['ada@example.test'], subject: 'Plan' } });
const file = (name: string, size: number, type = 'application/pdf') => { const f = new File(['x'], name, { type }); Object.defineProperty(f, 'size', { value: size }); return f; };

describe('card 27: the rich editor', () => {
  test('Ctrl B, I and U format the selection; the bar under Aa formats too; ⌘ Enter sends html and text', async () => {
    const { s, api } = open(fresh());
    const pm = editorOf(s.container);
    act(() => { pm.editor.commands.setContent('<p>bold words</p>'); pm.editor.commands.selectAll(); });
    fireEvent.keyDown(pm, { key: 'b', ctrlKey: true });
    fireEvent.keyDown(pm, { key: 'i', ctrlKey: true });
    fireEvent.keyDown(pm, { key: 'u', ctrlKey: true });
    expect(pm.editor.getHTML()).toBe('<p><strong><em><u>bold words</u></em></strong></p>');
    fireEvent.click(s.getByRole('button', { name: 'Formatting' }));
    const bar = s.getByRole('toolbar', { name: 'Formatting' });
    expect(within(bar).getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual(['Bold', 'Italic', 'Underline', 'Link', 'Code', 'Bulleted list', 'Numbered list', 'Quote']);
    // Card 41c: no emoji in the toolbar (GOAL-ui check 3); Link is an inline SVG icon with the same label.
    expect(/\p{Extended_Pictographic}/u.test(bar.textContent ?? '')).toBe(false);
    expect(within(bar).getByRole('button', { name: 'Link' }).querySelector('svg')).toBeTruthy();
    fireEvent.click(within(bar).getByRole('button', { name: 'Bulleted list' }));
    expect(pm.editor.getHTML()).toStartWith('<ul><li>');
    await act(async () => { fireEvent.keyDown(pm, { key: 'Enter', metaKey: true }); });
    await waitFor(() => expect(api.mailSend).toHaveBeenCalled());
    const saved = api.mailSaveDraft.mock.calls.at(-1)![0] as { html: string; body: string };
    expect(saved.html).toContain('<ul><li><p><strong><em><u>bold words</u></em></strong></p></li></ul>');
    expect(saved.body).toBe('- bold words');
  });

  test('Ctrl K asks for a link address and links the selection', async () => {
    const { s } = open(fresh());
    const pm = editorOf(s.container);
    act(() => { pm.editor.commands.setContent('<p>the plan</p>'); pm.editor.commands.selectAll(); });
    fireEvent.keyDown(pm, { key: 'k', ctrlKey: true });
    const field = await s.findByLabelText('Link address');
    typeIn(field, 'example.test/plan');
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(pm.editor.getHTML()).toContain('href="https://example.test/plan"');
  });

  test('a selection bubble shows only with a fine pointer while the bar is closed', async () => {
    const { s } = open(fresh());
    const pm = editorOf(s.container);
    act(() => { pm.editor.commands.setContent('<p>words</p>'); pm.editor.commands.focus(); pm.editor.commands.selectAll(); });
    // happy-dom reports no fine pointer, as on a phone.
    expect(s.queryByRole('toolbar', { name: 'Selection' })).toBeNull();
  });

  test('Escape in the editor blurs it and keeps it open', () => {
    const { s, onClose } = open(fresh());
    const pm = editorOf(s.container);
    pm.focus();
    fireEvent.keyDown(pm, { key: 'Escape' });
    expect(document.activeElement).not.toBe(pm);
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe('card 27: attachments in the editor', () => {
  test('the picker uploads each file at once with a progress chip; remove deletes the upload; send lists the ids', async () => {
    const { s, api } = open(fresh());
    const input = s.container.querySelector('input[type=file]') as HTMLInputElement;
    expect(input.multiple).toBe(true);
    await act(async () => { fireEvent.change(input, { target: { files: [file('plan.pdf', 2 * MB), file('notes.txt', 900, 'text/plain')] } }); });
    await waitFor(() => expect(api.mailUpload).toHaveBeenCalledTimes(2));
    const chips = s.getByRole('list', { name: 'Attachments' });
    expect(within(chips).getByText('plan.pdf')).toBeTruthy();
    expect(within(chips).getByText('2 MB')).toBeTruthy();
    await act(async () => { fireEvent.click(within(chips).getByRole('button', { name: 'Remove notes.txt' })); });
    expect(api.mailDeleteUpload).toHaveBeenCalledWith('u-notes.txt');
    await act(async () => { fireEvent.click(s.getByRole('button', { name: 'Send' })); });
    await waitFor(() => expect(api.mailSend).toHaveBeenCalled());
    expect(api.mailSaveDraft.mock.calls.at(-1)![0]).toMatchObject({ attachments: ['u-plan.pdf'] });
  });

  test('over 25 MB in total shows an error chip and never uploads', async () => {
    const { s, api } = open(fresh());
    const input = s.container.querySelector('input[type=file]') as HTMLInputElement;
    await act(async () => { fireEvent.change(input, { target: { files: [file('big.mov', 20 * MB, 'video/quicktime')] } }); });
    await act(async () => { fireEvent.change(input, { target: { files: [file('more.mov', 6 * MB, 'video/quicktime')] } }); });
    expect(api.mailUpload).toHaveBeenCalledTimes(1);
    const chip = within(s.getByRole('list', { name: 'Attachments' })).getByText('more.mov').closest('li')!;
    expect(chip.getAttribute('data-error')).not.toBeNull();
    expect(within(chip).getByText(/25 MB/)).toBeTruthy();
    fireEvent.click(within(chip).getByRole('button', { name: 'Remove more.mov' }));
    expect(api.mailDeleteUpload).not.toHaveBeenCalled();
  });

  test('dropping or pasting files on the editor attaches them', async () => {
    const { s, api } = open(fresh());
    const pm = editorOf(s.container);
    const drop = new Event('drop', { bubbles: true, cancelable: true }) as Event & { dataTransfer: unknown };
    drop.dataTransfer = { files: [file('dropped.pdf', 10)], types: ['Files'] };
    await act(async () => { pm.dispatchEvent(drop); });
    const paste = new Event('paste', { bubbles: true, cancelable: true }) as Event & { clipboardData: unknown };
    paste.clipboardData = { files: [file('pasted.png', 10, 'image/png')], types: ['Files'], getData: () => '' };
    await act(async () => { pm.dispatchEvent(paste); });
    await waitFor(() => expect(api.mailUpload).toHaveBeenCalledTimes(2));
    expect(api.mailUpload.mock.calls.map((c) => (c[0] as File).name)).toEqual(['dropped.pdf', 'pasted.png']);
  });

  test('forward lists the original files; a removed one is not sent', async () => {
    const files = [{ messageId: 'm1', attachment: { id: 'p1', name: 'report.pdf', type: 'application/pdf', size: 3000, inline: false, cid: null } },
      { messageId: 'm1', attachment: { id: 'p2', name: 'photo.png', type: 'image/png', size: 2000, inline: false, cid: null } }];
    const { s, api } = open({ mode: 'forward', fields: { ...draftFor('new', null, ''), to: ['ada@example.test'], subject: 'Fwd: x' }, files });
    const chips = s.getByRole('list', { name: 'Attachments' });
    fireEvent.click(within(chips).getByRole('button', { name: 'Remove photo.png' }));
    await act(async () => { fireEvent.click(s.getByRole('button', { name: 'Send' })); });
    await waitFor(() => expect(api.mailSend).toHaveBeenCalled());
    expect(api.mailSaveDraft.mock.calls.at(-1)![0]).toMatchObject({ forwardAttachments: [{ messageId: 'm1', attId: 'p1' }] });
  });
});

describe('card 27: signature', () => {
  const sig = '<p>Syn Owner</p>';
  test('new mail ends with it; the toggle removes it', async () => {
    const { s, api } = open(fresh(), { signature: sig });
    const pm = editorOf(s.container);
    act(() => { pm.editor.commands.setContent('<p>Hello</p>'); });
    expect(s.getByText('Syn Owner')).toBeTruthy();
    await act(async () => { fireEvent.click(s.getByRole('button', { name: 'Close and keep the draft' })); });
    await waitFor(() => expect(api.mailSaveDraft).toHaveBeenCalled());
    expect((api.mailSaveDraft.mock.calls.at(-1)![0] as { html: string }).html).toBe('<p>Hello</p><div data-signature=""><p>-- </p><p>Syn Owner</p></div>');
    s.unmount();
    const again = open(fresh(), { signature: sig });
    fireEvent.click(again.s.getByRole('switch', { name: 'Signature' }));
    act(() => { editorOf(again.s.container).editor.commands.setContent('<p>Hi</p>'); });
    await act(async () => { fireEvent.click(again.s.getByRole('button', { name: 'Close and keep the draft' })); });
    await waitFor(() => expect(again.api.mailSaveDraft).toHaveBeenCalled());
    expect((again.api.mailSaveDraft.mock.calls.at(-1)![0] as { html: string }).html).toBe('<p>Hi</p>');
  });

  test('a reply puts it above the quoted text', async () => {
    const m = { id: 'm1', threadId: 't1', from: { name: 'Ada', email: 'ada@example.test' }, to: [{ email: 'owner@example.test' }], cc: [], subject: 'Plan', snippet: '',
      bodyText: 'Original words', date: '2026-12-01T10:00:00Z', labelIds: [], unread: false };
    const { s, api } = open({ mode: 'reply', fields: draftFor('reply', m, 'owner@example.test') }, { signature: sig });
    act(() => { editorOf(s.container).editor.commands.setContent('<p>Thanks</p>'); });
    await act(async () => { fireEvent.click(s.getByRole('button', { name: 'Close and keep the draft' })); });
    await waitFor(() => expect(api.mailSaveDraft).toHaveBeenCalled());
    const html = (api.mailSaveDraft.mock.calls.at(-1)![0] as { html: string }).html;
    expect(html.indexOf('Thanks')).toBeLessThan(html.indexOf('Syn Owner'));
    expect(html.indexOf('Syn Owner')).toBeLessThan(html.indexOf('<blockquote>'));
    expect(html).toContain('Original words');
  });
});

describe('card 27: recipient suggestions', () => {
  test('typing asks after 150 ms; arrows and Enter pick; Tab picks; Escape closes; Backspace removes the last chip', async () => {
    const { s, api } = open({ mode: 'new', fields: draftFor('new', null, '') });
    const to = s.getByLabelText('To') as HTMLInputElement;
    typeIn(to, 'le');
    expect(api.mailContacts).not.toHaveBeenCalled();
    const list = await s.findByRole('listbox', { name: 'Suggestions' });
    expect(api.mailContacts).toHaveBeenCalledWith('le');
    expect(within(list).getAllByRole('option').length).toBe(2);
    fireEvent.keyDown(to, { key: 'ArrowDown' });
    expect(within(list).getAllByRole('option')[1]!.getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(to, { key: 'Enter' });
    expect(s.getByText('Leo Park <leo@example.test>')).toBeTruthy();
    typeIn(to, 'le');
    await s.findByRole('listbox', { name: 'Suggestions' });
    fireEvent.keyDown(to, { key: 'Tab' });
    expect(s.getByText('Leah Cohen <leah@example.test>')).toBeTruthy();
    typeIn(to, 'le');
    await s.findByRole('listbox', { name: 'Suggestions' });
    fireEvent.keyDown(to, { key: 'Escape' });
    expect(s.queryByRole('listbox', { name: 'Suggestions' })).toBeNull();
    typeIn(to, '');
    fireEvent.keyDown(to, { key: 'Backspace' });
    expect(s.queryByText('Leah Cohen <leah@example.test>')).toBeNull();
    expect(s.getByText('Leo Park <leo@example.test>')).toBeTruthy();
  });

  test('pasting an address list makes chips', () => {
    const { s } = open({ mode: 'new', fields: draftFor('new', null, '') });
    const to = s.getByLabelText('To');
    fireEvent.paste(to, { clipboardData: { getData: () => 'a@b.com, Name <c@d.com>' } });
    expect(s.getByText('a@b.com')).toBeTruthy();
    expect(s.getByText('Name <c@d.com>')).toBeTruthy();
  });
});

describe('card 29: follow up from the editor', () => {
  test('the send menu sets "Remind me if no reply"; it shows quietly with Cancel and goes out as remindAt', async () => {
    const { s, api } = open(fresh());
    fireEvent.click(s.getByRole('button', { name: 'Send later' }));
    const menu = s.getByRole('menu', { name: 'Send later' });
    fireEvent.click(within(menu).getByRole('menuitem', { name: /In 3 days/ }));
    const note = s.getByText(/^Reminder /);
    fireEvent.click(within(note).getByRole('button', { name: 'Cancel reminder' }));
    expect(s.queryByText(/^Reminder /)).toBeNull();
    fireEvent.click(s.getByRole('button', { name: 'Send later' }));
    fireEvent.click(within(s.getByRole('menu', { name: 'Send later' })).getByRole('menuitem', { name: /In 1 day/ }));
    await act(async () => { fireEvent.click(s.getByRole('button', { name: 'Send' })); });
    await waitFor(() => expect(api.mailSend).toHaveBeenCalled());
    const sent = api.mailSend.mock.calls.at(-1)![0] as { remindAt?: string };
    expect(Date.parse(sent.remindAt!)).toBeGreaterThan(Date.now());
  });
});
