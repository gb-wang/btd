/**
 * Share availability, from the calendar's header (S): copy a booking link's address, or copy
 * the next open times as text to paste into a message. Only open times leave btd, never what
 * fills the rest (sharing.ts, server/src/booking.ts).
 */
import { useEffect, useState } from 'react';
import { Popover, PopoverTrigger, PopoverContent } from '@makeplane/propel/components/popover';
import { LinkOutline } from '@makeplane/propel/icons';
import type { BookingLink, BtdClient } from '../../api';
import { Button, Select } from '../primitives';
import { bookingUrl, openingsText } from './sharing';
import { LOCAL_ZONE } from './zones';

const MINUTES = [15, 30, 45, 60, 90];

export function ShareMenu({ api, open, onOpenChange }: { api: () => BtdClient; open: boolean; onOpenChange: (open: boolean) => void }) {
  const [links, setLinks] = useState<BookingLink[] | null>(null);
  const [source, setSource] = useState('');
  const [minutes, setMinutes] = useState(30);
  const [state, setState] = useState<{ text: string; note: string | null } | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  useEffect(() => { if (open) void api().bookingLinks().then((r) => setLinks(r.links.filter((l) => l.enabled)), () => setLinks([])); }, [open, api]);
  const link = links?.find((l) => l.id === source) ?? null;
  // The open times, again whenever the rules or the length change.
  useEffect(() => {
    if (!open) return;
    let live = true;
    setState(null);
    const length = link ? (link.durations.includes(minutes) ? minutes : link.durations[0]!) : minutes;
    api().openings({ ...(link ? { link: link.id } : { timeZone: LOCAL_ZONE }), minutes: length }).then((r) => {
      if (!live) return;
      const text = openingsText(r.slots, r.minutes, LOCAL_ZONE);
      setState({ text, note: text ? null : 'No open times in the next two weeks.' });
    }, (e) => { if (live) setState({ text: '', note: e instanceof Error ? e.message : String(e) }); });
    return () => { live = false; };
  }, [open, source, minutes, links, api]);
  const copy = async (value: string, what: string) => {
    try { await navigator.clipboard.writeText(value); setCopied(what); setTimeout(() => setCopied(null), 2000); } catch { setCopied('failed'); }
  };
  const lengths = link ? link.durations : MINUTES;
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger render={<Button title="Share availability (S)"><LinkOutline className="size-3.5" />Share</Button>} />
      <PopoverContent align="end">
        <div className="btd-share-menu">
          <p className="text-caption-sm-medium text-tertiary">Booking links</p>
          {links === null ? <p className="text-caption-sm-regular text-tertiary">Loading…</p>
            : links.length ? <ul>{links.map((l) => (
              <li key={l.id}><span className="min-w-0 flex-1 truncate">{l.title}</span>
                <Button tone="quiet" onClick={() => void copy(bookingUrl(l.slug), l.id)}>{copied === l.id ? 'Copied' : 'Copy link'}</Button></li>))}</ul>
            : <p className="text-caption-sm-regular text-secondary">People pick a time themselves, from your open times only.</p>}
          <a className="btd-aside-link text-caption-sm-regular" href="?settings=calendar&section=booking#settings" onClick={() => onOpenChange(false)}>{links?.length ? 'Manage booking links' : 'Make a booking link'}</a>
          <hr />
          <p className="text-caption-sm-medium text-tertiary">Open times to paste</p>
          <div className="flex gap-2">
            <Select aria-label="Hours from" value={source} onChange={(e) => setSource(e.target.value)} className="min-w-0 flex-1">
              <option value="">Weekdays, 9 to 5</option>
              {links?.map((l) => <option key={l.id} value={l.id}>{l.title}</option>)}
            </Select>
            <Select aria-label="Length" value={lengths.includes(minutes) ? minutes : lengths[0]} onChange={(e) => setMinutes(Number(e.target.value))}>
              {lengths.map((m) => <option key={m} value={m}>{m} min</option>)}
            </Select>
          </div>
          <pre className="btd-share-preview" aria-live="polite">{state === null ? 'Finding open times…' : state.text || state.note}</pre>
          <Button tone="primary" disabled={!state?.text} onClick={() => void copy(state!.text, 'times')}>{copied === 'times' ? 'Copied' : copied === 'failed' ? 'Copy failed' : 'Copy open times'}</Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
