import { useDom } from '../../test/dom';
import { describe, expect, test } from 'bun:test';
import { render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { BtdClient } from '../../api';
import { AgentsStore } from './store';
import { Composer, attachmentFor, composeMessage, pastedTextAttachment, shouldAttachPaste } from './Composer';
import { renderMarkdown } from './markdown';

useDom();

describe('attachments', () => {
  test('a small text file is inlined, an image rides inline, anything else is kept and linked', async () => {
    const text = await attachmentFor(new File(['hello\nworld'], 'notes.md', { type: 'text/markdown' }));
    expect(text).toMatchObject({ kind: 'text', text: 'hello\nworld', mime: 'text/markdown' });
    const image = await attachmentFor(new File([new Uint8Array([137, 80, 78, 71])], 'a.png', { type: 'image/png' }));
    expect(image.kind).toBe('image'); expect(image.dataUrl?.startsWith('data:image/png;base64,')).toBe(true);
    const pdf = await attachmentFor(new File([new Uint8Array([37, 80, 68, 70, 0, 1])], 'paper.pdf', { type: 'application/pdf' }));
    expect(pdf.kind).toBe('file');
    const binary = await attachmentFor(new File([new Uint8Array([0, 1, 2])], 'odd.txt', { type: 'text/plain' }));
    expect(binary.kind).toBe('file');
  });
  test('the turn text carries inlined files and links to kept ones', () => {
    const message = composeMessage('look', [pastedTextAttachment('a\nb', 0), { id: 'f', name: 'paper.pdf', size: 3, mime: 'application/pdf', kind: 'file' }], { f: 'https://btd.example/api/v1/agents/file?id=abc&name=paper.pdf' });
    expect(message).toBe('look\n\n<file name="pasted-text.txt" mime="text/plain">\na\nb\n</file>\n\n[Attached file: https://btd.example/api/v1/agents/file?id=abc&name=paper.pdf]');
    expect(shouldAttachPaste('short')).toBe(false); expect(shouldAttachPaste('x'.repeat(1500))).toBe(true); expect(shouldAttachPaste(Array(22).fill('l').join('\n'))).toBe(true);
  });
  test('messages render inlined files as folded cards with their first lines, and kept files as links', () => {
    const root = document.createElement('div');
    root.innerHTML = renderMarkdown('see\n\n<file name="pasted-text.txt" mime="text/plain">\nfirst line here\nsecond line\nthird\n</file>\n\n[Attached file: https://btd.example/api/v1/agents/file?id=abc&name=paper%20v2.pdf]');
    const card = root.querySelector('details.btd-attachment')!;
    expect(card.querySelector('.btd-attachment-name')?.textContent).toBe('pasted-text.txt');
    expect(card.querySelector('.btd-attachment-detail')?.textContent).toBe('3 lines · first line here · second line');
    expect(card.querySelector('pre')?.textContent).toBe('first line here\nsecond line\nthird');
    const link = root.querySelector('.btd-attachment[data-btd-attachment="link"] a')!;
    expect(link.textContent).toBe('paper v2.pdf'); expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    expect(root.querySelector('script, [onclick]')).toBeNull();
  });
});

describe('Composer', () => {
  test('pasting long text becomes a file chip with its first lines; sending inlines it', async () => {
    const sent: { message: string; images?: string[] }[] = [];
    const client = { agentChat: async (input: { message: string; images?: string[] }) => { sent.push(input); }, agentMessages: async () => ({ messages: [], hasOlder: false, nextOffset: 0, cursor: null }), agentSessions: async () => ({ sessions: [], hasMore: false, offset: 0, errors: [] }), uploadAgentFile: async () => { throw new Error('not expected'); } } as unknown as BtdClient;
    const store = new AgentsStore(() => client);
    (store as unknown as { state: { current: { profile: string; id: string } } }).state.current = { profile: 'default', id: 'abcd' };
    const screen = render(<Composer store={store} api={() => client} run={null} profileName="default" profileLabel="Chief" />);
    const box = screen.getByRole('textbox', { name: 'Message Chief' });
    const user = userEvent.setup();
    await user.click(box);
    const long = Array.from({ length: 30 }, (_, i) => `line ${i + 1} of the pasted log`).join('\n');
    await user.paste(long);
    await waitFor(() => expect(screen.getByText('pasted-text.txt')).toBeTruthy());
    expect(screen.getByText('line 1 of the pasted log · line 2 of the pasted log')).toBeTruthy();
    expect((box as HTMLTextAreaElement).value).toBe('');
    await user.type(box, 'summarize this{Enter}');
    await waitFor(() => expect(sent.length).toBe(1));
    expect(sent[0]!.message.startsWith('summarize this\n\n<file name="pasted-text.txt" mime="text/plain">\nline 1 of the pasted log')).toBe(true);
    expect(sent[0]!.images).toBeUndefined();
  });
});
