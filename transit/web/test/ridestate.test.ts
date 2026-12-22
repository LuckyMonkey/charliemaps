import test from 'node:test';
import assert from 'node:assert/strict';
import { act, advance, alongLine, createRideState, loadRideState, saveRideState, type RideState, type TripLike } from '../src/plugins/ridestate.ts';

// a straight line north: stops A..E one kilometre apart (0.009 deg latitude ~ 1 km)
const P = (id: string, k: number) => ({ id, name: id, lat: 42.35 + k * 0.009, lon: -71.06 });
const [A, B, C, D, E] = ['A', 'B', 'C', 'D', 'E'].map(P);
const X = { id: 'X', name: 'X', lat: 42.35 + 4 * 0.009, lon: -71.05 };        // across the street from E
const home = { id: 'home', name: 'Home', lat: 42.348, lon: -71.062 };
const trip: TripLike = { legs: [
  { kind: 'walk', from: home, to: A, dep: 900, arr: 1000 },
  { kind: 'ride', trip: 'T1', from: A, to: E, dep: 1200, arr: 1680, stops: [A, B, C, D, E] },
  { kind: 'walk', from: E, to: X, dep: 1680, arr: 1700 },
  { kind: 'ride', trip: 'T2', from: X, to: home, dep: 1800, arr: 2400, stops: [X, home] },
] };
const at = (p: { lat: number; lon: number }, t: number, acc = 20) => ({ lat: p.lat, lon: p.lon, acc, at: t });
const north = (km: number, t: number) => at({ lat: 42.35 + km * 0.009, lon: -71.06 }, t);
const run = (s: RideState, ...ticks: Parameters<typeof advance>[1][]) => ticks.reduce(advance, s);

test('a fix on the platform is NOT being on the train, before or after departure', () => {
  let s = createRideState(trip, 900);
  assert.equal(s.state, 'walking');
  s = run(s, { now: 1100, fix: at(A, 1100) }, { now: 1190, fix: at(A, 1190) }, { now: 1210, fix: at(A, 1209) });
  assert.equal(s.state, 'waiting');
  // the train's live data exists and it is still at our stop: still waiting
  s = advance(s, { now: 1220, fix: at(A, 1219), train: { station: 'A', status: 'STOPPED_AT' } });
  assert.equal(s.state, 'waiting');
});

test('moving along the line faster than walking means aboard (by GPS), and position follows', () => {
  let s = run(createRideState(trip, 900), { now: 1150, fix: at(A, 1150) });
  s = run(s, { now: 1230, fix: north(0.3, 1230) }, { now: 1260, fix: north(0.8, 1260) });
  assert.equal(s.state, 'aboard'); assert.equal(s.evidence, 'moving-on-line'); assert.equal(s.source, 'gps');
  s = advance(s, { now: 1330, fix: north(1.95, 1330) });
  assert.equal(s.stopIndex, 2);            // within 120 m of C counts as at C
});

test('walking along the line is not riding', () => {
  let s = run(createRideState(trip, 900), { now: 1150, fix: at(A, 1150) });
  s = run(s, { now: 1260, fix: north(0.3, 1260) }, { now: 1320, fix: north(0.38, 1320) });   // 1.3 m/s
  assert.notEqual(s.state, 'aboard');
});

test('underground: seen at the stop, then the train reports it left and the phone has no fix -> aboard by the train', () => {
  let s = run(createRideState(trip, 900), { now: 1150, fix: at(A, 1150) });
  s = advance(s, { now: 1260, fix: null, train: { station: 'B', status: 'IN_TRANSIT_TO' } });
  assert.equal(s.state, 'aboard'); assert.equal(s.evidence, 'train-left-with-you'); assert.equal(s.sure, true);
  s = advance(s, { now: 1400, fix: null, train: { station: 'C', status: 'STOPPED_AT' } });
  assert.equal(s.stopIndex, 2); assert.equal(s.source, 'train');
  // the train's report goes quiet too: the timetable carries on, and never moves backwards
  s = advance(s, { now: 1420, fix: null, train: null });
  assert.equal(s.source, 'timetable'); assert.ok(s.stopIndex >= 2);
});

