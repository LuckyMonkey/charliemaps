// One shared collector for the MBTA GTFS-realtime (enhanced JSON) feeds. Browsers never call
// MBTA: they read the compact projections below through /api/*.
// Timetable first: the page runs every train and bus from the cached timetable. Realtime is only the
// difference from it, and is fetched only while someone asks: a feed polls while it was wanted in the last
// MBTA_IDLE_MS (a focused line, a trip check, a followed vehicle) and goes quiet otherwise.
// Rules (docs/ARCHITECTURE.md): source timestamps are kept, stale data is never "live",
// predictions never overwrite the schedule, nothing is guessed.
import { EventEmitter } from 'node:events';
import { serverIndex } from './schedule.js';
import { SAME_TRIP_S, type LiveCall, type Overlay } from './overlay.js';

type FeedKey = 'vehicles' | 'trip-updates' | 'alerts';
type FeedState = {
  key: FeedKey; url: string; status: 'idle' | 'starting' | 'fresh' | 'unchanged' | 'error';
  fetchedAt: string | null; feedTime: string | null; etag?: string; error?: string; everyMs: number;
};

const FEEDS: Record<FeedKey, { url: string; everyMs: number }> = {
  vehicles: { url: process.env.MBTA_VEHICLES_URL || 'https://cdn.mbta.com/realtime/VehiclePositions_enhanced.json', everyMs: 15_000 },
  'trip-updates': { url: process.env.MBTA_TRIP_UPDATES_URL || 'https://cdn.mbta.com/realtime/TripUpdates_enhanced.json', everyMs: 30_000 },
  alerts: { url: process.env.MBTA_ALERTS_URL || 'https://cdn.mbta.com/realtime/Alerts_enhanced.json', everyMs: 60_000 },
};
/** A feed older than this (by its own header timestamp) is not live. */
export const STALE_AFTER_S = 180;

export type Vehicle = {
  id: string; label: string; route: string; dir: number | null; trip: string; lat: number; lon: number;
  bearing: number | null; status: string; stop: string | null; station: string | null; ts: number;
  occupancy: string | null;
};
export type Arrival = {
  route: string; dir: number | null; to: string; time: number; kind: 'arrival' | 'departure';
  stop: string; platform: string; vehicle: string | null; trip: string; uncertainty: number | null;
  status: 'predicted' | 'cancelled' | 'skipped';
};
export type Alert = {
  id: string; effect: string; severity: number; lifecycle: string; header: string; description: string;
  timeframe: string; url: string; routes: string[]; stations: string[]; facilities: string[]; updated: number;
};

const states = new Map<FeedKey, FeedState>();
const timers = new Map<FeedKey, NodeJS.Timeout>();
const failures = new Map<FeedKey, number>();
let vehicles: Vehicle[] = [];
let vehiclesTime = 0;
let arrivalsByStation = new Map<string, Arrival[]>();
type Predicted = { cancelled: boolean; vehicle: string | null; route: string; dir: number | null; to: string; calls: LiveCall[]; order: { station: string; time: number; status: string }[] };
/** trip id -> its predicted calls in order; for checking a planned trip later and for planning with live times. */
let tripPredictions = new Map<string, Predicted>();
let tripTime = 0;
let alerts: Alert[] = [];
let alertsTime = 0;
let stopped = false;
let enabled = false;
const IDLE_MS = Number(process.env.MBTA_IDLE_MS) || 120_000;
const lastWanted = new Map<FeedKey, number>();
const inflight = new Map<FeedKey, Promise<void>>();
export const bus = new EventEmitter();
bus.setMaxListeners(200);

const nowS = () => Math.floor(Date.now() / 1000);
const text = (t: any): string => (t?.translation?.find((x: any) => x.language === 'en') ?? t?.translation?.[0])?.text ?? '';
const stationOf = (stop: string | undefined | null): string | null => {
  if (!stop) return null;
  const idx = serverIndex();
  return idx?.stopParent[stop] ?? stop;
};

