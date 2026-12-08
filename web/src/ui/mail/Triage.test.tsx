import { useDom } from '../../test/dom';
import { describe, expect, mock, test } from 'bun:test';
import { act, fireEvent, render, waitFor, within } from '@testing-library/react';
import type { Store } from '../../store';
import type { ItemsStore } from '../items/store';
import { MailPage } from './MailPage';
import type { InboxResponse, InboxRow } from './model';

useDom();
const row = (id: string, p: Partial<InboxRow> = {}): InboxRow => ({ id, accountId: 'acc', from: { name: `Syn ${id}`, email: `${id}@example.test` }, subject: `Subject ${id}`,
  snippet: '', time: '2026-12-01T10:00:00Z', count: 1, labels: [], unread: false, pinned: false, kind: 'people', groupKey: `${id}@example.test`, ...p });
const inbox = (): InboxResponse => ({
  pinned: [], newsletters: [], notifications: [],
  people: [row('a1'), row('a2'), row('a3'), row('n1', { newSender: true }), row('d1', { due: { date: '2026-12-01', time: null, overdue: true }, steps: { done: 2, total: 5 } }),
    row('g1', { groupKey: 'busy@example.test' }), row('g2', { groupKey: 'busy@example.test' })],
  summary: { people: 3, newSenders: 1, dueToday: 0, overdue: 1, waiting: 1, noReply: 0 },
});
function fake() {
  const api = {
    mailStatus: mock(async () => ({ connected: true, email: 'owner@example.test', syncedAt: '2026-12-01T10:00:00Z', error: null, threads: 7, unread: 0 })),
    mailInbox: mock(async () => inbox()), mailLabels: mock(async () => []), mailSignature: mock(async () => ({ html: '' })),
    mailSettings: mock(async () => ({ gatekeeper: true, waitingDays: 3 })), mailSetSettings: mock(async (s: object) => s),
    mailFolder: mock(async (name: string) => name === 'waiting' ? [row('w1', { waiting: true, from: { name: 'Personal', email: 'owner@example.test' }, groupKey: 'pia@example.test' })] : []),
    mailArchive: mock(async () => ({})), mailRead: mock(async () => ({})), mailAside: mock(async () => ({})), mailSender: mock(async () => ({ ok: true })),
    mailBulk: mock(async (ids: string[]) => ({ results: ids.map((id) => ({ id, ok: true })), undo: 'tok-1' })), mailBulkUndo: mock(async () => ({ results: [] })),
    mailRemind: mock(async (_id: string, _at: string | null) => ({})), mailDue: mock(async (_id: string, _d: string | null) => ({})), mailSteps: mock(async (_id: string, _s: object[]) => ({})),
    mailThread: mock(async (id: string) => ({ id, accountId: 'acc', subject: 'Subject d1', kind: 'people', labels: [], newSender: true, blocked: false, waiting: false, noReply: false,
      aside: null, due: { date: '2026-12-01', time: null, overdue: true }, steps: { done: 1, total: 2 }, remindAt: '2026-12-09T13:00:00.000Z', groupKey: 'd1@example.test',
      stepList: [{ id: 's1', text: 'Fill the form', done: true }, { id: 's2', text: 'Post it', done: false }],
      messages: [{ id: 'm1', threadId: id, from: { email: 'd1@example.test' }, to: [], cc: [], subject: 'Subject d1', snippet: '', date: '2026-12-01T10:00:00Z', bodyText: 'Body',
        labelIds: [], unread: false, attachments: [{ id: 'p1', name: 'form.pdf', type: 'application/pdf', size: 10, inline: false, cid: null, url: '/api/v1/mail/messages/m1/attachments/p1?s=x' }] }] })),
    url: (p: string) => `http://localhost${p}`,
  };
  return { api, props: { store: { api } as unknown as Store, feed: { projects: [] } as never, items: {} as ItemsStore } };
}
const ready = async (s: ReturnType<typeof render>) => waitFor(() => expect(s.getByText('Subject a1')).toBeTruthy());

