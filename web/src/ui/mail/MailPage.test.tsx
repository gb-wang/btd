import { useDom } from '../../test/dom';
import { describe, expect, mock, test } from 'bun:test';
import { act, fireEvent, render, waitFor, within } from '@testing-library/react';
import type { Store } from '../../store';
import type { ItemsStore } from '../items/store';
import { MailPage } from './MailPage';
import type { InboxResponse, InboxRow, MailStatus } from './model';

useDom();
/** React here sees a value change on the next key event (its input event fallback), as in a browser while typing. */
function typeInto(el: HTMLElement, value: string) {
  el.focus();
  // Card 27: the message is a Tiptap editor (its DOM node carries it); other fields are inputs.
  const editor = (el as HTMLElement & { editor?: { commands: { setContent: (html: string) => void } } }).editor;
  if (editor) { act(() => { editor.commands.setContent(`<p>${value}</p>`); }); return; }
  fireEvent.change(el, { target: { value } }); fireEvent.keyUp(el, { key: 'Shift' });
}
const row = (id: string, kind: InboxRow['kind'], subject: string): InboxRow => ({ id, accountId: 'acc', from: { name: `Syn ${id}`, email: `${id}@example.test` },
  subject, snippet: 'synthetic snippet', time: '2026-12-01T10:00:00Z', count: 1, labels: [], unread: true, pinned: false, kind });
const inbox = (): InboxResponse => ({ pinned: [row('p1', 'people', 'Pinned note')], people: [row('a1', 'people', 'Lunch plan'), row('a2', 'people', 'Draft review')],
  newsletters: [row('n1', 'newsletter', 'Weekly digest')], notifications: [row('x1', 'notification', 'Build passed')] });

function fake(status: Partial<MailStatus> = {}) {
  const api = {
    mailStatus: mock(async () => ({ connected: true, email: 'owner@example.test', syncedAt: '2026-12-01T10:00:00Z', error: null, threads: 5, unread: 5, ...status })),
    mailInbox: mock(async () => inbox()), mailPin: mock(async () => ({})), mailSync: mock(async () => ({})),
    mailArchive: mock(async () => ({})), mailRead: mock(async () => ({})), mailStar: mock(async () => ({})), mailTrash: mock(async () => ({})), mailSnooze: mock(async () => ({})),
    mailLabel: mock(async () => ({})), mailLabels: mock(async () => [{ id: 'Label_1', name: 'Synthetic', system: false, color: null }]),
    mailFolder: mock(async () => [row('z1', 'people', 'Old receipt')]), mailDrafts: mock(async () => []),
    mailOutbox: mock(async () => [{ id: 'o1', sendAt: '2026-12-08T13:00:00Z', status: 'scheduled', error: null, to: [{ email: 'ada@example.test' }], subject: 'Later note' }]),
    mailSaveDraft: mock(async (d: object) => ({ ...d, id: 'd1' })), mailDeleteDraft: mock(async () => ({})),
    mailSignature: mock(async () => ({ html: '' })), mailSetSignature: mock(async (html: string) => ({ html })), mailContacts: mock(async () => []),
    mailSettings: mock(async () => ({ gatekeeper: true, waitingDays: 3 })), mailSetSettings: mock(async (x: object) => x),
    mailUpload: mock(async () => ({ id: 'u1', name: 'x', type: 'text/plain', size: 1 })), mailDeleteUpload: mock(async () => ({ ok: true })),
    url: (path: string) => `http://localhost${path}`,
    mailSend: mock(async (_input: object) => ({ outboxId: 'o2', sendAt: new Date(Date.now() + 10_000).toISOString() })), mailCancelSend: mock(async () => ({})),
    mailThread: mock(async (id: string) => ({ id, accountId: 'acc', subject: 'Lunch plan', kind: 'people', labels: [],
      messages: [{ id: 'm1', threadId: id, from: { email: 'a1@example.test' }, to: [], cc: [], subject: 'Lunch plan', snippet: '', date: '2026-12-01T10:00:00Z',
        bodyText: 'Hi <img src="https://tracker.example.test/p.png"> see https://example.test/menu', labelIds: [], unread: true }] })),
  };
  const create = mock(async (input: { project_id: string; name: string; description?: string }) => ({ id: 'item-1', ...input }));
  const feed = { projects: [{ id: 'proj-1', name: 'Synthetic', archived_on: null }] } as never;
  return { api, create, props: { store: { api } as unknown as Store, feed, items: { create } as unknown as ItemsStore } };
}

