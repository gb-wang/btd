/**
 * The calendar's days from the server: events, weather, screen time and the day score.
 * A range shows its last copy at once and is fetched again only when that copy is over a
 * minute old, or on an explicit refresh (docs/CALENDAR.md, Loading).
 */
import type { BtdClient } from '../../api';
import type { CalendarDay } from './model';

const FRESH = 60_000;
export type DaysState = { days: Map<string, CalendarDay>; loading: boolean; error: string | null };

export class DaysStore {
  private state: DaysState = { days: new Map(), loading: false, error: null };
  private listeners = new Set<() => void>();
  private fetched = new Map<string, number>();
  constructor(private readonly api: () => BtdClient, private readonly timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone) {}
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  snapshot = () => this.state;
  private set(patch: Partial<DaysState>) { this.state = { ...this.state, ...patch }; for (const l of this.listeners) l(); }

  async load(from: string, to: string, force = false): Promise<void> {
    const key = `${from}|${to}`;
    if (!force && Date.now() - (this.fetched.get(key) ?? 0) < FRESH) return;
    this.fetched.set(key, Date.now());
    this.set({ loading: true });
    try {
      const { days } = await this.api().calendarDays(from, to, this.timeZone);
      const next = new Map(this.state.days);
      for (const day of days) next.set(day.date, day);
      this.set({ days: next, loading: false, error: null });
    } catch (error) {
      this.fetched.delete(key);
      this.set({ loading: false, error: error instanceof Error ? error.message : String(error) });
    }
  }
}
