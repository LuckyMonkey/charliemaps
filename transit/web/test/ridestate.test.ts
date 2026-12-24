import test from 'node:test';
import assert from 'node:assert/strict';
import { act, advance, jumpTo, alongLine, createRideState, estimatePosition, estimatedDestinationAt, positionPhase, shouldAskRideCheck, loadRideState, saveRideState, type Position, type RideLegLike, type TripLike } from '../src/plugins/ridestate.ts';
// Fictional line and coordinates, using real stop identifiers only.
const ids = ['place-alfcl', 'place-astao', 'place-ccmnl', 'place-north', 'place-haecl'];
const stops = ids.map((id, i) => ({ id, name: `Fictional stop ${i + 1}`, lat: 10 + i * .009, lon: 10 }));
const leg: RideLegLike = { kind: 'ride', trip: 'fictional', from: stops[0], to: stops[4], dep: 1000, arr: 1500, stops, stopTimes: [0, 100, 250, 350, 500] };
const trip: TripLike = { legs: [leg] };
const fix = (k: number, at: number, acc = 10, lon = 10) => ({ lat: 10 + k * .009, lon, acc, at });
const train = (id: string, station: number, status: string, ts: number) => ({ id, station: ids[station], status, ts, lat: stops[station].lat, lon: stops[station].lon });
const board = (at = 1000) => act(createRideState(trip, 900), 'on', at);
test('underground after a platform fix automatically boards and never finishes on schedule alone', () => {
  let s = advance(createRideState(trip, 900), { now: 990, fix: fix(0, 990) });
  s = advance(s, { now: 1065, fix: null });
  assert.equal(s.state, 'aboard'); assert.equal(s.evidence, 'signal-lost');
  s = advance(s, { now: 4000, fix: null });
  assert.equal(s.state, 'aboard'); assert.equal(s.position?.index, 4); assert.equal(s.source, 'schedule');
  assert.equal(positionPhase(leg, s.position!).phase, 'this-is');
});
test('button retimes a late boarding and preserves uneven run times', () => {
  let s = advance(board(1800), { now: 1850 });
  assert.equal(s.stopIndex, 0); assert.ok(Math.abs(s.position!.fraction - .5) < .001);
  s = advance(s, { now: 1905 }); assert.equal(s.position?.index, 1); assert.equal(s.position?.dwelling, true);
  assert.equal(estimatedDestinationAt(leg, s.anchor!), 2375);
});
test('vehicle lock only follows the vehicle seen alongside the rider', () => {
  let s = advance(createRideState(trip, 900), { now: 990, fix: fix(0, 990), trains: [train('ours', 0, 'STOPPED_AT', 990)] });
  s = act(s, 'on', 995); assert.equal(s.vehicleId, 'ours');
  s = advance(s, { now: 1020, trains: [train('other', 4, 'STOPPED_AT', 1020)] });
  assert.equal(s.state, 'aboard'); assert.equal(s.source, 'schedule');
  s = advance(s, { now: 1040, trains: [train('ours', 1, 'STOPPED_AT', 1040)] });
  assert.equal(s.source, 'train'); assert.equal(s.stopIndex, 1);
  s = advance(s, { now: 1200, trains: [train('ours', 4, 'STOPPED_AT', 1200)] }); assert.equal(s.state, 'arrived');
  const unknown = advance(board(), { now: 1100, train: train('other', 4, 'STOPPED_AT', 1100) });
  assert.equal(unknown.state, 'aboard'); assert.equal(unknown.source, 'schedule');
});
test('observed train leaving with rider boards automatically; a stationary rider is not boarded', () => {
  const platform = advance(createRideState(trip, 900), { now: 990, fix: fix(0, 990), trains: [train('ours', 0, 'STOPPED_AT', 990)] });
  const aboard = advance(platform, { now: 1020, fix: null, trains: [train('ours', 1, 'IN_TRANSIT_TO', 1020)] });
  assert.equal(aboard.evidence, 'train-left-with-you'); assert.equal(aboard.vehicleId, 'ours');
  const waiting = advance(platform, { now: 1020, fix: fix(0, 1020), trains: [train('ours', 1, 'IN_TRANSIT_TO', 1020)] }); assert.equal(waiting.state, 'waiting');
});
test('moving along the line boards automatically; walking does not', () => {
  let s = advance(createRideState(trip, 900), { now: 990, fix: fix(0, 990) });
  s = advance(s, { now: 1030, fix: fix(.3, 1030) }); s = advance(s, { now: 1060, fix: fix(.8, 1060) }); assert.equal(s.evidence, 'moving-on-line');
  let w = advance(createRideState(trip, 900), { now: 990, fix: fix(0, 990) });
  w = advance(w, { now: 1030, fix: fix(.1, 1030) }); w = advance(w, { now: 1090, fix: fix(.16, 1090) }); assert.notEqual(w.state, 'aboard');
});
test('returning fix corrects assumed station back into tunnel then schedule resumes there', () => {
  let s = advance(board(), { now: 1300 }); assert.ok(s.stopIndex >= 2);
  s = advance(s, { now: 1301, fix: fix(.5, 1301) }); assert.equal(s.stopIndex, 0); assert.equal(s.source, 'gps'); assert.equal(s.position?.dwelling, false);
  s = advance(s, { now: 1353 }); assert.equal(s.source, 'schedule'); assert.equal(s.stopIndex, 1);
});
test('trusted progress never returns to an earlier confirmed stop', () => {
  let s = advance(board(), { now: 1100, fix: fix(2.3, 1100) }); assert.equal(s.stopIndex, 2);
  s = advance(s, { now: 1110, fix: fix(.5, 1110) }); assert.equal(s.stopIndex, 2); assert.equal(s.position?.fraction, 0);
  s = advance(s, { now: 1120 }); assert.ok(s.stopIndex >= 2);
});
test('between is not at a station; phases distinguish dwell, next and approach', () => {
  assert.equal(alongLine(stops, fix(1.95, 1000)).index, 1);
  const p: Position = { index: 0, fraction: .1, dwelling: false, at: 1000, source: 'gps' };
  assert.equal(positionPhase(leg, p).phase, 'next-stop'); assert.equal(positionPhase(leg, { ...p, fraction: .7 }).phase, 'next-stop');
  assert.equal(positionPhase(leg, { ...p, index: 1, fraction: 0, dwelling: true }).phase, 'this-is');
  const s = advance(board(), { now: 1010, fix: fix(.90, 1010) }); assert.equal(s.position?.dwelling, false); assert.equal(positionPhase(leg, s.position!).phase, 'approaching');
  assert.equal(estimatePosition(leg, { ...p, fraction: 0 }, 1105).dwelling, true);
});
test('finishing requires destination evidence, a walking departure, or the off button', () => {
  assert.equal(advance(board(), { now: 1600, fix: fix(4, 1600) }).state, 'arrived');
  let s = advance(board(), { now: 1100, fix: fix(1, 1100, 10, 10.005) }); assert.equal(s.state, 'aboard');
  s = advance(s, { now: 1120, fix: fix(1.02, 1120, 10, 10.005) }); assert.equal(s.state, 'arrived');
  assert.equal(act(board(), 'off', 1100).state, 'arrived');
});
test('not-this-train is explicit and ride state survives storage', () => {
  const s = act(board(), 'not-this-train', 1100); assert.equal(s.state, 'waiting'); assert.equal(advance(s, { now: 1110 }).state, 'waiting');
  const m = new Map<string, string>(), storage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
  saveRideState('ride', board(), storage); assert.deepEqual(loadRideState('ride', storage), JSON.parse(JSON.stringify(board())));
});
test('a fresh fix and train report remain the displayed source until they expire', () => {
  let s = advance(board(), { now: 1010, fix: fix(.4, 1010) });
  s = advance(s, { now: 1011, fix: fix(.4, 1010) }); assert.equal(s.source, 'gps');
  s = advance(s, { now: 1060, fix: fix(.4, 1010) }); assert.equal(s.source, 'schedule');
});
test('arrival near the destination completes even while the fix is moving', () => {
  let s = advance(board(), { now: 1500, fix: fix(3.7, 1500) });
  s = advance(s, { now: 1510, fix: fix(3.99, 1510) }); assert.equal(s.state, 'arrived');
});
test('dismissing the grace question persists and explicit off advances to a change', () => {
  const next: RideLegLike = { ...leg, trip: 'other', from: stops[4], to: stops[0], stops: [...stops].reverse() };
  const t: TripLike = { legs: [leg, next] };
  let s = act(createRideState(t, 900), 'on', 1000);
  s = advance(s, { now: 4000 }); s = act(s, 'dismiss-grace', 4000); assert.equal(s.graceAsked, true);
  s = act(s, 'off', 4001); assert.equal(s.state, 'waiting'); assert.equal(s.leg, 1);
});

