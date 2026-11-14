import { useDom } from '../../test/dom';
import { describe, expect, test } from 'bun:test';
import { act, render, waitFor } from '@testing-library/react';
import { RakazoSettingsFrame, useRakazoSections } from './RakazoSettings';

useDom();

const FRONT = 'https://agents.synthetic.test';

function Sections() {
  const sections = useRakazoSections();
  return <p data-testid="sections">{sections.map((s) => s.label).join(',')}</p>;
}

function setup(section = 'models') {
  try { localStorage.removeItem('btd.rakazo.sections'); localStorage.removeItem('btd.rakazo.route'); } catch { /* fine */ }
  const seen: [string, string | null][] = [];
  const view = (s: string) => <><Sections /><RakazoSettingsFrame front={FRONT} section={s} space={null} onSection={(next, space) => seen.push([next, space])} /></>;
  const screen = render(view(section));
  const frame = screen.getByTitle('Agents settings (rakazo)') as HTMLIFrameElement;
  const asked: unknown[] = [];
  // The test DOM loads no frames, so the frame gets a stand-in window to post from and to.
  const own = { postMessage: (data: unknown, origin: string) => asked.push([data, origin]) } as unknown as Window;
  Object.defineProperty(frame, 'contentWindow', { value: own, configurable: true });
  const post = (data: unknown, origin = FRONT, source: unknown = own) => act(() => { dispatchEvent(new MessageEvent('message', { origin, source: source as MessageEventSource, data })); });
  return { screen, frame, asked, seen, post, rerender: (s: string) => screen.rerender(view(s)) };
}

describe('rakazo settings in btd', () => {
  test('the frame opens the section under the name the skin recognises', () => {
    const { frame } = setup('vault');
    expect(frame.getAttribute('src')).toBe(`${FRONT}/app?settings=vault`);
    expect(frame.getAttribute('name')).toBe('btd-rakazo-settings');
  });
  test('the live nav replaces the default tabs, and sections the frame shows reach btd', async () => {
    const { screen, seen, post } = setup();
    expect(screen.getByTestId('sections').textContent).toContain('Approvals');
    await waitFor(() => {
      post({ source: 'btd-rakazo', sections: [{ id: 'general', label: 'Général' }, { id: 'labs', label: 'Labs' }] });
      expect(screen.getByTestId('sections').textContent).toBe('Général,Labs');
    });
    expect(localStorage.getItem('btd.rakazo.sections')).toContain('labs');
    post({ source: 'btd-rakazo', path: '/app?settings=space&space=s1', title: 'Settings' });
    expect(seen.at(-1)).toEqual(['space', 's1']);
    // Another origin or window is ignored.
    post({ source: 'btd-rakazo', sections: [{ id: 'evil', label: 'Evil' }] }, 'https://evil.test');
    post({ source: 'btd-rakazo', sections: [{ id: 'evil', label: 'Evil' }] }, FRONT, null);
    expect(screen.getByTestId('sections').textContent).toBe('Général,Labs');
  });
  test('a tab chosen in btd opens in the frame without a reload; a closed dialog opens again', async () => {
    const { frame, asked, post, rerender } = setup('models');
    rerender('voice');
    expect(asked.at(-1)).toEqual([{ source: 'btd', settings: 'voice' }, FRONT]);
    expect(frame.getAttribute('src')).toBe(`${FRONT}/app?settings=models`);
    await waitFor(() => {
      post({ source: 'btd-rakazo', path: '/app', title: 'rakazo' });
      expect(asked.length).toBe(2);
    });
    expect(asked.at(-1)).toEqual([{ source: 'btd', settings: 'voice' }, FRONT]);
    // Sign-in stays in the frame.
    post({ source: 'btd-rakazo', path: '/sign-in', title: 'Sign in' });
    expect(asked.length).toBe(2);
  });
  test('a link from settings into rakazo opens the Agents tab there', async () => {
    const { post } = setup();
    location.hash = '#settings';
    await waitFor(() => {
      post({ source: 'btd-rakazo', path: '/app/bot-7?integrations', title: 'Chief' });
      expect(location.hash).toBe('#agents');
    });
    expect(localStorage.getItem('btd.rakazo.route')).toBe('/app/bot-7?integrations');
  });
});
