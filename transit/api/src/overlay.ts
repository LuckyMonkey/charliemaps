// What the MBTA says now, laid over the timetable. Pure functions: one trip's timetable times in, the best known times out.
// planner.ts builds its connections from the result, so a late bus can still be caught, an early one is not missed, a
// cancelled trip is never offered and an added one is. Nothing here invents a time: a stop without a prediction takes the
// delay of the nearest stop that has one, and is marked as such.

/** One call as predicted. Times are epoch seconds. */
export type LiveCall = { station: string; arr: number | null; dep: number | null; skipped?: boolean };
export type LiveTrip = {
  trip: string; route: string; dir: number | null; to: string; cancelled: boolean; added?: boolean; vehicle: string | null; calls: LiveCall[];
};
export type Overlay = {
  /** The MBTA's own time stamp of the data, and whether it is young enough to be used at all. */
  asOf: number | null; live: boolean;
  /** Routes the data covers; absent = every route. */
  routes?: string[];
  /** Stations the data was asked about; absent = every station. */
  stations?: string[];
  trips: LiveTrip[];
};

/** One call of a trip after the overlay. `sched` = the timetable's time (null: a trip that is not in the timetable), `known` = the
 * MBTA predicts this very stop. */
export type Call = { at: number; arr: number; dep: number; sched: number | null; known: boolean };

/** A prediction this far from the timetable belongs to the same trip on another day. */
export const SAME_TRIP_S = 3 * 3600;

/**
 * A timetable trip with its predictions. `stations` and `times` are the whole trip in order; `calls` the predictions in
 * order, perhaps only for some stations. Returns the calls still to come, or null when the predictions are not about
 * this run of the trip.
 */
export function shiftTrip(stations: string[], times: number[], calls: LiveCall[], asked?: Set<string>): Call[] | null {
  const at: (LiveCall | undefined)[] = stations.map(() => undefined);
  let from = 0, first = -1;
  for (const c of calls) {
    const t = c.dep ?? c.arr;
    // A loop calls at a station twice: take the visit whose time fits the prediction best, never one before the last match.
    let best = -1, gap = Infinity;
    for (let k = from; k < stations.length; k++) {
      if (stations[k] !== c.station) continue;
      const d = t === null ? 0 : Math.abs(times[k] - t);
      if (d < gap) { gap = d; best = k; }
    }
    if (best < 0 || (t !== null && gap > SAME_TRIP_S)) continue;
    at[best] = c; from = best + 1;
    if (first < 0) first = best;
  }
  const timed = at.map((c, k) => (c && !c.skipped && (c.dep ?? c.arr) !== null ? k : -1)).filter(k => k >= 0);
  if (!timed.length) {
    if (!at.some(c => c?.skipped)) return null;
    return stations.map((_s, k) => ({ at: k, arr: times[k], dep: times[k], sched: times[k], known: false })).filter(c => !at[c.at]?.skipped);
  }
  const delay = (k: number) => (at[k]!.dep ?? at[k]!.arr)! - times[k];
  // Everything before the first prediction: with the whole feed those stops are behind the vehicle. With a partial answer
  // they are behind it if we asked about one of them and got nothing; otherwise they were simply not asked about.
  let start = first;
  if (asked) { start = 0; for (let k = 0; k < first; k++) if (asked.has(stations[k])) start = k + 1; }
  const out: Call[] = [];
  let next = 0, floor = -Infinity;
  for (let k = start; k < stations.length; k++) {
    while (next < timed.length && timed[next] < k) next++;
    const c = at[k];
    if (c?.skipped) continue;
    let arr: number, dep: number;
    if (c && (c.dep ?? c.arr) !== null) { dep = (c.dep ?? c.arr)!; arr = Math.min(c.arr ?? dep, dep); }
    else {
      // Between two predictions take the smaller delay: too early costs a short wait, too late costs the bus.
      const before = next > 0 ? delay(timed[next - 1]) : null, after = next < timed.length ? delay(timed[next]) : null;
      arr = dep = times[k] + (before === null ? after! : after === null ? before : Math.min(before, after));
    }
    arr = Math.max(arr, floor); dep = Math.max(dep, arr); floor = dep;
    out.push({ at: k, arr, dep, sched: times[k], known: !!c });
  }
  return out;
}

/** Whether two trips of one route go the same way: some two stations they share come in the same order. */
export function sameWay(a: string[], b: string[]): boolean {
  let last = -1, seen = 0;
  for (const s of a) {
    const k = b.indexOf(s);
    if (k < 0) continue;
    if (++seen > 1) return k > last;
    last = k;
  }
  return false;
}
