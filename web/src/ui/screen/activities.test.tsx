import { useDom } from '../../test/dom';
import { describe, expect, test } from 'bun:test';
import { act, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Activities } from './Activities';
import type { ScreenDay } from './model';

// Synthetic spans only: one app across ten documents, so its branch needs "Show more".

useDom();
const base = 1_000_000 * 3600;
const spans = Array.from({ length: 10 }, (_, i) => ({
  start: base + i * 600, end: base + i * 600 + 300 + i, appName: 'Code', bundleId: 'com.synthetic.code',
  path: `/Users/someone/dev/file${i}.ts`, title: `file${i}.ts — dev`,
}));
const day = {
  date: '2026-11-12', dayStart: base, dayEnd: base + 86400, timeZone: 'UTC', insights: [],
  summary: { total: 3000, first: base, last: base + 6000 } as ScreenDay['summary'],
  blocks: [{ start: base, end: base + 6000, bundleId: 'com.synthetic.code', category: 'code' as const, summary: 'Code', activeSeconds: 3000, spans }],
} as ScreenDay;
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

describe('Activities tree', () => {
  test('one tab stop; arrows move, collapse and expand; Show more reveals the rest', async () => {
    localStorage.setItem('btd.screen.activities', 'unified');
    const view = render(<Activities day={day} attribution={null} projectColor={() => '#888'} projectName={(t) => t} AppIcon={() => null} />);
    const tree = view.getByRole('tree', { name: 'Activities' });
    const app = view.getByRole('treeitem', { name: /Code/ });
    expect(app.getAttribute('aria-expanded')).toBe('true');
    expect(tree.querySelectorAll('[role=treeitem][tabindex="0"]')).toHaveLength(1);
    expect(view.getAllByRole('treeitem', { name: /file\d\.ts/ })).toHaveLength(8);

    const user = userEvent.setup();
    await user.tab();
    expect(document.activeElement?.getAttribute('role')).toBe('radio');
    await user.tab();
    expect(document.activeElement === app).toBe(true);
    await user.keyboard('{ArrowLeft}');
    await settle();
    expect(app.getAttribute('aria-expanded')).toBe('false');
    await user.keyboard('{ArrowRight}');
    await settle();
    expect(app.getAttribute('aria-expanded')).toBe('true');

    await user.keyboard('{End}');
    const more = view.getByRole('treeitem', { name: 'Show 2 more' });
    expect(document.activeElement === more).toBe(true);
    await user.keyboard('{Enter}');
    await settle();
    expect(view.queryByRole('treeitem', { name: /Show \d more/ })).toBeNull();
    expect(view.getAllByRole('treeitem', { name: /file\d\.ts/ })).toHaveLength(10);
  });
});
