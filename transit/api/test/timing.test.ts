// Right times: holidays, after midnight, late, early, cancelled, added and missing buses, and a timetable about to end.
// A small made-up timetable, so the tests do not depend on a real season.
import assert from 'node:assert/strict';
import test from 'node:test';
import { departuresAt, inSeason, localDay, planRequest, useTimetable, type Raw } from '../src/planner.ts';
import { sameWay, shiftTrip, type LiveTrip, type Overlay } from '../src/overlay.ts';
import { ingest, legDeltas, overlay } from '../src/realtime.ts';

const at = (iso: string) => Date.parse(iso) / 1000;
const h = (x: number, m = 0) => x * 3600 + m * 60;
type T = [id: string, route: string, service: string, pattern: number, start: number];
/** a - b - c along one street, 5 minutes apart, and a loop a - b - a. Nobody can walk between them. */
function timetable(trips: T[]): Raw {
  const patterns = [[0, 1, 2], [2, 1, 0], [0, 1, 0]];
  return {
    stations: ['a', 'b', 'c'].map((id, i) => [id, id.toUpperCase(), i * 2000, 0, 42.35, -71.06 + i * .02]),
    routes: { 1: ['Street', '1', 'bus', '#FFC72C', '#000000', ''], Red: ['Red Line', '', 'subway', '#DA291C', '#FFFFFF', ''] },
    services: {
      weekday: ['1111100', '20261221', '20270403', [], ['20270101']], holiday: ['0000000', '20270101', '20270101', ['20270101'], []], sunday: ['0000001', '20261221', '20270403', [], []],
    },
    patterns, headsigns: ['C', 'A'],
    trips: {
      id: trips.map(t => t[0]), route: trips.map(t => t[1]), service: trips.map(t => t[2]), pattern: trips.map(t => t[3]),
      headsign: trips.map(t => (t[3] === 0 ? 0 : 1)), start: trips.map(t => t[4]),
    },
    times: trips.flatMap(() => [300, 300]), walks: [],
  };
}
const live = (asOf: number, trips: (Partial<LiveTrip> & { trip: string })[], stations?: string[]): Overlay =>
  ({ asOf, live: true, ...(stations ? { stations } : {}), trips: trips.map(t => ({ route: '1', dir: 0, to: 'C', cancelled: false, vehicle: null, calls: [], ...t })) });
const plan = (time: number, overlay?: Overlay, from = 'a', to = 'c', count = 3) => {
  const p = planRequest({ from, to, at: time - 120, count, stopParent: {}, live: overlay }); // the planner keeps two minutes at the stop
  assert.ok(!('error' in p));
  return p.itineraries.map(i => i.legs[0]).map(l => (l.kind === 'ride' ? { trip: l.trip, dep: l.dep, arr: l.arr, times: l.times, sched: l.sched } : assert.fail()));
};
const call = (station: string, t: number) => ({ station, arr: t, dep: t });

test('New Year’s Day runs the holiday service, the days around it do not', () => {
  useTimetable(timetable([['wk', '1', 'weekday', 0, h(9)], ['hol', '1', 'holiday', 0, h(9, 30)], ['sun', '1', 'sunday', 0, h(10)]]));
  for (const [day, trip] of [['2026-12-31', 'wk'], ['2027-01-01', 'hol'], ['2027-01-03', 'sun'], ['2027-01-04', 'wk']])
    assert.deepEqual(plan(at(`${day}T08:00:00-05:00`)).map(x => x.trip), [trip], day);
  assert.deepEqual(plan(at('2027-01-02T08:00:00-05:00')), [], 'no Saturday service in this timetable');
});

test('after midnight: last night’s late trips, and the first ones of the morning', () => {
  useTimetable(timetable([['late', '1', 'weekday', 0, h(24, 40)], ['first', '1', 'holiday', 0, h(5)]]));
  const late = at('2027-01-01T00:40:00-05:00');
  assert.equal(plan(at('2026-12-31T23:50:00-05:00'))[0].dep, late);
  assert.equal(plan(at('2027-01-01T00:20:00-05:00'))[0].dep, late, 'the 24:40 of 31 December is 0:40 on 1 January');
  assert.equal(plan(at('2027-01-01T00:20:00-05:00'))[1].dep, at('2027-01-01T05:00:00-05:00'));
  const board = departuresAt('a', late - 600, {}, live(late - 600, [{ trip: 'late', calls: [call('a', late + 420), call('b', late + 700)] }]))!;
  assert.deepEqual([board.departures[0].time, board.departures[0].scheduled], [late + 420, late]);
  // Early on a weekday the 24:40 of the night before ran; on 2 January (after the holiday) it did not.
  assert.deepEqual(plan(at('2027-01-02T00:20:00-05:00')), []);
});