test('a good fix beyond the destination along the route completes the ride', () => {
  assert.equal(advance(board(), { now: 1600, fix: fix(4.2, 1600) }).state, 'arrived');
});

test('grace question waits fifteen minutes after estimated destination and fresh evidence, and is dismissed once', () => {
  let s = advance(board(), { now: 2474 });
  assert.equal(shouldAskRideCheck(s, 2474), false);
  s = advance(s, { now: 2476 }); assert.equal(shouldAskRideCheck(s, 2476), true);
  s = act(s, 'dismiss-grace', 2476); assert.equal(shouldAskRideCheck(s, 5000), false);
});

test('boarding chooses the vehicle nearest the fix, including a moving vehicle', () => {
  const nearby = { ...train('near', 1, 'IN_TRANSIT_TO', 990), lat: fix(0, 990).lat };
  const far = { ...train('far', 1, 'IN_TRANSIT_TO', 990), lat: fix(.15, 990).lat };
  const s = advance(createRideState(trip, 900), { now: 990, fix: fix(0, 990), trains: [far, nearby] });
  assert.equal(act(s, 'on', 995).vehicleId, 'near');
});
test('a poor or stale fix does not board, locate, or finish the ride', () => {
  let s = advance(createRideState(trip, 900), { now: 990, fix: fix(0, 990, 150) });
  s = advance(s, { now: 1070, fix: null }); assert.equal(s.state, 'waiting');
  s = advance(board(), { now: 1600, fix: fix(4, 1500) }); assert.equal(s.state, 'aboard');
});
test('a final walk remains active until a good fix reaches its destination', () => {
  const walk = { kind:'walk' as const, from:stops[4], to:stops[3], dep:1500, arr:1800 };
  const walking = act(board(), 'off', 1500);
  const state = act({ ...board(), trip:{legs:[leg, walk]} }, 'off', 1500);
  assert.equal(walking.state, 'arrived'); assert.equal(state.state, 'walking');
  assert.equal(advance(state, { now:1600 }).state, 'walking');
  assert.equal(advance(state, { now:1600, fix:fix(3,1600) }).state, 'arrived');
  assert.equal(createRideState({legs:[walk]}, 1500).state, 'walking');
});


