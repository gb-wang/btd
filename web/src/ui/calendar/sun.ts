/**
 * Sunrise and sunset for a day at a place, worked out in the browser (the NOAA approximation, as
 * SunCalc has it; within a minute or two away from the poles). The place is the device's, kept in
 * the browser once the owner allows it (Settings › Calendar › Sunrise and sunset); btd's server
 * never learns it.
 */
import { useSyncExternalStore } from 'react';

const rad = Math.PI / 180, DAY_MS = 86_400_000, J1970 = 2440588, J2000 = 2451545, J0 = 0.0009;
const toJulian = (ms: number) => ms / DAY_MS - 0.5 + J1970;
const fromJulian = (j: number) => new Date((j + 0.5 - J1970) * DAY_MS);

/** When the sun rises and sets on `day` (local YYYY-MM-DD) at `lat`, `lon`; null for each on a day it does not. */
export function sunTimes(day: string, lat: number, lon: number): { rise: Date | null; set: Date | null } {
  const d = toJulian(new Date(`${day}T12:00:00`).getTime()) - J2000;
  const lw = -lon * rad, phi = lat * rad;
  const n = Math.round(d - J0 - lw / (2 * Math.PI));
  const ds = J0 + lw / (2 * Math.PI) + n;
  const M = rad * (357.5291 + 0.98560028 * ds);
  const C = rad * (1.9148 * Math.sin(M) + 0.02 * Math.sin(2 * M) + 0.0003 * Math.sin(3 * M));
  const L = M + C + rad * 102.9372 + Math.PI;
  const dec = Math.asin(Math.sin(L) * Math.sin(rad * 23.4397));
  const noon = J2000 + ds + 0.0053 * Math.sin(M) - 0.0069 * Math.sin(2 * L);
  const cosW = (Math.sin(-0.833 * rad) - Math.sin(phi) * Math.sin(dec)) / (Math.cos(phi) * Math.cos(dec));
  if (cosW < -1 || cosW > 1) return { rise: null, set: null };
  const w = Math.acos(cosW);
  const a = J0 + (w + lw) / (2 * Math.PI) + n;
  const set = J2000 + a + 0.0053 * Math.sin(M) - 0.0069 * Math.sin(2 * L);
  return { rise: fromJulian(noon - (set - noon)), set: fromJulian(set) };
}

export type Place = { lat: number; lon: number };
const KEY = 'btd.calendar.place';
let place: Place | null = read();
const listeners = new Set<() => void>();
function read(): Place | null {
  try { const v = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Place | null; if (v && Number.isFinite(v.lat) && Number.isFinite(v.lon)) return v; } catch { /* None. */ }
  return null;
}
export function setPlace(next: Place | null) {
  // Two decimals, about a kilometre: enough for the sun, and no more than needed.
  place = next && { lat: Math.round(next.lat * 100) / 100, lon: Math.round(next.lon * 100) / 100 };
  try { if (place) localStorage.setItem(KEY, JSON.stringify(place)); else localStorage.removeItem(KEY); } catch { /* For this visit. */ }
  for (const l of listeners) l();
}
export const usePlace = () => useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l); }; }, () => place);
