// A vehicle that goes on as another trip with its riders on board (GTFS in-seat transfer): one ride, not a change.
// A made-up timetable: a - b - t is the way out, t - c - a the way on, t - d - e the one after that.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fareForItinerary, planRequest, useTimetable, type Fares, type Itinerary, type Raw } from '../src/planner.ts';
import type { LiveTrip, Overlay } from '../src/overlay.ts';

const NINE = Date.parse('2026-12-31T09:00:00-05:00') / 1000;
const h = (x: number, m = 0) => x * 3600 + m * 60;
type T = [id: string, pattern: number, start: number, stay?: string, route?: string];
const PATTERNS = [[0, 1, 2], [2, 3, 0], [0, 4, 5], [1, 2]]; // a b t | t c a | a d e | b t
function timetable(trips: T[], column = true): Raw {
  return {
    stations: ['a', 'b', 't', 'c', 'd', 'e'].map((id, i) => [id, id.toUpperCase(), i * 2000, 0, 42.35, -71.06 + i * .02]),
    routes: { 1: ['Loop', '1', 'bus', '#FFC72C', '#000000', ''], 2: ['Other', '2', 'bus', '#FFC72C', '#000000', ''] },
    services: { weekday: ['1111100', '20261221', '20270403', [], []] }, patterns: PATTERNS, headsigns: ['X'],
    trips: { id: trips.map(t => t[0]), route: trips.map(t => t[4] ?? '1'), service: trips.map(() => 'weekday'), pattern: trips.map(t => t[1]), headsign: trips.map(() => 0), start: trips.map(t => t[2]),
      ...(column ? { stay: trips.map(t => t[3] ?? '') } : {}) },
    times: trips.flatMap(t => PATTERNS[t[1]].slice(1).map(() => 300)), walks: [],
  };
}
const live = (trips: (Partial<LiveTrip> & { trip: string })[], asOf = NINE - 300): Overlay =>
  ({ asOf, live: true, trips: trips.map(t => ({ route: '1', dir: 0, to: 'X', cancelled: false, vehicle: null, calls: [], ...t })) });
const calls = (start: number, ...stations: string[]) => stations.map((station, i) => ({ station, arr: start + i * 300, dep: start + i * 300 }));
const plan = (to: string, overlay?: Overlay, from = 'a') => {
  const p = planRequest({ from, to, at: NINE - 120, count: 3, stopParent: {}, live: overlay });
  assert.ok(!('error' in p));
  return p.itineraries;
};
const brief = (it: Itinerary) => [it.legs.map(l => (l.kind === 'ride' ? `${l.trip}${l.stay ? ' (stay)' : ''}` : 'walk')), (it.arr - NINE) / 60, it.transfers];

// out arrives at t at 9:10 and goes on at once; the next one leaves t at 9:20
const loop: T[] = [['out', 0, h(9), 'on'], ['on', 1, h(9, 10)], ['next', 1, h(9, 20)]];

test('the bus goes on at the minute it arrives: the riders stay on it', () => {
  useTimetable(timetable(loop));
  const [it] = plan('c');
  assert.deepEqual(brief(it), [['out', 'on (stay)'], 15, 0]);
  const [a, b] = it.legs;
  assert.deepEqual([a.from.id, a.to.id, b.from.id, b.to.id], ['a', 't', 't', 'c']);
  assert.ok(!('stay' in a));
  // got on along the way
  assert.deepEqual(brief(plan('c', undefined, 'b')[0]), [['out', 'on (stay)'], 15, 0]);
});

test('a timetable from before the column plans as it always did', () => {
  useTimetable(timetable(loop, false));
  assert.deepEqual(brief(plan('c')[0]), [['out', 'next'], 25, 1]);
});

test('the same minute without the MBTA saying so is still two buses', () => {
  useTimetable(timetable([['out', 0, h(9)], ...loop.slice(1)]));
  assert.deepEqual(brief(plan('c')[0]), [['out', 'next'], 25, 1]);
});

test('a bus that waits before it goes on is the same bus; one that waits over an hour is not one ride', () => {
  useTimetable(timetable([['out', 0, h(9), 'on'], ['on', 1, h(9, 18)]]));
  assert.deepEqual(brief(plan('c')[0]), [['out', 'on (stay)'], 23, 0]);
  useTimetable(timetable([['out', 0, h(9), 'on'], ['on', 1, h(10, 30)]]));
  assert.deepEqual(brief(plan('c')[0]), [['out', 'on'], 95, 1]);
});

test('another bus to the same stop and then this one is a real change', () => {
  // `quick` gets to t at 9:05, in time to change. `out`, at b at 9:05, catches the same one without a change: that is offered first
  useTimetable(timetable([['quick', 3, h(9), undefined, '2'], ['out', 0, h(9), 'on'], ['on', 1, h(9, 10)]]));
  assert.deepEqual(plan('c', undefined, 'b').map(brief), [[['out', 'on (stay)'], 15, 0], [['quick', 'on'], 15, 1]]);
});

