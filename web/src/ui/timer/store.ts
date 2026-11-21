/**
 * The project timer in the browser (docs/PROJECT-TIMER.md). The server owns the one
 * active session; this tab is a device with its own id. While it owns a running session
 * it confirms it every heartbeat; when the tab closes the lease lapses and the server
 * pauses the session as away at the last heartbeat. Nothing is queued: a refused or
 * failed command is shown and nothing changes.
 */
import type { BtdClient, TimerSession, TimerState } from '../../api';

const DEVICE_KEY = 'btd.timer.device';
export function deviceId(): string {
  try {
    const known = localStorage.getItem(DEVICE_KEY);
    if (known) return known;
    const id = 'web-' + crypto.randomUUID();
    localStorage.setItem(DEVICE_KEY, id);
    return id;
  } catch { return 'web-unsaved'; }
}

/** Seconds worked in a session, counting an open segment up to `now` (milliseconds). */
export function worked(session: TimerSession, now: number): number {
  return session.segments.reduce((sum, s) => sum + Math.max(0, ((s.end ? Date.parse(s.end) : now) - Date.parse(s.start)) / 1000), 0);
}

export type TimerView = { state: TimerState | null; error: string | null; busy: boolean; skew: number;
  /** A stopped session about a work item, to ask whether the item is done. */
  askDone: TimerSession | null };

export class TimerStore {
  private view: TimerView = { state: null, error: null, busy: false, skew: 0, askDone: null };
  private listeners = new Set<() => void>();
  private beat: ReturnType<typeof setInterval> | null = null;
  readonly device = deviceId();
  /** How long after an away pause returning to the Mac still resumes it. */
  awayResumeLimit = 30 * 60_000;
  private awayAt: number | null = null;
  private readonly onAway = () => void this.away();
  private readonly onBack = (event: Event) => void this.back((event as CustomEvent<{ since?: number } | null>).detail?.since);
  constructor(private readonly api: () => BtdClient) {
    // The Mac shell sends these on screen lock and unlock (docs/adr/0004-stable-recorder.md).
    if (typeof window !== 'undefined') { window.addEventListener('btd:away', this.onAway); window.addEventListener('btd:back', this.onBack); }
  }
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  snapshot = () => this.view;
  private set(patch: Partial<TimerView>) { this.view = { ...this.view, ...patch }; for (const l of this.listeners) l(); this.schedule(); }

  /** Local time corrected to the server's clock, in milliseconds. */
  now() { return Date.now() + this.view.skew; }
  private accept(state: TimerState) {
    this.set({ state, error: null, skew: Date.parse(state.serverNow) - Date.now() });
  }
  get owned() { const a = this.view.state?.active; return !!a && a.deviceId === this.device; }

  async refresh() { try { this.accept(await this.api().timerState()); } catch (e) { this.set({ error: message(e) }); } }
  private async run(command: () => Promise<TimerState>) {
    this.set({ busy: true, error: null });
    try { this.accept(await command()); return true; }
    catch (e) { this.set({ error: message(e) }); return false; }
    finally { this.set({ busy: false }); }
  }
  start(project: string, itemId: string | null, title: string) {
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return this.run(() => this.api().timerStart({ deviceId: this.device, project, itemId, ...(title ? { title } : {}), timeZone }));
  }
  pause() { const a = this.view.state?.active; return a ? this.run(() => this.api().timerAction('pause', a.id, this.device)) : Promise.resolve(false); }
  /** Resuming makes this tab the session's owner. */
  resume() { const a = this.view.state?.active; return a ? this.run(() => this.api().timerAction('resume', a.id, this.device)) : Promise.resolve(false); }
  async stop() {
    const a = this.view.state?.active;
    if (!a) return false;
    const ok = await this.run(() => this.api().timerAction('stop', a.id, this.device));
    if (ok && a.itemId) this.set({ askDone: a });
    return ok;
  }
  dismissDone() { this.set({ askDone: null }); }

  /** Screen lock: pause this tab's running session as away. */
  async away() {
    const a = this.view.state?.active;
    if (!a || a.status !== 'running' || !this.owned) return false;
    const ok = await this.run(() => this.api().timerAction('pause', a.id, this.device, 'away'));
    if (ok) this.awayAt = Date.now();
    return ok;
  }
  /**
   * Unlock or wake: resume this tab's away pause unless it has lasted past the limit.
   * After sleep the lapsed lease made the pause, so the shell says when the Mac went away.
   */
  async back(wentAway?: number) {
    const since = this.awayAt ?? wentAway ?? null; this.awayAt = null;
    if (since === null || Date.now() - since > this.awayResumeLimit) return false;
    await this.refresh();
    const a = this.view.state?.active;
    if (!a || a.status !== 'paused' || a.pauseReason !== 'away' || a.deviceId !== this.device) return false;
    return this.run(() => this.api().timerAction('resume', a.id, this.device));
  }

  /** Heartbeats only while this tab owns a running session. */
  private schedule() {
    const want = this.view.state?.active?.status === 'running' && this.owned;
    if (want && !this.beat) {
      const seconds = this.view.state?.heartbeatSeconds ?? 10;
      this.beat = setInterval(() => {
        const a = this.view.state?.active;
        if (!a) return;
        this.api().timerHeartbeat(a.id, this.device).then((s) => this.accept(s)).catch(() => void this.refresh());
      }, seconds * 1000);
    } else if (!want && this.beat) { clearInterval(this.beat); this.beat = null; }
  }
  stopAll() {
    if (this.beat) clearInterval(this.beat); this.beat = null; this.listeners.clear();
    if (typeof window !== 'undefined') { window.removeEventListener('btd:away', this.onAway); window.removeEventListener('btd:back', this.onBack); }
  }
}
/** The project the timer started on last, as the start picker saves it. */
export function lastProject(): string | null {
  try { return localStorage.getItem('btd.timer.project'); } catch { return null; }
}
/**
 * One key or one click for the timer: pause a running session, resume a paused one, or start
 * one on the project used last (or the first open one). False when there is no project.
 */
export function toggleTimer(timer: TimerStore, feed: { projects: { id: string; identifier: string; archived_on?: string | null }[] }, last = lastProject()) {
  const active = timer.snapshot().state?.active;
  if (active?.status === 'running') return timer.owned ? timer.pause() : Promise.resolve(false);
  if (active?.status === 'paused') return timer.resume();
  const projects = feed.projects.filter((p) => !p.archived_on);
  const project = projects.find((p) => p.id === last) ?? projects[0];
  return project ? timer.start(project.identifier, null, '') : Promise.resolve(false);
}
const message = (e: unknown) => e instanceof Error ? e.message : String(e);
