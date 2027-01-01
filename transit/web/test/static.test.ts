// The static build's own parts (web/static): saved trips, the small router, one line's slice of the timetable.
import assert from 'node:assert/strict';
import test from 'node:test';
import { savedTrips } from '../static/trips.ts';
import { answer, router } from '../static/router.ts';
import { lineSlice, tripStarts } from '../static/build-data.mjs';

test('saved trips work without an account, in this browser only', () => {
  const kept = new Map<string, string>();
  const store = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => { kept.set(k, v); } };
  const call = (method: string, id?: string, body?: any) => { const r = savedTrips(method, id, body, store); return { status: r.status, body: r.body ? JSON.parse(r.body) : null }; };
  assert.deepEqual(call('GET'), { status: 200, body: { trips: [] } });
  const made = call('POST', undefined, { name: 'Work', from: { id: 'place-ogmnl', label: 'Oak Grove' }, to: { lat: 42.35, lon: -71.06, label: 'Office' }, arriveBy: '08:45', days: [0, 1] });
  assert.equal(made.status, 201);
  assert.equal(call('PATCH', made.body.trip.id, { name: 'Job' }).body.trip.name, 'Job');
  assert.equal(call('GET').body.trips[0].arriveBy, '08:45');
  assert.equal(call('PATCH', made.body.trip.id, { arriveBy: '25:00' }).status, 400);
  assert.equal(call('POST', undefined, { name: 'x' }).status, 400);
  assert.equal(call('DELETE', 'nope').status, 404);
  assert.equal(call('DELETE', made.body.trip.id).status, 204);
  assert.deepEqual(call('GET').body.trips, []);
  kept.set('charliemaps.saved-trips', 'broken');
  assert.deepEqual(call('GET').body.trips, []);
});

test('the router answers like the API: parameters, status codes, errors', async () => {
  router.get('/things/:id', (req: any, res: any) => (req.params.id === 'a b' ? res.json({ id: req.params.id, q: req.query.q }) : res.status(404).json({ error: 'unknown' })));
  router.get('/things', async (_req: any, _res: any) => { throw new Error('broken'); });
  assert.deepEqual(await answer('/things/a%20b', new URLSearchParams('q=1')), { status: 200, body: '{"id":"a b","q":"1"}' });
  assert.equal((await answer('/things/c', new URLSearchParams())).status, 404);
  assert.equal((await answer('/elsewhere', new URLSearchParams())).status, 404);
  await assert.rejects(answer('/things', new URLSearchParams()), /broken/);
});

test('a line slice keeps that line’s trips, stops and times, and nothing else', () => {
  const raw = {
    stations: [['a'], ['b'], ['c'], ['d']], routes: { Red: ['Red'], Blue: ['Blue'] }, services: { wk: ['1111100'], we: ['0000011'] },
    patterns: [[0, 1], [3, 1, 2]], headsigns: ['X', 'Y'],
    trips: { id: ['t1', 't2', 't3'], route: ['Blue', 'Red', 'Blue'], service: ['wk', 'we', 'wk'], pattern: [0, 1, 0], headsign: [0, 1, 0], start: [10, 20, 30] },
    times: [5, 60, 70, 6], walks: [[0, 1, 90]],
  };
  const red = lineSlice(raw, tripStarts(raw), 'Red');
  assert.deepEqual(red.stations, [['d'], ['b'], ['c']]);
  assert.deepEqual(red.patterns, [[0, 1, 2]]);
  assert.deepEqual(red.times, [60, 70]);
  assert.deepEqual(red.trips, { id: ['t2'], route: ['Red'], service: ['we'], pattern: [0], headsign: [0], start: [20] });
  assert.deepEqual([red.headsigns, Object.keys(red.services), Object.keys(red.routes)], [['Y'], ['we'], ['Red']]);
  assert.deepEqual(lineSlice(raw, tripStarts(raw), 'Blue').times, [5, 6]);
});
