import { useDom } from '../test/dom';
import { describe, expect, mock, test } from 'bun:test';
import { act, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { CheckBox, SegmentedControl } from './primitives';
import { GeistToggle, Tabs } from './geist';
import { Tooltips } from './Tooltips';
import { fireEvent } from '@testing-library/react';


useDom();
describe('SegmentedControl', () => {
  test('is a named radio group with one tab stop; arrows choose', async () => {
    const onChange = mock();
    const screen = render(<SegmentedControl label="View" value="week" onChange={onChange}
      options={[{ value: 'day', label: 'Day' }, { value: 'week', label: 'Week' }, { value: 'month', label: 'Month' }]} />);
    const group = screen.getByRole('radiogroup', { name: 'View' });
    expect(group).toBeTruthy();
    const radios = screen.getAllByRole('radio');
    expect(radios.map((r) => r.getAttribute('aria-checked'))).toEqual(['false', 'true', 'false']);
    expect(radios.filter((r) => r.tabIndex === 0)).toHaveLength(1);
    const user = userEvent.setup();
    await user.tab();
    expect(document.activeElement).toBe(radios[1]);
    await user.keyboard('{ArrowRight}');
    expect(onChange).toHaveBeenLastCalledWith('month');
  });

  test('icon-only options are named by their label', () => {
    const screen = render(<SegmentedControl label="Layout" value="list" onChange={() => {}}
      options={[{ value: 'list', label: 'List', icon: <svg /> }, { value: 'board', label: 'Board', icon: <svg /> }]} />);
    expect(screen.getByRole('radio', { name: 'Board' })).toBeTruthy();
  });
});

describe('GeistToggle', () => {
  test('is a named switch that Space and click toggle', async () => {
    const onChange = mock();
    const screen = render(<GeistToggle label="Sync calendar" checked={false} onChange={onChange} />);
    const toggle = screen.getByRole('switch', { name: 'Sync calendar' });
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    const user = userEvent.setup();
    await user.click(toggle);
    expect(onChange).toHaveBeenLastCalledWith(true);
    await user.keyboard(' ');
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  test('disabled leaves the tab order and ignores clicks', async () => {
    const onChange = mock();
    const screen = render(<GeistToggle label="Locked" checked disabled onChange={onChange} />);
    const toggle = screen.getByRole('switch', { name: 'Locked' });
    await userEvent.setup().click(toggle);
    expect(onChange).not.toHaveBeenCalled();
    expect(toggle.hasAttribute('data-disabled')).toBe(true);
  });
});

describe('Tabs', () => {
  test('a named tablist whose selected panel holds the content', async () => {
    const onChange = mock();
    const screen = render(<Tabs label="Server sections" value="status" onChange={onChange}
      options={[{ value: 'status', label: 'Status' }, { value: 'backups', label: 'Backups' }]}><p>Status body</p></Tabs>);
    expect(screen.getByRole('tablist', { name: 'Server sections' })).toBeTruthy();
    const panel = screen.getByRole('tabpanel');
    expect(panel.textContent).toBe('Status body');
    expect(panel.getAttribute('aria-labelledby')).toBe(screen.getByRole('tab', { name: 'Status' }).id);
    const user = userEvent.setup();
    await user.tab();
    await user.keyboard('{ArrowRight}');
    expect(onChange).toHaveBeenLastCalledWith('backups');
    await act(async () => {});
  });
});

describe('CheckBox', () => {
  test('is a checkbox named by its label; click and Space toggle it', async () => {
    const onChange = mock();
    const screen = render(<label><CheckBox checked={false} onChange={onChange} />Create more</label>);
    const box = screen.getByRole('checkbox', { name: 'Create more' });
    expect(box.getAttribute('aria-checked')).toBe('false');
    const user = userEvent.setup();
    await user.click(screen.getByText('Create more'));
    expect(onChange).toHaveBeenLastCalledWith(true);
    box.focus();
    await user.keyboard(' ');
    expect(onChange).toHaveBeenCalledTimes(2);
  });
});

describe('Tooltips', () => {
  const setup = () => render(<><Tooltips /><button type="button" title="Copy link">Copy</button></>);
  const wait = (ms: number) => act(() => new Promise((r) => setTimeout(r, ms)));
  test('a tap that focuses a titled button shows no tip', async () => {
    const view = setup();
    const button = view.getByRole('button');
    fireEvent.pointerDown(button, { pointerType: 'touch' });
    act(() => button.focus());
    await wait(500);
    expect(document.querySelector('[role=tooltip]')).toBeNull();
  });
  test('mouse hover still shows the tip after the delay', async () => {
    const view = setup();
    fireEvent.pointerOver(view.getByRole('button'), { pointerType: 'mouse' });
    expect(document.querySelector('[role=tooltip]')).toBeNull();
    await wait(500);
    expect(document.querySelector('[role=tooltip]')?.textContent).toBe('Copy link');
  });
  test('keyboard focus still shows the tip', async () => {
    const view = setup();
    fireEvent.pointerDown(view.getByRole('button'), { pointerType: 'touch' });
    await userEvent.tab();
    await wait(10);
    expect(document.querySelector('[role=tooltip]')?.textContent).toBe('Copy link');
  });
});
