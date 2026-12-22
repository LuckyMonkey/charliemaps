/** Are you on the train? One small, pure state machine for Go (no React, no browser APIs, no network).
 *
 *  walking -> waiting (at the boarding stop) -> aboard -> changing / arrived, with "missed" when the train leaves you
 *  behind. Boarding is decided from facts, never from the clock alone:
 *    1. "you said": the I'm on button;
 *    2. "moving along the line": two good GPS fixes on this line, past the boarding stop, faster than walking;
 *    3. "the train left with you": you were seen at the boarding stop before it left, the train's own report says it
 *       has left that stop, and your phone is not still standing there (if it is: missed);
 *    4. "signal lost after departure": you were at the stop, the train has left, and the phone lost its fix (a tunnel).
 *       This one is a guess, so it is shown as "probably aboard" with the buttons up front.
 *  Once aboard, nothing about waiting is shown again for that ride. Position while aboard comes from, best first:
 *  GPS on the line, the train's own report (works underground), the timetable shifted by the live delay. It never
 *  moves backwards. Times are seconds (fix.at is converted from ms by the caller). */

export type Place = { id: string; name: string; lat: number; lon: number };
export type RideLegLike = { kind: 'ride'; trip: string; from: Place; to: Place; dep: number; arr: number; stops: Place[] };
export type WalkLegLike = { kind: 'walk'; from: Place; to: Place; dep: number; arr: number };
export type TripLike = { legs: (RideLegLike | WalkLegLike)[] };

export type RideStateName = 'walking' | 'waiting' | 'aboard' | 'changing' | 'missed' | 'arrived';
export type Evidence = 'you-said' | 'moving-on-line' | 'train-left-with-you' | 'signal-lost';
export type Source = 'gps' | 'train' | 'timetable';
export type RideState = {
  version: 2; state: RideStateName; leg: number; stopIndex: number; updatedAt: number; trip: TripLike;
  evidence?: Evidence; sure?: boolean; source?: Source;
  seenAtStop?: number;                       // last time a good fix put you at this ride's boarding stop
  onLine?: { along: number; at: number };     // last good fix projected onto this ride's line (metres from boarding)
  holdUntil?: number;                         // after "Not on this train", no automatic boarding until then
  boardedAt?: number;
};
export type Fix = { lat: number; lon: number; acc: number; at: number };          // at: seconds
export type TrainReport = { station: string | null; status: string } | null;     // GTFS current_status
export type Tick = { now: number; fix?: Fix | null; train?: TrainReport; delay?: number | null; signalUsuallyLost?: boolean };
export type Action = 'on' | 'off' | 'not-this-train';

const M = 111_320;
export const AT_STOP_M = 200;      // "at the stop": within this of the boarding stop
const GOOD_ACC = 100, FRESH_S = 45, WALK_MS = 4;

export function distance(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const c = Math.cos(((a.lat + b.lat) / 2) * Math.PI / 180);
  return Math.hypot((a.lon - b.lon) * M * c, (a.lat - b.lat) * M);
}

/** A fix projected onto the line through the ride's stops: metres along from the boarding stop, metres off the line,
 *  and the index of the last stop passed (or the stop you are at, within 120 m). */
export function alongLine(stops: Place[], p: { lat: number; lon: number }): { along: number; off: number; index: number } {
  if (stops.length < 2) return { along: 0, off: stops[0] ? distance(stops[0], p) : Infinity, index: 0 };
  const c = Math.cos(p.lat * Math.PI / 180), xy = (q: { lat: number; lon: number }) => [q.lon * M * c, q.lat * M];
  const [px, py] = xy(p);
  let best = { along: 0, off: Infinity, index: 0 }, run = 0;
  for (let i = 0; i < stops.length - 1; i++) {
    const [ax, ay] = xy(stops[i]), [bx, by] = xy(stops[i + 1]);
    const dx = bx - ax, dy = by - ay, len = Math.hypot(dx, dy) || 1;
    const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (len * len)));
    const off = Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
    if (off < best.off) best = { along: run + t * len, off, index: t * len > len - 120 ? i + 1 : i };
    run += len;
  }
  return best;
}

const ride = (s: RideState): RideLegLike | null => { const l = s.trip.legs[s.leg]; return l?.kind === 'ride' ? l : null; };
const nextRide = (trip: TripLike, from: number) => { for (let i = from; i < trip.legs.length; i++) if (trip.legs[i].kind === 'ride') return i; return -1; };
const good = (f: Fix | null | undefined, now: number): f is Fix => !!f && f.acc <= GOOD_ACC && now - f.at <= FRESH_S;

/** Where the train is on this ride, from its own report: index of the last stop it is at or has passed, or null. */
export function trainIndex(leg: RideLegLike, train: TrainReport | undefined): number | null {
  if (!train?.station) return null;
  const i = leg.stops.findIndex(s => s.id === train.station);
  if (i < 0) return null;
  const passed = train.status === 'STOPPED_AT' ? i : i - 1;   // on its way to stop i: it has passed stop i-1
  return passed >= 0 ? passed : null;
}
/** Has the train left the boarding stop? True once it is moving towards (or at) the second stop or later. */
export function trainLeftBoarding(leg: RideLegLike, train: TrainReport | undefined): boolean | null {
  if (!train?.station) return null;
  const i = leg.stops.findIndex(s => s.id === train.station);
  if (i < 0) return null;                    // not on this ride's stops yet (still coming) or already past it
  return i >= 1;
}

export function createRideState(trip: TripLike, now: number): RideState {
  const first = nextRide(trip, 0);
  if (first < 0) return { version: 2, state: 'arrived', leg: 0, stopIndex: 0, updatedAt: now, trip };
  return { version: 2, state: first === 0 ? 'waiting' : 'walking', leg: first, stopIndex: 0, updatedAt: now, trip };
}

