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
    expect(normalTabs(['settings', 'settings', 'agents', 'calendar'])).toEqual(['settings', 'calendar']);
    expect(normalTabs(['dashboard', 'calendar', 'items', 'screentime', 'settings'])).toHaveLength(4);
    expect(normalTabs([])).toEqual(TABS_DEFAULT);
  });

  test('swaps Screen time for Settings and keeps the order the owner gives', () => {
    resetTabs();
    removeTab('screentime');
    addTab('settings');
    expect(currentTabs()).toEqual(['dashboard', 'calendar', 'items', 'settings']);
    addTab('screentime');
    expect(currentTabs()).toHaveLength(4);
    moveTab('settings', -1);
    expect(currentTabs()).toEqual(['dashboard', 'calendar', 'settings', 'items']);
    moveTab('dashboard', -1);
    expect(currentTabs()[0]).toBe('dashboard');
    expect(JSON.parse(localStorage.getItem('btd.tabbar.v1')!)).toEqual(['dashboard', 'calendar', 'settings', 'items']);
  });

  test('keeps at least one tab', () => {
    setTabs(['calendar']);
    removeTab('calendar');
    expect(currentTabs()).toEqual(['calendar']);
    resetTabs();
  });
});

describe('mail in the tab bar', () => {
  test('a layout saved before mail existed loads unchanged; mail can be added', () => {
    localStorage.setItem('btd.tabbar.v1', JSON.stringify(['dashboard', 'calendar', 'items', 'screentime']));
    expect(loadTabs()).toEqual(['dashboard', 'calendar', 'items', 'screentime']);
    expect(normalTabs(['mail', 'calendar'])).toEqual(['mail', 'calendar']);
    setTabs(['dashboard', 'calendar', 'items']);
    addTab('mail');
    expect(currentTabs()).toEqual(['dashboard', 'calendar', 'items', 'mail']);
    resetTabs();
  });
});