test('no train report and no fix after departure: probably aboard (a guess), confirmed later by GPS', () => {
  let s = run(createRideState(trip, 900), { now: 1150, fix: at(A, 1150) });
  s = advance(s, { now: 1230, fix: null });
  assert.equal(s.state, 'waiting');          // not yet a minute past departure
  s = advance(s, { now: 1275, fix: null });
  assert.equal(s.state, 'aboard'); assert.equal(s.evidence, 'signal-lost'); assert.equal(s.sure, false);
  s = advance(s, { now: 1500, fix: north(2.5, 1500) });
  assert.equal(s.sure, true); assert.equal(s.source, 'gps');
});

test('a place that usually loses signal makes the guess a sure one', () => {
  let s = run(createRideState(trip, 900), { now: 1150, fix: at(A, 1150) });
  s = advance(s, { now: 1275, fix: null, signalUsuallyLost: true });
  assert.equal(s.sure, true);
});

test('GPS off the whole time (never seen at the stop) never auto-boards; the button does', () => {
  let s = createRideState(trip, 900);
  s = run(s, { now: 1260, fix: null, train: { station: 'B', status: 'IN_TRANSIT_TO' } }, { now: 1300, fix: null });
  assert.equal(s.state, 'walking');
  s = act(s, 'on', 1301);
  assert.equal(s.state, 'aboard'); assert.equal(s.evidence, 'you-said');
});

test('still standing on the platform once the train is past the next stop: missed', () => {
  let s = run(createRideState(trip, 900), { now: 1150, fix: at(A, 1150) });
  s = advance(s, { now: 1215, fix: at(A, 1215), train: { station: 'B', status: 'IN_TRANSIT_TO' } });
  assert.equal(s.state, 'waiting');          // just left: a phone on board is still near the platform
  s = advance(s, { now: 1300, fix: at(A, 1300), train: { station: 'B', status: 'STOPPED_AT' } });
  assert.equal(s.state, 'missed');
});

test('"Not on this train" undoes a wrong guess and holds off automatic boarding for 3 minutes', () => {
  let s = run(createRideState(trip, 900), { now: 1150, fix: at(A, 1150) });
  s = advance(s, { now: 1275, fix: null });
  assert.equal(s.state, 'aboard');
  s = act(s, 'not-this-train', 1280);
  assert.equal(s.state, 'waiting');
  s = advance(s, { now: 1300, fix: null });
  assert.equal(s.state, 'waiting');
});

test('reaching the last stop moves on to the change, then arrival; I got off works too', () => {
  let s = run(createRideState(trip, 900), { now: 1150, fix: at(A, 1150) });
  s = act(s, 'on', 1200);
  s = advance(s, { now: 1650, fix: at(E, 1650) });
  assert.equal(s.state, 'changing'); assert.equal(s.leg, 3);
  s = act(s, 'on', 1810);
  s = act(s, 'off', 2390);
  assert.equal(s.state, 'arrived');
});

test('changing within the same station counts as already at the next stop (no fix underground)', () => {
  const t2: TripLike = { legs: [trip.legs[1], { kind: 'ride', trip: 'T3', from: { ...E, id: 'E2' }, to: home, dep: 1800, arr: 2400, stops: [{ ...E, id: 'E2' }, home] }] };
  let s = act(createRideState(t2, 1100), 'on', 1200);
  s = act(s, 'off', 1680);
  assert.equal(s.state, 'waiting'); assert.equal(s.leg, 1);
  s = advance(s, { now: 1870, fix: null });
  assert.equal(s.state, 'aboard');
});

test('an open trip survives a reload', () => {
  const m = new Map<string, string>(), st = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
  const s = act(createRideState(trip, 900), 'on', 1200);
  saveRideState('k', s, st);
  assert.deepEqual(loadRideState('k', st), JSON.parse(JSON.stringify(s)));
  assert.equal(loadRideState('missing', st), null);
});

test('alongLine measures from the boarding stop and finds the last stop passed', () => {
  const r = alongLine([A, B, C], { lat: 42.35 + 1.5 * 0.009, lon: -71.0601 });
  assert.ok(Math.abs(r.along - 1500) < 30); assert.equal(r.index, 1); assert.ok(r.off < 20);
});
