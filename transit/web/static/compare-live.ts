// Do the browser's live answers match the server's? Reads one moment recorded from both MBTA sources (the bulk feeds the
// server uses, the V3 API the browser uses) and compares what the same code makes of each.
//   cd api && TRANSIT_DATA_DIR=<feed> npx tsx ../web/static/compare-live.ts <folder of recordings>
import { readFileSync } from 'node:fs';
import * as rt from '../../api/src/realtime';
import { knownTrip } from '../../api/src/planner';
import { alertFeed, tripFeed, vehicleFeed } from './live';

const dir = process.argv[2];
const json = (f: string) => JSON.parse(readFileSync(`${dir}/${f}.json`, 'utf8'));
const stamp = (f: string) => Date.parse(/last-modified: (.*)/i.exec(readFileSync(`${dir}/${f}.h`, 'utf8'))![1]) / 1000;
const v3 = (f: string) => { const b = json(f); return { data: b.data, included: b.included ?? [], stamp: stamp(f), at: 0 }; };
const now = stamp('cdn_TripUpdates') * 1000;
Date.now = () => now;
const copy = <T>(x: T): T => JSON.parse(JSON.stringify(x));
const bulk = () => { rt.ingest('vehicles', json('cdn_VehiclePositions')); rt.ingest('trip-updates', json('cdn_TripUpdates')); rt.ingest('alerts', json('cdn_Alerts')); };
const none = { header: { timestamp: 0 }, entity: [] };
const mine = (trips: string | null, whole: boolean, vehicles: string | null) => {
  rt.ingest('vehicles', vehicles ? vehicleFeed(v3(vehicles)) : none); rt.ingest('trip-updates', trips ? tripFeed(v3(trips), whole) : none); rt.ingest('alerts', alertFeed(v3('alerts')));
};
const tell = (what: string, a: Map<string, unknown>, b: Map<string, unknown>) => {
  const both = [...a.keys()].filter(k => b.has(k)), same = both.filter(k => JSON.stringify(a.get(k)) === JSON.stringify(b.get(k)));
  console.log(`${what}: server ${a.size}, browser ${b.size}, in both ${both.length}, identical ${same.length}`);
  const show = (l: string, ks: string[], m: Map<string, unknown>[]) => ks.slice(0, 4).forEach(k => console.log(`   ${l} ${k} ${m.map(x => JSON.stringify(x.get(k))).join('  |  ').slice(0, 420)}`));
  show('differs', both.filter(k => !same.includes(k)), [a, b]); show('server only', [...a.keys()].filter(k => !b.has(k)), [a]); show('browser only', [...b.keys()].filter(k => !a.has(k)), [b]);
};
const table = <T>(list: T[], key: (x: T) => string, value: (x: T) => unknown = x => x) => new Map(list.map(x => [key(x), value(x)]));

for (const [route, file] of [['Red', 'line_Red'], ['39', 'line_39'], ['CR-Providence', 'line_CR']]) {
  bulk(); const a = copy(await rt.lineLive(route, knownTrip)) as any;
  mine(file, true, file); const b = copy(await rt.lineLive(route, knownTrip)) as any;
  const trip = (t: any) => ({ cancelled: t.cancelled, added: t.added, to: t.to, stops: t.next.map((n: any) => `${n.station}:${n.status}`).slice(0, 4), first: t.next[0]?.time });
  tell(`line ${route}, trips`, table(a.trips, (t: any) => t.trip, trip), table(b.trips, (t: any) => t.trip, trip));
  const place = (v: any) => ({ label: v.label, trip: v.trip, dir: v.dir, station: v.station, status: v.status, lat: +v.lat.toFixed(3), lon: +v.lon.toFixed(3) });
  tell(`line ${route}, vehicles`, table(a.vehicles, (v: any) => v.id, place), table(b.vehicles, (v: any) => v.id, place));
}
for (const [stop, file] of [['place-dwnxg', 'stop_dwn'], ['place-nubn', 'stop_nub']]) {
  bulk(); const a = copy(rt.arrivalsAt(stop)); mine(file, false, null); const b = copy(rt.arrivalsAt(stop));
  const show = (x: any) => ({ to: x.to, route: x.route, time: x.time, status: x.status, platform: x.platform, kind: x.kind });
  tell(`departures at ${stop}`, table(a.arrivals, x => `${x.trip}@${x.stop}`, show), table(b.arrivals, x => `${x.trip}@${x.stop}`, show));
}
bulk(); const a = copy(rt.alertsFor({})), ar = copy(rt.alertedRoutes()); mine(null, false, null); const b = copy(rt.alertsFor({})), br = copy(rt.alertedRoutes());
const alert = (x: any) => ({ effect: x.effect, severity: x.severity, lifecycle: x.lifecycle, header: x.header, timeframe: x.timeframe, url: x.url, routes: [...x.routes].sort(), stations: [...x.stations].sort() });
tell('alerts', table(a.alerts, x => x.id, alert), table(b.alerts, x => x.id, alert));
tell('alert badges', new Map(Object.entries(ar)), new Map(Object.entries(br)));
// the trip check, for the next trains from Harvard to Downtown Crossing
bulk(); const next = copy(rt.arrivalsAt('place-harsq')).arrivals.filter(x => x.route === 'Red').slice(0, 6);
const legs = [...next.map(x => ({ trip: x.trip, from: 'place-harsq', to: 'place-dwnxg', dep: x.time - 60, arr: x.time + 500, route: 'Red' })), { trip: 'gone', from: 'place-harsq', to: 'place-dwnxg', dep: now / 1000, arr: now / 1000 + 600, route: 'Red' }];
const la = copy(rt.legDeltas(legs)); mine('legs', false, 'legs'); const lb = copy(rt.legDeltas(legs));
const leg = (l: any) => ({ ...l, vehicle: l.vehicle && { label: l.vehicle.label, station: l.vehicle.station }, alerts: l.alerts.map((x: any) => x.id) });
tell('trip check', table(la.legs, l => l.trip, leg), table(lb.legs, l => l.trip, leg));
