// Timetable first (owner's rule, 2026-12-18): every train and bus on a line runs from the timetable the page
// already holds (one line's day from api/v1/lines/:id/day, cached by the browser and shared on the server).
// Realtime is only asked for while a line is focused, and only as the difference from that timetable
// (api/v1/lines/:id/live, one shared server cache for everyone). Nothing is invented: a trip with no live data
// is drawn as "scheduled", a cancelled one disappears, a trip MBTA added comes from its live vehicle only.
import { useEffect, useMemo, useRef, useState } from 'react';
import { BASE, project, type Network } from './data';
import { request } from './backend';

export type LineDay = {
  route: string; date: string; midnight: number; feed: string;
  stations: string[]; patterns: number[][]; profiles: number[][];
  /** [trip id, pattern, profile, start (s after midnight), headsign] */
  trips: [string, number, number, number, string][];
};
export type LiveTrip = { trip: string; cancelled: boolean; added: boolean; vehicle: string | null; to: string; next: { station: string; time: number; status: string }[] };
export type LiveVehicle = { id: string; label: string; route: string; dir: number | null; trip: string; lat: number; lon: number; bearing: number | null; status: string; station: string | null; ts: number };
export type LineLive = {
  route: string; asOf: number | null; live: boolean; ageS: number | null;
  vehicles: LiveVehicle[]; trips: LiveTrip[];
  alerts: { id: string; header: string; severity: number; effect: string }[];
};
/** One vehicle as the page draws it: between two stations, from the timetable shifted by its live delay. */
export type RunningVehicle = {
  trip: string; headsign: string; from: string; to: string; frac: number; x: number; y: number;
  /** seconds late (+) or early (-) by MBTA's prediction; null = no live data (scheduled position) */
  delay: number | null; source: 'scheduled' | 'predicted' | 'gps'; added: boolean; label: string | null;
};

const dayCache = new Map<string, Promise<LineDay | null>>();

/** One line's day (memory-cached per route and service day; the browser HTTP cache keeps it for an hour too). */
export function loadLineDay(route: string, nowS = Date.now() / 1000): Promise<LineDay | null> {
  const key = `${route}|${new Date((nowS - 3 * 3600) * 1000).toDateString()}`; // service days roll over ~3 am
  let p = dayCache.get(key);
  if (!p) {
    p = request(`${BASE}api/v1/lines/${encodeURIComponent(route)}/day`).then(r => (r.ok ? r.json() as Promise<LineDay> : null)).catch(() => null);
    p.then(d => { if (!d) dayCache.delete(key); });
    if (dayCache.size > 40) dayCache.delete(dayCache.keys().next().value as string);
    dayCache.set(key, p);
  }
  return p;
}

/** Scheduled time (epoch s) of a trip at a station, or null if it does not call there; of two calls (a loop) the one nearest `near`. */
function scheduledAt(day: LineDay, t: LineDay['trips'][number], station: string, near: number): number | null {
  let best: number | null = null;
  day.patterns[t[1]].forEach((si, k) => {
    const at = day.midnight + t[3] + day.profiles[t[2]][k];
    if (day.stations[si] === station && (best === null || Math.abs(at - near) < Math.abs(best - near))) best = at;
  });
  return best;
}

/** Where every trip of the day is at nowS: scheduled, shifted by its live delay, or (added trips) from GPS. */
export function runningVehicles(net: Network, day: LineDay, nowS: number, live: LineLive | null): RunningVehicle[] {
  const liveByTrip = new Map((live?.live ? live.trips : []).map(t => [t.trip, t]));
  const gpsByTrip = new Map((live?.live ? live.vehicles : []).map(v => [v.trip, v]));
  const out: RunningVehicle[] = [];
  const known = new Set<string>();
  for (const t of day.trips) {
    known.add(t[0]);
    const lt = liveByTrip.get(t[0]);
    if (lt?.cancelled) continue;
    let delay: number | null = null;
    if (lt && lt.next.length) {
      const s = scheduledAt(day, t, lt.next[0].station, lt.next[0].time);
      if (s !== null && Math.abs(lt.next[0].time - s) < 3 * 3600) delay = lt.next[0].time - s;
    }
    const start = day.midnight + t[3] + (delay ?? 0);
    const prof = day.profiles[t[2]];
    if (nowS < start || nowS > start + prof[prof.length - 1]) continue;
    const stops = day.patterns[t[1]];
    let k = 0;
    while (k + 2 < prof.length && start + prof[k + 1] <= nowS) k++;
    const span = prof[k + 1] - prof[k];
    const frac = span > 0 ? Math.min(1, Math.max(0, (nowS - start - prof[k]) / span)) : 0;
    const a = net.stationById.get(day.stations[stops[k]]);
    const b = net.stationById.get(day.stations[stops[k + 1]]);
    if (!a || !b) continue;
    const gps = gpsByTrip.get(t[0]);
    const [x, y] = gps ? project(net, gps.lat, gps.lon) : [a.x + (b.x - a.x) * frac, a.y + (b.y - a.y) * frac];
    out.push({
      trip: t[0], headsign: t[4], from: a.id, to: b.id, frac, x, y, delay,
      source: gps ? 'gps' : delay !== null ? 'predicted' : 'scheduled', added: false, label: gps?.label ?? lt?.vehicle ?? null,
    });
  }
  // Trips the timetable does not know (MBTA added them: extra trains, shuttle buses): only where a GPS fix says.
  for (const v of live?.live ? live.vehicles : []) {
    if (known.has(v.trip)) continue;
    const [x, y] = project(net, v.lat, v.lon);
    const lt = liveByTrip.get(v.trip);
    out.push({ trip: v.trip, headsign: lt?.to ?? '', from: v.station ?? '', to: lt?.next[0]?.station ?? '', frac: 0, x, y, delay: null, source: 'gps', added: true, label: v.label });
  }
  return out;
}

/**
 * The focused line's running vehicles, recomputed every second from the timetable; realtime polled every 15 s
 * only while `route` is set and the page is visible. Pass null when no line is focused: nothing is fetched.
 */
export function useFocusedLine(net: Network | null, route: string | null) {
  const [day, setDay] = useState<LineDay | null>(null);
  const [live, setLive] = useState<LineLive | null>(null);
  const [now, setNow] = useState(() => Date.now() / 1000);
  const routeRef = useRef(route);
  routeRef.current = route;

  useEffect(() => {
    setDay(null); setLive(null);
    if (!route) return;
    let alive = true;
    loadLineDay(route).then(d => { if (alive && routeRef.current === route) setDay(d); });
    const poll = () => {
      if (document.visibilityState !== 'visible') return;
      request(`${BASE}api/v1/lines/${encodeURIComponent(route)}/live`)
        .then(r => (r.ok ? r.json() as Promise<LineLive> : null))
        .then(l => { if (alive && l && routeRef.current === route) setLive(l); })
        .catch(() => undefined);
    };
    poll();
    const t = setInterval(poll, 15_000);
    const onVis = () => { if (document.visibilityState === 'visible') poll(); };
    document.addEventListener('visibilitychange', onVis);
    return () => { alive = false; clearInterval(t); document.removeEventListener('visibilitychange', onVis); };
  }, [route]);

  useEffect(() => {
    if (!route) return;
    const t = setInterval(() => setNow(Date.now() / 1000), 1000);
    return () => clearInterval(t);
  }, [route]);

  const vehicles = useMemo(() => (net && day ? runningVehicles(net, day, now, live) : []), [net, day, now, live]);
  return { day, live, vehicles };
}