describe('Mail page', () => {
  test('four sections with counts; j moves, e archives, Undo brings it back', async () => {
    const { api, props } = fake();
    const s = render(<MailPage {...props} open={null} onOpen={() => {}} />);
    await waitFor(() => expect(s.getByText('Lunch plan')).toBeTruthy());
    expect(s.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual(['Pinned1', 'People2', 'Newsletters1', 'Notifications1']);
    fireEvent.keyDown(window, { key: 'j' });
    fireEvent.keyDown(window, { key: 'j' });
    expect(document.activeElement?.getAttribute('data-id')).toBe('a1');
    fireEvent.keyDown(window, { key: 'e' });
    await waitFor(() => expect(api.mailArchive).toHaveBeenCalledWith('a1'));
    await waitFor(() => expect(s.queryByText('Lunch plan')).toBeNull());
    fireEvent.click(s.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(api.mailArchive).toHaveBeenCalledWith('a1', false));
  });

  test('Enter opens; the thread is plain text with links and no image; t makes a task with the mail reference', async () => {
    const { create, props } = fake();
    const onOpen = mock();
    const s = render(<MailPage {...props} open="a1" onOpen={onOpen} />);
    await waitFor(() => expect(s.getByRole('link', { name: 'https://example.test/menu' })).toBeTruthy());
    expect(document.querySelector('.btd-mail-thread img')).toBeNull();
    expect(s.getByText(/<img src=/)).toBeTruthy();
    expect(s.getByRole('link', { name: 'https://example.test/menu' }).getAttribute('rel')).toBe('noopener noreferrer');
    expect(s.getByRole('link', { name: /Open in Gmail/ }).getAttribute('href')).toBe('https://mail.google.com/mail/u/0/#all/a1');
    await act(async () => { fireEvent.keyDown(window, { key: 't' }); });
    await waitFor(() => expect(create).toHaveBeenCalled());
    expect(create.mock.calls[0]![0]).toEqual({ project_id: 'proj-1', name: 'Lunch plan', description: 'From mail: Lunch plan, Syn a1 <a1@example.test>, 2026-12-01 (mail:a1)' });
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onOpen).toHaveBeenCalledWith(null);
  });

  test('not connected: one Connect Gmail step that leads to Connections', async () => {
    const { props } = fake({ connected: false, email: null });
    const s = render(<MailPage {...props} open={null} onOpen={() => {}} />);
    await waitFor(() => expect(s.getByText('Connect Gmail', { selector: 'p' })).toBeTruthy());
    expect(s.getByRole('link', { name: 'Connect Gmail' }).getAttribute('href')).toBe('?settings=connections&section=overview#settings');
    expect(s.getByText(/Connect Gmail to read/)).toBeTruthy();
  });

  test('u, s and # act on the focused thread; # has Undo', async () => {
    const { api, props } = fake();
    const s = render(<MailPage {...props} open={null} onOpen={() => {}} />);
    await waitFor(() => expect(s.getByText('Lunch plan')).toBeTruthy());
    fireEvent.keyDown(window, { key: 'j' });
    fireEvent.keyDown(window, { key: 'u' });
    await waitFor(() => expect(api.mailRead).toHaveBeenCalledWith('p1', true));
    fireEvent.keyDown(window, { key: 's' });
    await waitFor(() => expect(api.mailStar).toHaveBeenCalledWith('p1', true));
    fireEvent.keyDown(window, { key: '#' });
    await waitFor(() => expect(api.mailTrash).toHaveBeenCalledWith('p1'));
    fireEvent.click(await s.findByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(api.mailTrash).toHaveBeenCalledWith('p1', false));
  });

  test('r opens a reply; keys wait while typing; ⌘ Enter sends with a 10 s Undo that cancels', async () => {
    const { api, props } = fake();
    const s = render(<MailPage {...props} open="a1" onOpen={() => {}} />);
    await waitFor(() => expect(s.getByRole('link', { name: 'https://example.test/menu' })).toBeTruthy());
    fireEvent.keyDown(window, { key: 'r' });
    const editor = await s.findByRole('dialog', { name: 'Reply' });
    expect(within(editor).getByText('a1@example.test')).toBeTruthy();
    expect((s.getByLabelText('Subject') as HTMLInputElement).value).toBe('Re: Lunch plan');
    const body = s.getByLabelText('Message') as HTMLTextAreaElement;
    typeInto(body, 'Synthetic answer');
    fireEvent.keyDown(body, { key: 'e' });
    expect(api.mailArchive).not.toHaveBeenCalled();
    await act(async () => { fireEvent.keyDown(body, { key: 'Enter', metaKey: true }); });
    await waitFor(() => expect(api.mailSend).toHaveBeenCalled());
    expect(api.mailSend.mock.calls[0]![0]).toMatchObject({ draftId: 'd1' });
    expect(api.mailSaveDraft.mock.calls.at(-1)![0]).toMatchObject({ to: [{ email: 'a1@example.test' }], subject: 'Re: Lunch plan', threadId: 'a1', replyTo: 'm1' });
    expect((api.mailSaveDraft.mock.calls.at(-1)![0] as { body: string }).body).toStartWith('Synthetic answer\n\nOn ');
    expect(editor.isConnected).toBe(false);
    expect(await s.findByText(/Sending in (10|9) s/)).toBeTruthy();
    fireEvent.click(s.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(api.mailCancelSend).toHaveBeenCalledWith('o2'));
  });

  test('card 41a: two sends inside 10 s keep one Undo each; each Undo cancels only its own send', async () => {
    const { api, props } = fake();
    let n = 0;
    api.mailSend.mockImplementation(async () => ({ outboxId: `o${++n}x`, sendAt: new Date(Date.now() + 10_000).toISOString() }));
    const s = render(<MailPage {...props} open="a1" onOpen={() => {}} />);
    await waitFor(() => expect(s.getByRole('link', { name: 'https://example.test/menu' })).toBeTruthy());
    for (const text of ['Synthetic first', 'Synthetic second']) {
      await waitFor(() => expect(s.queryByRole('dialog', { name: 'Reply' })).toBeNull());
      await waitFor(() => { fireEvent.keyDown(window, { key: 'r' }); expect(s.getByRole('dialog', { name: 'Reply' })).toBeTruthy(); });
      const body = s.getByLabelText('Message') as HTMLElement;
      typeInto(body, text);
      await act(async () => { fireEvent.keyDown(body, { key: 'Enter', metaKey: true }); });
      await waitFor(() => expect(api.mailSend).toHaveBeenCalledTimes(text === 'Synthetic first' ? 1 : 2));
    }
    const toasts = () => s.getAllByText(/Sending in (10|9) s/).map((el) => el.closest('[role="status"]') as HTMLElement);
    await waitFor(() => expect(toasts().length).toBe(2));
    fireEvent.click(within(toasts()[1]!).getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(api.mailCancelSend).toHaveBeenCalledWith('o2x'));
    await waitFor(() => expect(toasts().length).toBe(1));
    fireEvent.click(within(toasts()[0]!).getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(api.mailCancelSend).toHaveBeenCalledWith('o1x'));
    expect(api.mailCancelSend.mock.calls.map((c) => (c as unknown[])[0])).toEqual(['o2x', 'o1x']);
  });

  test('folders: Trash restores; Scheduled lists the outbox with Cancel', async () => {
    const { api, props } = fake();
    const s = render(<MailPage {...props} open={null} onOpen={() => {}} />);
    await waitFor(() => expect(s.getByText('Lunch plan')).toBeTruthy());
    fireEvent.click(s.getByRole('button', { name: 'Trash' }));
    await waitFor(() => expect(api.mailFolder).toHaveBeenCalledWith('trash'));
    fireEvent.click(await s.findByRole('button', { name: 'Restore: Old receipt' }));
    await waitFor(() => expect(api.mailTrash).toHaveBeenCalledWith('z1', false));
    const loads = api.mailInbox.mock.calls.length;
    fireEvent.click(s.getByRole('button', { name: 'Inbox' }));
    await waitFor(() => expect(api.mailInbox.mock.calls.length).toBeGreaterThan(loads));
    fireEvent.click(s.getByRole('button', { name: 'Scheduled' }));
    expect(await s.findByText('Later note')).toBeTruthy();
    fireEvent.click(s.getByRole('button', { name: 'Cancel: Later note' }));
    await waitFor(() => expect(api.mailCancelSend).toHaveBeenCalledWith('o1'));
  });

  test('card 22: a disabled API shows the hint and the console link; while syncing it is quiet text and the inbox shows', async () => {
    const lastError = { status: 403, reason: 'accessNotConfigured', message: 'm', kind: 'disabled', at: '2026-12-01T09:30:00Z', hint: "Turn on the Gmail API in btd's Google Cloud project, wait a few minutes, then press Sync." };
    const failed = fake({ error: lastError.hint, lastError: lastError as never, syncing: false, threads: 0, syncedAt: null });
    const s = render(<MailPage {...failed.props} open={null} onOpen={() => {}} />);
    expect(await s.findByText(lastError.hint)).toBeTruthy();
    expect(s.getByRole('link', { name: 'Open the Gmail API page' }).getAttribute('href')).toBe('https://console.cloud.google.com/apis/library/gmail.googleapis.com');
    s.unmount();
    const busy = fake({ error: lastError.hint, lastError: lastError as never, syncing: true, threads: 51, syncedAt: null });
    const t = render(<MailPage {...busy.props} open={null} onOpen={() => {}} />);
    expect(await t.findByText('Syncing, 51 threads so far')).toBeTruthy();
    await waitFor(() => expect(t.getByText('Lunch plan')).toBeTruthy());
    expect(t.getByText(/^Last try failed at/).closest('[data-tone="error"]')).toBeNull();
    expect(t.queryByRole('alert')).toBeNull();
  });

  test('a readonly connection shows one Reconnect step and disables changes; reading still works', async () => {
    const { api, props } = fake({ canModify: false, needsReconnect: true });
    const s = render(<MailPage {...props} open="a1" onOpen={() => {}} />);
    expect(await s.findByText('Reconnect Gmail to archive, label and send')).toBeTruthy();
    expect(s.getAllByRole('link', { name: 'Reconnect Gmail' })).toHaveLength(1);
    await waitFor(() => expect(s.getByRole('link', { name: 'https://example.test/menu' })).toBeTruthy());
    const archive = s.getByRole('button', { name: 'Archive: Lunch plan' });
    expect(within(s.getByRole('toolbar', { name: 'Thread actions' })).getByRole('button', { name: 'Archive' }).hasAttribute('disabled')).toBe(true);
    expect(archive.hasAttribute('disabled')).toBe(true);
    expect(archive.getAttribute('title')).toBe('Reconnect Gmail to archive, label and send');
    fireEvent.keyDown(window, { key: 'e' });
    expect(api.mailArchive).not.toHaveBeenCalled();
    expect(api.mailRead).not.toHaveBeenCalled();
  });

  test('a closed draft reopens from Drafts; Discard asks inside the editor, then deletes it', async () => {
    const { api, props } = fake();
    api.mailDrafts.mockImplementation(async () => [{ id: 'd1', to: [{ email: 'a1@example.test' }], cc: [], bcc: [], subject: 'Re: Lunch plan', body: 'Kept text', threadId: 'a1', replyTo: 'm1' }] as never);
    const s = render(<MailPage {...props} open="a1" onOpen={() => {}} />);
    await waitFor(() => expect(s.getByRole('link', { name: 'https://example.test/menu' })).toBeTruthy());
    fireEvent.keyDown(window, { key: 'r' });
    const editor = await s.findByRole('dialog', { name: 'Reply' });
    typeInto(within(editor).getByLabelText('Message'), 'Kept text');
    await waitFor(() => expect(within(editor).getByLabelText('Message').textContent).toBe('Kept text'));
    await act(async () => { fireEvent.click(within(editor).getByRole('button', { name: 'Close and keep the draft' })); });
    await waitFor(() => expect(api.mailSaveDraft).toHaveBeenCalled());
    await waitFor(() => expect(s.queryByRole('dialog')).toBeNull());
    fireEvent.click(s.getByRole('button', { name: 'Drafts' }));
    fireEvent.click(await s.findByRole('button', { name: /Re: Lunch plan/ }));
    const again = await s.findByRole('dialog');
    expect(within(again).getByLabelText('Message').textContent).toBe('Kept text');
    fireEvent.click(within(again).getByRole('button', { name: 'Discard' }));
    expect(within(again).getByText('Discard this draft?')).toBeTruthy();
    await act(async () => { fireEvent.click(within(again).getByRole('button', { name: 'Discard draft' })); });
    await waitFor(() => expect(api.mailDeleteDraft).toHaveBeenCalledWith('d1'));
    await waitFor(() => expect(s.queryByRole('dialog')).toBeNull());
  });

  test('card 25: HTML messages render in a locked frame, older messages stay folded until clicked; Display sets Images and colors', async () => {
    const { api, props } = fake();
    localStorage.clear();
    const m = (id: string, hasHtml: boolean, bodyText: string) => ({ id, threadId: 'n1', from: { name: 'Northwind', email: 'deals@northwind.example' }, to: [], cc: [],
      subject: 'Weekly digest', snippet: `${id} snippet`, date: '2026-12-01T10:00:00Z', bodyText, labelIds: [], unread: false, hasHtml });
    api.mailThread.mockImplementation((async (id: string) => ({ id, accountId: 'acc', subject: 'Weekly digest', kind: 'newsletter', labels: [],
      messages: [m('old', true, 'Older issue text'), m('new', true, 'Newest issue text')] })) as never);
    const html = mock(async (_id: string, _images: boolean) => ({ html: '<table width="600"><tr><td>Issue</td></tr></table>', tooBig: false, images: 2 }));
    Object.assign(api, { mailHtml: html });
    const s = render(<MailPage {...props} open="n1" onOpen={() => {}} />);
    await waitFor(() => expect(s.container.querySelectorAll('.btd-mail-thread iframe').length).toBe(1));
    expect(html).toHaveBeenCalledTimes(1);
    expect(html).toHaveBeenCalledWith('new', true);
    expect(s.queryByText('Newest issue text')).toBeNull();
    fireEvent.click(s.getByRole('button', { name: /old snippet/ }));
    await waitFor(() => expect(s.container.querySelectorAll('.btd-mail-thread iframe').length).toBe(2));
    expect(html).toHaveBeenCalledWith('old', true);
    fireEvent.click(s.getByRole('button', { name: 'Display' }));
    const menu = await s.findByRole('menu', { name: 'Display' });
    fireEvent.click(within(menu).getByRole('menuitemradio', { name: 'Ask first' }));
    fireEvent.click(within(menu).getByRole('menuitemradio', { name: 'Original' }));
    expect(JSON.parse(localStorage.getItem('btd.mail.html.v1')!)).toEqual({ images: 'ask', colors: 'original' });
    await waitFor(() => expect(html).toHaveBeenCalledWith('new', false));
    await waitFor(() => expect(s.getAllByText('Images hidden').length).toBe(2));
    localStorage.clear();
  });
  test('card 27: Reply opens inline under the thread; older messages fold behind one line; details show the headers', async () => {
    const { api, props } = fake();
    const m = (id: string, unread = false) => ({ id, threadId: 'a1', from: { name: 'Syn Ada', email: 'ada@example.test' }, to: [{ email: 'owner@example.test' }], cc: [{ email: 'cy@example.test' }],
      subject: 'Long thread', snippet: `${id} snippet`, date: '2026-12-01T10:00:00Z', bodyText: `${id} body`, labelIds: ['INBOX'], unread, attachments: [] });
    api.mailThread.mockImplementation((async (id: string) => ({ id, accountId: 'acc', subject: 'Long thread', kind: 'people', labels: [],
      messages: [m('m1'), m('m2', true), m('m3'), m('m4'), m('m5')] })) as never);
    const s = render(<MailPage {...props} open="a1" onOpen={() => {}} />);
    const fold = await s.findByRole('button', { name: '2 older messages' });
    expect(s.queryByText('m1 snippet')).toBeNull();
    expect(s.getByText('m2 body')).toBeTruthy();
    expect(s.getByText('m5 body')).toBeTruthy();
    fireEvent.click(fold);
    expect(s.getByText('m1 snippet')).toBeTruthy();
    const article = s.getByText('m5 body').closest('article')!;
    fireEvent.click(within(article).getByRole('button', { name: 'Details' }));
    const table = within(article).getByRole('table');
    expect(within(table).getByText('cy@example.test')).toBeTruthy();
    expect(within(table).getByText('INBOX')).toBeTruthy();
    fireEvent.click(s.getByRole('button', { name: 'Reply' }));
    const editor = await s.findByRole('dialog', { name: 'Reply' });
    expect(editor.closest('.btd-mail-thread')).not.toBeNull();
    expect(editor.getAttribute('data-inline')).toBe('');
    fireEvent.click(s.getByRole('button', { name: 'Compose' }));
    await waitFor(() => expect(s.getByRole('dialog', { name: 'New message' }).closest('.btd-mail-thread')).toBeNull());
    expect(api.mailSignature).toHaveBeenCalled();
  });

  test('card 27/29: attachment chips; images preview in a layer, PDFs open in a new tab; other files download', async () => {
    const { api, props } = fake();
    const att = (id: string, name: string, type: string) => ({ id, name, type, size: 2048, inline: false, cid: null, url: `/api/v1/mail/messages/m1/attachments/${id}?s=sig` });
    api.mailThread.mockImplementation((async (id: string) => ({ id, accountId: 'acc', subject: 'Files', kind: 'people', labels: [],
      messages: [{ id: 'm1', threadId: id, from: { email: 'ada@example.test' }, to: [], cc: [], subject: 'Files', snippet: '', date: '2026-12-01T10:00:00Z', bodyText: 'See files',
        labelIds: [], unread: false, attachments: [att('p1', 'report.pdf', 'application/pdf'), att('p2', 'photo.png', 'image/png'), att('p3', 'bundle.zip', 'application/zip'),
          { ...att('p4', '', 'image/png'), inline: true, cid: 'logo' }] }] })) as never);
    const onOpen = mock();
    const s = render(<MailPage {...props} open="a1" onOpen={onOpen} />);
    const chips = await s.findByRole('list', { name: 'Files' });
    expect(within(chips).getAllByRole('listitem').length).toBe(3);
    expect(within(chips).getByRole('link', { name: 'Download bundle.zip' }).getAttribute('href')).toBe('http://localhost/api/v1/mail/messages/m1/attachments/p3?s=sig');
    expect((within(chips).getByRole('img', { name: 'photo.png' }) as HTMLImageElement).getAttribute('src')).toBe('http://localhost/api/v1/mail/messages/m1/attachments/p2?s=sig&inline=1');
    expect(within(chips).queryByRole('button', { name: 'Preview bundle.zip' })).toBeNull();
    const pdf = within(chips).getByRole('link', { name: 'Open report.pdf' });
    expect([pdf.getAttribute('href'), pdf.getAttribute('target')]).toEqual(['http://localhost/api/v1/mail/messages/m1/attachments/p1?s=sig&inline=1', '_blank']);
    fireEvent.click(within(chips).getByRole('button', { name: 'Preview photo.png' }));
    const layer = s.getByRole('dialog', { name: 'photo.png' });
    expect(layer.querySelector('img')).not.toBeNull();
    expect(s.container.querySelector('iframe')).toBeNull();
    fireEvent.keyDown(layer, { key: 'Escape' });
    expect(s.queryByRole('dialog', { name: 'photo.png' })).toBeNull();
    expect(onOpen).not.toHaveBeenCalledWith(null);
    fireEvent.keyDown(window, { key: 'f' });
    const editor = await s.findByRole('dialog', { name: 'Forward' });
    expect(within(within(editor).getByRole('list', { name: 'Attachments' })).getAllByRole('listitem').length).toBe(3);
  });

  test('card 27: the signature is set in the Display menu', async () => {
    const { api, props } = fake();
    const s = render(<MailPage {...props} open={null} onOpen={() => {}} />);
    await waitFor(() => expect(s.getByText('Lunch plan')).toBeTruthy());
    fireEvent.click(s.getByRole('button', { name: 'Display' }));
    fireEvent.click(within(await s.findByRole('menu', { name: 'Display' })).getByRole('menuitem', { name: 'Signature…' }));
    const box = await s.findByRole('dialog', { name: 'Signature' });
    const pm = box.querySelector('.ProseMirror') as HTMLElement & { editor: { commands: { setContent: (h: string) => void } } };
    act(() => { pm.editor.commands.setContent('<p>Syn Owner</p>'); });
    await act(async () => { fireEvent.click(within(box).getByRole('button', { name: 'Save signature' })); });
    expect(api.mailSetSignature).toHaveBeenCalledWith('<p>Syn Owner</p>');
  });
});
