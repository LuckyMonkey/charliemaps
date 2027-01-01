import { vehicleWord } from './ridehelpers.ts';
import { rideEnd } from './stay.ts';
/** Ride progress is local to the phone. Times are seconds; stopTimes are offsets from boarding. */
export type Place = { id: string; name: string; lat: number; lon: number };
export type RideLegLike = { mode?: string; shuttle?: boolean; stay?: boolean; kind: 'ride'; trip: string; from: Place; to: Place; dep: number; arr: number; stops: Place[]; stopTimes?: number[] };
export type WalkLegLike = { kind: 'walk'; from: Place; to: Place; dep: number; arr: number };
export type TripLike = { legs: (RideLegLike | WalkLegLike)[] };
export type RideStateName = 'walking' | 'waiting' | 'aboard' | 'changing' | 'missed' | 'arrived';
export type Evidence = 'you-said' | 'moving-on-line' | 'train-left-with-you' | 'signal-lost';
export type Source = 'gps' | 'train' | 'schedule';
export type Position = { index: number; fraction: number; at: number; dwelling: boolean; source: Source };
export type RideState = {
  version: 2; state: RideStateName; leg: number; stopIndex: number; updatedAt: number; trip: TripLike;
  evidence?: Evidence; sure?: boolean; source?: Source; seenAtStop?: number;
  onLine?: { along: number; at: number }; holdUntil?: number; boardedAt?: number;
  anchor?: Position; position?: Position; confirmedPast?: number; vehicleId?: string;
  seenVehicle?: string; seenVehicleAt?: number; lastFix?: Fix; lastEvidenceAt?: number; graceAsked?: boolean;
};
export type Fix = { lat: number; lon: number; acc: number; at: number };
export type TrainReport = { id?: string; label?: string; station: string | null; status: string; lat?: number; lon?: number; ts?: number } | null;
export type Tick = { now: number; fix?: Fix | null; train?: TrainReport; trains?: NonNullable<TrainReport>[]; delay?: number | null; signalUsuallyLost?: boolean };
export type Action = 'on' | 'off' | 'not-this-train' | 'dismiss-grace';
const M = 111_320, GOOD_ACC = 100, FRESH_S = 45, WALK_MS = 4, DWELL = 25;
export const AT_STOP_M = 200;
export function distance(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const c = Math.cos(((a.lat + b.lat) / 2) * Math.PI / 180);
  return Math.hypot((a.lon - b.lon) * M * c, (a.lat - b.lat) * M);
}
export function alongLine(stops: Place[], p: { lat: number; lon: number }): { along: number; off: number; index: number; fraction: number } {
  if (stops.length < 2) return { along: 0, off: stops[0] ? distance(stops[0], p) : Infinity, index: 0, fraction: 0 };
  const c = Math.cos(p.lat * Math.PI / 180), xy = (q: { lat: number; lon: number }) => [q.lon * M * c, q.lat * M];
  const [px, py] = xy(p); let best = { along: 0, off: Infinity, index: 0, fraction: 0 }, run = 0;
  for (let i = 0; i < stops.length - 1; i++) {
    const [ax, ay] = xy(stops[i]), [bx, by] = xy(stops[i + 1]);
    const dx = bx - ax, dy = by - ay, len = Math.hypot(dx, dy) || 1;
    const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (len * len)));
    const off = Math.hypot(px - ax - t * dx, py - ay - t * dy);
    if (off < best.off) best = { along: run + t * len, off, index: t >= 1 ? i + 1 : i, fraction: t >= 1 ? 0 : t };
    run += len;
  }
  return best;
}
const ride = (s: RideState): RideLegLike | null => { const l = s.trip.legs[s.leg]; return l?.kind === 'ride' ? l : null; };
const nextRide = (trip: TripLike, from: number) => { for (let i = from; i < trip.legs.length; i++) if (trip.legs[i].kind === 'ride') return i; return -1; };
const good = (f: Fix | null | undefined, now: number): f is Fix => !!f && f.acc <= GOOD_ACC && f.at <= now + 5 && now - f.at <= FRESH_S;
const idOf = (t: TrainReport | undefined) => t?.id || t?.label || undefined;
export function trainIndex(leg: RideLegLike, train: TrainReport | undefined): number | null {
  const i = leg.stops.findIndex(s => s.id === train?.station);
  if (i < 0) return null;
  return train?.status === 'STOPPED_AT' ? i : Math.max(0, i - 1);
}
export function trainLeftBoarding(leg: RideLegLike, train: TrainReport | undefined): boolean | null {
  const i = leg.stops.findIndex(s => s.id === train?.station); return i < 0 ? null : i >= 1;
}
function durations(leg: RideLegLike): number[] {
  const n = leg.stops.length, t = leg.stopTimes;
  if (t && t.length === n && t.every((v, i) => Number.isFinite(v) && (i === 0 || v > t[i - 1]))) return t.slice(1).map((v, i) => Math.max(1, v - t[i]));
  return Array(Math.max(0, n - 1)).fill(Math.max(1, (leg.arr - leg.dep) / Math.max(1, n - 1)));
}
/** Project the last trusted anchor forward without ever using planned wall-clock departure. */
export function estimatePosition(leg: RideLegLike, anchor: Position, now: number): Position {
  const last = leg.stops.length - 1, runs = durations(leg);
  let i = Math.min(anchor.index, last), f = anchor.fraction, left = Math.max(0, now - anchor.at), dwell = anchor.dwelling;
  while (i < last) {
    if (dwell) { if (left < DWELL) return { index: i, fraction: 0, at: now, dwelling: true, source: 'schedule' }; left -= DWELL; dwell = false; }
    const remain = runs[i] * (1 - f);
    if (left < remain) return { index: i, fraction: f + left / runs[i], at: now, dwelling: false, source: 'schedule' };
    left -= remain; i++; f = 0; dwell = true;
  }
  return { index: last, fraction: 0, at: now, dwelling: true, source: 'schedule' };
}
export type RidePhase = { phase: 'this-is' | 'next-stop' | 'approaching'; stopIndex: number; source: Source; sure: boolean };
export function estimatedDestinationAt(leg: RideLegLike, anchor: Position): number {
  const runs = durations(leg), last = leg.stops.length - 1;
  let seconds = anchor.dwelling && anchor.index < last ? DWELL : 0;
  for (let i = anchor.index; i < last; i++) seconds += runs[i] * (i === anchor.index ? 1 - anchor.fraction : 1) + (i + 1 < last ? DWELL : 0);
  return anchor.at + seconds;
}
/** The one screen decision, shared by every vehicle type. */
export function positionPhase(leg: RideLegLike, p: Position, sure = true): RidePhase {
  const last = leg.stops.length - 1, i = Math.min(p.index, last);
  if (p.dwelling || i >= last) return { phase: 'this-is', stopIndex: i, source: p.source, sure };
  const metres = distance(leg.stops[i], leg.stops[i + 1]) * (1 - p.fraction);
  const seconds = durations(leg)[i] * (1 - p.fraction);
  const bus = vehicleWord(leg) === 'bus';
  return { phase: p.fraction >= 0.5 && (metres <= (bus ? 100 : 150) || seconds <= (bus ? 15 : 20)) ? 'approaching' : 'next-stop', stopIndex: i + 1, source: p.source, sure };
}
export function createRideState(trip: TripLike, now: number): RideState {
  const first = nextRide(trip, 0);
  return { version: 2, state: first < 0 ? (trip.legs[0]?.kind === 'walk' ? 'walking' : 'arrived') : first === 0 ? 'waiting' : 'walking', leg: first > 0 && trip.legs[0]?.kind === 'walk' ? 0 : Math.max(first, 0), stopIndex: 0, updatedAt: now, trip };
}
/** You are off the vehicle. Parts of the ride you would have stayed on for are over too. */
function finishRide(from: RideState, now: number): RideState {
  const s = { ...from, leg: rideEnd(from.trip.legs, from.leg) };
  const n = nextRide(s.trip, s.leg + 1), done = ride(s);
  if (n < 0) { const walkIndex = s.trip.legs.findIndex((l, i) => i > s.leg && l.kind === 'walk'); return walkIndex < 0 ? { ...s, state: 'arrived', stopIndex: (done?.stops.length ?? 1) - 1, updatedAt: now } : { ...s, state: 'walking', leg: walkIndex, updatedAt: now }; }
  const walkIndex = s.trip.legs.findIndex((l, i) => i > s.leg && i < n && l.kind === 'walk');
  if (walkIndex >= 0) return { ...s, state: 'walking', leg: walkIndex, seenAtStop: undefined, updatedAt: now };
  const next = s.trip.legs[n] as RideLegLike, same = !!done && distance(done.to, next.from) <= 300;
  return { version: 2, state: same ? 'waiting' : 'changing', leg: n, stopIndex: 0, updatedAt: now, trip: s.trip, seenAtStop: same ? now : undefined };
}
function board(s: RideState, now: number, evidence: Evidence, anchor: Position, vehicleId?: string): RideState {
  return { ...s, state: 'aboard', evidence, sure: evidence !== 'signal-lost', boardedAt: now, anchor, position: anchor, source: anchor.source, stopIndex: anchor.index, confirmedPast: anchor.index, vehicleId, lastEvidenceAt: now, graceAsked: false, holdUntil: undefined, updatedAt: now };
}
/** The end of this leg. When the vehicle goes on as the next one you are still aboard: no getting off, no walk, no change. */
function endLeg(s: RideState, now: number): RideState {
  const next = s.trip.legs[s.leg + 1];
  return next?.kind === 'ride' && next.stay ? rideOn(s, now) : finishRide(s, now);
}
function rideOn(s: RideState, now: number): RideState {
  const next = s.trip.legs[s.leg + 1] as RideLegLike;
  // it stands at the stop until it is due to leave, or leaves at once when it is late
  const anchor: Position = { index: 0, fraction: 0, at: Math.max(now, next.dep - DWELL), dwelling: true, source: 'schedule' };
  return { version: 2, state: 'aboard', trip: s.trip, leg: s.leg + 1, stopIndex: 0, updatedAt: now, evidence: s.evidence, sure: s.sure, source: 'schedule', boardedAt: now,
    anchor, position: anchor, confirmedPast: 0, vehicleId: s.vehicleId, lastFix: s.lastFix, lastEvidenceAt: s.lastEvidenceAt, graceAsked: false };
}
/** Start the trip from step `index` (owner 2026-12-24: "we need a way to skip to a step in a route ... then start from
 * there"). A walk starts walking; a ride starts waiting at its boarding stop (then the rider or GPS boards it). */
