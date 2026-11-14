import { useDom } from '../../test/dom';
import { describe, expect, test } from 'bun:test';
import { render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { RakazoStatus } from '@btd/shared/rakazo';
import type { ServerField } from '../../api';
import type { Store } from '../../store';
import { AgentsSettingsPage } from './Agents';

useDom();

describe('Settings › Agents', () => {
  test('entering the rakazo address saves it and shows where btd serves it', async () => {
    let url: string | null = null;
    const saved: Record<string, unknown>[] = [];
    const fields = (): ServerField[] => [
      { key: 'url', label: 'Rakazo address', help: 'Your self-hosted rakazo.', type: 'text', placeholder: 'https://a.hax429.me', source: url ? 'settings' : null, value: url, preview: null },
      { key: 'publicUrl', label: 'Shown at address', help: 'Leave empty.', type: 'text', placeholder: 'Automatic', source: null, value: null, preview: null },
    ] as ServerField[];
    const status = (): RakazoStatus => url
      ? { configured: true, url: 'https://agents.synthetic.test', instance: 'rakazo.synthetic.test', reachable: true, build: '20261111172034', verified: { version: 'v0.10.0', build: '20261111172034' }, newer: false, error: null }
      : { configured: false, url: null, instance: null, reachable: false, build: null, verified: { version: 'v0.10.0', build: '20261111172034' }, newer: false, error: null };
    const store = { api: {
      serverSettings: async () => ({ group: 'rakazo', fields: fields() }),
      setServerSettings: async (_group: string, values: Record<string, unknown>) => { saved.push(values); url = (values.url as string | null) ?? null; return { group: 'rakazo', fields: fields() }; },
      rakazoStatus: async () => status(),
    } } as unknown as Store;
    const screen = render(<AgentsSettingsPage store={store} />);
    const box = await screen.findByLabelText('Rakazo address');
    expect(screen.queryByText('Connection')).toBeNull();
    const user = userEvent.setup();
    await user.type(box, 'https://rakazo.synthetic.test');
    await user.tab();
    await waitFor(() => expect(saved).toEqual([{ url: 'https://rakazo.synthetic.test' }]));
    expect(await screen.findByText('https://agents.synthetic.test')).toBeTruthy();
    expect(screen.getByText('rakazo.synthetic.test')).toBeTruthy();
  });
});
