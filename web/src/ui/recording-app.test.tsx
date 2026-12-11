// Card 31: the btd Recorder app is gone. The menu bar panel no longer opens it, and the recording
// settings and token preset stay for the replacement app, named "Recording app".
import { useDom } from '../test/dom';
import { describe, expect, mock, test } from 'bun:test';
import { render, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Store } from '../store';
import { RecorderSettingsPage } from '../home/settings/Recorder';
import { Connections } from '../home/settings/Connections';
import { CATEGORIES } from '../home/settings/SettingsPage';
import { PRESETS, VIA, scopeSummary } from '../home/settings/tokenScopes';

useDom();

describe('menu bar panel (card 31)', () => {
  test('inside the shell panel the footer has no Recorder button and never asks for btd-shell://recorder', async () => {
    history.replaceState(null, '', '/?panel#menubar');
    // A fresh copy of the module, so IN_PANEL is read with ?panel in the address.
    const fresh = './MenuBarPanel?card31';
    const { MenuBarPanel, IN_PANEL } = await import(fresh) as typeof import('./MenuBarPanel');
    expect(IN_PANEL).toBe(true);
    const api = () => ({ calendarDays: async () => ({ days: [] }) });
    const idle = { running: null, recent: [] }, none = {};
    const timer = { subscribe: () => () => {}, snapshot: () => idle };
    const items = { subscribe: () => () => {}, snapshot: () => none };
    const view = render(<MenuBarPanel feed={null} items={items as never} api={api as never} timer={timer as never} />);
    const footer = within(view.getByRole('navigation', { name: 'btd' }));
    expect(footer.getByRole('button', { name: 'Settings' })).toBeTruthy();
    expect(footer.queryByRole('button', { name: /recorder/i })).toBeNull();
    expect(view.container.innerHTML).not.toContain('btd-shell://recorder');
    history.replaceState(null, '', '/items');
  });
});

describe('recording settings stay, renamed "Recording app" (card 31)', () => {
  const settings = { recording: true, idleMinutes: 5, excludedApps: [], recordTitles: true, recordFocusedElement: false, recordObsidianNotes: false,
    findOpenDocuments: false, matchGitRepos: false, recordWebsites: false, recordFullURLs: false, recordPagePaths: false };

  test('the page keeps its switches and token button and never names btd Recorder', async () => {
    const createToken = mock(async () => ({ token: 'btd_synthetic_recording' }));
    const api = { screenTimeSettings: async () => settings, updateScreenTimeSettings: async () => settings, createToken };
    const view = render(<RecorderSettingsPage store={{ api } as unknown as Store} />);
    expect(await view.findByRole('switch', { name: 'Record screen time' })).toBeTruthy();
    expect(view.container.textContent).not.toMatch(/btd Recorder|Mac recorder|ADR/);
    expect(view.container.textContent).toContain('recording app');
    await userEvent.click(view.getByRole('button', { name: 'Create recorder token' }));
    await waitFor(() => expect(createToken).toHaveBeenCalledWith({ name: 'Recording app', scopes: ['recorder'], expiresInDays: null }));
  });

  test('token preset, summary, last used via, settings tab and Connections card say Recording app', async () => {
    expect(PRESETS.find((p) => p.id === 'recorder')?.label).toBe('Recording app');
    expect(scopeSummary(['recorder'])).toBe('Recording app upload');
    expect(VIA.recorder).toBe('Recording app');
    const projects = CATEGORIES.find((s) => s.id === 'projects')!;
    expect(projects.tabs?.find((t) => t.value === 'recorder')?.label).toBe('Recording app');
    expect(JSON.stringify(CATEGORIES)).not.toMatch(/Mac recorder/);
    const api = { googleStatus: async () => ({ configured: false, connected: false, calendars: [] }), mailStatus: async () => ({ connected: false }),
      screenTimeDevices: async () => [], tokens: async () => [], mcpTools: async () => ({ url: '', tools: [] }), url: (p: string) => `https://btd.test/${p}` };
    const view = render(<Connections store={{ api } as unknown as Store} open={() => {}} />);
    expect(await view.findByRole('region', { name: 'Recording app' })).toBeTruthy();
    expect(view.container.textContent).not.toMatch(/Mac recorder/);
  });
});