function parseVehicles(body: any) {
  vehiclesTime = Number(body?.header?.timestamp) || 0;
  const out: Vehicle[] = [];
  for (const e of body?.entity ?? []) {
    const v = e.vehicle;
    const p = v?.position;
    if (!v || !p || typeof p.latitude !== 'number' || typeof p.longitude !== 'number') continue;
    const trip = v.trip ?? {};
    if (trip.revenue === false) continue; // deadheads and yard moves are not service
    out.push({
      id: String(v.vehicle?.id ?? e.id), label: String(v.vehicle?.label ?? ''),
      route: String(trip.route_id ?? ''), dir: typeof trip.direction_id === 'number' ? trip.direction_id : null,
      trip: String(trip.trip_id ?? ''), lat: p.latitude, lon: p.longitude,
      bearing: typeof p.bearing === 'number' ? p.bearing : null,
      status: String(v.current_status ?? ''), stop: v.stop_id ?? null, station: stationOf(v.stop_id),
      ts: Number(v.timestamp) || vehiclesTime, occupancy: v.occupancy_status ?? null,
    });
  }
  vehicles = out;
}

function parseTripUpdates(body: any) {
  tripTime = Number(body?.header?.timestamp) || 0;
  const idx = serverIndex();
  const by = new Map<string, Arrival[]>();
  const trips: typeof tripPredictions = new Map();
  const floor = nowS() - 30;
  for (const e of body?.entity ?? []) {
    const tu = e.trip_update;
    if (!tu) continue;
    const trip = tu.trip ?? {};
    if (trip.revenue === false) continue;
    const route = String(trip.route_id ?? '');
    const dir = typeof trip.direction_id === 'number' ? trip.direction_id : null;
    const to = (trip.route_pattern_id && idx?.patternHeadsign[trip.route_pattern_id])
      || idx?.directionDestination[`${route}|${dir}`] || '';
    const cancelled = trip.schedule_relationship === 'CANCELED';
    const updates: any[] = tu.stop_time_update ?? [];
    const calls: LiveCall[] = [];
    const order: { station: string; time: number; status: string }[] = [];
    trips.set(String(trip.trip_id ?? ''), { cancelled, vehicle: tu.vehicle?.label ?? null, route, dir, to, calls, order });
    for (const u of updates) {
      const st = stationOf(u.stop_id);
      const t = Number((u.departure ?? u.arrival)?.time);
      const ta = Number((u.arrival ?? u.departure)?.time);
      if (st && (ta || t)) order.push({ station: st, time: ta || t, status: u.schedule_relationship === 'SKIPPED' ? 'skipped' : 'predicted' });
      const skipped = u.schedule_relationship === 'SKIPPED' || u.schedule_relationship === 'CANCELLED';
      if (st && (t || ta || skipped)) calls.push({ station: st, arr: ta || t || null, dep: t || ta || null, ...(skipped ? { skipped } : {}) });
    }
    updates.forEach((u, i) => {
      const last = i === updates.length - 1;
      // At the last stop a train arrives; elsewhere people care when it leaves.
      const ev = last ? (u.arrival ?? u.departure) : (u.departure ?? u.arrival);
      const time = Number(ev?.time);
      if (!time || time < floor || last) return; // terminating calls are not boardable
      const station = stationOf(u.stop_id);
      if (!station) return;
      const list = by.get(station) ?? [];
      list.push({
        route, dir, to, time, kind: u.departure ? 'departure' : 'arrival', stop: String(u.stop_id),
        platform: idx?.platform[u.stop_id] ?? '', vehicle: tu.vehicle?.label ?? null, trip: String(trip.trip_id ?? ''),
        uncertainty: typeof ev?.uncertainty === 'number' ? ev.uncertainty : null,
        status: cancelled ? 'cancelled' : u.schedule_relationship === 'SKIPPED' ? 'skipped' : 'predicted',
      });
      by.set(station, list);
    });
  }
  for (const list of by.values()) list.sort((a, b) => a.time - b.time);
  arrivalsByStation = by;
  tripPredictions = trips;
}

