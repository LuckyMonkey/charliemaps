import { ACTIVE_TRIP_KEY, parseActiveTrip, rideKey, type ActiveTrip } from './activetrip.ts';
import type { Itinerary, When } from './planner';
import type { PlaceRef } from './registry';
import { stateFromStorage } from './ridestate.ts';

export type TripSession = { version: 2; updatedAt: number; from: PlaceRef | null; to: PlaceRef | null; when: When; itinerary: Itinerary | null; active: ActiveTrip | null; screen: 'map' | 'steps' | 'go' };
const place = (p: any) => p === null || (p && typeof p.id === 'string' && !!p.id && typeof p.name === 'string' && !!p.name && ['point', 'station', 'stop'].includes(p.kind));
export function parseSession(value: string | null, now: number): TripSession | null {
  try {
    const s = JSON.parse(value || 'null');
    if (s?.version !== 2 || !Number.isFinite(s.updatedAt) || s.updatedAt > now + 60 || now - s.updatedAt >= 10800 || !place(s.from) || !place(s.to) || !['now', 'depart', 'arrive'].includes(s.when?.mode) || typeof s.when.time !== 'string' || !['map', 'steps', 'go'].includes(s.screen)) return null;
    const validIt = (it: any) => Array.isArray(it?.legs) && it.legs.every((l: any) => l && (l.kind === 'walk' ? Number.isFinite(l.seconds) : ['routeName', 'short', 'mode', 'color', 'text'].every(k => typeof l[k] === 'string'))) && !!parseActiveTrip(JSON.stringify({ version: 1, startedAt: s.updatedAt, itinerary: it, from: { id: 'a', name: 'a' }, to: { id: 'b', name: 'b' } }), now);
    if (s.itinerary !== null && !validIt(s.itinerary)) return null;
    if (s.active !== null && (!parseActiveTrip(JSON.stringify(s.active), now) || !validIt(s.active.itinerary))) return null;
    if (s.screen === 'go' && !s.active || s.screen === 'steps' && !s.itinerary && !s.active) return null;
    return s;
  } catch { return null; }
}
export const explicitTripLink = (search: string) => { const q = new URLSearchParams(search); return q.has('a') || q.has('b'); };
export const SESSION_KEY = 'cm-trip-session';
export function loadSession(now: number): TripSession | null {
  try {
    const current = localStorage.getItem(SESSION_KEY);
    const legacy = current ? null : parseSession(localStorage.getItem(ACTIVE_TRIP_KEY), now);
    const s = current ? parseSession(current, now) : legacy;
    if (!s) return null;
    // Older versions stored the session and the active trip in the same slot.
    if (legacy) {
      localStorage.setItem(SESSION_KEY, JSON.stringify(legacy));
      if (legacy.active) localStorage.setItem(ACTIVE_TRIP_KEY, JSON.stringify(legacy.active));
      else localStorage.removeItem(ACTIVE_TRIP_KEY);
    }
    if (s.active && (!parseActiveTrip(localStorage.getItem(ACTIVE_TRIP_KEY), now) || stateFromStorage(localStorage.getItem(rideKey(s.active.itinerary)))?.state === 'arrived')) return { ...s, active: null, screen: s.itinerary ? 'steps' : 'map' };
    return s;
  } catch { return null; }
}
export function saveSession(s: TripSession): void {
  try { localStorage.setItem(SESSION_KEY, JSON.stringify({ ...s, when: { ...s.when, date: s.when.date ?? '' } })); } catch { /* unavailable */ }
}
export const initialSession = typeof location !== 'undefined' && !explicitTripLink(location.search) ? loadSession(Math.floor(Date.now() / 1000)) : null;
