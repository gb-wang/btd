/**
 * Booking requests waiting for the owner's approval (server/src/booking.ts): the calendar shows
 * how many, and each new one is a notification once, from the main window.
 */
import { useEffect, useState } from 'react';
import type { BookingRecord, BtdClient } from '../../api';
import { showNotification } from '../../notifications';

const SEEN = 'btd.bookings.seen';
const seen = (): string[] => { try { return JSON.parse(localStorage.getItem(SEEN) ?? '[]') as string[]; } catch { return []; } };

export function useBookingRequests(api: () => BtdClient, enabled: boolean, notify = false) {
  const [pending, setPending] = useState<BookingRecord[]>([]);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    const run = () => api().bookingLinks().then(({ bookings }) => {
      if (!live) return;
      const waiting = bookings.filter((b) => b.status === 'pending');
      setPending(waiting);
      if (!notify) return;
      const known = seen();
      for (const b of waiting.filter((w) => !known.includes(w.id))) {
        showNotification({ id: `booking:${b.id}`, title: `Booking request: ${b.name}`, hash: '#settings/calendar/booking',
          body: `${new Date(b.start).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })} · ${b.linkTitle}` });
      }
      try { localStorage.setItem(SEEN, JSON.stringify([...new Set([...known, ...waiting.map((w) => w.id)])].slice(-200))); } catch { /* Shown again next time. */ }
    }, () => {});
    void run();
    const every = setInterval(() => { if (document.visibilityState !== 'hidden' || notify) void run(); }, 5 * 60_000);
    addEventListener('btd:bookings-changed', run);
    return () => { live = false; clearInterval(every); removeEventListener('btd:bookings-changed', run); };
  }, [api, enabled, notify]);
  return pending;
}
