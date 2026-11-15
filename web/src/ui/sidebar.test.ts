import { useDom } from '../test/dom';
import { describe, expect, test } from 'bun:test';
import { SIDEBAR_DEFAULT, SIDEBAR_MAX, SIDEBAR_MIN, loadSidebar, setSidebar, sidebarShape, toggleSidebar } from './sidebar';
import { rakazoContext } from './agents/RakazoTab';

useDom();
describe('sidebar', () => {
  test('starts folded to the rail, keeping a width chosen before', () => {
    localStorage.removeItem('btd.sidebar.v2'); localStorage.removeItem('btd.sidebar.v1');
    expect(loadSidebar()).toEqual({ width: SIDEBAR_DEFAULT, collapsed: true });
    localStorage.setItem('btd.sidebar.v1', JSON.stringify({ width: 300, collapsed: false }));
    expect(loadSidebar()).toEqual({ width: 300, collapsed: true });
    localStorage.setItem('btd.sidebar.v2', JSON.stringify({ width: 240, collapsed: false }));
    expect(loadSidebar()).toEqual({ width: 240, collapsed: false });
  });

  test('keeps its width inside the limits and folds without forgetting it', () => {
    setSidebar({ width: 260, collapsed: false });
    toggleSidebar();
    expect(sidebarShape()).toEqual({ width: 260, collapsed: true });
    toggleSidebar();
    expect(sidebarShape().collapsed).toBe(false);
    setSidebar({ width: 20 }); expect(sidebarShape().width).toBe(SIDEBAR_MIN);
    setSidebar({ width: 9000 }); expect(sidebarShape().width).toBe(SIDEBAR_MAX);
    expect(JSON.parse(localStorage.getItem('btd.sidebar.v2')!)).toEqual({ width: SIDEBAR_MAX, collapsed: false });
  });
});

describe('Agents header', () => {
  test("names the open chat without rakazo's own name", () => {
    expect(rakazoContext('Week 10 planning - rakazo', 'a.example.test')).toBe('Week 10 planning');
    expect(rakazoContext('Rakazo', 'a.example.test')).toBeNull();
    expect(rakazoContext('', null)).toBeNull();
  });
});
