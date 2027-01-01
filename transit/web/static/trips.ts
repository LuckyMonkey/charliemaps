// Saved trips without an account: the same answers as api/src/plugins/trips.ts, kept in this browser only.
import type { Reply } from './router';
import type { SavedTrip } from '../src/plugins/trips';

const KEY = 'charliemaps.saved-trips';
type Store = Pick<Storage, 'getItem' | 'setItem'>;
const reply = (status: number, value?: unknown): Reply => ({ status, body: value === undefined ? '' : JSON.stringify(value) });

function load(store: Store): SavedTrip[] {
  try { const v = JSON.parse(store.getItem(KEY) ?? '[]'); return Array.isArray(v) ? v : []; } catch { return []; }
}
const place = (p: any) => p && typeof p.label === 'string' && p.label.length <= 60 && (typeof p.id === 'string' || (Number.isFinite(p.lat) && Number.isFinite(p.lon)));
const valid = (t: any) => typeof t.name === 'string' && t.name.length <= 60 && place(t.from) && place(t.to)
  && (t.arriveBy === undefined || /^([01]\d|2[0-3]):[0-5]\d$/.test(t.arriveBy))
  && (t.days === undefined || (Array.isArray(t.days) && t.days.every((d: unknown) => Number.isInteger(d) && Number(d) >= 0 && Number(d) <= 6)));

export function savedTrips(method: string, id: string | undefined, body: Partial<SavedTrip> | undefined, store: Store): Reply {
  const trips = load(store);
  const save = (next: SavedTrip[]) => store.setItem(KEY, JSON.stringify(next));
  if (method === 'GET') return reply(200, { trips });
  if (method === 'POST') {
    if (!body || !valid(body)) return reply(400, { error: 'invalid_trip' });
    if (trips.length >= 50) return reply(400, { error: 'trip_limit' });
    const trip = { ...body, id: Math.random().toString(16).slice(2, 14), createdAt: new Date().toISOString() } as SavedTrip;
    save([...trips, trip]);
    return reply(201, { trip });
  }
  const old = trips.find(t => t.id === id);
  if (!old) return reply(404, { error: 'not_found' });
  if (method === 'DELETE') { save(trips.filter(t => t !== old)); return reply(204); }
  const trip = { ...old, ...body };
  if (!valid(trip)) return reply(400, { error: 'invalid_trip' });
  save(trips.map(t => (t === old ? trip : t)));
  return reply(200, { trip });
}
