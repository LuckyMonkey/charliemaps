#!/usr/bin/env node
// What is wrong or missing in the station insides, station by station: run it after tools/build-stations.py.
//
//   node --experimental-strip-types tools/audit-stations.mjs GTFS_DIR STATIONS_DIR [--web ../web] [--json out.json] [--list kind]
//
// GTFS_DIR holds the unpacked levels, pathways, stops and facilities; STATIONS_DIR is what the builder wrote. The walks,
// steps and plates come from the page's own code (route.ts, model.ts, plates.ts), so a count here is what a rider meets.
// Every kind is counted for the whole system; the 15 stations with the most problems are listed below it.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const args = process.argv.slice(2), opt = name => { const i = args.indexOf(name); return i < 0 ? undefined : args.splice(i, 2)[1]; };
const web = path.resolve(opt('--web') ?? path.join(path.dirname(fileURLToPath(import.meta.url)), '../web')), json = opt('--json'), list = opt('--list');
const [gtfs, dir] = args;
if (!dir) { console.error('usage: audit-stations.mjs GTFS_DIR STATIONS_DIR [--web DIR] [--json FILE] [--list KIND]'); process.exit(2); }
const code = name => import(pathToFileURL(path.join(web, 'src/plugins/station', name)).href);
const R = await code('route.ts'), M = await code('model.ts'), L = await code('plates.ts');

function csv(file) {
  const text = readFileSync(path.join(gtfs, file), 'utf8').replace(/^\uFEFF/, ''), rows = [];
  let row = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) { if (c !== '"') cell += c; else if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; }
    else if (c === '"') quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell.replace(/\r$/, '')); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  const head = rows.shift();
  return rows.map(r => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])));
}
const stops = new Map(csv('stops.txt').map(s => [s.stop_id, s])), pathways = csv('pathways.txt'), facilities = csv('facilities.txt');
const stationOf = id => stops.get(id)?.parent_station ?? '';

const KINDS = {
  'no-map': 'rail station with no inside map (the feed has no pathways for it)',
  'level-unnamed': 'floor with no name, or only an id',
  'level-order': 'stairs the feed counts up that go down on our floors, or the other way',
  'level-missing': 'stop the feed gives no floor, drawn at the street',
  'steps-skip-stairs': 'walk over stairs that no step mentions',
  'level-street': 'floor drawn as Street that is not the street, or a street drawn under another name',
  'platform-no-direction': 'rail platform with no direction or track in its name',
  'platform-not-real': 'drop-off or exit-only platform offered as a place to board',
  'mover-nowhere': 'stairs, escalator or elevator from which no platform or exit can be reached',
  'exit-no-street': 'exit whose name has no street or place',
  'exit-only-unmarked': 'exit-only or entry-only door not marked as one',
  'pathway-dropped': 'pathway in the feed and not in our file',
  'pathway-cost': 'stairs timed wrongly (down costs nothing like up)',
  'facility-lost': 'elevator or escalator whose MBTA number is missing (outages cannot be matched)',
  'end-hidden': 'walk drawn on a phone without the name of its start or its end',
  'plate-hidden': 'name left out on a phone because it would cover another one',
  'route-platforms': 'two platforms with no walk between them',
  'route-exit': 'platform and exit with no walk between them',
  'route-leaves-gates': 'walk that goes through more fare gates than it has to',
  'steps-none': 'walk over 30 m with nothing between start and arrive',
  'steps-wrong-sign': 'step that names a sign pointing somewhere else',
  'steps-wrong-place': 'step that names a passage the walk does not use',
  'steps-repeat': 'the same step twice',
  'steps-unclear-end': 'start or arrival that does not say which platform',
};
const found = Object.fromEntries(Object.keys(KINDS).map(k => [k, []]));
const note = (kind, station, what) => found[kind].push([station, what]);

const inFile = new Set(), docs = new Map();
for (const f of readdirSync(dir)) if (f.startsWith('place-')) {
  const d = JSON.parse(readFileSync(path.join(dir, f), 'utf8'));
  docs.set(d.stations.join('+'), d);
}
// what the rider reads for a place: generic words alone do not say which exit it is
const VAGUE = /^(exit|entrance|parking|garage|busway|buses|street|lobby|station|elevator|stairs|escalator|ramp|north|south|east|west|main|pick-up|drop-off|platform|[\s,/()|\d-])+$/i;
const isMover = e => ['stairs', 'escalator', 'elevator'].includes(e[2]);
let pairs = 0, triangles = [], sizes = [];

