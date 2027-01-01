// The static build reads the MBTA V3 API in the browser and hands it to realtime.ts (web/static/live.ts).
import assert from 'node:assert/strict';
import test from 'node:test';
import { MAX_PER_MINUTE, mayAsk, prepare, tripFeed, vehicleFeed } from '../../web/static/live.ts';
import { arrivalsAt, legDeltas } from '../src/realtime.ts';

const at = (s: number) => new Date((Math.floor(Date.now() / 1000) + s) * 1000).toISOString();
const prediction = (trip: string, stop: string, seq: number, arr: string | null, dep: string | null, rel: string | null = null) => ({
  id: `${trip}-${stop}`, type: 'prediction',
  attributes: { arrival_time: arr, departure_time: dep, direction_id: 0, schedule_relationship: rel, stop_sequence: seq },
  relationships: { route: { data: { id: 'Red' } }, stop: { data: { id: stop } }, trip: { data: { id: trip } }, vehicle: { data: { id: 'v1' } } },
});
const body = () => ({
  data: [prediction('t1', 'place-b', 2, at(600), at(630)), prediction('t1', 'place-a', 1, at(60), at(90)), prediction('t2', 'place-a', 1, null, null, 'CANCELLED'),
    prediction('t2', 'place-b', 2, null, null, 'CANCELLED'), prediction('t3', 'place-a', 9, at(120), null)],
  included: [{ id: 'v1', type: 'vehicle', attributes: { label: '1900', latitude: 42.3, longitude: -71.06, current_status: 'STOPPED_AT', direction_id: 0, updated_at: at(-5) },
    relationships: { trip: { data: { id: 't1' } }, route: { data: { id: 'Red' } }, stop: { data: { id: 'place-a' } } } }],
});

test('a partial answer: the last call kept if people can board there, the end of a trip left out', () => {
  const a = { ...body(), stamp: 1, at: 0 } as any;
  const trips = new Map(tripFeed(a, false).entity.map(e => [e.trip_update.trip.trip_id, e.trip_update]));
  assert.deepEqual(trips.get('t1')!.stop_time_update.map(u => u.stop_id), ['place-a', 'place-b', undefined]);
  assert.equal(trips.get('t2')!.trip.schedule_relationship, 'CANCELED');
  assert.equal(trips.get('t3')!.stop_time_update.length, 1);
  assert.equal(tripFeed(a, true).entity[0].trip_update.stop_time_update.length, 2);
  assert.equal(vehicleFeed(a).entity[0].vehicle.trip.trip_id, 't1');
});

test('one trip check is one request plus the alerts, shared by later asks, and works out delays as the server does', async t => {
  const asked: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: any) => {
    asked.push(url);
    assert.equal(init.credentials, 'omit');
    assert.equal(init.headers, undefined); // no key, ever
    return new Response(JSON.stringify(url.includes('/alerts') ? { data: [] } : body()), { headers: { 'last-modified': new Date().toUTCString() } });
  });
  const dep = Math.floor(Date.now() / 1000) + 30;
  const q = new URLSearchParams({ legs: `t1|place-a|place-b|${dep}|${dep + 500}|Red,t2|place-a|place-b|${dep}|${dep + 500}|Red` });
  (await prepare('/plan/live', q))(); (await prepare('/plan/live', q))();
  assert.equal(asked.length, 2);
  assert.ok(asked.every(u => u.startsWith('https://api-v3.mbta.com/') && !/api_key/.test(u)));
  const legs = [{ trip: 't1', from: 'place-a', to: 'place-b', dep, arr: dep + 500, route: 'Red' }, { trip: 't2', from: 'place-a', to: 'place-b', dep, arr: dep + 500, route: 'Red' }];
  const [one, two] = legDeltas(legs).legs;
  assert.equal(one.status, 'predicted'); assert.ok(Math.abs(one.depDelta! - 60) <= 1); assert.equal(one.vehicle!.label, '1900');
  assert.equal(two.status, 'cancelled'); assert.equal(two.instead!.trip, 't1');
  assert.deepEqual(arrivalsAt('place-a').arrivals.map(a => a.trip), ['t1']); // t3 ends there
});

test('this page stays under the MBTA’s 20 a minute, and stops for a minute when told to', async t => {
  let asked = 0, status = 200;
  t.mock.method(globalThis, 'fetch', async () => { asked++; return new Response(status === 200 ? '{"data":[]}' : '', { status }); });
  for (let i = 0; i < 40; i++) await prepare(`/stations/place-${i}`, new URLSearchParams());
  assert.ok(asked <= MAX_PER_MINUTE && MAX_PER_MINUTE < 20, `${asked} requests`);
  const now = Date.now();
  assert.equal(mayAsk(now), false);
  assert.equal(mayAsk(now, true), true); // the trip in hand still may
  t.mock.method(Date, 'now', () => now + 61_000);
  assert.equal(mayAsk(now + 61_000), true);
  status = 429; await prepare('/stations/place-x', new URLSearchParams());
  assert.equal(mayAsk(now + 100_000, true), false);
  assert.equal(mayAsk(now + 61_000 + 71_000, true), true);
});
