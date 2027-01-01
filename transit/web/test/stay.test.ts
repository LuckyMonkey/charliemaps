// A bus that goes on as another trip with its riders on board: cards, steps, dings, history, links and the Go screen.
import test from 'node:test';
import assert from 'node:assert/strict';
import { rideEnd, stayText, wholeRides } from '../src/plugins/stay.ts';
import { tripAlerts } from '../src/plugins/alerts.ts';
import { cardNote, missedChange, ridesNow } from '../src/plugins/livetimes.ts';
import { recordStart } from '../src/plugins/history.ts';
import { matchShared, shareQuery } from '../src/plugins/triplink.ts';
import { act, advance, createRideState, jumpTo, type RideState } from '../src/plugins/ridestate.ts';

// Out north along 10° east to the terminal T, then on to the east: fictional places.
const at = (id: string, k: number, e = 0) => ({ id, name: `Stop ${id}`, lat: 10 + k * .009, lon: 10 + e * .009 });
const A = at('A', 0), B = at('B', 1), T = at('T', 2), C = at('C', 2, 1), D = at('D', 2, 2), E = at('E', 2, 3);
const ride = (trip: string, stops: (typeof A)[], dep: number, more = {}) => ({ kind: 'ride' as const, route: '741', routeName: 'Silver Line SL1', short: 'SL1', mode: 'silver', color: '#7C878E', text: '#fff',
  trip, headsign: trip === 'on' ? 'South Station' : 'Logan Airport', from: stops[0], to: stops[stops.length - 1], dep, arr: dep + (stops.length - 1) * 300, stops, stopTimes: stops.map((_s, i) => i * 300), ...more });
const out = ride('out', [A, B, T], 1000), on = ride('on', [T, C, D], 1600, { stay: true });
const it = { dep: 1000, arr: 2200, duration: 1200, transfers: 0, legs: [out, on] };

test('a card has one badge for it, with both numbers only when the number changes', () => {
  assert.deepEqual(wholeRides(it.legs).map(l => l.short), ['SL1']);
  assert.deepEqual(wholeRides([ride('x', [A, B], 0, { short: '712' }), ride('y', [B, T], 300, { short: '713', stay: true })]).map(l => l.short), ['712 → 713']);
  assert.deepEqual(wholeRides([out, ride('real', [T, C], 1700)]).length, 2);
  const walk = { kind: 'walk' as const, seconds: 90 };
  assert.deepEqual(wholeRides([walk, out, on, walk]).map(l => l.kind), ['walk', 'ride', 'walk']);
});
test('a step says to stay, in the word for the vehicle', () => {
  assert.equal(stayText(on), 'Stay on the bus at Stop T. It continues as SL1 to South Station.');
  assert.equal(stayText({ ...on, mode: 'ferry', short: '', routeName: 'Winthrop Ferry', headsign: 'Quincy' }), 'Stay on the boat at Stop T. It continues as Winthrop Ferry to Quincy.');
  assert.deepEqual([rideEnd(it.legs, 0), rideEnd(it.legs, 1), rideEnd([out, out], 0)], [1, 1, 0]);
});
test('no ding to get off in between; the one at your stop comes', () => {
  assert.deepEqual(tripAlerts(it.legs, 900, 950, t => `t${t}`).map(a => [a.at, a.title]), [[2080, 'Your stop is next: Stop D']]);
  const more = [out, on, ride('last', [D, E], 2400)];
  assert.deepEqual(tripAlerts(more, 900, 950, t => `t${t}`).map(a => a.title), ['Get off soon: Stop D', 'Your stop is next: Stop E']);
});
test('live times: it cannot be missed, and its next part is not shown leaving before it arrives', () => {
  const say = (dep: number | null, arr: number | null = null) => ({ status: dep ? 'predicted' : 'no_prediction', depPredicted: dep, arrPredicted: arr });
  const live = { live: true, asOf: 1, legs: [say(1400, 2000), say(null)] };
  assert.equal(missedChange(it, live), -1);
  assert.equal(missedChange({ legs: [out, { ...on, stay: undefined }] }, live), 1);
  assert.deepEqual(ridesNow(it, live).map(t => [t.dep, t.arr, t.live]), [[1400, 2000, true], [2000, 2600, false]]);
  assert.deepEqual(ridesNow(it, { ...live, legs: [say(1400, 2000), say(2050, 2700)] }).map(t => [t.dep, t.arr]), [[1400, 2000], [2050, 2700]]);
  assert.deepEqual(ridesNow(it, null).map(t => t.dep), [1000, 1600]);
  // a real change after staying on can still be missed
  assert.equal(missedChange({ legs: [out, on, ride('last', [D, E], 2400)] }, { ...live, legs: [say(1400, 2000), say(null), say(2400)] }), 2);
  assert.equal(cardNote({ legs: [{ ...out, times: 'live', sched: { dep: 1000, arr: 1600 } }, { ...on, times: 'unseen' }] } as never, 'live', 1000, 1010)!.text, 'Live: on time');
});
test('history keeps one ride from where you got on to where you got off; a link names both trips', () => {
  const store = { v: '', getItem() { return this.v || null; }, setItem(_k: string, v: string) { this.v = v; } };
  const place = (p: typeof A) => ({ id: p.id, name: p.name, kind: 'stop' as const });
  const e = recordStart(it, place(A), place(D), 900, store);
  assert.deepEqual([e.rides.map(r => r.short), e.board!.id, e.alight!.id], [['SL1'], 'A', 'D']);
  assert.equal(shareQuery(it, place(A), place(D)).get('trip'), 'out~on');
  assert.equal(matchShared([it], { trips: ['out', 'on'], dep: 1000 }), it);
});