describe('card 29: triage on the Mail page', () => {
  test('sections, tags, the greeting jumps, a new sender has Allow and Block, Waiting is folded with its count', async () => {
    const { api, props } = fake();
    const s = render(<MailPage {...props} open={null} onOpen={() => {}} />);
    await ready(s);
    expect(s.getAllByRole('heading', { level: 2 }).map((h) => h.textContent?.replace(/Select.*$/, ''))).toEqual(['Due1', 'People5', 'New senders1', 'Waiting on reply1']);
    const due = s.getByText('Subject d1').closest('[role=option]')!;
    expect(within(due as HTMLElement).getByText('Due Dec 1').getAttribute('data-overdue')).toBe('');
    expect(within(due as HTMLElement).getByText('2/5')).toBeTruthy();
    const greet = s.getByRole('region', { name: 'Summary' });
    expect(greet.textContent).toMatch(/Good (morning|afternoon|evening)\./);
    fireEvent.click(within(greet).getByRole('button', { name: '1 is waiting on a reply' }));
    await waitFor(() => expect(s.getByText('Subject w1')).toBeTruthy());
    expect(s.getByText('Subject w1').closest('[role=option]')!.textContent).toContain('To pia@example.test');
    await act(async () => { fireEvent.click(s.getByRole('button', { name: 'Block n1@example.test' })); });
    expect(api.mailSender).toHaveBeenCalledWith('n1@example.test', 'blocked');
    await act(async () => { fireEvent.keyDown(window, { key: 'z' }); });
    expect(api.mailSender).toHaveBeenLastCalledWith('n1@example.test', 'new');
    expect(s.getByText(/Undone: Blocked/)).toBeTruthy();
  });

  test('x selects 3 rows, the bulk bar marks them done, Undo and z reverse it; Escape clears', async () => {
    const { api, props } = fake();
    const s = render(<MailPage {...props} open={null} onOpen={() => {}} />);
    await ready(s);
    for (const id of ['a1', 'a2']) { (s.getByText(`Subject ${id}`).closest('[role=option]') as HTMLElement).focus(); fireEvent.keyDown(window, { key: 'x' }); }
    fireEvent.click(s.getByRole('checkbox', { name: 'Select: Subject a3' }));
    const bar = s.getByRole('toolbar', { name: 'Selection' });
    expect(within(bar).getByText('3 selected')).toBeTruthy();
    await act(async () => { fireEvent.click(within(bar).getByRole('button', { name: 'Done' })); });
    expect(api.mailBulk).toHaveBeenCalledWith(['a1', 'a2', 'a3'], 'done', undefined);
    expect(s.queryByText('Subject a2')).toBeNull();
    await act(async () => { fireEvent.click(s.getByRole('button', { name: 'Undo' })); });
    expect(api.mailBulkUndo).toHaveBeenCalledWith('tok-1');
    (s.getByText('Subject g1').closest('[role=option]') as HTMLElement).focus();
    fireEvent.keyDown(window, { key: 'x' });
    expect(s.getByRole('toolbar', { name: 'Selection' })).toBeTruthy();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(s.queryByRole('toolbar', { name: 'Selection' })).toBeNull();
  });

  test('Mark all done asks first and sends the whole section; Shift A sets aside with Undo; g then w opens Waiting', async () => {
    const { api, props } = fake();
    const s = render(<MailPage {...props} open={null} onOpen={() => {}} />);
    await ready(s);
    fireEvent.click(s.getByRole('button', { name: 'Mark all done in People' }));
    await act(async () => { fireEvent.click(s.getByRole('button', { name: 'Mark 5 done' })); });
    expect(api.mailBulk).toHaveBeenCalledWith(['a1', 'a2', 'a3', 'g1', 'g2'], 'done', undefined);
    (s.getByText('Subject d1').closest('[role=option]') as HTMLElement).focus();
    fireEvent.keyDown(window, { key: 'A', shiftKey: true });
    await waitFor(() => expect(api.mailAside).toHaveBeenCalledWith('d1', true));
    await act(async () => { fireEvent.click(s.getByRole('button', { name: 'Undo' })); });
    expect(api.mailAside).toHaveBeenLastCalledWith('d1', false);
    fireEvent.keyDown(window, { key: 'g' });
    await act(async () => { fireEvent.keyDown(window, { key: 'w' }); });
    expect(s.getByRole('button', { name: 'Waiting' }).getAttribute('aria-pressed')).toBe('true');
  });

  test('group by sender folds a busy sender into one row; a click expands it', async () => {
    const { props } = fake();
    localStorage.clear();
    const s = render(<MailPage {...props} open={null} onOpen={() => {}} />);
    await ready(s);
    fireEvent.click(s.getByRole('button', { name: 'Display' }));
    fireEvent.click(within(await s.findByRole('menu', { name: 'Display' })).getByRole('menuitemcheckbox', { name: 'Group by sender' }));
    fireEvent.keyDown(s.getByRole('menu', { name: 'Display' }), { key: 'Escape' });
    expect(s.queryByText('Subject g2')).toBeNull();
    fireEvent.click(s.getByText('Subject g1'));
    expect(s.getByText('Subject g2')).toBeTruthy();
    localStorage.clear();
  });

  test('thread: details with due picks and steps, the reminder with Cancel, Remind me presets, Allow, and PDFs open in a new tab', async () => {
    const { api, props } = fake();
    const s = render(<MailPage {...props} open="d1" onOpen={() => {}} />);
    const details = await s.findByRole('region', { name: 'Details' });
    expect((within(details).getByLabelText('Due date') as HTMLInputElement).value).toBe('2026-12-01');
    await act(async () => { fireEvent.click(within(details).getByRole('button', { name: 'Tomorrow' })); });
    expect(api.mailDue.mock.calls[0]![0]).toBe('d1');
    await act(async () => { fireEvent.click(within(details).getByRole('button', { name: 'Clear' })); });
    expect(api.mailDue).toHaveBeenLastCalledWith('d1', null);
    const add = within(details).getByLabelText('Add a step');
    add.focus(); fireEvent.change(add, { target: { value: 'Pay the fee' } }); fireEvent.keyUp(add, { key: 'Shift' });
    await act(async () => { fireEvent.keyDown(add, { key: 'Enter' }); });
    expect(api.mailSteps).toHaveBeenLastCalledWith('d1', [{ id: 's1', text: 'Fill the form', done: true }, { id: 's2', text: 'Post it', done: false }, { text: 'Pay the fee', done: false }]);
    await act(async () => { fireEvent.keyDown(within(details).getByRole('checkbox', { name: 'Post it' }), { key: 'ArrowUp', altKey: true }); });
    expect((api.mailSteps.mock.calls.at(-1)![1] as unknown as { text: string }[]).map((x) => x.text)).toEqual(['Post it', 'Fill the form', 'Pay the fee']);
    await act(async () => { fireEvent.click(s.getByRole('button', { name: 'Cancel reminder' })); });
    expect(api.mailRemind).toHaveBeenLastCalledWith('d1', null);
    fireEvent.click(s.getByRole('button', { name: 'Remind me' }));
    const menu = await s.findByRole('menu', { name: 'Remind me if no reply' });
    await act(async () => { fireEvent.keyDown(menu, { key: '3' }); });
    expect(api.mailRemind.mock.calls.at(-1)![0]).toBe('d1');
    await act(async () => { fireEvent.click(s.getByRole('button', { name: 'Allow sender' })); });
    expect(api.mailSender).toHaveBeenCalledWith('d1@example.test', 'allowed');
    const pdf = s.getByRole('link', { name: 'Open form.pdf' });
    expect([pdf.getAttribute('target'), pdf.getAttribute('rel'), pdf.getAttribute('href')]).toEqual(['_blank', 'noopener noreferrer', 'http://localhost/api/v1/mail/messages/m1/attachments/p1?s=x&inline=1']);
    expect(s.container.querySelector('iframe[sandbox]')).toBeNull();
  });

  // Card 30: a stateful fake server: a block takes the sender's rows out of the inbox; unblock (any other status) brings them back.
  function gated() {
    const f = fake(), out = new Set<string>();
    let gate: Promise<void> = Promise.resolve();
    f.api.mailInbox = mock(async () => { const i = inbox(); i.people = i.people.filter((r) => !out.has(r.groupKey!)); return i; });
    f.api.mailSender = mock(async (email: string, status: string) => {
      await gate;
      const restored = status === 'blocked' ? [] : out.has(email) ? ['n1'] : [];
      if (status === 'blocked') out.add(email); else out.delete(email);
      return { ok: true, email, status, restored };
    }) as never;
    f.api.mailFolder = mock(async (name: string) => name === 'blocked' ? inbox().people.filter((r) => out.has(r.groupKey!)).map((r) => ({ ...r, blocked: true })) : []) as never;
    return { ...f, hold: () => { let go!: () => void; gate = new Promise<void>((r) => { go = r; }); return () => go(); } };
  }

  test('card 30: Block then z brings the rows back to the inbox', async () => {
    const { api, props } = gated();
    const s = render(<MailPage {...props} open={null} onOpen={() => {}} />);
    await ready(s);
    await act(async () => { fireEvent.click(s.getByRole('button', { name: 'Block n1@example.test' })); });
    expect(s.queryByText('Subject n1')).toBeNull();
    await act(async () => { fireEvent.keyDown(window, { key: 'z' }); });
    expect(api.mailSender).toHaveBeenLastCalledWith('n1@example.test', 'new');
    await waitFor(() => expect(s.getByText('Subject n1')).toBeTruthy());
    expect(s.getByText(/Undone: Blocked n1@example.test/)).toBeTruthy();
  });

  test('card 30: Block then toast Undo says Undone only once the server confirmed, and the rows are back', async () => {
    const { api, props, hold } = gated();
    const s = render(<MailPage {...props} open={null} onOpen={() => {}} />);
    await ready(s);
    await act(async () => { fireEvent.click(s.getByRole('button', { name: 'Block n1@example.test' })); });
    const go = hold();
    await act(async () => { fireEvent.click(s.getByRole('button', { name: 'Undo' })); });
    expect(api.mailSender).toHaveBeenLastCalledWith('n1@example.test', 'new');
    expect(s.queryByText(/Undone/)).toBeNull();
    await act(async () => { go(); });
    await waitFor(() => expect(s.getByText(/Undone: Blocked n1@example.test/)).toBeTruthy());
    expect(s.getByText('Subject n1')).toBeTruthy();
  });

  test('card 30: Unblock in Blocked shows the restored count with Undo (block again); the phone thread bar has Move back to inbox', async () => {
    const { api, props } = gated();
    const s = render(<MailPage {...props} open={null} onOpen={() => {}} />);
    await ready(s);
    await act(async () => { fireEvent.click(s.getByRole('button', { name: 'Block n1@example.test' })); });
    await act(async () => { fireEvent.click(s.getByRole('button', { name: 'Blocked' })); });
    await act(async () => { fireEvent.click(await s.findByRole('button', { name: 'Unblock n1@example.test' })); });
    expect(s.getByText('Unblocked n1@example.test. 1 thread back in the inbox.')).toBeTruthy();
    await waitFor(() => expect(s.queryByText('Subject n1')).toBeNull());
    await act(async () => { fireEvent.click(s.getByRole('button', { name: 'Undo' })); });
    expect(api.mailSender).toHaveBeenLastCalledWith('n1@example.test', 'blocked');
    s.rerender(<MailPage {...props} open="n1" onOpen={() => {}} />);
    const bar = await s.findByRole('toolbar', { name: 'Thread actions' });
    await act(async () => { fireEvent.click(within(bar).getByRole('button', { name: 'Move back to inbox' })); });
    await waitFor(() => expect(api.mailArchive).toHaveBeenCalledWith('n1', false));
  });
});