/** The next ride after this one: "changing", or "arrived" when there is none. */
function finishRide(s: RideState, now: number): RideState {
  const n = nextRide(s.trip, s.leg + 1), done = ride(s);
  if (n < 0) return { ...s, state: 'arrived', stopIndex: (done?.stops.length ?? 1) - 1, updatedAt: now };
  const next = s.trip.legs[n] as RideLegLike;
  // changing inside the same station (often underground, no fix): you are already at the next boarding stop
  const same = !!done && distance(done.to, next.from) <= 300;
  return { version: 2, state: same ? 'waiting' : 'changing', leg: n, stopIndex: 0, updatedAt: now, trip: s.trip, seenAtStop: same ? now : undefined };
}

export function act(prev: RideState, action: Action, now: number): RideState {
  const leg = ride(prev);
  if (!leg || prev.state === 'arrived') return prev;
  if (action === 'on') return { ...prev, state: 'aboard', evidence: 'you-said', sure: true, stopIndex: Math.max(prev.stopIndex, 0), boardedAt: now, holdUntil: undefined, updatedAt: now };
  if (action === 'off') return prev.state === 'aboard' ? finishRide(prev, now) : prev;
  // not on this train: back to waiting at the boarding stop; no automatic boarding for 3 minutes
  return { ...prev, state: 'waiting', evidence: undefined, sure: undefined, source: undefined, stopIndex: 0, boardedAt: undefined, holdUntil: now + 180, updatedAt: now };
}

export function advance(prev: RideState, t: Tick): RideState {
  const leg = ride(prev);
  if (prev.state === 'arrived') return prev;
  if (!leg) return { ...prev, state: 'arrived', updatedAt: t.now };
  const s: RideState = { ...prev, updatedAt: t.now };
  const now = t.now, dep = leg.dep + (t.delay ?? 0), arr = leg.arr + (t.delay ?? 0), last = leg.stops.length - 1;
  const fix = good(t.fix, now) ? t.fix : null;
  const pos = fix ? alongLine(leg.stops, fix) : null;
  const onLine = !!(fix && pos && pos.off <= Math.max(150, fix.acc * 1.5));
  const atStop = !!(fix && distance(fix, leg.stops[0]) <= AT_STOP_M + fix.acc / 2);
  const left = trainLeftBoarding(leg, t.train);

  if (s.state !== 'aboard') {
    if (atStop) { s.seenAtStop = now; if (s.state === 'walking' || s.state === 'changing') s.state = 'waiting'; }
    const held = s.holdUntil !== undefined && now < s.holdUntil;
    const wasThere = s.seenAtStop !== undefined && s.seenAtStop >= dep - 20 * 60;
    let board: Evidence | null = null;
    if (!held && onLine && pos && s.onLine && pos.along >= 250 && now >= dep - 120) {
      const dt = now - s.onLine.at;
      if (dt >= 8 && dt <= 240 && (pos.along - s.onLine.along) / dt >= WALK_MS) board = 'moving-on-line';
    }
    if (!board && !held && wasThere && left === true) {
      // still standing at the stop: missed - but only once the train is well away (at or past the next stop), since
      // right after it leaves a phone on board is still within a couple of hundred metres of the platform
      if (atStop) { if ((trainIndex(leg, t.train) ?? 0) >= 1) s.state = 'missed'; }
      else board = 'train-left-with-you';
    }
    if (!board && !held && wasThere && !fix && left !== false && now >= dep + 60 && now <= arr) board = 'signal-lost';
    if (!board && atStop && now > dep + 240 && left !== false) s.state = 'missed';
    if (onLine && pos) s.onLine = { along: pos.along, at: now };
    if (board) {
      const at = board === 'moving-on-line' && pos ? Math.min(pos.index, last) : Math.max(0, trainIndex(leg, t.train) ?? 0);
      return { ...s, state: 'aboard', evidence: board, sure: board !== 'signal-lost' || !!t.signalUsuallyLost, stopIndex: at, boardedAt: now, source: board === 'moving-on-line' ? 'gps' : board === 'train-left-with-you' ? 'train' : 'timetable' };
    }
    return s;
  }

  // aboard: where along the ride, best source first, never backwards
  const ti = trainIndex(leg, t.train);
  let idx: number, source: Source;
  if (onLine && pos) { idx = pos.index; source = 'gps'; s.onLine = { along: pos.along, at: now }; if (s.evidence === 'signal-lost' && pos.along > 250) s.sure = true; }
  else if (ti !== null) { idx = ti; source = 'train'; if (s.evidence === 'signal-lost') s.sure = true; }
  else {
    const span = Math.max(1, arr - dep);
    idx = Math.floor(Math.max(0, Math.min(1, (now - dep) / span)) * last); source = 'timetable';
  }
  s.stopIndex = Math.max(s.stopIndex, Math.min(idx, last));
  s.source = source;
  if (s.stopIndex >= last || now >= arr + 600) return finishRide(s, now);
  return s;
}

export function stateFromStorage(value: string | null): RideState | null {
  if (!value) return null;
  try { const p = JSON.parse(value) as RideState; return p?.version === 2 && p.trip && typeof p.leg === 'number' ? p : null; } catch { return null; }
}
export function saveRideState(key: string, state: RideState, storage: Pick<Storage, 'setItem'> = localStorage): void {
  try { storage.setItem(key, JSON.stringify(state)); } catch { /* private mode / storage full */ }
}
export function loadRideState(key: string, storage: Pick<Storage, 'getItem'> = localStorage): RideState | null {
  try { return stateFromStorage(storage.getItem(key)); } catch { return null; }
}
