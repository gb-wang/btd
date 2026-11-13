import { useDom } from '../../test/dom';
import { afterEach, describe, expect, test } from 'bun:test';
import { act, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { WorkItemFeed } from '@btd/shared/work-items';
import { BtdClient, type TimerState } from '../../api';
import type { ItemsStore } from '../items/store';
import { TimerStore } from './store';
import { Timer } from './Timer';

// A synthetic workspace with two projects and no work items.

useDom();
const feed = {
  projects: [
    { id: 'p1', identifier: 'SYN', name: 'Synthetic', color: '#3b82f6', archived_on: null },
    { id: 'p2', identifier: 'DMO', name: 'Demo', color: '#22c55e', archived_on: null },
  ],
  items: [], states: [],
} as unknown as WorkItemFeed;
const idle: TimerState = { serverNow: new Date().toISOString(), heartbeatSeconds: 30, leaseSeconds: 35, active: null, sessions: [] };
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
let stores: TimerStore[] = [];
afterEach(() => { for (const s of stores) s.stopAll(); stores = []; localStorage.clear(); });

describe('Start timer', () => {
  test('the project is a radio group: arrows choose, and Start uses the choice', async () => {
    const calls: { path: string; body: any }[] = [];
    const client = new BtdClient('http://localhost:3000', 'sk-demo-token', (async (url: string, init?: RequestInit) => {
      calls.push({ path: new URL(String(url)).pathname, body: init?.body ? JSON.parse(String(init.body)) : null });
      return Response.json(idle);
    }) as typeof fetch);
    const store = new TimerStore(() => client);
    stores.push(store);
    const view = render(<Timer timer={store} feed={feed} items={{} as ItemsStore} />);
    const user = userEvent.setup();
    await user.click(view.getByRole('button', { name: 'Start timer' }));
    await settle();

    const group = view.getByRole('radiogroup', { name: 'Project' });
    const radios = Array.from(group.querySelectorAll<HTMLElement>('[role=radio]'));
    expect(radios.map((r) => [r.textContent, r.getAttribute('aria-checked')])).toEqual([['SYN', 'true'], ['DMO', 'false']]);
    expect(radios.filter((r) => r.tabIndex === 0)).toEqual([radios[0]!]);

    await act(async () => radios[0]!.focus());
    await user.keyboard('{ArrowRight}');
    await settle();
    expect(radios[1]!.getAttribute('aria-checked')).toBe('true');
    await user.click(view.getByRole('button', { name: 'Start on Demo' }));
    await settle();
    expect(calls.find((c) => c.body?.project)?.body.project).toBe('DMO');
    expect(localStorage.getItem('btd.timer.project')).toBe('p2');
  });
});