function parseAlerts(body: any) {
  alertsTime = Number(body?.header?.timestamp) || 0;
  const now = nowS();
  const out: Alert[] = [];
  for (const e of body?.entity ?? []) {
    const a = e.alert;
    if (!a) continue;
    const periods: any[] = a.active_period ?? [];
    const active = !periods.length || periods.some(p => (!p.start || p.start <= now) && (!p.end || p.end >= now));
    if (!active) continue;
    const routes = new Set<string>();
    const stations = new Set<string>();
    const facilities = new Set<string>();           // the elevators and escalators it is about, by the MBTA's number
    for (const ie of a.informed_entity ?? []) {
      if (ie.facility_id) facilities.add(String(ie.facility_id));
      if (ie.route_id) routes.add(String(ie.route_id));
      const st = stationOf(ie.stop_id);
      if (st) stations.add(st);
    }
    out.push({
      id: String(e.id), effect: String(a.effect_detail ?? a.effect ?? ''), severity: Number(a.severity) || 0,
      lifecycle: String(a.alert_lifecycle ?? ''), header: text(a.header_text), description: text(a.description_text),
      timeframe: text(a.timeframe_text), url: text(a.url), routes: [...routes], stations: [...stations], facilities: [...facilities],
      updated: Number(a.last_modified_timestamp) || 0,
    });
  }
  out.sort((x, y) => y.severity - x.severity || y.updated - x.updated);
  alerts = out;
}

const PARSE: Record<FeedKey, (body: any) => void> = { vehicles: parseVehicles, 'trip-updates': parseTripUpdates, alerts: parseAlerts };

/** Read a feed body that was fetched elsewhere (the static build's browser worker, web/static/live.ts). */
export function ingest(key: FeedKey, body: unknown) { PARSE[key](body); }

async function poll(key: FeedKey): Promise<void> {
  const { url, everyMs } = FEEDS[key];
  const prior = states.get(key);
  const headers: Record<string, string> = { accept: 'application/json', 'user-agent': 'charlie-maps (fridge.run)' };
  if (prior?.etag) headers['if-none-match'] = prior.etag;
  try {
    const response = await fetch(url, { headers, signal: AbortSignal.timeout(15_000) });
    const fetchedAt = new Date().toISOString();
    if (response.status === 304) {
      states.set(key, { ...(prior as FeedState), status: 'unchanged', fetchedAt, error: undefined });
    } else {
      if (!response.ok) throw new Error(`MBTA returned ${response.status}`);
      const body: any = await response.json();
      PARSE[key](body);
      const ts = Number(body?.header?.timestamp);
      states.set(key, {
        key, url, everyMs, status: 'fresh', fetchedAt, feedTime: ts ? new Date(ts * 1000).toISOString() : null,
        etag: response.headers.get('etag') ?? undefined,
      });
      bus.emit('update', key);
    }
    failures.set(key, 0);
  } catch (error) {
    failures.set(key, (failures.get(key) ?? 0) + 1);
    states.set(key, {
      key, url, everyMs, status: 'error', fetchedAt: prior?.fetchedAt ?? null, feedTime: prior?.feedTime ?? null,
      etag: prior?.etag, error: error instanceof Error ? error.message : String(error),
    });
  }
}

function run(key: FeedKey) {
  const p = poll(key).finally(() => { inflight.delete(key); schedule(key); });
  inflight.set(key, p);
}

/** Mark feeds as wanted now; an idle feed starts polling at once. */
function touch(...keys: FeedKey[]) {
  if (!enabled || stopped) return;
  const now = Date.now();
  for (const k of keys) {
    lastWanted.set(k, now);
    if (!timers.has(k) && !inflight.has(k)) run(k);
  }
}

