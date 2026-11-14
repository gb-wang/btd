import { useDom } from '../../test/dom';
import { describe, expect, test } from 'bun:test';
import { render, waitFor } from '@testing-library/react';
import type { RakazoStatus } from '@btd/shared/rakazo';
import type { BtdClient } from '../../api';
import { AgentsPage } from './AgentsPage';

useDom();

const RAKAZO: RakazoStatus = { configured: true, url: 'https://agents.synthetic.test', instance: 'rakazo.synthetic.test', reachable: true, build: '20261111172034', verified: { version: 'v0.10.0', build: '20261111172034' }, newer: false, error: null };
const client = (status: RakazoStatus | Error) => ({ rakazoStatus: async () => { if (status instanceof Error) throw status; return status; } }) as unknown as BtdClient;

describe('AgentsPage', () => {
  test('the tab is the framed instance; it keeps only routes its own frame reports', async () => {
    try { localStorage.removeItem('btd.rakazo.route'); } catch { /* fine */ }
    const api = client(RAKAZO);
    const screen = render(<AgentsPage api={() => api} />);
    const frame = await screen.findByTitle('Agents (rakazo)') as HTMLIFrameElement;
    expect(frame.getAttribute('src')).toBe('https://agents.synthetic.test/');
    expect(frame.getAttribute('allow')).toContain('microphone');
    // The test DOM loads no frames, so the frame gets a stand-in window to post from.
    const own = { name: 'rakazo frame' } as unknown as Window;
    Object.defineProperty(frame, 'contentWindow', { value: own, configurable: true });
    const post = (init: MessageEventInit) => dispatchEvent(new MessageEvent('message', init));
    // The listener is attached in an effect after the frame is drawn, so wait until the frame's own report lands.
    await waitFor(() => {
      post({ origin: 'https://agents.synthetic.test', source: own as unknown as MessageEventSource, data: { source: 'btd-rakazo', path: '/bots/7', title: 'Chief' } });
      expect(localStorage.getItem('btd.rakazo.route')).toBe('/bots/7');
    });
    // With the listener in place, a message from any other origin or window is ignored.
    post({ origin: 'https://evil.test', source: own as unknown as MessageEventSource, data: { source: 'btd-rakazo', path: '/evil', title: '' } });
    post({ origin: 'https://agents.synthetic.test', data: { source: 'btd-rakazo', path: '/not-the-frame', title: '' } });
    post({ origin: 'https://agents.synthetic.test', source: own as unknown as MessageEventSource, data: { source: 'btd-rakazo', path: '//evil.test/', title: '' } });
    expect(localStorage.getItem('btd.rakazo.route')).toBe('/bots/7');
    screen.unmount();
    const again = render(<AgentsPage api={() => api} />);
    expect((await again.findByTitle('Agents (rakazo)')).getAttribute('src')).toBe('https://agents.synthetic.test/bots/7');
  });
  test('rakazo\'s settings open in btd › Settings › Agents, and the tab reopens without them', async () => {
    try { localStorage.removeItem('btd.rakazo.route'); } catch { /* fine */ }
    history.replaceState(null, '', '/#agents');
    const api = client(RAKAZO);
    const screen = render(<AgentsPage api={() => api} />);
    const frame = await screen.findByTitle('Agents (rakazo)') as HTMLIFrameElement;
    const own = { name: 'rakazo frame' } as unknown as Window;
    Object.defineProperty(frame, 'contentWindow', { value: own, configurable: true });
    await waitFor(() => {
      dispatchEvent(new MessageEvent('message', { origin: 'https://agents.synthetic.test', source: own as unknown as MessageEventSource, data: { source: 'btd-rakazo', path: '/app/bot-7?settings=models', title: 'Chief' } }));
      expect(location.hash).toBe('#settings');
    });
    expect(new URLSearchParams(location.search).get('settings')).toBe('agents');
    expect(new URLSearchParams(location.search).get('section')).toBe('models');
    expect(localStorage.getItem('btd.rakazo.route')).toBe('/app/bot-7');
    history.replaceState(null, '', '/');
  });
  test('an instance that does not answer says so and offers a retry', async () => {
    const api = client({ ...RAKAZO, reachable: false, error: 'The instance answered 521' });
    const screen = render(<AgentsPage api={() => api} />);
    expect(await screen.findByText('rakazo.synthetic.test is not answering')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });
  test('without rakazo set up, the tab says how to set it up', async () => {
    const api = client({ ...RAKAZO, configured: false, url: null });
    const screen = render(<AgentsPage api={() => api} />);
    expect(await screen.findByText('Rakazo is not set up')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Open Settings' }).getAttribute('href')).toBe('/?settings=agents#settings');
    expect(screen.queryByTitle('Agents (rakazo)')).toBeNull();
  });
  test('a status route that fails is an error with a retry, never a blank page', async () => {
    const api = client(new Error('offline'));
    const screen = render(<AgentsPage api={() => api} />);
    expect(await screen.findByText('Agents could not be loaded')).toBeTruthy();
  });
});
