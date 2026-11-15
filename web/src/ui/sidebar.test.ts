import { useDom } from '../test/dom';
import { describe, expect, test } from 'bun:test';
import { SIDEBAR_MAX, SIDEBAR_MIN, setSidebar, sidebarShape, toggleSidebar } from './sidebar';
import { rakazoContext } from './agents/RakazoTab';

useDom();
describe('sidebar', () => {
  test('keeps its width inside the limits and folds without forgetting it', () => {
    setSidebar({ width: 260, collapsed: false });
    toggleSidebar();
    expect(sidebarShape()).toEqual({ width: 260, collapsed: true });
    toggleSidebar();
    expect(sidebarShape().collapsed).toBe(false);
    setSidebar({ width: 20 }); expect(sidebarShape().width).toBe(SIDEBAR_MIN);
    setSidebar({ width: 9000 }); expect(sidebarShape().width).toBe(SIDEBAR_MAX);
    expect(JSON.parse(localStorage.getItem('btd.sidebar.v1')!)).toEqual({ width: SIDEBAR_MAX, collapsed: false });
  });
});

describe('Agents header', () => {
  test("names the open chat without rakazo's own name", () => {
    expect(rakazoContext('Week 10 planning - rakazo', 'a.example.test')).toBe('Week 10 planning');
    expect(rakazoContext('Rakazo', 'a.example.test')).toBeNull();
    expect(rakazoContext('', null)).toBeNull();
  });
});