/**
 * Want feeds. The cache is shared by everyone: whatever we already hold (up to maxAgeMs old) is answered at once,
 * with its as-of time, while a refresh runs in the background for the next ask. Only an older or empty cache waits
 * (up to waitMs) for MBTA. Anything that tells a rider when to leave asks for DEPARTURES_MS: an hour-old answer once
 * left the first look at a trip without live times.
 */
const WARM_MS = Number(process.env.MBTA_WARM_MS) || 3_600_000;
export const DEPARTURES_MS = 60_000;
export async function want(keys: FeedKey[], waitMs = 6000, maxAgeMs = WARM_MS) {
  touch(...keys);
  const pending = keys.filter(k => {
    const at = states.get(k)?.fetchedAt;
    return !at || Date.now() - Date.parse(at) > maxAgeMs;
  }).map(k => inflight.get(k)).filter((p): p is Promise<void> => !!p);
  if (pending.length) await Promise.race([Promise.all(pending), new Promise(r => setTimeout(r, waitMs))]);
}

function schedule(key: FeedKey) {
  timers.delete(key);
  if (stopped) return;
  if (Date.now() - (lastWanted.get(key) ?? 0) > IDLE_MS) {
    const st = states.get(key);
    if (st) states.set(key, { ...st, status: 'idle' });
    return; // nobody is looking: no more calls until someone asks
  }
  const base = FEEDS[key].everyMs;
  const fails = failures.get(key) ?? 0;
  // Exponential backoff with jitter on errors, capped at 5 minutes.
  const wait = fails ? Math.min(300_000, base * 2 ** fails) * (0.75 + Math.random() * 0.5) : base;
  timers.set(key, setTimeout(() => { timers.delete(key); run(key); }, wait));
}

export function startRealtimeCollector(): void {
  if (process.env.MBTA_REALTIME_ENABLED === '0') return;
  enabled = true;
  for (const key of Object.keys(FEEDS) as FeedKey[]) {
    states.set(key, { key, url: FEEDS[key].url, everyMs: FEEDS[key].everyMs, status: 'idle', fetchedAt: null, feedTime: null });
  }
}

export function stopRealtimeCollector(): void {
  stopped = true;
  for (const t of timers.values()) clearTimeout(t);
}

const fresh = (t: number) => t > 0 && nowS() - t <= STALE_AFTER_S;

export function realtimeState() {
  return { mode: 'on-demand', idleAfterSeconds: IDLE_MS / 1000, staleAfterSeconds: STALE_AFTER_S, feeds: Array.from(states.values()) };
}

export function vehicleSnapshot(route?: string) {
  touch('vehicles');
  const list = route ? vehicles.filter(v => v.route === route) : vehicles;
  return { asOf: vehiclesTime || null, live: fresh(vehiclesTime), count: list.length, vehicles: list };
}

export function arrivalsAt(station: string, limit = 24) {
  touch('trip-updates');
  const now = nowS() - 30;
  const list = (arrivalsByStation.get(station) ?? []).filter(a => a.time >= now).slice(0, limit);
  return { asOf: tripTime || null, live: fresh(tripTime), station, arrivals: list };
}

export function alertsFor(opts: { route?: string; station?: string }) {
  touch('alerts');
  let list = alerts;
  if (opts.route) list = list.filter(a => a.routes.includes(opts.route as string));
  if (opts.station) list = list.filter(a => a.stations.includes(opts.station as string));
  return { asOf: alertsTime || null, live: fresh(alertsTime), alerts: list };
}

/** Routes with at least one active alert that disrupts service (for the line list badges). */
export function alertedRoutes() {
  touch('alerts');
  const quiet = new Set(['STATION_ISSUE', 'ACCESS_ISSUE', 'FACILITY_ISSUE', 'ELEVATOR_CLOSURE', 'ESCALATOR_CLOSURE', 'PARKING_ISSUE', 'POLICY_CHANGE', 'SUMMARY', 'STOP_MOVE', 'STOP_MOVED']);
  const out: Record<string, number> = {};
  for (const a of alerts) {
    if (quiet.has(a.effect) || a.lifecycle === 'UPCOMING') continue;
    for (const r of a.routes) out[r] = Math.max(out[r] ?? 0, a.severity);
  }
  return out;
}

