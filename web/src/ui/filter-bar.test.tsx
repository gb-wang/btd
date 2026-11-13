import { useDom } from '../test/dom';
import { beforeEach, describe, expect, test } from 'bun:test';
import { act, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { FilterBar, type FilterParam } from './geist';


useDom();
const filters: FilterParam[] = [
  { key: 'state', name: 'State', type: 'multi-select', persistent: true, default: ['todo'],
    options: [{ value: 'backlog', label: 'Backlog' }, { value: 'todo', label: 'Todo' }, { value: 'done', label: 'Done' }] },
  { key: 'project', name: 'Project', type: 'select',
    options: [{ value: 'alpha', label: 'Alpha', detail: 'ALP' }, { value: 'beta', label: 'Beta', detail: 'BET' }] },
  { key: 'label', name: 'Label', type: 'multi-select',
    options: [{ value: 'red', label: 'Red' }, { value: 'blue', label: 'Blue' }] },
];
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

beforeEach(() => history.replaceState(null, '', '/items'));

describe('FilterBar', () => {
  test('a pill opens a searchable list; choosing toggles values and keeps it open', async () => {
    const view = render(<FilterBar filters={filters} label="Work item filters" />);
    const user = userEvent.setup();
    await user.click(view.getByRole('button', { name: 'State: Todo. Change' }));
    await settle();
    const input = view.getByRole('combobox', { name: 'Filter by state…' });
    expect(document.activeElement).toBe(input);
    expect(view.getByRole('option', { name: 'Todo' }).getAttribute('aria-selected')).toBe('true');
    await user.click(view.getByRole('option', { name: 'Done' }));
    await settle();
    expect(location.search).toBe('?state=todo%2Cdone');
    expect(view.getByRole('option', { name: 'Done' }).getAttribute('aria-selected')).toBe('true');
    await user.keyboard('{Escape}');
    await settle();
    expect(view.queryByRole('listbox')).toBeNull();
    expect(document.activeElement).toBe(view.getByRole('button', { name: 'State: Todo, Done. Change' }));
  });

  test('typing filters, Enter picks, and a persistent filter falls back to its default when emptied', async () => {
    history.replaceState(null, '', '/items?state=done');
    const view = render(<FilterBar filters={filters} />);
    const user = userEvent.setup();
    await user.click(view.getByRole('button', { name: 'State: Done. Change' }));
    await settle();
    await user.keyboard('don');
    await settle();
    expect(view.queryByRole('option', { name: 'Backlog' })).toBeNull();
    await user.keyboard('{ArrowDown}{Enter}');
    await settle();
    expect(location.search).toBe('?state=todo');
  });

  test('Add filter picks a filter, then a value, without closing in between', async () => {
    const view = render(<FilterBar filters={filters} />);
    const user = userEvent.setup();
    await user.click(view.getByRole('button', { name: 'Filter' }));
    await settle();
    expect(view.getAllByRole('option').map((o) => o.textContent)).toEqual(['Project', 'Label']);
    await user.click(view.getByRole('option', { name: 'Project' }));
    await settle();
    expect(document.activeElement).toBe(view.getByRole('combobox', { name: 'Filter by project…' }));
    await user.click(view.getByRole('option', { name: /Beta/ }));
    await settle();
    expect(location.search).toBe('?project=beta');
    expect(view.queryByRole('listbox')).toBeNull();
    expect(view.getByRole('button', { name: 'Project: Beta. Change' })).toBeTruthy();
    expect(document.activeElement === view.getByRole('button', { name: 'Filter' })).toBe(true);
  });

  test('a multi-select filter added from the menu opens its own pill for more values', async () => {
    const view = render(<FilterBar filters={filters} />);
    const user = userEvent.setup();
    await user.click(view.getByRole('button', { name: 'Filter' }));
    await settle();
    await user.click(view.getByRole('option', { name: 'Label' }));
    await settle();
    await user.click(view.getByRole('option', { name: 'Red' }));
    await settle();
    expect(location.search).toBe('?label=red');
    expect(view.getByRole('combobox', { name: 'Filter by label…' })).toBeTruthy();
    expect(view.getByRole('option', { name: 'Red' }).getAttribute('aria-selected')).toBe('true');
  });

  test('remove and clear drop non-persistent filters only', async () => {
    history.replaceState(null, '', '/items?state=done&project=alpha&label=red');
    const view = render(<FilterBar filters={filters} />);
    const user = userEvent.setup();
    expect(view.queryByRole('button', { name: 'Remove State filter' })).toBeNull();
    await user.click(view.getByRole('button', { name: 'Remove Project filter' }));
    expect(location.search).toBe('?state=done&label=red');
    await user.click(view.getByRole('button', { name: 'Clear filters' }));
    expect(location.search).toBe('?state=done');
  });
});
