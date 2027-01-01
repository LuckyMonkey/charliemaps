// Live data without a server: this browser asks the MBTA V3 API itself, with no key.
// The MBTA allows 20 requests a minute per internet address without a key (mbta.com/developers/v3-api/best-practices,
// "Rate Limiting"), shared by everyone behind that address. So: one filtered request per thing on screen, a short
// memory for each answer, at most MAX_PER_MINUTE from this page, and a full stop for a minute after a "too many".
// Answers are turned into the shape of the MBTA's bulk feed and read by the server's own code (api/src/realtime.ts),
// so delays, cancellations and replacements are worked out exactly as they were.
import { ingest } from '../../api/src/realtime';
import { search } from '../../api/src/search';

export const API = 'https://api-v3.mbta.com';
export const MAX_PER_MINUTE = 14;
const KEEP_MS = 3 * 60_000;       // older than this is never shown as live (realtime.ts STALE_AFTER_S)

type Resource = { id: string; type: string; attributes: Record<string, any>; relationships?: Record<string, { data?: { id: string } | null }> };
type Answer = { data: Resource[]; included: Resource[]; stamp: number; at: number };
type Want = { key: string; url: string; ttl: number };

const kept = new Map<string, Answer>();
const running = new Map<string, Promise<void>>();
const failedAt = new Map<string, number>();
const sent: number[] = [];
let quietUntil = 0;

/** Whether one more request fits. The last few of each minute are kept for the trip in hand. */
export function mayAsk(now: number, urgent = false): boolean {
  while (sent.length && now - sent[0] >= 60_000) sent.shift();
  return now >= quietUntil && sent.length < (urgent ? MAX_PER_MINUTE : MAX_PER_MINUTE - 4);
}

async function get(want: Want, urgent = false): Promise<Answer | null> {
  const now = Date.now();
  const old = kept.get(want.key);
  const usable = old && now - old.at < KEEP_MS ? old : null;
  if (usable && now - usable.at < want.ttl) return usable;
  let run = running.get(want.key);
  if (!run) {
    if (!mayAsk(now, urgent) || now - (failedAt.get(want.key) ?? 0) < 15_000) return usable;
    sent.push(now);
    run = ask(want).finally(() => running.delete(want.key));
    running.set(want.key, run);
  }
  await run;
  const fresh = kept.get(want.key);
  return fresh && Date.now() - fresh.at < KEEP_MS ? fresh : null;
}

async function ask(want: Want): Promise<void> {
  try {
    const r = await fetch(`${API}/${want.url}`, { signal: AbortSignal.timeout(15_000), credentials: 'omit', referrerPolicy: 'no-referrer' });
    if (r.status === 429) { quietUntil = Date.now() + 60_000 + Math.random() * 10_000; return; }
    if (!r.ok) throw new Error(String(r.status));
    const body = await r.json();
    const modified = Date.parse(r.headers.get('last-modified') ?? '');
    if (kept.size > 60) kept.delete(kept.keys().next().value as string);
    kept.set(want.key, { data: body.data ?? [], included: body.included ?? [], at: Date.now(), stamp: Math.floor((Number.isFinite(modified) ? modified : Date.now()) / 1000) });
    failedAt.delete(want.key);
  } catch {
    failedAt.set(want.key, Date.now());
  }
}

// ---- what to ask for ----------------------------------------------------------------------------------------
const list = (ids: string[]) => [...new Set(ids)].map(encodeURIComponent).join(',');
const PREDICTION = 'fields[prediction]=arrival_time,departure_time,arrival_uncertainty,departure_uncertainty,direction_id,schedule_relationship,stop_sequence';
const VEHICLE = 'fields[vehicle]=label,latitude,longitude,bearing,current_status,direction_id,updated_at,occupancy_status';
const TRIP = 'fields[trip]=headsign';