/** The prediction for a trip at a station; of two calls there (a loop), the one nearest the time we expect. */
function callAt(p: Predicted | undefined, station: string, near: number, which: 'arr' | 'dep'): LiveCall | undefined {
  let best: LiveCall | undefined, gap = Infinity;
  for (const c of p?.calls ?? []) {
    if (c.station !== station) continue;
    const t = c[which] ?? c.dep ?? c.arr, d = t === null || !near ? 0 : Math.abs(t - near);
    if (d < gap) { gap = d; best = c; }
  }
  return gap > SAME_TRIP_S ? undefined : best; // the same trip on another day
}

/** Everything the MBTA predicts now, for a plan with live times (planner.ts lays it over the timetable). */
let overlayMemo: { stamp: string; value: Overlay } | null = null;
export function overlay(routes?: string[], stations?: string[]): Overlay {
  touch('trip-updates');
  const stamp = `${tripTime}|${routes?.join() ?? '*'}|${stations?.join() ?? '*'}`, live = fresh(tripTime);
  if (overlayMemo && overlayMemo.stamp === stamp && overlayMemo.value.live === live) return overlayMemo.value;
  const only = routes && new Set(routes);
  const value: Overlay = {
    asOf: tripTime || null, live, ...(routes ? { routes } : {}), ...(stations ? { stations } : {}),
    trips: !live ? [] : [...tripPredictions].filter(([, p]) => !only || only.has(p.route))
      .map(([trip, p]) => ({ trip, route: p.route, dir: p.dir, to: p.to, cancelled: p.cancelled, vehicle: p.vehicle, calls: p.calls })),
  };
  overlayMemo = { stamp, value };
  return value;
}

/**
 * Realtime check of a planned journey: for each ride leg (trip, board station, alight station, scheduled times)
 * the MBTA prediction, if any. delta = predicted - scheduled (s). No prediction is "no data", never "on time".
 */
export function legDeltas(legs: { trip: string; from: string; to: string; dep: number; arr: number; route: string }[]) {
  touch('trip-updates', 'vehicles', 'alerts');
  const live = fresh(tripTime);
  return {
    asOf: tripTime || null, live, ageS: tripTime ? nowS() - tripTime : null,
    legs: legs.map(l => {
      const p = live ? tripPredictions.get(l.trip) : undefined; // old predictions are not shown as live ones
      const v = vehicles.find(x => x.trip === l.trip) ?? null;
      const depCall = callAt(p, l.from, l.dep, 'dep'), arrCall = callAt(p, l.to, l.arr, 'arr');
      const dep = depCall && !depCall.skipped ? depCall.dep : null, arr = arrCall && !arrCall.skipped ? arrCall.arr : null;
      // The MBTA drops a stop from its predictions once the vehicle has passed it.
      const passed = !!p && !depCall && !!arrCall;
      const status = !live ? 'unavailable' : p?.cancelled ? 'cancelled' : depCall?.skipped || arrCall?.skipped ? 'skipped'
        : dep !== null ? 'predicted' : passed ? 'passed' : 'no_prediction';
      // The planned trip has no live data or is cancelled (MBTA often swaps scheduled subway trips for
      // ADDED ones): offer the next predicted vehicle of the same route from the same stop that also
      // calls at the leg's destination.
      let instead: { trip: string; dep: number; arr: number | null; vehicle: string | null } | null = null;
      if (live && (status !== 'predicted' || dep! < nowS() - 60)) {
        const now = nowS();
        for (const a of arrivalsByStation.get(l.from) ?? []) {
          if (a.route !== l.route || a.time < now || a.status !== 'predicted' || a.trip === l.trip) continue;
          const end = tripPredictions.get(a.trip)?.calls.find(c => c.station === l.to && !c.skipped && (c.arr ?? 0) > a.time);
          if (!end) continue;
          instead = { trip: a.trip, dep: a.time, arr: end.arr, vehicle: a.vehicle };
          break;
        }
      }
      return {
        instead,
        trip: l.trip, status,
        depPredicted: dep, arrPredicted: arr,
        depDelta: dep !== null ? dep - l.dep : null, arrDelta: arr !== null ? arr - l.arr : null,
        vehicle: v ? { label: v.label, lat: v.lat, lon: v.lon, status: v.status, station: v.station, ts: v.ts } : null,
        alerts: alerts.filter(a => a.routes.includes(l.route) && (a.stations.length === 0 || a.stations.includes(l.from) || a.stations.includes(l.to)))
          .slice(0, 3).map(a => ({ id: a.id, header: a.header, severity: a.severity, effect: a.effect })),
      };
    }),
  };
}