test('the days the clocks change have the right midnight, whatever the hour we ask', () => {
  for (const [day, noon] of [['2027-03-14', '2027-03-14T12:00:00-04:00'], ['2026-11-01', '2026-11-01T12:00:00-05:00'], ['2026-12-31', '2026-12-31T12:00:00-05:00']])
    for (const s of ['00:30', '06:00', '23:30']) {
      const d = localDay(at(`${day}T${s}:00${s === '00:30' ? (day === '2027-03-14' ? '-05:00' : day === '2026-11-01' ? '-04:00' : '-05:00') : noon.slice(-6)}`));
      assert.deepEqual([d.date, d.midnight], [day.replaceAll('-', ''), at(noon) - 43200], `${day} ${s}`);
    }
});

const NINE = at('2026-12-31T09:00:00-05:00');
const two = () => useTimetable(timetable([['t1', '1', 'weekday', 0, h(9)], ['t2', '1', 'weekday', 0, h(9, 20)]]));

test('a bus running early is shown early, and one that has already gone is not offered', () => {
  two();
  const [first] = plan(NINE - 1200, live(NINE - 1200, [{ trip: 't1', calls: [call('a', NINE - 360), call('b', NINE - 60), call('c', NINE + 240)] }]));
  assert.deepEqual(first, { trip: 't1', dep: NINE - 360, arr: NINE + 240, times: 'live', sched: { dep: NINE, arr: NINE + 600 } });
  // five minutes before the timetable says, the bus is past this stop already
  const gone = plan(NINE - 300, live(NINE - 300, [{ trip: 't1', calls: [call('b', NINE - 60), call('c', NINE + 240)] }]));
  assert.deepEqual(gone.map(x => x.trip), ['t2']);
  // the same from a short answer, which was asked about this stop and had nothing for it
  assert.deepEqual(plan(NINE - 300, live(NINE - 300, [{ trip: 't1', calls: [call('c', NINE + 240)] }], ['a', 'c'])).map(x => x.trip), ['t2']);
});

test('a late bus can still be caught after its time in the timetable', () => {
  two();
  const now = NINE + 300, o = live(now, [{ trip: 't1', calls: [call('a', NINE + 660), call('c', NINE + 1300)] }], ['a', 'c']);
  assert.deepEqual(plan(now).map(x => x.trip), ['t2'], 'the timetable alone thinks it has gone');
  const [first] = plan(now, o);
  assert.deepEqual([first.trip, first.dep, first.arr, first.times], ['t1', NINE + 660, NINE + 1300, 'live']);
});

test('cancelled trips are not offered, added ones are, and a missing one says so', () => {
  two();
  const now = NINE - 600;
  const o = live(now, [{ trip: 't1', cancelled: true }, { trip: 'extra', calls: [call('a', NINE + 300), call('b', NINE + 600), call('c', NINE + 900)] }]);
  const all = plan(now, o);
  assert.deepEqual(all.map(x => [x.trip, x.times]), [['extra', 'added'], ['t2', 'timetable']]);
  assert.equal(all[0].sched, undefined);
  const board = departuresAt('a', now, {}, o)!.departures;
  assert.deepEqual(board.map(x => [x.trip, x.status, x.scheduled]), [['t1', 'cancelled', NINE], ['extra', 'predicted', null], ['t2', 'scheduled', NINE + 1200]]);
  // t2 is predicted and t1, due sooner on the same way, is not: the MBTA does not see it
  const missing = live(now, [{ trip: 't2', calls: [call('a', NINE + 1200), call('b', NINE + 1500), call('c', NINE + 1800)] }]);
  assert.deepEqual(plan(now, missing).map(x => [x.trip, x.times]), [['t1', 'unseen'], ['t2', 'live']]);
});

