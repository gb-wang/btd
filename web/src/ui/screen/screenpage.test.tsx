// The Screen time page draws as soon as the day is in, and coming back shows the last copy at once.
import { useDom } from '../../test/dom';
import { describe, expect, test } from 'bun:test';
import { act, render } from '@testing-library/react';
import { ScreenPage } from './ScreenPage';
import type { BtdClient } from '../../api';

useDom();
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

describe('Screen time loading', () => {
  test('the day draws without waiting for projects or the score, and a return shows the last copy', async () => {
    localStorage.setItem('btd.screen.period', 'day');
    let days = 0;
    const never = new Promise<never>(() => {});
    const client = {
      screenDay: async (date: string) => { days++; return { date, dayStart: null, dayEnd: null, timeZone: null, summary: null, spans: [], idle: [], blocks: [], insights: [], devices: [] }; },
      projectDayPieces: () => never, projects: () => never, calendarDays: () => never,
    } as unknown as BtdClient;
    const api = () => client;
    const first = render(<ScreenPage api={api} onReport={() => {}} />);
    // The loading note itself: other suites can leave a live region with the same role on the page.
    expect(first.container.querySelector('.btd-empty[role="status"]')).toBeTruthy();
    await settle();
    // Projects and the score never answer, yet the day is drawn.
    expect(first.getByText('No screen time recorded')).toBeTruthy();
    first.unmount();
    const again = render(<ScreenPage api={api} onReport={() => {}} />);
    expect(again.container.querySelector('.btd-empty[role="status"]')).toBeNull();
    expect(again.getByText('No screen time recorded')).toBeTruthy();
    await settle();
    expect(days).toBe(2);
    again.unmount();
  });
});
