/**
 * Every reminder in one place, from the calendar's header: those that went off in the last two
 * hours, to snooze or dismiss, and those due in the next day, to dismiss ahead of time. A
 * dismissed reminder is not scheduled; a snoozed one comes back (snoozes.ts, reminders.ts).
 */
import { useState, useSyncExternalStore } from 'react';
import { Popover, PopoverTrigger, PopoverContent } from '@makeplane/propel/components/popover';
import { ClockOutline } from '@makeplane/propel/icons';
import type { Reminder } from '../../notifications';
import { Button, IconButton } from '../primitives';
import { reminderFeed } from './reminders';
import { snoozes } from './snoozes';

const SNOOZE = [5, 10, 15, 30];
const clock = (at: number) => new Date(at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
const dayClock = (at: number) => new Date(at).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' });

export function RemindersMenu() {
  const [open, setOpen] = useState(false);
  const { reminders } = useSyncExternalStore(reminderFeed.subscribe, reminderFeed.snapshot);
  // Read again on open, so "went off" is about now, not the last schedule.
  const now = open ? Date.now() : 0;
  const fired = reminders.filter((r) => r.at <= now), coming = reminders.filter((r) => r.at > now);
  const label = fired.length ? `Reminders: ${fired.length} went off` : 'Reminders';
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={<IconButton label={label} className="relative"><ClockOutline />{reminders.some((r) => r.at <= Date.now()) && <span className="btd-reminder-dot" aria-hidden />}</IconButton>} />
      <PopoverContent align="end">
        <div className="btd-reminders-menu">
          <p className="text-caption-sm-medium text-tertiary">Went off</p>
          {fired.length ? <ul>{fired.slice(-12).reverse().map((r) => <Row key={r.id} reminder={r} when={clock(r.at)} snooze />)}</ul>
            : <p className="text-caption-sm-regular text-tertiary">Nothing in the last two hours.</p>}
          <hr />
          <p className="text-caption-sm-medium text-tertiary">Coming up</p>
          {coming.length ? <ul>{coming.slice(0, 20).map((r) => <Row key={r.id} reminder={r} when={dayClock(r.at)} />)}</ul>
            : <p className="text-caption-sm-regular text-tertiary">No reminders in the next day.</p>}
          <a className="btd-aside-link text-caption-sm-regular" href="?settings=calendar#settings" onClick={() => setOpen(false)}>Reminder settings</a>
        </div>
      </PopoverContent>
    </Popover>
  );
}

function Row({ reminder, when, snooze }: { reminder: Reminder; when: string; snooze?: boolean }) {
  const [picking, setPicking] = useState(false);
  return (
    <li>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-body-sm-regular text-primary">{reminder.title}</span>
        <span className="block truncate text-caption-sm-regular text-tertiary">{when} · {reminder.body.split('\n')[0]}{reminder.id.startsWith('snooze:') ? ' · snoozed' : ''}</span>
      </span>
      {snooze && (picking
        ? <span className="flex gap-1" role="group" aria-label={`Snooze ${reminder.title}`}>{SNOOZE.map((m) => <Button key={m} tone="quiet" onClick={() => snoozes.snooze(reminder, m)}>{m}m</Button>)}</span>
        : <Button tone="quiet" onClick={() => setPicking(true)}>Snooze</Button>)}
      {!picking && <Button tone="quiet" onClick={() => snoozes.dismiss(reminder.id)}>{snooze ? 'Dismiss' : 'Skip'}</Button>}
    </li>
  );
}
