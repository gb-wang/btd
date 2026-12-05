import { useDom } from '../../test/dom';
import { afterEach, describe, expect, mock, test } from 'bun:test';
import { act, fireEvent, render } from '@testing-library/react';
import { ContextMenuHost, closeContextMenu, menu, openMenuEntries } from './ContextMenu';

useDom();
afterEach(() => act(() => closeContextMenu()));

const wait = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const touch = { pointerType: 'touch', pointerId: 7, isPrimary: true, button: 0 };

function setup() {
  const builds = mock(() => [{ label: 'Row action', run: () => {} }]);
  const onClick = mock();
  const screen = render(<><button type="button" onClick={onClick} onContextMenu={menu(builds)}>Row</button><ContextMenuHost /></>);
  return { row: screen.getByText('Row'), builds, onClick };
}

describe('touch long press opens the context menu', () => {
  test('holding still for 500ms opens the same menu once; the native contextmenu and the click after it do nothing', async () => {
    const { row, builds, onClick } = setup();
    fireEvent.pointerDown(row, { ...touch, clientX: 40, clientY: 50 });
    await wait(300);
    expect(openMenuEntries()).toBeNull();
    await wait(300);
    expect(openMenuEntries()?.map((e) => 'label' in e && e.label)).toEqual(['Row action']);
    expect(builds).toHaveBeenCalledTimes(1);
    let shown = true;
    act(() => { shown = fireEvent.contextMenu(row, { clientX: 40, clientY: 50 }); });
    expect(shown).toBe(false);
    expect(builds).toHaveBeenCalledTimes(1);
    fireEvent.pointerUp(row, touch);
    fireEvent.click(row);
    expect(onClick).not.toHaveBeenCalled();
  });

  test('moving more than 10px cancels it', async () => {
    const { row, builds } = setup();
    fireEvent.pointerDown(row, { ...touch, clientX: 40, clientY: 50 });
    fireEvent.pointerMove(row, { ...touch, clientX: 40, clientY: 62 });
    await wait(600);
    expect(openMenuEntries()).toBeNull();
    expect(builds).not.toHaveBeenCalled();
  });

  test('lifting before 500ms cancels it and the tap still clicks', async () => {
    const { row, builds, onClick } = setup();
    fireEvent.pointerDown(row, { ...touch, clientX: 40, clientY: 50 });
    await wait(200);
    fireEvent.pointerUp(row, touch);
    fireEvent.click(row);
    await wait(400);
    expect(openMenuEntries()).toBeNull();
    expect(builds).not.toHaveBeenCalled();
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  test('a mouse press never opens it; a right-click opens it once as before', async () => {
    const { row, builds } = setup();
    fireEvent.pointerDown(row, { pointerType: 'mouse', button: 2, clientX: 40, clientY: 50 });
    await wait(600);
    expect(builds).not.toHaveBeenCalled();
    let shown = true;
    act(() => { shown = fireEvent.contextMenu(row, { clientX: 40, clientY: 50 }); });
    expect(shown).toBe(false);
    expect(builds).toHaveBeenCalledTimes(1);
    expect(openMenuEntries()?.map((e) => 'label' in e && e.label)).toEqual(['Row action']);
  });
  // Lifting the finger after a hold: the browser sends touchend, then (unless touchend is cancelled)
  // the compatibility mousedown, mouseup and click. The menu's outside press check closed it on that
  // mousedown, so the menu vanished on lift.
  test('the menu stays open after the finger lifts, and an item in it still runs', async () => {
    const ran = mock();
    const screen = render(<><button type="button" onContextMenu={menu(() => [{ label: 'Row action', run: ran }])}>Row</button><ContextMenuHost /></>);
    const row = screen.getByText('Row');
    fireEvent.pointerDown(row, { ...touch, clientX: 40, clientY: 50 });
    await wait(600);
    expect(openMenuEntries()).not.toBeNull();
    act(() => {
      fireEvent.pointerUp(row, touch);
      if (fireEvent.touchEnd(row, { changedTouches: [{ clientX: 40, clientY: 50 }] })) {
        fireEvent.mouseDown(row, { clientX: 40, clientY: 50 });
        fireEvent.mouseUp(row, { clientX: 40, clientY: 50 });
        fireEvent.click(row, { clientX: 40, clientY: 50 });
      }
    });
    await wait(50);
    expect(openMenuEntries()?.map((e) => 'label' in e && e.label)).toEqual(['Row action']);
    const item = screen.getByRole('menuitem', { name: 'Row action' });
    act(() => { fireEvent.pointerDown(item, touch); fireEvent.pointerUp(item, touch); fireEvent.click(item); });
    await wait(50);
    expect(ran).toHaveBeenCalledTimes(1);
  });
});
