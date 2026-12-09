import { useDom } from '../../test/dom';
import { afterEach, describe, expect, mock, test } from 'bun:test';
import { cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import type { WorkItem, WorkItemFeed } from '@btd/shared/work-items';
import type { BtdClient } from '../../api';
import { addDays } from '../../ui/calendar/model';
import { localDay } from '../../ui/items/model';
import { CalendarView } from './CalendarPage';

useDom();
afterEach(() => {
  cleanup();
  localStorage.clear();
});

const today = localDay();
const yesterday = addDays(today, -1);

function syntheticFeed(): WorkItemFeed {
  const now = new Date().toISOString();
  const item = (overrides: Partial<WorkItem>): WorkItem => ({
    id: 'item-1',
    project_id: 'proj-1',
    sequence_id: 1,
    key: 'SYN-1',
    name: 'Ship quiet calendar',
    description: 'Minimalistic text and lines',
    state_id: 'st-todo',
    priority: 'high',
    label_ids: [],
    target_date: today,
    start_date: null,
    parent_id: null,
    sub_issues_count: 0,
    sort_order: 1,
    completed_at: null,
    archived_at: null,
    created_at: now,
    updated_at: now,
    ...overrides,
  });
  return {
    projects: [{ id: 'proj-1', name: 'Synthetic', identifier: 'SYN', color: '#52a8ff', archived_on: null }],
    states: [
      { id: 'st-todo', project_id: 'proj-1', name: 'Todo', group: 'unstarted', color: '#878787', sequence: 1, default: true },
      { id: 'st-done', project_id: 'proj-1', name: 'Done', group: 'completed', color: '#62c073', sequence: 2, default: false },
    ],
    labels: [],
    items: [
      item({ id: 'item-today', key: 'SYN-1', name: 'Review synthetic calendar', target_date: today }),
      item({ id: 'item-late', key: 'SYN-2', name: 'Overdue synthetic task', target_date: yesterday, priority: 'urgent' }),
    ],
  };
}

function setup(writable = true) {
  const events = [
    {
      calendarId: 'primary',
      id: 'ev-1',
      title: 'Design sync',
      allDay: false,
      start: `${today}T10:00:00`,
      end: `${today}T10:45:00`,
      location: 'Room 4',
      description: 'Quiet review',
      meeting: 'https://meet.example.test/abc',
      meetingProvider: 'meet' as const,
    },
  ];
  const api = {
    googleStatus: mock(async () => ({
      connected: true,
      calendars: [{ id: 'primary', name: 'Primary', color: '#52a8ff', primary: true, writable, enabled: true }],
    })),
    calendarDays: mock(async (from: string, to: string) => ({
      from,
      to,
      timeZone: 'UTC',
      days: [{ date: today, events, screenTime: { total: 5400, byProject: [] } }],
    })),
    createCalendarEvent: mock(async (input: { calendarId: string; title: string; start: string; end: string; allDay?: boolean }) => ({
      id: 'ev-new',
      ...input,
      allDay: Boolean(input.allDay),
    })),
    deleteCalendarEvent: mock(async () => ({ ok: true })),
  } as unknown as BtdClient;

  const items = {
    create: mock(async (input: { project_id: string; name: string; target_date?: string }) => ({ id: 'item-created', ...input } as WorkItem)),
    update: mock(async () => ({} as WorkItem)),
    remove: mock(async () => true),
  };

  return { api, items, feed: syntheticFeed() };
}

describe('modern minimalistic Calendar', () => {
  test('renders Month grid, agenda events, overdue tasks, screen time and switches to Week/Day', async () => {
    const { api, items, feed } = setup();
    const view = render(<CalendarView store={{ api }} items={items} feed={feed} />);

    await waitFor(() => expect(view.getAllByText('Design sync').length).toBeGreaterThan(0));
    expect(view.getByText('Overdue · 1')).toBeTruthy();
    expect(view.getAllByText('Overdue synthetic task').length).toBeGreaterThan(0);
    expect(view.getAllByText('Review synthetic calendar').length).toBeGreaterThan(0);
    expect(view.getAllByText('1h 30m').length).toBeGreaterThan(0);

    // Switch to Week view and Day view via quiet view tabs.
    fireEvent.click(view.getByRole('button', { name: 'Week' }));
    expect(view.getByRole('button', { name: 'Week' }).getAttribute('aria-pressed')).toBe('true');
    expect(view.container.querySelector('.cal-hours-grid')).toBeTruthy();

    fireEvent.click(view.getByRole('button', { name: 'Day' }));
    expect(view.getByRole('button', { name: 'Day' }).getAttribute('aria-pressed')).toBe('true');
  });

  test('completes a task inline with Undo, opens event & task sheets, and captures a task for selected day', async () => {
    const { api, items, feed } = setup();
    const view = render(<CalendarView store={{ api }} items={items} feed={feed} />);

    await waitFor(() => expect(view.getAllByText('Design sync').length).toBeGreaterThan(0));

    // Toggle task completion and verify Undo restores original state.
    fireEvent.click(view.getByRole('button', { name: 'Done: Review synthetic calendar' }));
    await waitFor(() => expect(items.update).toHaveBeenCalledWith('item-today', { state_id: 'st-done' }));
    fireEvent.click(view.getByRole('button', { name: /Undo/ }));
    await waitFor(() => expect(items.update).toHaveBeenCalledWith('item-today', { state_id: 'st-todo' }));

    // Open event popover, inspect details (Join Meet, no Close button), close via Escape.
    const aside = view.getByLabelText('Day agenda');
    fireEvent.click(within(aside).getByText('Design sync'));
    const dialog = await view.findByRole('dialog', { name: 'Design sync' });
    expect(dialog.classList.contains('cal-pop')).toBe(true);
    expect(within(dialog).getByText('Room 4')).toBeTruthy();
    expect(within(dialog).getByText('Join Meet')).toBeTruthy();
    expect(within(dialog).queryByRole('button', { name: 'Close' })).toBeNull();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(view.queryByRole('dialog')).toBeNull();

    // Inline task capture defaults due date to selected day.
    const input = view.getByLabelText(`Add task for ${today}`);
    input.focus();
    fireEvent.change(input, { target: { value: 'Draft release notes !high' } });
    fireEvent.keyUp(input, { key: 'Shift' });
    fireEvent.submit(input.closest('form')!);
    await waitFor(() => expect(items.create).toHaveBeenCalledWith(expect.objectContaining({
      project_id: 'proj-1',
      name: 'Draft release notes',
      priority: 'high',
      target_date: today,
    })));
  });

  test('navigates periods with buttons and keyboard, closes open popover on Escape, and deletes with Undo toast', async () => {
    const { api, items, feed } = setup();
    const view = render(<CalendarView store={{ api }} items={items} feed={feed} />);
    await waitFor(() => expect(view.getAllByText('Design sync').length).toBeGreaterThan(0));

    const initialTitle = view.getByRole('heading', { level: 1 }).textContent;
    fireEvent.click(view.getByRole('button', { name: 'Next' }));
    expect(view.getByRole('heading', { level: 1 }).textContent).not.toBe(initialTitle);
    fireEvent.keyDown(window, { key: '0' });
    expect(view.getByRole('heading', { level: 1 }).textContent).toBe(initialTitle);

    const aside = view.getByLabelText('Day agenda');
    fireEvent.click(within(aside).getByText('Review synthetic calendar'));
    expect(await view.findByRole('dialog', { name: 'Review synthetic calendar' })).toBeTruthy();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(view.queryByRole('dialog')).toBeNull();

    // Delete event from popover shows .qtoast with Undo that recreates it.
    fireEvent.click(within(aside).getByText('Design sync'));
    const evDialog = await view.findByRole('dialog', { name: 'Design sync' });
    fireEvent.click(within(evDialog).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(api.deleteCalendarEvent).toHaveBeenCalledWith('primary', 'ev-1'));
    const undoBtn = await view.findByRole('button', { name: 'Undo' });
    fireEvent.click(undoBtn);
    await waitFor(() => expect(api.createCalendarEvent).toHaveBeenCalledWith(expect.objectContaining({
      calendarId: 'primary',
      title: 'Design sync',
    })));
  });

  test('places clip-path selection washes and hides the day-header wash in Day view', async () => {
    const { api, items, feed } = setup();
    const view = render(<CalendarView store={{ api }} items={items} feed={feed} />);
    await waitFor(() => expect(view.getAllByText('Design sync').length).toBeGreaterThan(0));

    const viewInd = view.container.querySelector<HTMLElement>('.cal-views > .ind');
    const miniInd = view.container.querySelector<HTMLElement>('.cal-mini-grid > .ind');
    const monthInd = view.container.querySelector<HTMLElement>('.cal-month-grid > .ind.cal-sel');
    expect(viewInd?.style.opacity).toBe('1');
    expect(viewInd?.style.clipPath).toContain('round 10px');
    expect(miniInd?.style.opacity).toBe('1');
    expect(monthInd?.style.opacity).toBe('1');

    fireEvent.click(view.getByRole('button', { name: 'Week' }));
    const weekInd = view.container.querySelector<HTMLElement>('.cal-time-head > .ind');
    expect(weekInd?.style.opacity).toBe('1');
    expect(weekInd?.style.clipPath).toContain('round 10px');

    fireEvent.click(view.getByRole('button', { name: 'Day' }));
    const dayInd = view.container.querySelector<HTMLElement>('.cal-time-head > .ind');
    expect(dayInd?.style.opacity).toBe('0');
  });

  test('renders SVG task ring, N done summary, phone dots, empty-day Next button, and trimmed hours', async () => {
    const tomorrow = addDays(today, 1);
    const dayAfter = addDays(today, 2);
    const base = setup();
    const doneItem: WorkItem = {
      ...base.feed.items[0]!,
      id: 'item-done',
      key: 'SYN-3',
      name: 'Completed synthetic task',
      state_id: 'st-done',
      completed_at: new Date().toISOString(),
    };
    const feed: WorkItemFeed = { ...base.feed, items: [...base.feed.items, doneItem] };
    const api = {
      ...base.api,
      calendarDays: mock(async (from: string, to: string) => ({
        from,
        to,
        timeZone: 'UTC',
        days: [
          {
            date: today,
            events: [{
              calendarId: 'primary',
              id: 'ev-1',
              title: 'Design sync',
              allDay: false,
              start: `${today}T10:00:00`,
              end: `${today}T10:45:00`,
              location: 'Room 4',
            }],
            screenTime: { total: 5400, byProject: [] },
          },
          {
            date: dayAfter,
            events: [{
              calendarId: 'primary',
              id: 'ev-next',
              title: 'Morning run',
              allDay: false,
              start: `${dayAfter}T08:30:00`,
              end: `${dayAfter}T09:15:00`,
              location: null,
            }],
            screenTime: null,
          },
        ],
      })),
    } as unknown as BtdClient;

    const view = render(<CalendarView store={{ api }} items={base.items} feed={feed} />);
    await waitFor(() => expect(view.getAllByText('Design sync').length).toBeGreaterThan(0));

    // Task ring uses SVG inside .cal-item-time.
    const ring = view.getByRole('button', { name: 'Done: Review synthetic calendar' });
    expect(ring.closest('.cal-item-time')).toBeTruthy();
    expect(ring.querySelector('svg circle')).toBeTruthy();
    expect(ring.querySelector('svg path')).toBeTruthy();

    // Month cell summarizes done tasks as "1 done" instead of showing struck-through rows, and includes phone dots.
    const todayCell = view.container.querySelector<HTMLElement>(`.cal-cell[data-day="${today}"]`)!;
    expect(within(todayCell).getByText('1 done')).toBeTruthy();
    expect(within(todayCell).queryByText('Completed synthetic task')).toBeNull();
    expect(todayCell.querySelectorAll('.cal-cell-dots i').length).toBeGreaterThan(0);

    // Selecting an empty day shows "Nothing on <Weekday>." and "Next, ..." button that jumps to that day.
    const tomorrowCell = view.container.querySelector<HTMLElement>(`.cal-cell[data-day="${tomorrow}"]`)!;
    fireEvent.click(tomorrowCell);
    await waitFor(() => expect(view.container.querySelector('.cal-empty')?.textContent).toMatch(/^Nothing on /));
    const nextBtn = view.container.querySelector<HTMLButtonElement>('.cal-next')!;
    expect(nextBtn.textContent).toContain('Next,');
    expect(nextBtn.textContent).toContain('Morning run');
    fireEvent.click(nextBtn);
    expect(view.container.querySelector<HTMLElement>(`.cal-cell[data-day="${dayAfter}"]`)?.hasAttribute('data-selected')).toBe(true);

    // Week view trims hours instead of rendering all 24 hours.
    fireEvent.click(view.getByRole('button', { name: 'Week' }));
    const hourLines = view.container.querySelectorAll(`.cal-col[data-day="${dayAfter}"] .cal-hour-line`);
    expect(hourLines.length).toBeLessThan(24);
    expect(hourLines.length).toBeGreaterThanOrEqual(10);
  });

  test('sets choreography attributes on pointer actions and never under data-input="key"', async () => {
    const { api, items, feed } = setup();
    const view = render(
      <div className="btd-home" data-input="pointer">
        <CalendarView store={{ api }} items={items} feed={feed} />
      </div>,
    );
    await waitFor(() => expect(view.getAllByText('Design sync').length).toBeGreaterThan(0));

    const cal = view.container.querySelector<HTMLElement>('.cal')!;
    const main = view.container.querySelector<HTMLElement>('.cal-main')!;
    expect(cal.getAttribute('data-enter')).toBe('load');
    expect(main.getAttribute('data-enter')).toBe('load');

    const cells = view.container.querySelectorAll<HTMLElement>('.cal-cell');
    expect(cells[0]!.style.getPropertyValue('--w')).toBe('0');
    expect(cells[7]!.style.getPropertyValue('--w')).toBe('1');
    expect(view.container.querySelector<HTMLElement>('.cal-mini')!.style.getPropertyValue('--i')).toBe('0');
    expect(view.container.querySelector<HTMLElement>('.cal-add')!.style.getPropertyValue('--i')).toBe('1');

    // Pointer step sets data-enter="next" and h1[data-step="next"].
    fireEvent.click(view.getByRole('button', { name: 'Next' }));
    expect(main.getAttribute('data-enter')).toBe('next');
    expect(view.getByRole('heading', { level: 1 }).getAttribute('data-step')).toBe('next');
    expect(view.container.querySelector<HTMLElement>('.cal-agenda')?.getAttribute('data-enter')).toBe('day');

    // View switch sets data-enter="view" and --c on week columns & headers.
    fireEvent.click(view.getByRole('button', { name: 'Week' }));
    expect(main.getAttribute('data-enter')).toBe('view');
    expect(view.container.querySelectorAll<HTMLElement>('.cal-col')[2]!.style.getPropertyValue('--c')).toBe('2');
    expect(view.container.querySelectorAll<HTMLElement>('.cal-time-day')[3]!.style.getPropertyValue('--c')).toBe('3');

    // Under data-input="key", stepping with arrows or clicking sets zero choreography attributes.
    const home = view.container.querySelector<HTMLElement>('.btd-home')!;
    home.dataset.input = 'key';
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(cal.getAttribute('data-enter')).toBeNull();
    expect(main.getAttribute('data-enter')).toBeNull();
    expect(view.getByRole('heading', { level: 1 }).getAttribute('data-step')).toBeNull();
    expect(view.container.querySelector<HTMLElement>('.cal-agenda')?.getAttribute('data-enter')).toBeNull();

    fireEvent.click(view.getByRole('button', { name: 'Month' }));
    expect(main.getAttribute('data-enter')).toBeNull();
  });
});
