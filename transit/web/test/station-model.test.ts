import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { buildModel, estimateSvgElements, faceShown, hull, isPseudoPlatform, ISO, labelFits, measuredPlateWidth, plateTextWidth, plateWidth, placeNodes, pointAlong, project, walkFractions } from '../src/plugins/station/model.ts';
import { findPlatform, shortestWalk, type StationData } from '../src/plugins/station/route.ts';
// State (the MBTA's own levels and pathways): Orange Line platforms on two floors, the Blue Line, seven entrances.
const state: StationData = JSON.parse(readFileSync(new URL('./fixtures/place-state.json', import.meta.url), 'utf8'));

test('every node gets a finite place; entrances and platforms keep their real spots', () => {
  const { pos, anchored } = placeNodes(state, 10);
  assert.equal(pos.length, state.nodes.length);
  for (const p of pos) for (const c of p) assert.ok(Number.isFinite(c));
  assert.ok(anchored.filter(Boolean).length >= 10);
  // State's entrances are within a couple of hundred metres of each other
  const ents = pos.filter((_, i) => state.nodes[i][3] === 'entrance');
  for (const a of ents) for (const b of ents) assert.ok(Math.hypot(a[0] - b[0], a[2] - b[2]) < 400);
  // floors stack by level: the lower Orange platform (Oak Grove, level -2) sits below the street
  const oak = findPlatform(state, 'place-state', 'Orange Line', 'Oak Grove');
  assert.ok(pos[oak][1] < 0 && pos[oak][1] === -2 * 10);
});

test('the dollhouse has floors, far walls, platforms with tracks, and a street outline', () => {
  const m = buildModel(state);
  const kinds = new Set(m.faces.map(f => f.kind));
  for (const k of ['floor', 'wall', 'platform', 'track', 'ground', 'house', 'stairs']) assert.ok(kinds.has(k), k);
  assert.ok(m.levels.some(l => l.street) && m.levels.length >= 3);
  assert.ok(m.marks.filter(x => x.kind === 'platform').length === 4);
  assert.ok(m.marks.filter(x => x.kind === 'entrance').length <= 7);
  assert.ok(m.radius > 20 && m.radius < 1000);
  assert.ok(m.segs.some(x => x.kind === 'special'), "State's rainbow hallway is drawn");
});

test('labels are kept inside the stage or dropped, and entrances cluster', () => {
  assert.equal(labelFits([2, 2, 100, 24]), true);
  assert.equal(labelFits([540, 2, 570, 24]), false);
  assert.equal(labelFits([10, 10, 100, 30], 560, 560, [[50, 0, 120, 40]]), false);
  const m = buildModel(state);
  assert.ok(m.marks.filter(x => x.kind === 'entrance').length < state.nodes.filter(n => n[3] === 'entrance').length);
});

test('plate widths cover the measured CSS text, including the long round-3 labels', () => {
  for (const text of ['~5 min walk', 'Winter Street concourse to Park Street', 'Commuter Rail Shuttle', 'The long walk to the Commuter Rail']) {
    assert.ok(plateWidth(text) >= plateTextWidth(text) + 10, text);
  }
  assert.ok(plateWidth('Red Line → Ashmont/Braintree', false, true) >= plateTextWidth('Red Line → Ashmont/Braintree') + 27);
});

test('browser-width injection expands plates and keeps the collision placer contract', () => {
  const wide = (text: string, size: number) => plateTextWidth(text, size) * 1.35;
  const labels = ['Red Line → Alewife', 'Green Line → Drop-off Only'];
  const boxes = labels.map((text, i) => {
    const w = measuredPlateWidth(text, false, true, wide);
    return [i * 250 + 2, 2, i * 250 + 2 + w, 24] as [number, number, number, number];
  });
  assert.ok(boxes.every((box, i) => box[2] - box[0] >= wide(labels[i], 15) + 27));
  assert.ok(boxes[0][2] <= boxes[1][0] || boxes[1][2] <= boxes[0][0]);
});

