import { useDom } from '../../test/dom';
import { describe, expect, mock, test } from 'bun:test';
import { render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { AccessToken } from '../../api';
import type { Store } from '../../store';
import { Tokens } from './Tokens';

useDom();
const token = (id: string, kind: 'token' | 'session', name: string, extra: Partial<AccessToken> = {}): AccessToken => ({ id: id.repeat(64), preview: 'x', name, kind,
  scopes: ['tasks:read'], createdAt: null, lastUsedAt: null, expiresAt: null, hint: kind === 'token' ? 'btd_…ab12' : null, lastUsedVia: null, ...extra });

function fake() {
  const createToken = mock(async (input: { name: string; scopes: string[] }) => ({ ...token('c', 'token', input.name), token: 'btd_new_secret' }));
  const api = { tokens: mock(async () => [token('a', 'token', 'Claude'), token('b', 'session', 'Browser', { current: true }), token('d', 'session', 'Old phone')]),
    mcpTools: mock(async () => ({ url: 'http://wrong.test/api/mcp', tools: [] })), createToken, url: (p: string) => `https://btd.test/${p}` };
  return { store: { api } as unknown as Store, createToken };
}

describe('access tokens', () => {
  test('every row shows Revoke or Sign out; tokens and sessions are separate lists', async () => {
    const s = render(<Tokens store={fake().store} />);
    await waitFor(() => expect(s.getByRole('list', { name: 'Apps and agents' })).toBeTruthy());
    expect(s.getByRole('button', { name: 'Revoke Claude' })).toBeTruthy();
    expect(s.getByRole('button', { name: 'Sign out Browser' })).toBeTruthy();
    expect(s.getByRole('button', { name: 'Revoke Old phone' })).toBeTruthy();
    expect(s.getAllByRole('button', { name: 'Edit' })).toHaveLength(1);
    expect(s.getByRole('button', { name: 'Sign out other browsers' })).toBeTruthy();
    expect(s.getByText('btd_…ab12')).toBeTruthy();
  });

  test('create starts with no scope; a preset enables it; the created panel has filled in snippets', async () => {
    const { store, createToken } = fake();
    const s = render(<Tokens store={store} />);
    const user = userEvent.setup();
    await user.click(s.getByRole('button', { name: 'Create token' }));
    const submit = () => s.getAllByRole('button', { name: 'Create token' }).find((b) => b.getAttribute('type') === 'submit')!;
    expect((submit() as HTMLButtonElement).disabled).toBe(true);
    await user.type(s.getByLabelText('Name'), 'Agent');
    await user.click(s.getByRole('button', { name: 'Agent, read only' }));
    expect((submit() as HTMLButtonElement).disabled).toBe(false);
    await user.click(submit());
    await waitFor(() => expect(createToken).toHaveBeenCalled());
    expect(createToken.mock.calls[0]![0]).toMatchObject({ name: 'Agent', scopes: ['tasks:read', 'calendar:read', 'mail:read', 'screentime:read'], expiresInDays: 90 });
    await waitFor(() => expect(s.getByText(/claude mcp add --transport http btd https:\/\/btd.test\/api\/mcp --header "Authorization: Bearer btd_new_secret"/)).toBeTruthy());
  });
});
