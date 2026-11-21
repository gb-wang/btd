/**
 * Which calendars the calendar shows, from its header: one click on a set shows only its
 * calendars, each calendar can be hidden or shown, and what is shown can be saved as a set
 * (sets.ts). Google keeps syncing every calendar on in Settings, and booking links see them all.
 */
import { useState } from 'react';
import { Popover, PopoverTrigger, PopoverContent } from '@makeplane/propel/components/popover';
import { CloseOutline, StackLayersOutline } from '@makeplane/propel/icons';
import type { GoogleStatus } from '../../api';
import { Button, IconButton, Input } from '../primitives';
import { activeSet, calendarSets, useCalendarSets } from './sets';

export function CalendarsMenu({ calendars, color }: { calendars: GoogleStatus['calendars']; color: (id: string) => string }) {
  const [open, setOpen] = useState(false);
  const [naming, setNaming] = useState<string | null>(null);
  const state = useCalendarSets();
  const all = calendars.map((c) => c.id);
  const hidden = state.hidden.filter((id) => all.includes(id));
  const current = activeSet(state, all);
  const label = current ? `Calendars: ${current.name}` : hidden.length ? `Calendars: ${all.length - hidden.length} of ${all.length} shown` : 'Calendars';
  if (!calendars.length) return null;
  return (
    <Popover open={open} onOpenChange={(next) => { setOpen(next); if (!next) setNaming(null); }}>
      <PopoverTrigger render={<IconButton label={label} className="relative"><StackLayersOutline />{hidden.length > 0 && <span className="btd-reminder-dot" aria-hidden />}</IconButton>} />
      <PopoverContent align="end">
        <div className="btd-sets-menu">
          <p className="text-caption-sm-medium text-tertiary">Sets</p>
          <div className="btd-set-chips" role="group" aria-label="Calendar sets">
            <button type="button" aria-pressed={!hidden.length} onClick={() => calendarSets.showAll()}>All</button>
            {state.sets.map((s) => <span key={s.name} className="btd-set-chip">
              <button type="button" aria-pressed={current?.name === s.name} onClick={() => calendarSets.apply(s, all)}>{s.name}</button>
              <IconButton label={`Delete the set ${s.name}`} onClick={() => calendarSets.remove(s.name)}><CloseOutline /></IconButton>
            </span>)}
          </div>
          <hr />
          <p className="text-caption-sm-medium text-tertiary">Shown</p>
          <ul>
            {calendars.map((c) => <li key={c.id}><label>
              <input type="checkbox" aria-label={`Show ${c.name}`} checked={!hidden.includes(c.id)} onChange={() => calendarSets.toggle(c.id)} />
              <span className="btd-event-dot" style={{ background: color(c.id) }} />
              <span className="min-w-0 flex-1 truncate">{c.name}</span>
            </label></li>)}
          </ul>
          {naming === null
            ? <Button tone="quiet" onClick={() => setNaming('')}>Save these as a set…</Button>
            : <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); calendarSets.save(naming, all); setNaming(null); }}>
              <Input aria-label="Name of the set" value={naming} maxLength={40} placeholder="Work, Family…" autoFocus onChange={(e) => setNaming(e.target.value)} className="min-w-0 flex-1" />
              <Button tone="primary" type="submit" disabled={!naming.trim()}>Save</Button>
            </form>}
          <p className="text-caption-sm-regular text-tertiary">Only what the calendar shows changes. Booking links and reminders still see every calendar.</p>
        </div>
      </PopoverContent>
    </Popover>
  );
}