const ALERTS: Want = {
  key: 'alerts', ttl: 120_000,
  url: 'alerts?filter[activity]=ALL&filter[datetime]=NOW&fields[alert]=header,description,severity,effect,lifecycle,timeframe,url,updated_at,active_period,informed_entity',
};
const lineWant = (route: string): Want => ({
  key: `line:${route}`, ttl: 14_000, url: `predictions?filter[route]=${list([route])}&include=trip,vehicle&${PREDICTION}&${VEHICLE}&${TRIP}`,
});
const vehiclesWant = (route: string): Want => ({ key: `vehicles:${route}`, ttl: 14_000, url: `vehicles?filter[route]=${list([route])}&${VEHICLE}` });
/** Predictions for some routes at some stops: what a plan's choices need, in one request. */
const ridesWant = (routes: string[], stops: string[]): Want => ({
  key: `rides:${routes.join()}:${stops.join()}`, ttl: 25_000, url: `predictions?filter[route]=${list(routes)}&filter[stop]=${list(stops)}&include=trip&${PREDICTION}&${TRIP}`,
});
const stopsWant = (stops: string[]): Want => ({
  key: `stops:${[...new Set(stops)].sort().join()}`, ttl: 25_000, url: `predictions?filter[stop]=${list(stops)}&include=trip&${PREDICTION}&${TRIP}`,
});
const legsWant = (legs: { route: string; from: string; to: string }[]): Want => {
  const routes = legs.map(l => l.route).filter(Boolean), stops = legs.flatMap(l => [l.from, l.to]);
  return { key: `legs:${routes.join()}:${stops.join()}`, ttl: 25_000,
    url: `predictions?filter[route]=${list(routes)}&filter[stop]=${list(stops)}&include=trip,vehicle&${PREDICTION}&${VEHICLE}&${TRIP}` };
};
const vehicleWant = (id: string): Want => ({ key: `vehicle:${id}`, ttl: 14_000, url: `vehicles?filter[id]=${list([id])}&${VEHICLE}` });
const tripWant = (trip: string): Want => ({ key: `trip:${trip}`, ttl: 14_000, url: `predictions?filter[trip]=${list([trip])}&include=trip,vehicle&${PREDICTION}&${VEHICLE}&${TRIP}` });

// ---- V3 answers in the shape of the bulk feed -------------------------------------------------------------------
const rel = (r: Resource, name: string) => r.relationships?.[name]?.data?.id;
const epoch = (t: string | null | undefined) => (t ? Math.floor(Date.parse(t) / 1000) : undefined);

export function vehicleFeed(a: Answer | null) {
  const all = a ? [...a.data, ...a.included].filter(r => r.type === 'vehicle') : [];
  return { header: { timestamp: a?.stamp ?? 0 }, entity: all.map(v => ({ id: v.id, vehicle: {
    vehicle: { id: v.id, label: v.attributes.label }, current_status: v.attributes.current_status, stop_id: rel(v, 'stop'),
    timestamp: epoch(v.attributes.updated_at), occupancy_status: v.attributes.occupancy_status ?? undefined,
    position: { latitude: v.attributes.latitude, longitude: v.attributes.longitude, bearing: v.attributes.bearing },
    trip: { trip_id: rel(v, 'trip'), route_id: rel(v, 'route'), direction_id: v.attributes.direction_id },
  } })) };
}

/** `whole`: the answer has every call of each trip; otherwise only the calls at the stops asked for. */
export function tripFeed(a: Answer | null, whole: boolean) {
  const included = new Map((a?.included ?? []).map(r => [`${r.type}:${r.id}`, r]));
  const trips = new Map<string, Resource[]>();
  for (const p of a?.data ?? []) {
    if (p.type !== 'prediction') continue;
    const trip = rel(p, 'trip') ?? '';
    (trips.get(trip) ?? trips.set(trip, []).get(trip)!).push(p);
  }
  return { header: { timestamp: a?.stamp ?? 0 }, entity: [...trips].map(([trip, ps]) => {
    ps.sort((x, y) => x.attributes.stop_sequence - y.attributes.stop_sequence);
    const first = ps[0], vehicle = included.get(`vehicle:${rel(first, 'vehicle')}`), t = included.get(`trip:${trip}`);
    const stop_time_update: Record<string, unknown>[] = ps.map(p => {
      const x = p.attributes, arr = epoch(x.arrival_time), dep = epoch(x.departure_time);
      return { stop_id: rel(p, 'stop'), schedule_relationship: x.schedule_relationship,
        ...(arr ? { arrival: { time: arr, uncertainty: x.arrival_uncertainty } } : {}), ...(dep ? { departure: { time: dep, uncertainty: x.departure_uncertainty } } : {}) };
    });
    // The reader treats the last call as the end of the trip, where nobody boards. In a partial answer a call with a
    // departure is not the end: an empty call after it says so.
    if (!whole && stop_time_update[stop_time_update.length - 1].departure) stop_time_update.push({});
    return { trip_update: {
      trip: { trip_id: trip, route_id: rel(first, 'route'), direction_id: first.attributes.direction_id, route_pattern_id: t && rel(t, 'route_pattern'),
        schedule_relationship: ps.every(p => p.attributes.schedule_relationship === 'CANCELLED') ? 'CANCELED' : undefined },
      vehicle: vehicle ? { label: vehicle.attributes.label } : undefined, stop_time_update,
    } };
  }) };
}