test('live times: both late, only one of them predicted, and a next part that left before this one arrives', () => {
  useTimetable(timetable(loop));
  const both = plan('c', live([{ trip: 'out', calls: calls(NINE + 420, 'a', 'b', 't') }, { trip: 'on', calls: calls(NINE + 1020, 't', 'c', 'a') }]))[0];
  assert.deepEqual(brief(both), [['out', 'on (stay)'], 22, 0]);
  assert.deepEqual(both.legs.map(l => l.kind === 'ride' && l.times), ['live', 'live']);
  const ahead = plan('c', live([{ trip: 'out', calls: [...calls(NINE, 'a'), ...calls(NINE + 240, 'b', 't')] }]))[0];
  assert.deepEqual(brief(ahead), [['out', 'on (stay)'], 15, 0], 'in a minute early, and nothing yet about the next part');
  const second = plan('c', live([{ trip: 'on', calls: calls(NINE + 660, 't', 'c', 'a') }]))[0];
  assert.deepEqual(brief(second), [['out', 'on (stay)'], 16, 0], 'only the next part is predicted');
  const gone = plan('c', live([{ trip: 'out', calls: calls(NINE + 300, 'a', 'b', 't') }]))[0];
  assert.deepEqual(brief(gone), [['out', 'next'], 25, 1], 'it cannot have left t before it got there');
});

test('a cancelled part is never stayed on', () => {
  useTimetable(timetable(loop));
  assert.deepEqual(brief(plan('c', live([{ trip: 'on', cancelled: true }]))[0]), [['out', 'next'], 25, 1]);
  const none = plan('c', live([{ trip: 'out', cancelled: true }]));
  assert.ok(none.every(x => x.legs.every(l => l.kind !== 'ride' || l.trip !== 'out')));
  // the last stop is skipped: nobody is known to be carried round
  const skipped = plan('c', live([{ trip: 'out', calls: [...calls(NINE, 'a', 'b'), { station: 't', arr: null, dep: null, skipped: true }] }]));
  assert.ok(skipped.every(x => x.legs.every(l => l.kind !== 'ride' || !l.stay)));
});

test('a chain: on, and on again', () => {
  useTimetable(timetable([['out', 0, h(9), 'on'], ['on', 1, h(9, 10), 'again'], ['again', 2, h(9, 20)], ['late', 2, h(9, 40)]]));
  const [it] = plan('e', undefined, 'b');
  assert.deepEqual(brief(it), [['out', 'on (stay)', 'again (stay)'], 30, 0]);
  const o = live([{ trip: 'on', calls: calls(NINE + 600, 't', 'c', 'a') }]);
  assert.deepEqual(brief(plan('e', o, 'b')[0]), [['out', 'on (stay)', 'again (stay)'], 30, 0], 'the middle one live');
});

test('staying on is paid once, and what follows is a transfer from the whole ride', () => {
  const fares = JSON.parse(readFileSync(path.join(process.cwd(), 'test/fixtures/fares.json'), 'utf8')) as Fares;
  const p = (id: string) => ({ id, name: id, lat: 0, lon: 0 }), t = 1797599220;
  const ride = (route: string, dep: number, stay?: true) => ({ kind: 'ride' as const, route, routeName: route, short: '', mode: 'bus', color: '', text: '', trip: `${route}${dep}`, headsign: '', from: p('x'), to: p('y'), dep, arr: dep + 600, stops: [], stopTimes: [], ...(stay ? { stay } : {}) });
  const fare = (...legs: ReturnType<typeof ride>[]) => fareForItinerary({ legs } as unknown as Itinerary, fares);
  const one = fare(ride('Bus1', t)), stayed = fare(ride('Bus1', t), ride('Bus1', t + 600, true));
  assert.ok(one.card && one.cash);
  assert.deepEqual([stayed.card, stayed.cash, stayed.parts], [one.card, one.cash, one.parts]);
  assert.equal(fare(ride('Bus1', t), ride('Bus1', t + 600)).cash, one.cash * 2, 'two buses, paid in cash, are two fares');
  assert.equal(fare(ride('Bus1', t), ride('Bus1', t + 600, true), ride('Bus1', t + 1800)).cash, one.cash * 2);
});

test('arriving first costs a change: staying seated is offered too, when it is at most ten minutes later', () => {
  const quick: T = ['quick', 1, h(9, 14), '', '2']; // t 9:14, c 9:19
  useTimetable(timetable([['out', 0, h(9), 'on'], ['on', 1, h(9, 18)], quick]));
  const all = plan('c').map(brief);
  assert.deepEqual(all[0], [['out', 'quick'], 19, 1]);
  assert.deepEqual(all[1], [['out', 'on (stay)'], 23, 0]);
  assert.equal(all.filter(x => x[2] === 0).length, 1);
  // the same with live times
  const now = plan('c', live([{ trip: 'on', calls: calls(NINE + 20 * 60, 't', 'c', 'a') }])).map(brief);
  assert.deepEqual(now.find(x => x[2] === 0), [['out', 'on (stay)'], 25, 0]);
  // eleven minutes later is not the better trip
  useTimetable(timetable([['out', 0, h(9), 'on'], ['on', 1, h(9, 25)], quick]));
  assert.ok(plan('c').every(it => it.transfers > 0));
});