const fix = (p: { lat: number; lon: number }, t: number) => ({ lat: p.lat, lon: p.lon, acc: 10, at: t });
const aboard = () => act(createRideState(it, 900), 'on', 1000);
test('Go: arriving where the bus goes on keeps you aboard, and the end is the real one', () => {
  let s: RideState = advance(aboard(), { now: 1300, fix: fix(B, 1300) });
  s = advance(s, { now: 1590, fix: fix(T, 1590) });
  assert.deepEqual([s.state, s.leg, s.stopIndex], ['aboard', 1, 0]);
  s = advance(s, { now: 1900, fix: fix(C, 1900) }); assert.deepEqual([s.state, s.leg, s.stopIndex], ['aboard', 1, 1]);
  s = advance(s, { now: 2200, fix: fix(D, 2200) }); assert.equal(s.state, 'arrived');
});
test('Go: the same with no position, and with the vehicle we are locked to', () => {
  let s = advance(aboard(), { now: 1605 }); s = advance(s, { now: 1700 });
  assert.deepEqual([s.state, s.leg], ['aboard', 1]);
  s = advance(s, { now: 9000 }); assert.deepEqual([s.state, s.leg], ['aboard', 1], 'never arrives by the clock alone');
  const locked = { ...aboard(), vehicleId: 'v' };
  const t = advance(locked, { now: 1610, trains: [{ id: 'v', station: 'T', status: 'STOPPED_AT', ts: 1610 }] });
  assert.deepEqual([t.state, t.leg, t.vehicleId], ['aboard', 1, 'v']);
});
test('Go: the terminal went by while the phone slept', () => {
  const s = advance(advance(aboard(), { now: 1300, fix: fix(B, 1300) }), { now: 1800, fix: fix(at('x', 2, .8), 1800) });
  assert.deepEqual([s.state, s.leg], ['aboard', 1]);
  // back by the same streets: behind a stop we know we passed
  const F = [A, B, T, at('U', 3), at('V', 4)], far = ride('out', F, 1000), home = ride('on', [...F].reverse(), 2200, { stay: true });
  let r = act(createRideState({ legs: [far, home] }, 900), 'on', 1000);
  r = advance(r, { now: 1950, fix: fix(F[3], 1950) }); assert.deepEqual([r.leg, r.stopIndex], [0, 3]);
  r = advance(r, { now: 3200, fix: fix(at('y', 1.5), 3200) }); assert.deepEqual([r.state, r.leg], ['aboard', 1]);
  r = advance(r, { now: 3215, fix: fix(at('z', 1.3), 3215) }); assert.equal(r.stopIndex, 2);
});
test('Go: getting off early ends the whole ride, and a real change after it still works', () => {
  assert.equal(act(aboard(), 'off', 1200).state, 'arrived');
  const last = ride('last', [D, E], 2400), s = act(act(createRideState({ legs: [out, on, last] }, 900), 'on', 1000), 'off', 1200);
  assert.deepEqual([s.state, s.leg], ['waiting', 2]);
  const j = jumpTo(createRideState(it, 900), 1, 1650); assert.deepEqual([j.state, j.leg, j.stopIndex], ['aboard', 1, 0]);
});