test('a scheduled train the MBTA has replaced with its own is not offered next to it', () => {
  useTimetable(timetable([['r1', 'Red', 'weekday', 0, h(9)], ['r2', 'Red', 'weekday', 0, h(10)], ['back', 'Red', 'weekday', 1, h(9)]]));
  const o = live(NINE - 600, [{ trip: 'ADDED-1', route: 'Red', calls: [call('a', NINE + 120), call('b', NINE + 400), call('c', NINE + 700)] }]);
  assert.deepEqual(plan(NINE - 600, o).map(x => x.trip), ['ADDED-1', 'r2']);
  assert.deepEqual(plan(NINE - 600, o, 'c', 'a').map(x => x.trip), ['back'], 'the other direction is not touched');
});

test('old live data is not used at all', () => {
  two();
  const o = { ...live(NINE - 600, [{ trip: 't1', cancelled: true }]), live: false };
  assert.deepEqual(plan(NINE - 600, o).map(x => [x.trip, x.times]), [['t1', undefined], ['t2', undefined]]);
});

test('one trip’s predictions: loops, skipped stops, stops in between, another day', () => {
  const names = ['a', 'b', 'a'], times = [1000, 1300, 1600];
  assert.deepEqual(shiftTrip(names, times, [call('a', 1700)])!.map(c => [c.at, c.dep]), [[2, 1700]], 'the second visit, not the first 12 minutes late');
  assert.deepEqual(shiftTrip(['a', 'b', 'c'], times, [call('a', 1100), { station: 'b', arr: null, dep: null, skipped: true }, call('c', 1900)])!.map(c => c.at), [0, 2]);
  const between = shiftTrip(['a', 'b', 'c'], times, [call('a', 1300), call('c', 1660)], new Set(['a', 'c']))!;
  assert.deepEqual(between.map(c => [c.dep, c.known]), [[1300, true], [1360, false], [1660, true]], 'the smaller delay: too early costs less than too late');
  assert.equal(shiftTrip(['a', 'b', 'c'], times, [call('a', 1000 + 86400)]), null);
  assert.equal(sameWay(['a', 'c'], ['a', 'b', 'c']), true); assert.equal(sameWay(['c', 'a'], ['a', 'b', 'c']), false);
});

test('a trip check finds the right visit, a bus that has left, and ignores tomorrow’s run', () => {
  const now = Math.floor(Date.now() / 1000);
  const update = (trip: string, calls: [string, number][]) => ({ trip_update: { trip: { trip_id: trip, route_id: '1', direction_id: 0 }, stop_time_update: calls.map(([stop_id, time]) => ({ stop_id, arrival: { time }, departure: { time } })) } });
  ingest('trip-updates', { header: { timestamp: now }, entity: [update('loop', [['a', now + 60], ['b', now + 300], ['a', now + 900]]), update('left', [['b', now + 60], ['c', now + 300]]), update('next-day', [['a', now + 86400], ['c', now + 87000]])] });
  const leg = (trip: string, from: string, to: string) => ({ trip, from, to, dep: now + 30, arr: now + 600, route: '1' });
  const [loop, left, tomorrow] = legDeltas([leg('loop', 'a', 'b'), leg('left', 'a', 'c'), leg('next-day', 'a', 'c')]).legs;
  assert.deepEqual([loop.status, loop.depPredicted], ['predicted', now + 60]);
  assert.equal(left.status, 'passed');
  assert.deepEqual([tomorrow.status, tomorrow.depPredicted], ['no_prediction', null]);
  assert.equal(overlay(['1']).trips.length, 3); assert.equal(overlay(['2']).trips.length, 0);
  ingest('trip-updates', { header: { timestamp: now - 400 }, entity: [update('loop', [['a', now + 60], ['b', now + 300]])] });
  assert.equal(legDeltas([leg('loop', 'a', 'b')]).legs[0].status, 'unavailable', 'nearly seven minutes old');
  assert.equal(overlay().live, false);
});

test('a timetable about to end: its last day and that night, not the day after', () => {
  const ok = (t: string) => inSeason(at(t), '20261221', '20270403');
  assert.deepEqual(['2027-04-03T23:59:00-04:00', '2027-04-04T01:30:00-04:00', '2027-04-04T08:00:00-04:00', '2026-12-20T12:00:00-05:00'].map(ok), [true, true, false, false]);
});
