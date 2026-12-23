import type { Itinerary } from './planner';
import type { PlaceRef } from './registry';
import { stateFromStorage } from './ridestate.ts';

export const ACTIVE_TRIP_KEY = 'cm-active-trip';
export type ActiveTrip = { version: 1; itinerary: Itinerary; from: PlaceRef; to: PlaceRef; startedAt: number };
export const rideKey = (it: Itinerary) => `charliemaps.open-trip.${it.legs.map(l => l.kind === 'ride' ? l.trip : `${l.from.id}-${l.to.id}`).join('|')}`;
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
export function parseActiveTrip(value: string | null, now: number): ActiveTrip | null {
  try {
    const p = JSON.parse(value || 'null');
    if (p?.version !== 1 || !Number.isFinite(p.startedAt) || !Number.isFinite(p.itinerary?.arr) || now >= p.itinerary.arr + 10800 || !Array.isArray(p.itinerary.legs) || !p.itinerary.legs.length || !p.from?.id || !p.to?.id || !p.from?.name || !p.to?.name) return null;
    const place = (x: any) => typeof x?.id === 'string' && typeof x.name === 'string' && Number.isFinite(x.lat) && Number.isFinite(x.lon);
    if (!Number.isFinite(p.itinerary.dep) || !Number.isFinite(p.itinerary.duration) || !p.itinerary.legs.every((l: any) => (l?.kind === 'walk' || l?.kind === 'ride') && place(l.from) && place(l.to) && Number.isFinite(l.dep) && Number.isFinite(l.arr) && (l.kind !== 'ride' || (typeof l.trip === 'string' && typeof l.route === 'string' && typeof l.headsign === 'string' && Array.isArray(l.stops) && l.stops.length > 0 && l.stops.every(place))))) return null;
    return p as ActiveTrip;
  } catch { return null; }
}
export function saveActiveTrip(trip: ActiveTrip, storage: Store = localStorage): void { try { storage.setItem(ACTIVE_TRIP_KEY, JSON.stringify(trip)); if (typeof window !== 'undefined') window.dispatchEvent(new Event('cm-active-trip'));  } catch { /* unavailable */ } }
export function clearActiveTrip(storage: Store = localStorage): void { try { storage.removeItem(ACTIVE_TRIP_KEY); if (typeof window !== 'undefined') window.dispatchEvent(new Event('cm-active-trip'));  } catch { /* unavailable */ } }
export function loadActiveTrip(now: number, storage: Store = localStorage): ActiveTrip | null {
  try {
    let value = storage.getItem(ACTIVE_TRIP_KEY);
    // The previous planner stored its whole session under the active-trip key.
    // Recover the embedded trip even when an explicit deep link skips session restore.
    if (value) {
      try {
        const old = JSON.parse(value);
        const embedded = old?.version === 2 ? parseActiveTrip(JSON.stringify(old.active), now) : null;
        if (embedded) { if (!storage.getItem('cm-trip-session')) storage.setItem('cm-trip-session', value); value = JSON.stringify(embedded); storage.setItem(ACTIVE_TRIP_KEY, value); }
      } catch { /* normal validation below */ }
    }
    const trip = parseActiveTrip(value, now);
    if (!trip) { if (value) clearActiveTrip(storage); return null; }
    const ride = stateFromStorage(storage.getItem(rideKey(trip.itinerary)));
    if (ride?.state === 'arrived') { if (now >= ride.updatedAt + 600) clearActiveTrip(storage); return null; }
    return trip;
  } catch { return null; }
}

/** Ask the app to lower its sheet so the map can be browsed (the trip stays on; the pill brings it back). */
export function showMap(): void { window.dispatchEvent(new CustomEvent('cm-show-map')); }
