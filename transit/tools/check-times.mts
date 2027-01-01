// Are the app's departure times right? Runs the app's own code for a number of busy bus stops and compares every time it
// would show with the MBTA's predictions, read from another source and not through the app's code.
//
//   cd transit/api && TRANSIT_DATA_DIR=<feed folder> npx tsx ../tools/check-times.mts [--stops 10] [--max-median 1] [--json out.json] [--files TripUpdates.json]
//
// App side:  the public site's own path: one V3 request per stop (static/live.ts), laid over the timetable (planner.ts).
//            With --files: the server's path (the bulk feed through realtime.ts), from a saved TripUpdates_enhanced.json.
// Judge:     the MBTA's bulk TripUpdates file, one download for everything.
// Exit 1 when the median difference is above --max-median minutes, when more than 2% of the times are over 3 minutes later than
// the MBTA's (that is a missed bus), or when more than 5% of the MBTA's departures are missing from the app.
// Requests: one per stop to the V3 API, 8 stops a minute (the MBTA allows 20 without a key), and one file.
import { readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { departuresAt, tripKnown, type Departure } from '../api/src/planner';
import { ingest, overlay } from '../api/src/realtime';
import { scheduleNetwork, serverIndex } from '../api/src/schedule';
import { prepare } from '../web/static/live';

const arg = (name: string, other: string) => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? other : process.argv[i + 1]; };
const wait = (ms: number) => new Promise(done => setTimeout(done, ms));
const N = Number(arg('stops', '10')), MAX = Number(arg('max-median', '1')), saved = arg('files', ''), out = arg('json', '');
const body = (b: Buffer) => JSON.parse((b[0] === 0x1f ? gunzipSync(b) : b).toString('utf8'));
const bulk = async () => body(saved ? readFileSync(saved) : Buffer.from(await (await fetch('https://cdn.mbta.com/realtime/TripUpdates_enhanced.json')).arrayBuffer()));
const q = (v: number[], p: number) => [...v].sort((a, b) => a - b)[Math.min(v.length - 1, Math.floor(v.length * p))] ?? NaN;
const clock = (t: number | null) => (t === null ? '' : new Date(t * 1000).toLocaleTimeString('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' }));

const judge = await bulk();
const now = Number(judge.header.timestamp);
if (saved) Date.now = () => now * 1000;
const parent = serverIndex()!.stopParent, net = scheduleNetwork()!;
// The judge's own reading of the file: station -> trip -> departure. The last call of a trip is an arrival nobody can board.
const truth = new Map<string, Map<string, { time: number; route: string }>>();
for (const e of judge.entity) {
  const u = e.trip_update, calls = u?.stop_time_update ?? [];
  if (!u || u.trip.revenue === false || u.trip.schedule_relationship === 'CANCELED') continue;
  calls.slice(0, -1).forEach((c: any) => {
    const time = (c.departure ?? c.arrival)?.time, st = parent[c.stop_id] ?? c.stop_id;
    if (!time || c.schedule_relationship === 'SKIPPED' || time < now + 30 || time > now + 3600) return;
    const at = truth.get(st) ?? truth.set(st, new Map()).get(st)!;
    if (!at.has(u.trip.trip_id)) at.set(u.trip.trip_id, { time, route: u.trip.route_id });
  });
}
// Busy bus stops, each adding a bus route the ones before it did not have.
const bus = new Set(net.lines.filter(l => l.mode === 'bus').map(l => l.id)), used = new Set<string>(), stops: string[] = [];
for (const [st, trips] of [...truth].sort((a, b) => b[1].size - a[1].size)) {
  const routes = [...new Set([...trips.values()].map(t => t.route))].filter(r => bus.has(r));
  if (stops.length >= N || !routes.some(r => !used.has(r)) || st.startsWith('place-') && stops.filter(x => x.startsWith('place-')).length >= N / 4) continue;
  routes.forEach(r => used.add(r)); stops.push(st);
}