test('pseudo-platform detection includes drop-off and arrival-only rows', () => {
  const row = (line: string, toward: string) => ['', '', 0, 'platform', line, toward, 0, 0, 'place-test'] as StationData['nodes'][number];
  assert.equal(isPseudoPlatform(row('Green Line', 'Drop-off Only')), true);
  assert.equal(isPseudoPlatform(row('Silver Line', 'Arrival only')), true);
  assert.equal(isPseudoPlatform(row('Green Line', 'Park Street')), false);
});

test('the real South and North station data never renders shuttle pseudo-lines', () => {
  for (const id of ['place-sstat', 'place-north']) {
    const path = `/tmp/cm-st/${id}.json`;
    if (!existsSync(path)) continue;
    const data: StationData = JSON.parse(readFileSync(path, 'utf8'));
    assert.ok(data.nodes.some(n => isPseudoPlatform(n)), `${id} includes the real pseudo-line rows`);
    assert.equal(buildModel(data).marks.some(m => /shuttle/i.test(m.label)), false, `${id} shuttle mark filtered`);
  }
});

test('the default State model stays within the SVG budget', () => {
  assert.ok(estimateSvgElements(buildModel(state)) <= 700);
});

test('dollhouse walls: turning the view half way round swaps which walls stand', () => {
  const m = buildModel(state);
  const walls = m.faces.filter(f => f.wall);
  const a = walls.map(w => faceShown(w, ISO)), b = walls.map(w => faceShown(w, { ...ISO, az: ISO.az + Math.PI }));
  assert.ok(a.some(Boolean) && a.some(x => !x), 'some walls stand, some are cut away');
  walls.forEach((_, k) => assert.ok(a[k] !== b[k] || Math.abs(walls[k].wall![0] * Math.sin(ISO.az) + walls[k].wall![1] * Math.cos(ISO.az)) < 1e-6));
});

test('projection: higher is further up the screen, nearer the viewer is deeper', () => {
  const c: [number, number, number] = [0, 0, 0];
  assert.ok(project([0, 10, 0], ISO, c)[1] < project([0, 0, 0], ISO, c)[1]);
  const toward = [Math.sin(ISO.az), 0, Math.cos(ISO.az)];
  assert.ok(project([toward[0] * 10, 0, toward[2] * 10], ISO, c)[2] > project([0, 0, 0], ISO, c)[2]);
});

test('a walk between trains: fractions rise from 0, points lie on the walk', () => {
  const from = findPlatform(state, 'place-state', 'Orange Line', 'Forest Hills'), to = findPlatform(state, 'place-state', 'Blue Line', 'Bowdoin');
  const m = buildModel(state), path = shortestWalk(state, from, to)!;
  const at = walkFractions(state, m.pos, path);
  assert.equal(at[0], 0);
  for (let k = 1; k < at.length; k++) assert.ok(at[k] > at[k - 1] && at[k] < 1);
  assert.deepEqual(pointAlong(state, m.pos, path, from, 0), m.pos[from]);
  const end = pointAlong(state, m.pos, path, from, 1);
  m.pos[to].forEach((c, i) => assert.ok(Math.abs(c - end[i]) < 1e-6));
});

test('hull of a square with a point inside is the square', () => {
  assert.equal(hull([[0, 0], [10, 0], [10, 10], [0, 10], [5, 5]]).length, 4);
});

