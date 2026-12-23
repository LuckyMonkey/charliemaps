import test from 'node:test';
import assert from 'node:assert/strict';
import { historyId, loadHistory, planTime, recordEnd, recordStart, removeTrip, usualTrips } from '../src/plugins/history.ts';
const W = { id: 'place-wake', name: 'Fictional Wake', lat: 1, lon: 1 };
const N = { id: 'place-nort', name: 'Fictional North', lat: 1.1, lon: 1 };
function store() { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); } }; }
const at = (y: number, mo: number, d: number, h: number, mi: number) => Math.floor(new Date(y, mo, d, h, mi).getTime() / 1000);
const trip = (dep: number, id = 'T') => ({ dep, arr: dep + 1800, duration: 1800, transfers: 0, legs: [{ kind: 'ride' as const, route: 'r', routeName: '137', short: '137', mode: 'bus', color: '#FFC72C', text: '#000', trip: `${id}${dep}`, headsign: 'North', from: W, to: N, dep, arr: dep + 1800, stops: [W, N] }] });
const st = (p: typeof W) => ({ id: p.id, name: p.name, kind: 'station' as const });

test('a started trip is kept, cancelled or not, until removed', () => {
  const s = store(); const it = trip(at(2027, 0, 4, 5, 30));
  recordStart(it, st(W), st(N), 100, s);
  recordEnd(it, 'cancelled', s);
  assert.equal(loadHistory(s).length, 1);
  assert.equal(loadHistory(s)[0].ended, 'cancelled');
  recordStart(it, st(W), st(N), 200, s); // the same trip again: one line, not two
  assert.equal(loadHistory(s).length, 1);
  removeTrip(historyId(it), s);
  assert.equal(loadHistory(s).length, 0);
});

test('three mornings at about 5:30 make a usual weekday trip; two do not', () => {
  const s = store(); const now = at(2027, 0, 9, 12, 0);
  for (const [d, m] of [[4, 30], [5, 33], [6, 28]]) recordStart(trip(at(2027, 0, d, 5, m)), st(W), st(N), 1, s);
  const u = usualTrips(loadHistory(s), now);
  assert.equal(u.length, 1);
  assert.equal(u[0].days, 3);
  assert.equal(u[0].weekdays, true);
  assert.equal(u[0].minutes, 5 * 60 + 30);
  removeTrip(loadHistory(s)[0].id, s);
  assert.equal(usualTrips(loadHistory(s), now).length, 0);
});

test('your location counts as the boarding stop; other times and old trips do not count', () => {
  const s = store(); const now = at(2027, 3, 1, 12, 0);
  for (const d of [1, 2, 3]) recordStart(trip(at(2027, 2, 29 + d, 5, 30)), { id: `ll:${d},1`, name: 'Your location', kind: 'point' }, st(N), 1, s);
  recordStart(trip(at(2027, 2, 30, 17, 0)), st(W), st(N), 1, s); // evening: its own time
  recordStart(trip(at(2026, 10, 1, 5, 30)), st(W), st(N), 1, s); // five months ago
  const u = usualTrips(loadHistory(s), now);
  assert.equal(u.length, 1);
  assert.equal(u[0].from.id, 'place-wake');
  assert.equal(u[0].days, 3);
});

test('plan from ten minutes before the usual time', () => {
  assert.equal(planTime(5 * 60 + 30), '05:20');
  assert.equal(planTime(5), '23:55');
});