test('phase thresholds on short and long segments for trains and buses', () => {
  for (const length of [400, 2000]) {
    const a = { id: 'a', name: 'A', lat: 0, lon: 0 };
    const b = { id: 'b', name: 'B', lat: length / 111320, lon: 0 };
    const run = { ...leg, from:a, to:b, stops:[a,b], dep:0, arr:200, stopTimes:[0,200] };
    const p: Position = { index:0, fraction:0.1, dwelling:false, at:0, source:'gps' };
    for (const mode of ['subway', 'bus']) {
      const vehicle = { ...run, mode };
      assert.equal(positionPhase(vehicle, p).phase, 'next-stop');
      assert.equal(positionPhase(vehicle, {...p, fraction:.49}, true).phase, 'next-stop');
      assert.equal(positionPhase(vehicle, {...p, fraction:.98}, true).phase, 'approaching');
      assert.equal(positionPhase(vehicle, {...p, index:1, fraction:0, dwelling:true}).phase, 'this-is');
    }
  }
  const a = {id:'a', name:'A', lat:0, lon:0}, b = {id:'b', name:'B', lat:400/111320, lon:0};
  const short = {...leg, from:a, to:b, stops:[a,b], dep:0, arr:200, stopTimes:[0,200]};
  const p: Position = {index:0, fraction:.7, dwelling:false, at:0, source:'gps'};
  assert.equal(positionPhase({...short, mode:'subway'}, p).phase, 'approaching');
  assert.equal(positionPhase({...short, mode:'bus'}, p).phase, 'next-stop');
  assert.equal(positionPhase({...short, mode:'bus'}, {...p, fraction:.8}).phase, 'approaching');
  const shortFast = { ...leg, mode:'bus', arr:10, stopTimes:undefined };
  assert.equal(positionPhase(shortFast, {index:0, fraction:.4, dwelling:false, at:0, source:'gps'}).phase, 'next-stop');
});