test('platforms snapped onto their track: State has Orange running north-south and Blue east-west, apart', () => {
  assert.ok(state.tracks && Object.keys(state.tracks).length === 4, 'the fixture carries the four snapped platforms');
  const m = buildModel(state);
  const orange = findPlatform(state, 'place-state', 'Orange Line', 'Forest Hills'), blue = findPlatform(state, 'place-state', 'Blue Line', 'Bowdoin');
  assert.equal(m.prov[orange], 'derived');
  assert.ok(m.prov.includes('official') && m.prov.includes('estimated'));
  const [oe, os] = state.tracks![orange].slice(2, 4) as number[], [be, bs] = state.tracks![blue].slice(2, 4) as number[];
  assert.ok(Math.abs(os) > 0.9 && Math.abs(be) > 0.9, 'Orange north-south, Blue east-west');
  assert.ok(Math.hypot(m.pos[orange][0] - m.pos[blue][0], m.pos[orange][2] - m.pos[blue][2]) > 3, 'no longer on one spot');
  assert.ok(m.segs.some(s => s.kind === 'hall' && s.dash), 'estimated hallways are dashed');
});

test('three primitives: Malden Center is a raised deck on a solid body with canopies (no stilts); Longwood is a street-level stop', () => {
  const malden: StationData = JSON.parse(readFileSync(new URL('./fixtures/place-mlmnl.json', import.meta.url), 'utf8'));
  const longwood: StationData = JSON.parse(readFileSync(new URL('./fixtures/place-lngmd.json', import.meta.url), 'utf8'));
  assert.equal(malden.kind, 'elevated'); assert.equal(longwood.kind, 'surface'); assert.equal(state.kind, 'under');
  const km = new Set(buildModel(malden).faces.map(f => f.kind)), kl = new Set(buildModel(longwood).faces.map(f => f.kind)), ks = new Set(buildModel(state).faces.map(f => f.kind));
  for (const k of ['deck', 'bank', 'canopy']) assert.ok(km.has(k), `Malden has ${k}`);
  assert.ok(!km.has('pier'), 'no piers: nothing on stilts');
  assert.ok(kl.has('platform') && (kl.has('street') || kl.has('road')), 'Longwood: low platforms in the street');
  for (const k of ['deck', 'bank', 'canopy', 'road']) assert.ok(!ks.has(k), `State has no ${k}`);
  // the deck stays a deck: under 20 m drawn, whatever the station's width
  assert.ok(Math.max(...buildModel(malden).faces.filter(f => f.kind === 'deck').flatMap(f => f.pts.map(p => p[1]))) < 20);
  const surface = buildModel(longwood);
  assert.ok(!surface.faces.some(f => f.kind === 'floor'), 'surface stop has no below-street slab');
  assert.ok(surface.levels.every(l => l.street), 'surface stop has no floating platform floor label');
});

test('OpenStreetMap: real tracks, outlines, busways, streets and the credit (owner 25 Dec: get the data right)', () => {
  const malden: StationData = JSON.parse(readFileSync(new URL('./fixtures/place-mlmnl.json', import.meta.url), 'utf8'));
  assert.ok(malden.osm && state.osm, 'fixtures carry OSM shapes');
  const mm = buildModel(malden), ms = buildModel(state);
  // Malden: the embankment is a solid bank, the bridges decks; never a pier
  assert.ok(mm.faces.some(f => f.kind === 'bank') && mm.faces.some(f => f.kind === 'deck'));
  assert.ok(!mm.faces.some(f => f.kind === 'pier'));
  // the busway platforms are OSM outlines: fewer made-up 12 x 3 m pads than bus berths
  const berthNodes = malden.nodes.filter(n => n[3] === 'platform' && (!n[4] || n[4] === 'Bus')).length;
  const pads = mm.faces.filter(f => f.kind === 'berth' && f.n?.[1] === 1).length;
  assert.ok(berthNodes > 0 && pads > 0);
  // State: the tunnels are drawn open at platform level (below the street), with the street names above
  assert.ok(ms.faces.some(f => f.kind === 'track' && f.pts.every(p => p[1] < 0)), 'tunnel track below the street');
  assert.ok(ms.names.length > 0 && ms.names.every(n => n.text), 'street names');
  assert.ok(ms.faces.some(f => f.kind === 'street' && f.stroke === 'none'));
  assert.match(ms.credit, /OpenStreetMap/);
  // no canopy in a tunnel
  assert.ok(!ms.faces.some(f => f.kind === 'canopy'));
});
