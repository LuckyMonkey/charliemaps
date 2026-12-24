import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fareForItinerary, type Fares, type Itinerary, type Place } from '../src/planner.js';

const fares = JSON.parse(readFileSync(path.join(process.cwd(), 'test/fixtures/fares.json'), 'utf8')) as Fares;
const place = (id: string): Place => ({ id, name: id, lat: 0, lon: 0 });
const ride = (route: string, from: string, to: string, dep: number, arr: number) => ({
  kind: 'ride' as const, route, routeName: route, short: '', mode: 'test', color: '', text: '', trip: route,
  headsign: '', from: place(from), to: place(to), dep, arr, stops: [], stopTimes: [],
});
const itinerary = (...legs: ReturnType<typeof ride>[]): Itinerary => ({ dep: legs[0].dep, arr: legs.at(-1)!.arr, leaveAt: legs[0].dep, duration: legs.at(-1)!.arr - legs[0].dep, transfers: legs.length - 1, walkS: 0, legs, notes: [], fare: undefined as never });
const card = (id: string) => fares.products[id].amounts.charliecard ?? fares.products[id].amounts.contactless_credit_debit;
const cash = (id: string) => fares.products[id].amounts.cash;

test('fare fixture prices subway, transfer, commuter rail, unknown and free rides', () => {
  const t = 1797599220;
  const subway = fareForItinerary(itinerary(ride('Red', 'place-harsq', 'place-pktrm', t, t + 600)), fares);
  assert.equal(subway.card, card('prod_rapid_transit_smartcard'));
  assert.equal(subway.cash, cash('prod_rapid_transit_cash'));

  const subwayChange = fareForItinerary(itinerary(ride('Red', 'place-harsq', 'place-state', t, t + 600), ride('Orange', 'place-state', 'place-pktrm', t + 900, t + 1500)), fares);
  assert.equal(subwayChange.card, card('prod_rapid_transit_smartcard'));

  const busSubway = fareForItinerary(itinerary(ride('Bus1', 'place-pktrm', 'place-state', t, t + 600), ride('Red', 'place-state', 'place-pktrm', t + 900, t + 1500)), fares);
  assert.equal(busSubway.card, card('prod_local_bus_smartcard') + card('prod_transfer_local_bus_to_rapid_transit'));
  assert.equal(busSubway.cash, cash('prod_local_bus_cash') + cash('prod_rapid_transit_cash'));

  const subwayBus = fareForItinerary(itinerary(ride('Red', 'place-harsq', 'place-state', t, t + 600), ride('Bus1', 'place-state', 'place-pktrm', t + 900, t + 1500)), fares);
  assert.equal(subwayBus.card, card('prod_rapid_transit_smartcard'));   // the bus after the subway is covered
  assert.equal(subwayBus.cash, cash('prod_rapid_transit_cash') + cash('prod_local_bus_cash'));

  const late = fareForItinerary(itinerary(ride('Bus1', 'place-pktrm', 'place-state', t, t + 600), ride('Red', 'place-state', 'place-pktrm', t + 3 * 3600, t + 3 * 3600 + 600)), fares);
  assert.ok((late.card ?? 0) >= card('prod_local_bus_smartcard') + card('prod_transfer_local_bus_to_rapid_transit'), 'a late change never costs less');

  const cr = fareForItinerary(itinerary(ride('CR1', 'place-sstat', 'place-WR-0325', t, t + 3600)), fares);
  // South Station is zone 1A; zone 1A -> zone 7 is the Zone 7 fare (interzone fares are between two outer zones)
  assert.equal(cr.cash, fares.products.prod_cr_zone_7.amounts.cash);
  assert.equal(cr.card, null);

  const unknown = fareForItinerary(itinerary(ride('Mystery', 'place-harsq', 'place-pktrm', t, t + 600)), fares);
  assert.equal(unknown.card, null); assert.equal(unknown.cash, null);

  const freeAt = Math.floor(Date.parse('2026-12-31T20:00:00-05:00') / 1000);
  const free = fareForItinerary(itinerary(ride('Red', 'place-harsq', 'place-pktrm', freeAt, freeAt + 600)), fares);
  assert.equal(free.card, fares.products.prod_free_fare.amounts['']);
  assert.equal(free.cash, fares.products.prod_free_fare.amounts['']);
});
