import { useDom } from '../test/dom';
import { describe, expect, test } from 'bun:test';
import { TABS_DEFAULT, addTab, currentTabs, loadTabs, moveTab, normalTabs, removeTab, resetTabs, setTabs } from './tabLayout';

useDom();
describe('tab bar', () => {
  test('starts with the four default tabs and ignores what it cannot use', () => {
    localStorage.removeItem('btd.tabbar.v1');
    expect(loadTabs()).toEqual(TABS_DEFAULT);
    localStorage.setItem('btd.tabbar.v1', '{nope');
    expect(loadTabs()).toEqual(TABS_DEFAULT);
    expect(normalTabs(['agents', 'agents', 'ghost', 'calendar'])).toEqual(['agents', 'calendar']);
    expect(normalTabs(['dashboard', 'calendar', 'items', 'screentime', 'agents'])).toHaveLength(4);
    expect(normalTabs([])).toEqual(TABS_DEFAULT);
  });

  test('swaps Screen time for Agents and keeps the order the owner gives', () => {
    resetTabs();
    removeTab('screentime');
    addTab('agents');
    expect(currentTabs()).toEqual(['dashboard', 'calendar', 'items', 'agents']);
    addTab('settings');
    expect(currentTabs()).toHaveLength(4);
    moveTab('agents', -1);
    expect(currentTabs()).toEqual(['dashboard', 'calendar', 'agents', 'items']);
    moveTab('dashboard', -1);
    expect(currentTabs()[0]).toBe('dashboard');
    expect(JSON.parse(localStorage.getItem('btd.tabbar.v1')!)).toEqual(['dashboard', 'calendar', 'agents', 'items']);
  });

  test('keeps at least one tab', () => {
    setTabs(['calendar']);
    removeTab('calendar');
    expect(currentTabs()).toEqual(['calendar']);
    resetTabs();
  });
});
