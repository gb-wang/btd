import { useDom } from '../../test/dom';
import { beforeEach, describe, expect, mock, test } from 'bun:test';
import { fireEvent, render, waitFor } from '@testing-library/react';
import { MailHtml, clearHtmlCache } from './MailHtml';
import type { MailMessage } from './model';

useDom();
beforeEach(() => { localStorage.clear(); clearHtmlCache(); });

const msg = (id: string, extra: Partial<MailMessage> = {}): MailMessage => ({ id, threadId: 't1', from: { name: 'Northwind', email: 'deals@northwind.example' }, to: [], cc: [],
  subject: 'Winter layers', snippet: '', date: '2026-12-01T10:00:00Z', bodyText: 'Winter layers, 30% off. https://northwind.example/sale', labelIds: [], unread: false, hasHtml: true, ...extra });
const NEWS = '<table width="600"><tr><td><img src="/api/v1/mail/image?s=x&u=y" width="600" height="200"></td></tr><tr><td><a href="https://northwind.example/sale">Shop</a></td></tr></table>';
const DARK = '<meta name="color-scheme" content="light dark"><style>@media (prefers-color-scheme: dark){body{background:#111}}</style><p>Hi</p>';
function fakeApi(html: string | null = NEWS, tooBig = false) {
  return { mailHtml: mock(async (_id: string, images: boolean) => ({ html: html && (images ? html : html.replace('/api/v1/mail/image?s=x&amp;u=y', 'data:image/gif;base64,R0lGOD')), tooBig, images: html ? 1 : 0 })) };
}
const frame = (s: ReturnType<typeof render>) => s.container.querySelector('iframe') as HTMLIFrameElement | null;

describe('MailHtml (card 25)', () => {
  test('renders a locked frame: CSP srcdoc, sandbox without scripts, no referrer, a title; cached per message', async () => {
    const api = fakeApi();
    const s = render(<MailHtml api={api} message={msg('m1')} editorOpen={false} />);
    await waitFor(() => expect(frame(s)).toBeTruthy());
    const f = frame(s)!;
    expect(api.mailHtml).toHaveBeenCalledWith('m1', true);
    expect(f.getAttribute('sandbox')).toBe('allow-same-origin allow-popups allow-popups-to-escape-sandbox');
    expect(f.getAttribute('referrerpolicy')).toBe('no-referrer');
    expect(f.getAttribute('title')).toBe('Mail from Northwind: Winter layers');
    expect(f.getAttribute('srcdoc')!.startsWith('<meta http-equiv="Content-Security-Policy"')).toBe(true);
    expect(f.getAttribute('srcdoc')).toContain('/api/v1/mail/image');
    expect(f.dataset.colors).toBe('dark');
    s.unmount();
    const again = render(<MailHtml api={api} message={msg('m1')} editorOpen={false} />);
    await waitFor(() => expect(frame(again)).toBeTruthy());
    expect(api.mailHtml).toHaveBeenCalledTimes(1);
  });

  test('Ask first asks with images=0, shows the bar; Show images loads them; Always remembers the sender', async () => {
    localStorage.setItem('btd.mail.html.v1', JSON.stringify({ images: 'ask' }));
    const api = fakeApi();
    const s = render(<MailHtml api={api} message={msg('m2')} editorOpen={false} />);
    await waitFor(() => expect(s.getByText('Images hidden')).toBeTruthy());
    expect(api.mailHtml).toHaveBeenLastCalledWith('m2', false);
    fireEvent.click(s.getByRole('button', { name: 'Show images' }));
    await waitFor(() => expect(api.mailHtml).toHaveBeenLastCalledWith('m2', true));
    await waitFor(() => expect(s.queryByText('Images hidden')).toBeNull());
    s.unmount(); clearHtmlCache();
    const next = render(<MailHtml api={api} message={msg('m3')} editorOpen={false} />);
    await waitFor(() => expect(next.getByRole('button', { name: 'Always for deals@northwind.example' })).toBeTruthy());
    fireEvent.click(next.getByRole('button', { name: 'Always for deals@northwind.example' }));
    await waitFor(() => expect(api.mailHtml).toHaveBeenLastCalledWith('m3', true));
    next.unmount();
    const later = render(<MailHtml api={api} message={msg('m4')} editorOpen={false} />);
    await waitFor(() => expect(frame(later)).toBeTruthy());
    expect(api.mailHtml).toHaveBeenLastCalledWith('m4', true);
    expect(later.queryByText('Images hidden')).toBeNull();
  });

  test('the default shows images with no click', async () => {
    const api = fakeApi();
    const s = render(<MailHtml api={api} message={msg('m5')} editorOpen={false} />);
    await waitFor(() => expect(frame(s)).toBeTruthy());
    expect(s.queryByText('Images hidden')).toBeNull();
    expect(api.mailHtml).toHaveBeenCalledWith('m5', true);
  });

  test('too big or no HTML shows the plain text with links and Open in Gmail', async () => {
    const s = render(<MailHtml api={fakeApi(null, true)} message={msg('m6')} editorOpen={false} />);
    await waitFor(() => expect(s.getByRole('link', { name: 'https://northwind.example/sale' })).toBeTruthy());
    expect(frame(s)).toBeNull();
    expect(s.getByRole('link', { name: /Open in Gmail/ }).getAttribute('href')).toBe('https://mail.google.com/mail/u/0/#all/t1');
    const failed = render(<MailHtml api={{ mailHtml: mock(async () => { throw new Error('offline'); }) }} message={msg('m7')} editorOpen={false} />);
    await waitFor(() => expect(failed.getAllByRole('link', { name: /Open in Gmail/ }).length).toBe(2));
  });

  test('Plain text switch, and the Dark or Original switch over the setting', async () => {
    const s = render(<MailHtml api={fakeApi()} message={msg('m8')} editorOpen={false} />);
    await waitFor(() => expect(frame(s)).toBeTruthy());
    fireEvent.click(s.getByRole('button', { name: 'Original colors' }));
    expect(frame(s)!.dataset.colors).toBe('original');
    fireEvent.click(s.getByRole('button', { name: 'Dark' }));
    expect(frame(s)!.dataset.colors).toBe('dark');
    fireEvent.click(s.getByRole('button', { name: 'Plain text' }));
    expect(frame(s)).toBeNull();
    expect(s.getByText(/Winter layers, 30% off/)).toBeTruthy();
    fireEvent.click(s.getByRole('button', { name: 'HTML' }));
    await waitFor(() => expect(frame(s)).toBeTruthy());
    s.unmount();
    localStorage.setItem('btd.mail.html.v1', JSON.stringify({ colors: 'original' }));
    const orig = render(<MailHtml api={fakeApi()} message={msg('m9')} editorOpen={false} />);
    await waitFor(() => expect(frame(orig)).toBeTruthy());
    expect(frame(orig)!.dataset.colors).toBe('original');
  });

  test('a mail with its own dark styles renders as it is in Dark', async () => {
    const s = render(<MailHtml api={fakeApi(DARK)} message={msg('m10')} editorOpen={false} />);
    await waitFor(() => expect(frame(s)).toBeTruthy());
    expect(frame(s)!.dataset.colors).toBe('own');
  });
});