type Row = { stop: string; name: string; route: string; to: string; trip: string; timetable: string; mbta: string; app: string; label: string; timetableOff: number | null; appOff: number };
const rows: Row[] = [], missing: string[] = [], extra: Departure[] = [];
if (saved) ingest('trip-updates', judge);
for (const [n, stop] of stops.entries()) {
  if (!saved && n && n % 8 === 0) await wait(61_000); // the app keeps itself to 10 a minute for stops
  let live = saved ? overlay() : null;
  if (!live) { (await prepare(`/stations/${stop}`, new URLSearchParams()))(); live = overlay(undefined, [stop]); }
  const shown = departuresAt(stop, now, parent, live, 400)!.departures, want = truth.get(stop)!, seen = new Map(shown.map(d => [d.trip, d]));
  for (const [trip, t] of want) {
    const d = seen.get(trip);
    if (!d) { missing.push(`${stop} ${t.route} ${trip} ${clock(t.time)}`); continue; }
    rows.push({
      stop, name: net.stations.find(s => s.id === stop)?.name ?? stop, route: t.route, to: d.to, trip, timetable: clock(d.scheduled), mbta: clock(t.time), app: clock(d.time), label: d.status,
      timetableOff: d.scheduled === null ? null : (d.scheduled - t.time) / 60, appOff: (d.time - t.time) / 60,
    });
  }
  extra.push(...shown.filter(d => d.status === 'predicted' && !want.has(d.trip) && d.time < now + 3500 && d.time > now + 90));
}
if (!rows.length) { console.error('no departures to compare (is service running, and is the timetable current?)'); process.exit(1); }
const abs = rows.map(r => Math.abs(r.appOff)), was = rows.flatMap(r => (r.timetableOff === null ? [] : [r.timetableOff]));
const late = rows.filter(r => r.appOff > 3).length / rows.length, gone = missing.length / (rows.length + missing.length);
const f = (x: number) => x.toFixed(1);
for (const s of stops) {
  const mine = rows.filter(r => r.stop === s), w = mine.flatMap(r => (r.timetableOff === null ? [] : [Math.abs(r.timetableOff)]));
  console.log(`${s.padEnd(13)} ${(mine[0]?.name ?? '').slice(0, 34).padEnd(35)} ${String(mine.length).padStart(3)} departures | timetable off by median ${f(q(w, .5))}, worst ${f(Math.max(...w))} min | app off by median ${f(q(mine.map(r => Math.abs(r.appOff)), .5))}, worst ${f(Math.max(...mine.map(r => Math.abs(r.appOff))))} min`);
}
const added = rows.filter(r => !tripKnown(r.trip)).length;
console.log(`\n${clock(now)}: ${rows.length} departures at ${stops.length} stops, ${used.size} bus routes, ${added} added trips`);
console.log(`timetable alone: median ${f(q(was.map(Math.abs), .5))} min off, 90% within ${f(q(was.map(Math.abs), .9))}, ${was.filter(x => x > 3).length} shown over 3 min too late, ${was.filter(x => Math.abs(x) >= 10).length} off by 10 or more`);
console.log(`the app now:     median ${f(q(abs, .5))} min off, 90% within ${f(q(abs, .9))}, ${rows.filter(r => r.appOff > 3).length} shown over 3 min too late, ${rows.filter(r => Math.abs(r.appOff) >= 10).length} off by 10 or more; missing ${missing.length}, live but not in the MBTA's file ${extra.length}`);
missing.slice(0, 5).forEach(m => console.log('  missing', m));
if (out) writeFileSync(out, JSON.stringify({ at: now, rows, missing }, null, 1));
const bad = [q(abs, .5) > MAX && 'median too high', late > .02 && 'too many times later than the MBTA says', gone > .05 && 'departures missing'].filter(Boolean);
console.log(bad.length ? `FAIL: ${bad.join(', ')}` : 'PASS');
process.exit(bad.length ? 1 : 0);