for (const d of docs.values()) {
  const name = d.names.join(' + '), N = d.nodes, lvl = i => d.levels[N[i][2]];
  sizes.push(Buffer.byteLength(JSON.stringify(d)));
  const model = M.buildModel(d);
  triangles.push(model.faces.length + model.segs.length);
  const platforms = N.flatMap((n, i) => n[3] === 'platform' ? [i] : []), rail = platforms.filter(i => N[i][4] && !/^(Bus|.*Shuttle)$/.test(N[i][4]));
  const exits = N.flatMap((n, i) => n[3] === 'entrance' ? [i] : []);
  const notReal = i => /drop-?off only|exit only|arrival/i.test(N[i][5]);
  const offered = R.choosable ? new Set(R.choosable(d)) : new Set(platforms);
  for (const i of rail) {
    const label = M.platformLabel(N[i]);
    // a line's whole platform beside its own tracks ('Commuter Rail' and 'Track 1') needs no direction
    if (label === N[i][4] && !rail.some(j => j !== i && N[j][4] === N[i][4] && M.platformLabel(N[j]) !== label)) note('platform-no-direction', name, `${N[i][0]} ${N[i][5]}`);
    if (notReal(i) && offered.has(i)) note('platform-not-real', name, `${N[i][0]} ${N[i][5]}`);
  }
  for (const l of model.levels) {
    if (!l.name || /^level_/.test(l.name)) note('level-unnamed', name, `${l.value}`);
    const here = N.filter(n => d.levels[n[2]][1] === l.value), own = [...new Set(here.map(n => d.levels[n[2]][2]))];
    const streets = own.some(x => /street|avenue|broadway|road|median|plaza|independence/i.test(x)) || here.some(n => n[3] === 'entrance');
    if (here.length && l.name === 'Street' && !streets) note('level-street', name, `${l.value} is ${own.join(', ')}`);
    if (here.length && !/street|avenue|broadway|road|plaza/i.test(l.name) && own.some(x => /^(on )?street$/i.test(x))) note('level-street', name, `${l.value} ${l.name}: street too`);
  }
  if (!d.edges.length) {
    if (rail.some(i => !/Green|Mattapan/.test(N[i][4]))) note('no-map', name, d.id);
    continue;
  }
  const out = N.map(() => []), into = N.map(() => []);
  d.edges.forEach((e, k) => { out[e[0]].push(k); into[e[1]].push(k); inFile.add(`${N[e[0]][0]}>${N[e[1]][0]}>${e[2]}`); });
  const flood = (start, next, end) => { const seen = new Set(start), todo = [...start]; while (todo.length) for (const k of next[todo.pop()]) { const v = d.edges[k][end]; if (!seen.has(v)) { seen.add(v); todo.push(v); } } return seen; };
  const goal = i => N[i][3] === 'platform' || N[i][3] === 'entrance', goals = N.flatMap((_, i) => goal(i) ? [i] : []);
  const canLeave = flood(goals, into, 0), canArrive = flood(goals, out, 1);
  const movers = new Set();
  d.edges.forEach((e, k) => {
    if (!isMover(e)) return;
    if (!canLeave.has(e[1]) || !canArrive.has(e[0])) note('mover-nowhere', name, `${N[e[0]][0]} > ${N[e[1]][0]}`);
    if (e[2] !== 'stairs' && !e[7]) movers.add(`${Math.min(e[0], e[1])}-${Math.max(e[0], e[1])}`);
    const back = d.edges.find(x => x[0] === e[1] && x[1] === e[0] && x[2] === 'stairs');
    if (e[2] === 'stairs' && back && e[0] < e[1] && Math.max(e[4], back[4]) > 2 * Math.min(e[4], back[4])) note('pathway-cost', name, `${N[e[0]][0]}: ${e[4]} s one way, ${back[4]} s back`);
  });
  for (const k of movers) note('facility-lost', name, k.split('-').map(i => N[i][0]).join(' > '));
  for (const i of exits) {
    if (VAGUE.test(N[i][1]) || d.names.includes(N[i][1])) note('exit-no-street', name, N[i][1]);
    const one = !out[i].length ? 'exit only' : !into[i].length ? 'entry only' : '';
    if (one && !(R.exitNote && R.exitNote(d, i))) note('exit-only-unmarked', name, `${N[i][1]}: ${one}`);
  }
  // names that a phone cannot show at the first view
  const [W, H] = L.PHONE_STAGE;
  let at;
  if (L.frame) at = L.frame(model, W, H);
  else {                                                  // the camera before plates.ts had one, to measure old code
    const pts = model.faces.flatMap(f => f.pts.map(p => M.project(p, M.ISO, model.center))), x = pts.map(p => p[0]), y = pts.map(p => p[1]);
    const min = a => a.reduce((s, v) => Math.min(s, v)), max = a => a.reduce((s, v) => Math.max(s, v)), scale = Math.min((W - 60) / (max(x) - min(x)), (H - 70) / (max(y) - min(y)));
    at = { scale, ox: -(min(x) + max(x)) / 2 * scale, oy: -(min(y) + max(y)) / 2 * scale + 14 };
  }
  const P = p => { const q = M.project(p, M.ISO, model.center); return [W / 2 + at.ox + q[0] * at.scale, H / 2 + at.oy + q[1] * at.scale, q[2]]; };
  const plates = L.layPlates(model, P, 1, -1, -1, W, H);
  for (const l of plates.hidden) note('plate-hidden', name, l.text);
  // walks between everything a rider can choose
  const ends = [...platforms, ...exits].filter(i => !(notReal(i)));
  for (const a of ends) for (const b of ends) {
    if (a === b || (exits.includes(a) && exits.includes(b)) || (!N[a][4] && !N[b][4])) continue;
    if (!out[a].length || !into[b].length) continue;          // one-way doors and platforms with no pathway: counted above
    pairs++;
    const p = R.shortestWalk(d, a, b), both = rail.includes(a) && rail.includes(b), what = `${N[a][0]} > ${N[b][0]}`;
    if (!p) { note(both || (platforms.includes(a) && platforms.includes(b)) ? 'route-platforms' : 'route-exit', name, what); continue; }
    if (L.frame && R.choosable(d).includes(a) && R.choosable(d).includes(b)) {                                        // the picture the rider sees for this walk
      const walk = [a, ...p.map(k => d.edges[k][1])], pts = walk.map(i => model.pos[i]), f = L.frame(model, W, H, pts);
      const Q = v => { const q = M.project(v, M.ISO, model.center); return [W / 2 + f.ox + q[0] * f.scale, H / 2 + f.oy + q[1] * f.scale, q[2]]; };
      const drawn = L.layPlates(model, Q, 1, a, b, W, H, new Set(walk), false, pts);
      if (drawn.shown.filter(l => l.cls === 'sign on').length < 2) note('end-hidden', name, what);
    }
    const crosses = p.some(k => d.edges[k][2] === 'faregate');
    if (crosses) {
      const gates = q => q.filter(k => d.edges[k][2] === 'faregate').length;
      const fewest = R.shortestWalk({ ...d, edges: d.edges.map(e => e[2] === 'faregate' ? [e[0], e[1], e[2], e[3], e[4] + 1e5, ...e.slice(5)] : e) }, a, b);
      if (gates(fewest) < gates(p)) note('route-leaves-gates', name, what);
    }
    const metres = p.reduce((t, k) => t + d.edges[k][3], 0), steps = R.walkSteps(d, a, p, M.walkFractions(d, model.pos, p));
    const flights = p.filter(k => d.edges[k][2] === 'stairs' || d.edges[k][2] === 'escalator');
    if (flights.length && !steps.some(t => /stairs|escalator|steps/.test(t.text))) note('steps-skip-stairs', name, what);
    if (metres > 30 && steps.length <= 2) note('steps-none', name, `${what}, ${Math.round(metres)} m`);
    const texts = steps.map(t => t.text);
    if (texts.some((t, k) => k && texts.indexOf(t) < k)) note('steps-repeat', name, what);
    const end = N[b], start = N[a];
    for (const [n, t] of [[start, texts[0]], [end, texts[texts.length - 1]]])
      if (n[3] === 'platform' && n[4] && n[5] && !/Shuttle|Bus/.test(n[4]) && !n[5].split(/[\s/&-]+/).filter(w => (w.length > 2 || /^\d+$/.test(w)) && !/^(Commuter|Rail|Track)$/.test(w)).some(w => t.includes(w))) { note('steps-unclear-end', name, `${what}: ${t}`); break; }
    const atEnd = d.edges[p[p.length - 1]][5].toLowerCase();                 // a sign at the platform or door itself is always about it
    for (const t of steps) if (t.kind === 'signs' && !atEnd.replace(/\s+-\s+/g, ' ').includes(t.text.replace(/^Follow signs for |\.$/g, '').split(',')[0].replace(/\s+-\s+/g, ' ').toLowerCase())) {
      // a sign is right when it names the line, the direction, the track, the street or the way out
      const want = end[3] === 'entrance' ? [...end[1].split(/[\s,/|()]+/).filter(w => w.length > 3), 'Exit', 'Street', ...(end[1].match(/^\d+/) ? [`Exit ${end[1].match(/^\d+/)[0]}`] : [])]
        : [end[4], end[4].split(' ')[0], ...end[5].split(/[\s,/&-]+/).filter(w => w.length > 3), 'All trains', 'To trains', 'Trains', ...(!end[4] || /Shuttle/.test(end[4]) ? ['Bus', 'Shuttle'] : [])];
      if (!want.some(w => w && t.text.toLowerCase().includes(w.toLowerCase()))) { note('steps-wrong-sign', name, `${what}: ${t.text}`); break; }
    }
    const bad = steps.find(t => t.kind === 'special' && ((/Downtown Crossing|Park Street/.test(t.text) && N[a][8] === N[b][8]) || (/long (walk|passage)/i.test(t.text) && !p.some(k => d.edges[k].slice(0, 2).some(i => /subway end of passageway/i.test(N[i][1])))) || /and shops/.test(t.text)));
    if (bad) note('steps-wrong-place', name, `${what}: ${bad.text}`);
  }
}
const levelAt = new Map();
for (const d of docs.values()) for (const n of d.nodes) levelAt.set(n[0], d.levels[n[2]]);
for (const p of pathways) {
  const a = levelAt.get(p.from_stop_id), b = levelAt.get(p.to_stop_id), n = Number(p.stair_count), where = stops.get(stationOf(p.from_stop_id))?.stop_name ?? '?';
  if (a && b && n && a[1] !== b[1] && (n > 0) !== (b[1] > a[1])) note('level-order', where, p.pathway_name);
  if (p.pathway_mode === '1' && a && b && !stops.get(p.from_stop_id).level_id && a[0] !== b[0]) note('level-missing', where, p.from_stop_id);
}
const MODE = { 1: 'walk', 2: 'stairs', 3: 'moving', 4: 'escalator', 5: 'elevator', 6: 'faregate', 7: 'exitgate' };
for (const p of pathways) if (!inFile.has(`${p.from_stop_id}>${p.to_stop_id}>${MODE[p.pathway_mode]}`)) note('pathway-dropped', stops.get(stationOf(p.from_stop_id))?.stop_name ?? '?', p.pathway_id);

