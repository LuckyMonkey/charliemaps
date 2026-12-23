import test from 'node:test';
import assert from 'node:assert/strict';
import { ACTIVE_TRIP_KEY, clearActiveTrip, loadActiveTrip, parseActiveTrip, rideKey, saveActiveTrip, type ActiveTrip } from '../src/plugins/activetrip.ts';
const a = { id:'place-alfcl', name:'Fictional A', lat:10, lon:10 };
const b = { id:'place-astao', name:'Fictional B', lat:10.01, lon:10 };
const trip: ActiveTrip = { version:1, startedAt:900, from:{...a, kind:'station'}, to:{...b, kind:'station'}, itinerary:{dep:1000, arr:1500, duration:500, transfers:0, legs:[{kind:'ride', route:'fictional', routeName:'42', short:'42', mode:'bus', color:'#000', text:'#fff', trip:'fictional', headsign:'Fictional B', from:a, to:b, dep:1000, arr:1500, stops:[a,b]}]} };
function store() { const m = new Map<string,string>(); return { getItem:(k:string) => m.get(k) ?? null, setItem:(k:string,v:string) => { m.set(k,v); }, removeItem:(k:string) => { m.delete(k); } }; }
test('save, restore, replace and clear the active itinerary', () => { const s=store(); saveActiveTrip(trip,s); assert.deepEqual(loadActiveTrip(1000,s),trip); const next={...trip,startedAt:1100}; saveActiveTrip(next,s); assert.deepEqual(loadActiveTrip(1100,s),next); clearActiveTrip(s); assert.equal(s.getItem(ACTIVE_TRIP_KEY),null); });
test('lapsed and arrived trips do not resume', () => { const s=store(); saveActiveTrip(trip,s); assert.equal(loadActiveTrip(12300,s),null); assert.equal(s.getItem(ACTIVE_TRIP_KEY),null); saveActiveTrip(trip,s); s.setItem(rideKey(trip.itinerary),JSON.stringify({version:2,state:'arrived',trip:trip.itinerary,leg:0})); assert.equal(loadActiveTrip(1200,s),null); });
test('rejects version mismatches and garbage', () => { assert.equal(parseActiveTrip('{',1000),null); assert.equal(parseActiveTrip(JSON.stringify({...trip,version:2}),1000),null); assert.equal(parseActiveTrip(JSON.stringify({...trip,itinerary:{arr:1500,legs:[null]}}),1000),null); });

test('planner session and active trip use separate slots and migrate the old session', async () => {
  const { loadSession, saveSession, SESSION_KEY } = await import('../src/plugins/trip-session.ts');
  const storage = store();
  Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true });
  const session = {version:2 as const, updatedAt:1000, from:trip.from, to:trip.to, when:{mode:'now' as const, time:''}, itinerary:null, active:trip, screen:'go' as const};
  storage.setItem(ACTIVE_TRIP_KEY, JSON.stringify(session));
  assert.deepEqual(loadSession(1000), session);
  assert.deepEqual(loadActiveTrip(1000, storage), trip);
  saveSession({...session, screen:'steps'});
  assert.ok(storage.getItem(SESSION_KEY));
  assert.deepEqual(loadActiveTrip(1000, storage), trip);
  clearActiveTrip(storage);
  assert.equal(loadSession(1000)?.active, null);
  delete (globalThis as {localStorage?: unknown}).localStorage;
});

test('active-trip restore also recovers a legacy session on a deep link', () => {
  const s = store();
  const legacy = {version:2, updatedAt:1000, active:trip, screen:'go'};
  s.setItem(ACTIVE_TRIP_KEY, JSON.stringify(legacy));
  assert.deepEqual(loadActiveTrip(1000, s), trip);
  assert.equal(s.getItem('cm-trip-session'), JSON.stringify(legacy));
});
