// Card 23: the Calendar card says Connected only when Google granted the calendar; the Mail card shows the first sync and a pause.
import { useDom } from '../../test/dom';
import { describe, expect, test } from 'bun:test';
import { render, within } from '@testing-library/react';
import type { GoogleStatus } from '../../api';
import type { MailStatus } from '../../ui/mail/model';
import type { Store } from '../../store';
import { Connections } from './Connections';

useDom();
const google = (extra: Partial<GoogleStatus>): GoogleStatus => ({ configured: true, redirectUri: null, connected: true, email: 'me@home.example', syncedAt: '2026-12-05T10:00:00Z', error: null,
  calendars: [], ...extra } as GoogleStatus);
const mail = (extra: Partial<MailStatus> = {}): MailStatus => ({ connected: true, email: 'me@home.example', syncedAt: null, error: null, threads: 71, unread: 3, canModify: true, needsReconnect: false, ...extra });
const view = (g: GoogleStatus, m: MailStatus = mail()) => {
  const api = { googleStatus: async () => g, mailStatus: async () => m, screenTimeDevices: async () => [], tokens: async () => [], mcpTools: async () => ({ url: '', tools: [] }), url: (p: string) => `https://btd.test/${p}` };
  return render(<Connections store={{ api } as unknown as Store} open={() => {}} />);
};

describe('Connections (card 23)', () => {
  test('calendar granted: Connected with Last sync', async () => {
    const card = within(await view(google({ calendar: { granted: true } })).findByRole('region', { name: 'Google Calendar' }));
    expect(await card.findByText('Connected')).toBeTruthy();
    expect(card.getByText(/^Last sync/)).toBeTruthy();
  });
  test('a Google account linked only for Gmail: Calendar Not connected', async () => {
    const card = within(await view(google({ calendar: { granted: false } })).findByRole('region', { name: 'Google Calendar' }));
    expect(await card.findByText('Not connected')).toBeTruthy();
    expect(card.queryByText(/^Last sync/)).toBeNull();
    expect(card.getByText(/Gmail only/)).toBeTruthy();
  });
  test('Mail card: first sync progress, a quiet pause, Google\'s words, and Open Mail', async () => {
    const retryAt = new Date(Date.now() + 5 * 60_000).toISOString();
    const s = view(google({ calendar: { granted: true } }), mail({ progress: { done: 71, total: 230 }, retryAt, error: 'x',
      lastError: { status: 403, reason: 'userRateLimitExceeded', message: 'User-rate limit exceeded', hint: 'Google asked btd to slow down. btd retries on its own.', kind: 'rateLimit', at: null } }));
    const card = within(await s.findByRole('region', { name: 'Mail' }));
    expect(await card.findByText(/^First sync: 71 of 230 threads/)).toBeTruthy();
    const paused = card.getByText(/^Paused by Google's per minute limit\. btd continues at /);
    expect(paused.className).not.toContain('danger');
    expect(card.getByText('Google: 403 userRateLimitExceeded · User-rate limit exceeded')).toBeTruthy();
    expect(card.getByRole('button', { name: 'Open Mail' })).toBeTruthy();
    expect(card.getByText('Paused')).toBeTruthy();
  });
});