const inside = [...docs.values()].filter(d => d.edges.length).length, kb = b => `${(b / 1024).toFixed(1)} KiB`, mean = a => a.reduce((s, v) => s + v, 0) / a.length;
console.log(`${docs.size} station files (${inside} with an inside), ${pathways.length} pathways, ${facilities.filter(f => /^(elevator|escalator)$/.test(f.facility_type)).length} elevators and escalators, ${pairs} walks tried`);
console.log(`data ${kb(sizes.reduce((s, v) => s + v, 0))}, mean ${kb(mean(sizes))}, largest ${kb(Math.max(...sizes))}; shapes drawn: mean ${Math.round(mean(triangles))}, most ${Math.max(...triangles)}\n`);
for (const [k, what] of Object.entries(KINDS)) console.log(`${String(found[k].length).padStart(6)}  ${String(new Set(found[k].map(x => x[0])).size).padStart(3)} stations  ${k.padEnd(22)} ${what}`);
// worst: walk problems are counted per station as a share of its own walks' kinds, so a station with many platforms does not win by size alone
const score = new Map();
for (const [k, rows] of Object.entries(found)) {
  const per = new Map();
  for (const [s] of rows) per.set(s, (per.get(s) ?? 0) + 1);
  for (const [s, n] of per) { const t = score.get(s) ?? { points: 0, kinds: [] }; t.points += 1 + Math.log2(n); t.kinds.push(`${k} ${n}`); score.set(s, t); }
}
console.log('\nThe 15 worst (one point for each kind, more for many of it):');
for (const [s, t] of [...score].sort((a, b) => b[1].points - a[1].points).slice(0, 15)) console.log(`${t.points.toFixed(1).padStart(6)}  ${s}: ${t.kinds.join(', ')}`);
if (list) { console.log(`\n${list}:`); for (const [s, w] of found[list]) console.log(`  ${s}: ${w}`); }
if (json) writeFileSync(json, JSON.stringify(Object.fromEntries(Object.entries(found).map(([k, v]) => [k, v]))));
