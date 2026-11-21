/**
 * The time zones the calendar shows beside the owner's own: up to three, kept in this browser.
 * Week, five days and Day show an hour column for each, the event panel says when an event
 * is in each, and Find a Time keeps to working hours in the owner's zone (docs/CALENDAR.md, Time zones).
 */
import { useSyncExternalStore } from 'react';

const KEY = 'btd.calendar.zones.v1';
export const LOCAL_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;
export const MAX_ZONES = 3;
const read = (): string[] => {
  try {
    const value = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(value) ? value.filter((z): z is string => typeof z === 'string').slice(0, MAX_ZONES) : [];
  } catch { return []; }
};
let zones: string[] = typeof localStorage === 'undefined' ? [] : read();
const listeners = new Set<() => void>();
function save(next: string[]) {
  zones = next;
  try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* Kept for this tab. */ }
  for (const l of listeners) l();
}
export const extraZones = () => zones;
export function addZone(zone: string) { if (!zones.includes(zone) && zone !== LOCAL_ZONE && zones.length < MAX_ZONES) save([...zones, zone]); }
export function removeZone(zone: string) { save(zones.filter((z) => z !== zone)); }
export function useExtraZones(): string[] {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => zones, () => zones);
}