export function alertFeed(a: Answer | null) {
  const text = (t: string | null) => ({ translation: t ? [{ language: 'en', text: t }] : [] });
  return { header: { timestamp: a?.stamp ?? 0 }, entity: (a?.data ?? []).map(({ id, attributes: x }) => ({ id, alert: {
    effect_detail: x.effect, severity: x.severity, alert_lifecycle: x.lifecycle, last_modified_timestamp: epoch(x.updated_at),
    header_text: text(x.header), description_text: text(x.description), timeframe_text: text(x.timeframe), url: text(x.url),
    active_period: (x.active_period ?? []).map((p: { start: string | null; end: string | null }) => ({ start: epoch(p.start), end: epoch(p.end) })),
    informed_entity: (x.informed_entity ?? []).map((e: { route?: string; stop?: string; facility?: string }) => ({ route_id: e.route, stop_id: e.stop, facility_id: e.facility })),
  } })) };
}

type State = { trips?: Answer | null; whole?: boolean; vehicles?: Answer | null; alerts?: Answer | null };
/** Fetch what one request needs. The function returned hands it to the server's code, just before that code answers. */
export async function prepare(path: string, query: URLSearchParams): Promise<() => void> {
  const s: State = {};
  const [head, id, tail] = path.slice(1).split('/').map(decodeURIComponent);
  if (head === 'lines' && tail === 'live') {
    [s.trips, s.alerts] = await Promise.all([get(lineWant(id)), get(ALERTS)]);
    s.vehicles = s.trips; s.whole = true;
  } else if (head === 'alerts' || (head === 'lines' && !tail)) {
    s.alerts = await get(ALERTS);
  } else if (head === 'stations') {
    [s.trips, s.alerts] = await Promise.all([get(stopsWant([id])), get(ALERTS)]);
  } else if (head === 'overlay') {
    const stations = (query.get('stations') ?? '').split(',').filter(Boolean), routes = (query.get('routes') ?? '').split(',').filter(Boolean);
    if (stations.length) s.trips = await get(routes.length ? ridesWant(routes, stations) : stopsWant(stations), routes.length > 0);
  } else if (head === 'vehicles' && !id) {
    const route = query.get('route');
    if (route) {
      const line = kept.get(`line:${route}`);
      s.vehicles = line && Date.now() - line.at < 14_000 ? line : await get(vehiclesWant(route), true);
    }
  } else if (head === 'vehicles') {
    s.vehicles = await get(vehicleWant(id));
    const trip = s.vehicles?.data[0] && rel(s.vehicles.data[0], 'trip');
    if (trip) { s.trips = await get(tripWant(trip)); s.whole = true; }
  } else if (head === 'plan' && id === 'live') {
    const legs = (query.get('legs') ?? '').split(',').filter(Boolean).slice(0, 12).map(x => x.split('|')).map(([, from, to, , , route]) => ({ from, to, route }));
    if (legs.length) [s.trips, s.alerts] = await Promise.all([get(legsWant(legs), true), get(ALERTS)]);
    s.vehicles = s.trips;
  } else if (head === 'search' && query.get('next') === 'live') {
    const stops = search(query.get('q') ?? '', Number(query.get('limit')) || 12).filter(h => h.type !== 'route').slice(0, 6).map(h => h.id);
    if (stops.length) s.trips = await get(stopsWant(stops));
  } else return () => {};
  return () => {
    ingest('vehicles', vehicleFeed(s.vehicles ?? null));
    ingest('trip-updates', tripFeed(s.trips ?? null, !!s.whole));
    ingest('alerts', alertFeed(s.alerts ?? null));
  };
}
