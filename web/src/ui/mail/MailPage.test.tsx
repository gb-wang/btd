import { useDom } from '../../test/dom';
import { describe, expect, mock, test } from 'bun:test';
import { act, fireEvent, render, waitFor } from '@testing-library/react';
import type { Store } from '../../store';
import type { ItemsStore } from '../items/store';
import { MailPage } from './MailPage';
import type { InboxResponse, InboxRow, MailStatus } from './model';

useDom();
const row = (id: string, kind: InboxRow['kind'], subject: string): InboxRow => ({ id, accountId: 'acc', from: { name: `Syn ${id}`, email: `${id}@example.test` },
  subject, snippet: 'synthetic snippet', time: '2026-12-01T10:00:00Z', count: 1, labels: [], unread: true, pinned: false, kind });
const inbox = (): InboxResponse => ({ pinned: [row('p1', 'people', 'Pinned note')], people: [row('a1', 'people', 'Lunch plan'), row('a2', 'people', 'Draft review')],
  newsletters: [row('n1', 'newsletter', 'Weekly digest')], notifications: [row('x1', 'notification', 'Build passed')] });

function fake(status: Partial<MailStatus> = {}) {
  const api = {
    mailStatus: mock(async () => ({ connected: true, email: 'owner@example.test', syncedAt: '2026-12-01T10:00:00Z', error: null, threads: 5, unread: 5, ...status })),
    mailInbox: mock(async () => inbox()), mailDone: mock(async () => ({})), mailUndone: mock(async () => ({})), mailPin: mock(async () => ({})), mailSync: mock(async () => ({})),
    mailThread: mock(async (id: string) => ({ id, accountId: 'acc', subject: 'Lunch plan', kind: 'people', labels: [],
      messages: [{ id: 'm1', threadId: id, from: { email: 'a1@example.test' }, to: [], cc: [], subject: 'Lunch plan', snippet: '', date: '2026-12-01T10:00:00Z',
        bodyText: 'Hi <img src="https://tracker.example.test/p.png"> see https://example.test/menu', labelIds: [], unread: true }] })),
  };
  const create = mock(async (input: { project_id: string; name: string; description?: string }) => ({ id: 'item-1', ...input }));
  const feed = { projects: [{ id: 'proj-1', name: 'Synthetic', archived_on: null }] } as never;
  return { api, create, props: { store: { api } as unknown as Store, feed, items: { create } as unknown as ItemsStore } };
}

describe('Mail page', () => {
  test('four sections with counts; j moves, e marks done, Undo brings it back', async () => {
    const { api, props } = fake();
    const s = render(<MailPage {...props} open={null} onOpen={() => {}} />);
    await waitFor(() => expect(s.getByText('Lunch plan')).toBeTruthy());
    expect(s.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual(['Pinned1', 'People2', 'Newsletters1', 'Notifications1']);
    fireEvent.keyDown(window, { key: 'j' });
    fireEvent.keyDown(window, { key: 'j' });
    expect(document.activeElement?.getAttribute('data-id')).toBe('a1');
    fireEvent.keyDown(window, { key: 'e' });
    await waitFor(() => expect(api.mailDone).toHaveBeenCalledWith('a1'));
    await waitFor(() => expect(s.queryByText('Lunch plan')).toBeNull());
    fireEvent.click(s.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(api.mailUndone).toHaveBeenCalledWith('a1'));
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
    expect(s.getByText(/btd only reads your mail/)).toBeTruthy();
  });
});