/** One vehicle: where it is and its next stops (MBTA predictions for its trip), for "follow this train". */
export function vehicleDetail(id: string) {
  touch('vehicles', 'trip-updates');
  const v = vehicles.find(x => x.id === id || x.label === id);
  if (!v) return null;
  const p = tripPredictions.get(v.trip);
  const now = nowS() - 30;
  return {
    asOf: vehiclesTime || null, live: fresh(vehiclesTime), vehicle: v,
    to: p?.to || serverIndex()?.directionDestination[`${v.route}|${v.dir}`] || '',
    next: (p?.order ?? []).filter(s => s.time >= now).slice(0, 12),
  };
}

/** Next departures at a station, one per route + destination (for search results). */
export function nextByRoute(station: string, groups = 4) {
  if (!fresh(tripTime)) return [];
  const out: { route: string; to: string; time: number }[] = [];
  const seen = new Set<string>();
  for (const a of arrivalsByStation.get(station) ?? []) {
    if (a.time < nowS() - 30 || a.status !== 'predicted') continue;
    const k = `${a.route}|${a.to}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({ route: a.route, to: a.to, time: a.time });
    if (out.length >= groups) break;
  }
  return out;
}

/**
 * The realtime difference for one focused line: where its vehicles are and the predicted calls of its trips.
 * The page compares these with the timetable it already holds (scheduled time vs predicted time = delay);
 * trips MBTA added (shuttles, extra trains) come with added: true because the timetable does not know them.
 */
const lineMemo = new Map<string, { stamp: string; value: unknown }>();
export async function lineLive(route: string, known?: (trip: string) => boolean) {
  await want(['vehicles', 'trip-updates', 'alerts']);
  // Computed once per feed update and shared by everyone focusing the same line.
  const stamp = `${vehiclesTime}|${tripTime}|${alertsTime}`;
  const memo = lineMemo.get(route);
  if (memo && memo.stamp === stamp) return memo.value;
  const value = lineLiveBuild(route, known);
  if (lineMemo.size > 200) lineMemo.clear();
  lineMemo.set(route, { stamp, value });
  return value;
}

function lineLiveBuild(route: string, known?: (trip: string) => boolean) {
  const now = nowS() - 30;
  const trips: { trip: string; cancelled: boolean; added: boolean; vehicle: string | null; to: string; next: { station: string; time: number; status: string }[] }[] = [];
  for (const [trip, p] of tripPredictions) {
    if (p.route !== route) continue;
    const next = p.order.filter(s => s.time >= now).slice(0, 10);
    if (!next.length && !p.cancelled) continue;
    trips.push({ trip, cancelled: p.cancelled, added: known ? !known(trip) : false, vehicle: p.vehicle, to: p.to, next });
  }
  return {
    route, asOf: tripTime || null, live: fresh(tripTime) && fresh(vehiclesTime), ageS: tripTime ? nowS() - tripTime : null,
    vehicles: vehicles.filter(v => v.route === route), trips,
    alerts: alerts.filter(a => a.routes.includes(route)).slice(0, 6),
  };
}