test('initial and connecting walks hand over to the next ride', () => {
  const walk = {kind:'walk' as const, from:stops[0], to:stops[1], dep:900, arr:990};
  const journey = { legs:[walk, leg] };
  const walking = createRideState(journey, 900);
  assert.equal(walking.leg, 0);
  // 2026-12-24: reaching the station hands over at once (no 8 s dwell): waiting only changes the card shown.
  const waiting = advance(walking, {now:950, fix:fix(1,950)});
  assert.equal(waiting.state, 'waiting'); assert.equal(waiting.leg, 1);
});


// Owner 2026-12-24: standing outside State, the walk never ended (25 m from the station point was required).
test('walk to a station ends within the station radius and waits for the ride', () => {
  const st = { id: 'place-state', name: 'State', lat: 42.3589, lon: -71.0576 };
  const home = { id: 'home', name: 'Home', lat: 42.3500, lon: -71.0600 };
  const next = { id: 'place-dwnxg', name: 'Downtown Crossing', lat: 42.3555, lon: -71.0605 };
  const trip = { legs: [
    { kind: 'walk' as const, from: home, to: st, dep: 1000, arr: 1600 },
    { kind: 'ride' as const, trip: 't1', from: st, to: next, dep: 1800, arr: 1900, stops: [st, next] },
  ] };
  const s0 = createRideState(trip, 1000);
  assert.equal(s0.state, 'walking');
  // 90 m north of the station point (an entrance), accuracy 30 m
  const s1 = advance(s0, { now: 1500, fix: { lat: 42.3597, lon: -71.0576, acc: 30, at: 1500 } });
  assert.equal(s1.state, 'waiting');
  assert.equal(s1.leg, 1);
  // 600 m away: still walking
  const s2 = advance(s0, { now: 1500, fix: { lat: 42.3535, lon: -71.0576, acc: 30, at: 1500 } });
  assert.equal(s2.state, 'walking');
});

test('jumpTo starts from any step', () => {
  const a = { id: 'a', name: 'A', lat: 42.35, lon: -71.06 }, b = { id: 'b', name: 'B', lat: 42.36, lon: -71.06 };
  const c = { id: 'c', name: 'C', lat: 42.37, lon: -71.06 };
  const trip = { legs: [
    { kind: 'walk' as const, from: a, to: b, dep: 0, arr: 300 },
    { kind: 'ride' as const, trip: 't1', from: b, to: c, dep: 400, arr: 900, stops: [b, c] },
    { kind: 'walk' as const, from: c, to: a, dep: 900, arr: 1200 },
  ] };
  const s0 = createRideState(trip, 0);
  const r = jumpTo(s0, 1, 50);
  assert.equal(r.state, 'waiting'); assert.equal(r.leg, 1); assert.equal(r.stopIndex, 0);
  const w = jumpTo(r, 2, 60);
  assert.equal(w.state, 'walking'); assert.equal(w.leg, 2);
  assert.equal(jumpTo(w, 9, 70), w);
});
