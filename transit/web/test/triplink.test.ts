import test from 'node:test';
import assert from 'node:assert/strict';
import { departTime, matchShared, readShared, shareQuery, shareUrl } from '../src/plugins/triplink.ts';
const A = { id: 'place-alfcl', name: 'Fictional A', lat: 10, lon: 10 };
const M = { id: '70061', name: 'Fictional Mid', lat: 10.005, lon: 10 };
const B = { id: 'place-astao', name: 'Fictional B', lat: 10.01, lon: 10 };
const ride = (trip: string, from: typeof A, to: typeof A, dep: number) => ({ kind: 'ride' as const, route: 'r', routeName: 'Red', short: 'R', mode: 'subway', color: '#d00', text: '#fff', trip, headsign: 'B', from, to, dep, arr: dep + 300, stops: [from, to] });
const it = { dep: 1000, arr: 1700, duration: 700, transfers: 1, legs: [ride('T1', A, M, 1000), ride('T2', M, B, 1400)] };
const st = (p: typeof A) => ({ id: p.id, name: p.name, kind: 'station' as const });

test('a link carries places, the ride trip ids and the departure', () => {
  assert.equal(shareQuery(it, st(A), st(B)).toString(), 'a=p%3Aplace-alfcl&b=p%3Aplace-astao&trip=T1%7ET2&dep=1000&date=1969-12-31');
  assert.equal(shareUrl(it, st(A), st(B), 'https://x/transit/'), 'https://x/transit/?a=p%3Aplace-alfcl&b=p%3Aplace-astao&trip=T1%7ET2&dep=1000&date=1969-12-31');
});

test('your location never goes into a link: the boarding stop takes its place', () => {
  const me = { id: 'll:42.35,-71.06', name: 'Your location', kind: 'point' as const };
  const q = shareQuery(it, me, st(B));
  assert.equal(q.get('a'), 'p:place-alfcl');
  assert.ok(!q.toString().includes('ll'));
  assert.equal(q.get('trip'), 'T1~T2');
  assert.equal(shareQuery(it, st(A), me).get('b'), 'p:place-astao');
});

test('a walk-only trip from your location shares only the destination', () => {
  const walk = { dep: 1, arr: 2, duration: 1, transfers: 0, legs: [{ kind: 'walk' as const, from: A, to: B, dep: 1, arr: 2, seconds: 1 }] };
  const q = shareQuery(walk, { id: 'll:1,2', name: 'Your location', kind: 'point' }, st(B));
  assert.equal(q.toString(), 'b=p%3Aplace-astao');
});

test('reading a link: sane ones only', () => {
  assert.deepEqual(readShared('?a=p:x&b=p:y&trip=T1~T2&dep=1000'), { trips: ['T1', 'T2'], dep: 1000 });
  assert.equal(readShared('?a=p:x&b=p:y'), null);
  assert.equal(readShared('?a=p:x&trip=T1&dep=1000'), null);
  assert.equal(readShared('?a=p:x&b=p:y&trip=T1&dep=soon'), null);
  assert.equal(readShared(`?a=p:x&b=p:y&trip=${'T~'.repeat(9)}&dep=5`), null);
});

test('the shared itinerary is found by its rides, in order', () => {
  const other = { ...it, legs: [ride('T1', A, M, 1000), ride('T3', M, B, 1500)] };
  assert.equal(matchShared([other, it], { trips: ['T1', 'T2'], dep: 1000 }), it);
  assert.equal(matchShared([other], { trips: ['T1', 'T2'], dep: 1000 }), null);
  assert.equal(matchShared([it], { trips: ['T2', 'T1'], dep: 1000 }), null);
});

test('plan from ten minutes before the shared train, in Boston time wherever the test runs', () => {
  const t = Math.floor(Date.UTC(2027, 0, 5, 13, 30) / 1000);
  assert.equal(departTime(t), '08:20');
});
