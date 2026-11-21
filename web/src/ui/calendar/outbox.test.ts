import { describe, expect, test } from 'bun:test';
import { BtdApiError, type BtdClient } from '../../api';
import { CalendarOutbox, eventDays } from './outbox';
import type { CalendarDay } from './model';

const memory = () => { const data = new Map<string, string>(); return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v); }, data }; };
const draft = { calendarId: 'c', title: 'Synthetic offline', allDay: false, start: '2026-11-20T15:00:00.000Z', end: '2026-11-20T16:00:00.000Z' };

describe('calendar outbox', () => {
  test('a write that cannot reach the server waits, shows at once, and goes out in order when back online', async () => {
    const storage = memory();
    const box = new CalendarOutbox(storage);
    const sent: string[] = [];
    let up = false;
    const api = {
      createCalendarEvent: async (d: { title: string }) => { if (!up) throw new TypeError('Failed to fetch'); sent.push('create ' + d.title); return { id: 'g1' }; },
      updateCalendarEvent: async (_c: string, id: string, p: { title?: string }) => { sent.push(`update ${id} ${p.title}`); return {}; },
      deleteCalendarEvent: async (_c: string, id: string) => { sent.push('delete ' + id); return { deleted: true }; },
      createGoogleTask: async () => { throw new BtdApiError(400, 'Google did not accept the change'); },
    } as unknown as BtdClient;
    box.attach(() => api);
    expect(await box.run({ kind: 'createEvent', tempId: 'local-1', draft }, () => api.createCalendarEvent(draft))).toBe('queued');
    // While offline, the rest queues without trying.
    box.queue({ kind: 'updateEvent', calendarId: 'c', eventId: 'e9', patch: { title: 'Renamed' } });
    box.queue({ kind: 'createTask', tempId: 'local-2', listId: 'l', draft: { title: 'Synthetic task' } });
    expect(JSON.parse(storage.data.get('btd.calendar.outbox.v1')!)).toHaveLength(3);
    expect(new CalendarOutbox(storage).snapshot().ops).toHaveLength(3);

    const days = new Map<string, CalendarDay>([['2026-11-20', { date: '2026-11-20', events: [{ id: 'e9', calendarId: 'c', title: 'Old', start: '2026-11-20T18:00:00.000Z', end: '2026-11-20T19:00:00.000Z', allDay: false, location: null, link: null }] }]]);
    const shown = box.overlayDays(days, 'America/New_York').get('2026-11-20')!.events!;
    expect(shown.map((e) => [e.id, e.title, e.pending])).toEqual([['local-1', 'Synthetic offline', true], ['e9', 'Renamed', true]]);
    expect(box.overlayTasks([])).toMatchObject([{ id: 'local-2', title: 'Synthetic task', pending: true }]);

    up = true;
    let synced = 0;
    box.onSynced = () => { synced++; };
    await box.flush();
    expect(sent).toEqual(['create Synthetic offline', 'update e9 Renamed']);
    expect(box.snapshot()).toMatchObject({ ops: [], online: true, failed: [{ label: 'New task “Synthetic task”', error: 'Google did not accept the change' }] });
    expect(synced).toBe(1);
  });

  test('changing or deleting something made offline folds into making it', () => {
    const box = new CalendarOutbox(memory());
    box.queue({ kind: 'createEvent', tempId: 'local-1', draft });
    box.queue({ kind: 'updateEvent', calendarId: 'c', eventId: 'local-1', patch: { title: 'Better' } });
    expect(box.snapshot().ops).toMatchObject([{ kind: 'createEvent', draft: { title: 'Better' } }]);
    box.queue({ kind: 'deleteEvent', calendarId: 'c', eventId: 'local-1', scope: 'one' });
    expect(box.snapshot().ops).toEqual([]);
  });

  test('an event is on each local day it touches', () => {
    expect(eventDays({ allDay: true, start: '2026-11-20', end: '2026-11-23' }, 'UTC')).toEqual(['2026-11-20', '2026-11-21', '2026-11-22']);
    expect(eventDays({ allDay: false, start: '2026-11-21T04:00:00Z', end: '2026-11-21T05:00:00Z' }, 'America/New_York')).toEqual(['2026-11-20']);
    expect(eventDays({ allDay: false, start: '2026-11-20T23:00:00Z', end: '2026-11-21T00:00:00Z' }, 'UTC')).toEqual(['2026-11-20']);
  });
});
