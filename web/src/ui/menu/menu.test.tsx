import { useDom } from '../../test/dom';
import { describe, expect, mock, test } from 'bun:test';
import { act, fireEvent, render } from '@testing-library/react';
import type { State, WorkItem, WorkItemFeed } from '@btd/shared/work-items';
import { ContextMenuHost, closeContextMenu, fallbackEntries, menu, openMenuEntries, usePageMenu } from './ContextMenu';
import { editMenu, groups, nextMonday, plusDays, tidy, type MenuEntries, type MenuEntry } from './model';
import { itemMenu } from '../items/item-menu';
import type { ItemsStore } from '../items/store';
import { Tooltips, tipOf } from '../Tooltips';

useDom();

const labels = (entries: MenuEntry[] | null) => (entries ?? []).map((e) => e.kind === 'separator' ? '—' : 'label' in e ? e.label : '?');

describe('menu entries', () => {
  test('tidy drops what does not apply, empty submenus and stray separators', () => {
    const entries: MenuEntries = [{ kind: 'separator' }, false, { label: 'A', run: () => {} }, { kind: 'separator' }, null, { kind: 'separator' },
      { kind: 'submenu', label: 'Empty', items: [false] }, { label: 'B', run: () => {} }, { kind: 'separator' }];
    expect(labels(tidy(entries))).toEqual(['A', '—', 'B']);
    expect(labels(tidy(groups([], [{ label: 'C', run: () => {} }], [])))).toEqual(['C']);
  });

  test('due dates: tomorrow and the next Monday', () => {
    expect(plusDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(nextMonday('2026-11-14')).toBe('2026-11-16'); // a Saturday
    expect(nextMonday('2026-11-16')).toBe('2026-11-23'); // a Monday goes a week on
  });

  test('a text field offers edit commands, enabled by what it holds', () => {
    const input = document.createElement('input');
    input.value = 'synthetic';
    document.body.append(input);
    input.setSelectionRange(0, 0);
    const flat = tidy(editMenu(input)).filter((e): e is MenuEntry & { label: string; disabled?: boolean } => 'label' in e);
    expect(flat.map((e) => e.label)).toEqual(['Undo', 'Redo', 'Cut', 'Copy', 'Paste', 'Select All']);
    expect(flat.find((e) => e.label === 'Copy')!.disabled).toBe(true);
    input.setSelectionRange(0, 4);
    expect(tidy(editMenu(input)).find((e) => 'label' in e && e.label === 'Copy')).toMatchObject({ disabled: false });
    expect(labels(tidy(fallbackEntries(input)))[0]).toBe('Undo');
    input.remove();
  });
});

describe('the context menu host', () => {
  function Page({ onA }: { onA: () => void }) {
    usePageMenu(() => [{ label: 'Page action', run: () => {} }]);
    return <div data-testid="blank"><button type="button" onContextMenu={menu(() => [{ label: 'Row action', run: onA }])}>Row</button><input aria-label="Field" /></div>;
  }

  test('a surface gets its own menu, blank space the page menu, and the browser menu never shows', async () => {
    const onA = mock();
    const screen = render(<><Page onA={onA} /><ContextMenuHost /></>);
    const row = fireEvent.contextMenu(screen.getByText('Row'));
    expect(row).toBe(false); // prevented
    expect(labels(openMenuEntries())).toEqual(['Row action']);
    const item = await screen.findByRole('menuitem', { name: 'Row action' });
    await act(async () => { fireEvent.click(item); });
    expect(onA).toHaveBeenCalled();

    act(() => closeContextMenu());
    expect(fireEvent.contextMenu(screen.getByTestId('blank'))).toBe(false);
    expect(labels(openMenuEntries())).toEqual(['Page action']);

    act(() => closeContextMenu());
    fireEvent.contextMenu(screen.getByLabelText('Field'));
    expect(labels(openMenuEntries())).toContain('Paste');
    act(() => closeContextMenu());
  });
});

describe('the work item menu', () => {
  const state = (id: string, group: State['group'], sequence: number): State => ({ id, project_id: 'p', name: id, color: '#888888', group, sequence, default: false });
  const item: WorkItem = { id: 'a', project_id: 'p', sequence_id: 1, key: 'SYN-1', name: 'Synthetic', description: '', state_id: 'todo', priority: 'none', label_ids: [],
    parent_id: null, sub_issues_count: 0, start_date: null, target_date: '2026-11-01', sort_order: 1, completed_at: null, archived_at: null, created_at: '', updated_at: '' };
  const feed: WorkItemFeed = { projects: [{ id: 'p', identifier: 'SYN', name: 'Synthetic', color: '#4F6BED', archived_on: null }],
    states: [state('todo', 'unstarted', 1), state('done', 'completed', 2)], labels: [{ id: 'l', project_id: 'p', name: 'design', color: '#0072f5', sort_order: 1, parent: null }], items: [item] };

  test('an overdue open item can be finished, moved to today and set; archive waits until it is done', () => {
    const update = mock(async () => null);
    const store = { update, current: { feed } } as unknown as ItemsStore;
    const entries = tidy(itemMenu(item, { feed, store, onOpen: () => {}, today: '2026-11-14' }));
    expect(labels(entries)).toEqual(['Open', '—', 'Mark Done', 'Move to Today', '—', 'State', 'Priority', 'Due Date', 'Labels', '—',
      'Copy Link', 'Copy Key', 'Copy Title', '—', 'Archive', 'Delete']);
    expect(entries.find((e) => 'label' in e && e.label === 'Archive')).toMatchObject({ disabled: true });
    const move = entries.find((e) => 'label' in e && e.label === 'Move to Today') as { run: () => void };
    move.run();
    expect(update).toHaveBeenCalledWith('a', { target_date: '2026-11-14' });
  });
});

describe('tooltips', () => {
  test('a title shows as btd\'s tooltip, and the browser\'s is held aside meanwhile', async () => {
    const screen = render(<><button type="button" title="Calendar">C</button><Tooltips /></>);
    const button = screen.getByText('C');
    expect(tipOf(button)).toMatchObject({ text: 'Calendar' });
    await act(async () => { fireEvent.pointerOver(button, { pointerType: 'mouse' }); await new Promise((r) => setTimeout(r, 500)); });
    expect(screen.getByRole('tooltip').textContent).toBe('Calendar');
    expect(button.hasAttribute('title')).toBe(false);
    await act(async () => { fireEvent.pointerOut(button, { pointerType: 'mouse' }); });
    expect(screen.queryByRole('tooltip')).toBeNull();
    expect(button.getAttribute('title')).toBe('Calendar');
  });
});