export function jumpTo(prev: RideState, index: number, now: number): RideState {
  const l = prev.trip.legs[index];
  if (!l) return prev;
  const base: RideState = { version: 2, trip: prev.trip, leg: index, stopIndex: 0, updatedAt: now, state: 'walking' };
  if (l.kind === 'walk') return base;
  if (l.stay) return board(base, now, 'you-said', { index: 0, fraction: 0, at: Math.max(now, l.dep - DWELL), dwelling: true, source: 'schedule' });
  return { ...base, state: 'waiting', seenAtStop: now };
}
export function act(prev: RideState, action: Action, now: number): RideState {
  if (!ride(prev) || prev.state === 'arrived') return prev;
  if (action === 'dismiss-grace') return { ...prev, graceAsked: true };
  if (action === 'on') return board(prev, now, 'you-said', { index: 0, fraction: 0, at: now, dwelling: false, source: 'schedule' }, prev.seenVehicleAt !== undefined && now - prev.seenVehicleAt <= 45 ? prev.seenVehicle : undefined);
  if (action === 'off') return prev.state === 'aboard' ? finishRide(prev, now) : prev;
  return { ...prev, state: 'waiting', evidence: undefined, sure: undefined, source: undefined, stopIndex: 0, boardedAt: undefined, anchor: undefined, position: undefined, vehicleId: undefined, seenVehicle: undefined, holdUntil: now + 180, updatedAt: now };
}
export function advance(prev: RideState, t: Tick): RideState {
  const leg = ride(prev); if (prev.state === 'arrived') return prev;
  const walking = prev.trip.legs[prev.leg];
  if (prev.state === 'walking' && walking?.kind === 'walk') {
    // Owner 2026-12-24, outside State with the walk still showing: a station is big and its point sits in the middle
    // (often underground), so reaching a station counts within the same radius as waiting at a stop; reaching the
    // boarding stop of the ride that follows ends the walk too. A plain address keeps a tight radius.
    if (!good(t.fix, t.now)) return prev;
    const next = prev.trip.legs[prev.leg + 1];
    const toStation = next?.kind === 'ride';
    const radius = toStation ? AT_STOP_M + t.fix.acc / 2 : 40 + Math.min(t.fix.acc, 60) / 2;
    const there = distance(t.fix, walking.to) <= radius || (toStation && distance(t.fix, next.from) <= radius);
    if (!there) return prev;
    if (!next) return { ...prev, state: 'arrived', updatedAt: t.now };
    if (next.kind === 'walk') return { ...prev, leg: prev.leg + 1, seenAtStop: undefined, updatedAt: t.now };
    return { ...prev, state: 'waiting', leg: prev.leg + 1, stopIndex: 0, seenAtStop: t.now, updatedAt: t.now };
  }
  if (!leg || !leg.stops.length) return { ...prev, state: 'arrived', updatedAt: t.now };
  const s = { ...prev, updatedAt: t.now }, now = t.now, dep = leg.dep + (t.delay ?? 0), last = leg.stops.length - 1;
  const fix = good(t.fix, now) ? t.fix : null, pos = fix ? alongLine(leg.stops, fix) : null;
  const onLine = !!(fix && pos && pos.off <= Math.max(150, fix.acc * 1.5));
  const atStop = !!(fix && distance(fix, leg.stops[0]) <= AT_STOP_M + fix.acc / 2);
  const reports = [...(t.trains ?? []), ...(t.train ? [t.train] : [])].filter(v => !v.ts || (v.ts <= now + 5 && now - v.ts <= 90));
  if (s.state !== 'aboard') {
    if (atStop) { s.seenAtStop = now; if (s.state === 'walking' || s.state === 'changing') s.state = 'waiting'; }
    // Only identify a vehicle actually observed alongside the rider at the platform.
    if (fix && (atStop || onLine)) {
      const nearby = reports.filter(v => idOf(v) && leg.stops.some(st => st.id === v.station) && v.lat !== undefined && v.lon !== undefined && distance(fix, {lat: v.lat, lon: v.lon}) <= 100 + fix.acc).sort((a,b) => distance(fix, {lat: a.lat!, lon: a.lon!}) - distance(fix, {lat: b.lat!, lon: b.lon!}));
      if (nearby[0]) { s.seenVehicle = idOf(nearby[0]); s.seenVehicleAt = now; }
    }
    const observed = reports.find(v => idOf(v) === s.seenVehicle && !!s.seenVehicle);
    const left = observed ? trainLeftBoarding(leg, observed) : null;
    const held = s.holdUntil !== undefined && now < s.holdUntil;
    const wasThere = s.seenAtStop !== undefined && s.seenAtStop >= dep - 1200;
    let evidence: Evidence | null = null;
    if (!held && onLine && pos && s.onLine && pos.along >= 250 && now >= dep - 120) {
      const dt = now - s.onLine.at;
      if (dt >= 8 && dt <= 240 && (pos.along - s.onLine.along) / dt >= WALK_MS) evidence = 'moving-on-line';
    }
    if (!evidence && !held && wasThere && left) {
      if (atStop) { if ((trainIndex(leg, observed) ?? 0) >= 1) s.state = 'missed'; }
      else evidence = 'train-left-with-you';
    }
    if (!evidence && !held && wasThere && !fix && now >= dep + 60 && now <= dep + 1200) evidence = 'signal-lost';
    if (!evidence && atStop && now > dep + 240 && left) s.state = 'missed';
    if (onLine && pos && fix && (!s.onLine || fix.at > s.onLine.at)) s.onLine = { along: pos.along, at: fix.at };
    if (evidence) {
      const anchor: Position = evidence === 'moving-on-line' && pos && fix ? { index: pos.index, fraction: pos.fraction, at: fix.at, dwelling: false, source: 'gps' } : { index: 0, fraction: 0, at: now, dwelling: false, source: 'schedule' };
      const result = board(s, now, evidence, anchor, evidence === 'signal-lost' ? undefined : s.seenVehicle);
      if (evidence === 'signal-lost' && t.signalUsuallyLost) result.sure = true;
      return result;
    }
    return s;
  }
  // A fix on the continuation beyond the terminus is destination evidence too.
  if (fix && last > 0) {
    const end = leg.stops[last], before = leg.stops[last - 1], c = Math.cos(end.lat * Math.PI / 180);
    const dx = (end.lon - before.lon) * c, dy = end.lat - before.lat;
    const x = (fix.lon - end.lon) * c, y = fix.lat - end.lat, len = Math.hypot(dx, dy);
    if (len > 0 && x * dx + y * dy >= 0 && (x * dx + y * dy) / len * M <= 400 + fix.acc && Math.abs(x * dy - y * dx) / len * M <= 100 + fix.acc) return endLeg(s, now);
  }
  // Already well along the next part, which the vehicle goes on as: its end was passed between two fixes (the phone was asleep).
  // When it goes back by the same streets, being behind a stop we know we passed says so.
  const after = prev.trip.legs[prev.leg + 1];
  const back = !!pos && pos.index + 1 < (s.confirmedPast ?? 0);
  if (fix && after?.kind === 'ride' && after.stay && (!onLine || (back && now >= after.dep - 120))) {
    const on = alongLine(after.stops, fix);
    if (on.along >= 250 && on.off <= Math.max(150, fix.acc * 1.5)) return rideOn(s, now);
  }
  const anchor = s.anchor ?? { index: Math.min(s.stopIndex, last), fraction: 0, at: s.boardedAt ?? now, dwelling: false, source: 'schedule' as const };
  let p = estimatePosition(leg, anchor, now);
  const vehicle = s.vehicleId ? reports.find(v => idOf(v) === s.vehicleId) : undefined;
  if (fix && onLine && pos && (!s.lastFix || fix.at > s.lastFix.at)) {
    const close = leg.stops.findIndex(st => distance(fix, st) <= 60 + fix.acc);
    const speed = s.lastFix && fix.at > s.lastFix.at ? distance(fix, s.lastFix) / (fix.at - s.lastFix.at) : 0;
    const dwelling = close >= 0 && speed < WALK_MS;
    let index = dwelling ? close : pos.index, fraction = dwelling ? 0 : pos.fraction;
    const floor = s.confirmedPast ?? 0;
    if (index < floor) { index = floor; fraction = 0; }
    p = { index: Math.min(index, last), fraction, at: fix.at, dwelling: dwelling && index === close, source: 'gps' };
    s.anchor = p; s.confirmedPast = Math.max(floor, index); s.lastEvidenceAt = now; s.sure = true;
    if (close === last) return endLeg(s, now);
  } else if (fix && onLine && anchor.source === 'gps' && fix.at === anchor.at) {
    p = anchor;
  } else if (vehicle && anchor.source === 'train' && vehicle.ts === anchor.at) {
    p = anchor;
  } else if (vehicle && (!s.anchor || s.anchor.source !== 'train' || (vehicle.ts ?? now) > s.anchor.at)) {
    const i = leg.stops.findIndex(st => st.id === vehicle.station);
    if (i >= 0) {
      const stopped = vehicle.status === 'STOPPED_AT', index = stopped ? i : Math.max(0, i - 1);
      const floor = s.confirmedPast ?? 0;
      const projection = vehicle.lat !== undefined && vehicle.lon !== undefined ? alongLine(leg.stops, { lat: vehicle.lat, lon: vehicle.lon }) : null;
      const fraction = !stopped && index >= floor && projection?.index === index && projection.off < 200 ? projection.fraction : 0;
      p = { index: Math.max(floor, index), fraction, at: vehicle.ts ?? now, dwelling: stopped && index >= floor, source: 'train' };
      s.anchor = p; s.confirmedPast = Math.max(floor, index); s.lastEvidenceAt = now; s.sure = true;
      if (stopped && i === last && i >= floor) return endLeg(s, now);
    }
  }
  // No position at all (a tunnel, GPS off) and by the clock we are at the end: ride on, there is nothing to do here.
  if (!fix && p.source === 'schedule' && p.index === last && after?.kind === 'ride' && after.stay) return rideOn(s, now);
  // Require two distinct fixes to establish walking speed away from the route. Still on the part before (the clock was ahead) is not away.
  const before = leg.stay ? prev.trip.legs[prev.leg - 1] : undefined;
  const behind = !!(fix && before?.kind === 'ride' && alongLine(before.stops, fix).off <= Math.max(150, fix.acc * 1.5));
  if (fix && pos && !behind && pos.off > 300 + fix.acc && s.lastFix && fix.at > s.lastFix.at) {
    const speed = distance(fix, s.lastFix) / (fix.at - s.lastFix.at);
    if (speed >= 0.25 && speed <= WALK_MS && distance(fix, leg.stops[0]) > 300 + fix.acc) return finishRide(s, now);
  }
  if (fix && (!s.lastFix || fix.at > s.lastFix.at)) { s.lastFix = fix; s.lastEvidenceAt = now; }
  s.position = p; s.stopIndex = p.index; s.source = p.source;
  return s;
}
export function shouldAskRideCheck(s: RideState, now: number): boolean {
  const leg = ride(s);
  return !!(s.state === 'aboard' && leg && s.anchor && s.position?.source === 'schedule' && s.position.index === leg.stops.length - 1 && !s.graceAsked && now > estimatedDestinationAt(leg, s.anchor) + 900 && now > (s.lastEvidenceAt ?? s.boardedAt ?? now) + 900);
}
export function stateFromStorage(value: string | null): RideState | null {
  if (!value) return null; try { const p = JSON.parse(value) as RideState; return p?.version === 2 && p.trip && typeof p.leg === 'number' ? p : null; } catch { return null; }
}
export function saveRideState(key: string, state: RideState, storage: Pick<Storage, 'setItem'> = localStorage): void { try { storage.setItem(key, JSON.stringify(state)); } catch { /* private mode */ } }
export function loadRideState(key: string, storage: Pick<Storage, 'getItem'> = localStorage): RideState | null { try { return stateFromStorage(storage.getItem(key)); } catch { return null; } }
