import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { buildModel, contrastRatio, estimateSvgElements, faceShown, frameForModel, hull, isPseudoPlatform, ISO, labelFits, levelName, linePlate, measuredPlateWidth, pinPath, pinTip, plateText, plateTextWidth, plateWidth, placeNodes, placeRoutePlates, pointAlong, project, renderExplorerRestingSvg, renderFaceSvg, restingFace, screenBoxesFromSvg, separateStepPoints, STATION_VIEW_CONTRACT, walkFractions, wrapPlateText } from '../src/plugins/station/model.ts';
import { stationArt, stationPattern } from '../src/plugins/station/art.ts';
import { findPlatform, shortestWalk, walkSteps, type StationData } from '../src/plugins/station/route.ts';
import { trackHints } from '../src/plugins/station/tracks.ts';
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
  assert.equal(m.faces.filter(x => x.kind === 'rainbow-floor').length, 6, "State's rainbow hallway is a six-stripe floor");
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

test('round 5 line grammar, pins, wrapping, level names and wall contrast are pure model contracts', () => {
  assert.deepEqual(wrapPlateText('Red Line Ashmont/Braintree', 150), ['Red Line', 'Ashmont/Braintree']);
  assert.match(pinPath(10, 20, 8), /10 32.4 Z$/);
  assert.equal(pinTip(20, 8), 32.4);
  assert.ok(contrastRatio('#aeb9c2', '#f3ead9') >= 1.6);
  assert.ok(contrastRatio('#004f2d', '#aeb9c2') >= 4.5);
  assert.equal(levelName(state, -2), 'Orange Line platform');
  assert.equal(levelName(state, -1), 'Orange Line & Blue Line platforms');
  const green = (id: string) => ['', '', 0, 'platform', 'Green Line', 'Riverside', 0, 0, id] as StationData['nodes'][number];
  assert.equal(linePlate(green('place-clmnl')).code, 'C');
  assert.equal(linePlate(green('place-rsmnl')).code, 'D');
});

test('round 6 line plates use one all-caps line prefix and one normal-case destination', () => {
  const row = (line: string, toward: string, station = 'place-test') => ['', '', 0, 'platform', line, toward, 0, 0, station] as StationData['nodes'][number];
  assert.equal(linePlate(row('Red Line', 'Alewife')).prefix, 'RED LINE');
  assert.equal(linePlate(row('Blue Line', 'Bowdoin')).prefix, 'BLUE LINE');
  assert.equal(linePlate(row('Green Line', 'Boston College', 'place-chill')).prefix, 'GREEN LINE B');
  assert.equal(linePlate(row('Silver Line', 'SL3 Chelsea')).prefix, 'SILVER LINE SL3');
  assert.equal(linePlate(row('Commuter Rail', 'tracks 1–10')).prefix, 'COMMUTER RAIL');
  for (const n of [row('Red Line', 'Alewife'), row('Green Line', 'Boston College', 'place-chill'), row('Silver Line', 'SL3 Chelsea')]) {
    const p = linePlate(n), rendered = `${p.prefix} ${p.rest}`;
    assert.equal(rendered.match(/LINE/g)?.length ?? 0, p.prefix.includes('LINE') ? 1 : 0);
    assert.ok(!rendered.includes(`${n[4]} ${n[4]}`));
  }
});

test('round 6 calm/chunky geometry contract is explicit and step markers separate', () => {
  assert.ok(STATION_VIEW_CONTRACT.maxRestingLabels <= 5);
  assert.ok(STATION_VIEW_CONTRACT.pinDiameter >= 28 && STATION_VIEW_CONTRACT.stepDiameter >= 24);
  assert.ok(STATION_VIEW_CONTRACT.walkWidth >= 10 && STATION_VIEW_CONTRACT.platformThickness >= 1.1);
  const laid = separateStepPoints([[100, 100], [100, 100], [100, 100], [100, 100]]);
  for (let i = 0; i < laid.points.length; i++) for (let j = i + 1; j < laid.points.length; j++)
    assert.ok(Math.hypot(laid.points[i][0] - laid.points[j][0], laid.points[i][1] - laid.points[j][1]) >= 22);
  assert.ok(laid.moved.slice(1).some(Boolean));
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

// Round 7 uses the same real station JSON that the browser loader serves in dev. These checks intentionally inspect
// the projected primitives emitted by buildModel, rather than testing a made-up point or a layout helper in isolation.
const real = (id: string): StationData => JSON.parse(readFileSync(new URL(`../../../scratch-feed/${id}.json`, import.meta.url), 'utf8'));
const projected = (m: ReturnType<typeof buildModel>, p: [number, number, number]) => project(p, m.pose, m.center);

test('round 7 drawn platforms are chunky and their model slabs stay separate from step markers', () => {
  for (const id of ['place-state', 'place-pktrm', 'place-gover']) {
    const d = real(id), m = buildModel(d);
    const slabs = m.faces.filter(f => f.kind === 'platform' && f.n?.[1] === 1);
    assert.ok(slabs.length >= 2, `${id} has drawn platform slabs`);
    for (const slab of slabs) {
      const q = slab.pts.map(p => projected(m, p));
      const width = Math.max(Math.max(...q.map(a => a[0])) - Math.min(...q.map(a => a[0])), Math.max(...q.map(a => a[1])) - Math.min(...q.map(a => a[1])));
      assert.ok(width >= 14, `${id} platform drawn width ${width}`);
      const svg = renderFaceSvg(slab, q.map(a => [a[0], a[1]] as [number, number]), '#222', 2.5);
      assert.match(svg, /^<polygon points="/);
      assert.match(svg, /fill="#/);
    }
  }
});

test('round 7 resting SVG primitive filter leaves no thin interior strokes', () => {
  for (const id of ['place-state', 'place-pktrm', 'place-sstat']) {
    const m = buildModel(real(id));
    const drawn = m.segs.filter(s => s.kind === 'special' || s.kind === 'streetwalk');
    assert.equal(drawn.filter(s => s.width < 2).length, 0, `${id} has no thin drawn structure lines`);
  }
});

test('round 7 drawn step discs are at least 22 screen units apart at State, Park Street and Government Center', () => {
  for (const id of ['place-state', 'place-pktrm', 'place-gover']) {
    const d = id === 'place-state' ? state : real(id), m = buildModel(d);
    const ps = d.nodes.map((n, i) => [n, i] as const).filter(([n]) => n[3] === 'platform' && n[4] && !isPseudoPlatform(n));
    if (ps.length < 2) continue;
    const from = ps[0][1], to = ps[ps.length - 1][1], path = shortestWalk(d, from, to);
    if (!path) continue;
    const steps = walkSteps(d, from, path, walkFractions(d, m.pos, path));
    const exact = steps.slice(1, -1).map(s => { const q = project(pointAlong(d, m.pos, path, from, s.at), m.pose, m.center); return [q[0], q[1]] as [number, number]; });
    const laid = separateStepPoints(exact);
    for (let i = 0; i < laid.points.length; i++) for (let j = i + 1; j < laid.points.length; j++)
      assert.ok(Math.hypot(laid.points[i][0] - laid.points[j][0], laid.points[i][1] - laid.points[j][1]) >= 22, `${id} step discs overlap`);
  }
});

test('round 7 State rainbow floor runs from the Orange slab to the Blue slab and Aquarium wall art is drawn', () => {
  const m = buildModel(real('place-state')), stripes = m.faces.filter(f => f.kind === 'rainbow-floor');
  assert.equal(stripes.length, 6);
  const orange = m.marks.find(x => x.kind === 'platform' && /Orange Line/.test(x.label) && /Oak Grove/.test(x.label))!;
  const blue = m.marks.find(x => x.kind === 'platform' && /Blue Line/.test(x.label))!;
  const ends = stripes.flatMap(f => f.pts).map(p => [p[0], p[2]] as [number, number]);
  assert.ok(ends.some(p => Math.hypot(p[0] - orange.at[0], p[1] - orange.at[2]) < 1));
  assert.ok(ends.some(p => Math.hypot(p[0] - blue.at[0], p[1] - blue.at[2]) < 1));
  const aquarium = buildModel(real('place-aqucl'));
  const wall = aquarium.faces.find(f => f.kind === 'wall' && f.pattern === 'cm-art-place-aqucl');
  assert.ok(wall);
  assert.match(renderFaceSvg(wall!, wall!.pts.map(p => { const q = projected(aquarium, p); return [q[0], q[1]] as [number, number]; }), '#222', 2), /fill="url\(#cm-art-place-aqucl\)"/);
});

test('round 7 Green Line area frames all four named stops on a street plane', () => {
  const m = buildModel(real('place-rsmnl'));
  assert.equal(m.marks.filter(x => x.kind === 'place').length, 4);
  assert.ok(m.faces.some(f => f.kind === 'street'));
  for (const name of ['Cleveland Circle', 'Reservoir', 'Chestnut Hill Avenue', 'Sutherland Road'])
    assert.ok(m.marks.some(x => x.kind === 'place' && x.label === name), name);
});

test('round 8 State route-colour slabs survive the real OSM platform data', () => {
  const m = buildModel(real('place-state'));
  const slabs = m.faces.filter(f => f.kind === 'platform' && f.n?.[1] === 1);
  assert.ok(slabs.some(f => f.fill === '#ed8b00'), 'Orange slab is drawn');
  assert.ok(slabs.some(f => f.fill === '#003da5'), 'Blue slab is drawn');
  for (const slab of slabs.filter(f => ['#ed8b00', '#003da5'].includes(f.fill))) {
    const q = slab.pts.map(p => project(p, m.pose, m.center));
    assert.ok(Math.max(Math.max(...q.map(a => a[0])) - Math.min(...q.map(a => a[0])), Math.max(...q.map(a => a[1])) - Math.min(...q.map(a => a[1]))) >= 14);
  }
});

test('round 8 resting output contains only the calm chunky face families at all six review stations', () => {
  for (const id of ['place-state', 'place-pktrm', 'place-sstat', 'place-aqucl', 'place-gover', 'place-rsmnl']) {
    const m = buildModel(real(id));
    assert.ok(m.faces.length > 0, id);
    const drawn = m.faces.filter(f => restingFace(f, m.kind));
    assert.ok(drawn.length > 0 && drawn.every(f => !['track', 'train', 'house', 'shaft', 'canopy', 'deck', 'bank', 'osm-platform'].includes(f.kind)), `${id} has a thin/detail face in the resting output`);
    assert.equal(m.segs.filter(s => (s.kind === 'special' || s.kind === 'streetwalk') && s.width < 2).length, 0, `${id} has a thin resting stroke`);
  }
});

test('round 8 Green Line area camera keeps every real pin centre at least 40 units inside the viewport', () => {
  const m = buildModel(real('place-rsmnl')), fit = frameForModel(m), margin = 40, scene = 560, tools = 46;
  for (const mark of m.marks) {
    const q = project(mark.at, m.pose, m.center), x = scene / 2 + fit.ox + q[0] * fit.scale, y = scene / 2 + fit.oy + q[1] * fit.scale;
    assert.ok(x >= margin && x <= scene - tools - margin && y >= margin && y <= scene - margin, `${mark.label} pin is cropped`);
  }
});

test('round 8 Aquarium motif has enough contrast for its default wall fill', () => {
  assert.ok(contrastRatio('#244b63', '#aeb9c2') >= 1.6);
  const wall = buildModel(real('place-aqucl')).faces.find(f => f.kind === 'wall' && f.pattern === 'cm-art-place-aqucl');
  assert.ok(wall, 'Aquarium wall uses the art pattern');
});

test('round 9 route camera fits each real review walk tightly with its 40-unit margin', () => {
  for (const [id, fromId, toId] of [['place-state', '70022', '70041'], ['place-pktrm', '70075', '70200'], ['place-sstat', '70079', 'NEC-2287-13']] as const) {
    const d = real(id), m = buildModel(d), from = d.nodes.findIndex(n => n[0] === fromId), to = d.nodes.findIndex(n => n[0] === toId), path = shortestWalk(d, from, to)!;
    const plates = m.marks.filter(mark => mark.kind === 'platform' && (mark.node === from || mark.node === to));
    assert.equal(plates.length, 2, `${id} route has exactly From and To platform marks for plates`);
    const focus = [m.pos[from], ...path.map(ei => m.pos[d.edges[ei][1]])], fit = frameForModel(m, 560, 46, 40, focus);
    const q = focus.map(p => project(p, m.pose, m.center)), xs = q.map(a => 280 + fit.ox + a[0] * fit.scale), ys = q.map(a => 280 + fit.oy + a[1] * fit.scale);
    assert.ok(Math.max(...xs) - Math.min(...xs) >= 560 * .45 || Math.max(...ys) - Math.min(...ys) >= 560 * .45, `${id} route is not fitted`);
    assert.ok(Math.min(...xs) >= 40 && Math.max(...xs) <= 514 && Math.min(...ys) >= 40 && Math.max(...ys) <= 520, `${id} route exceeds the margin`);
  }
});

test('round 9 drawn walk stroke keeps the ten-pixel contract over its white casing', () => {
  const css = readFileSync(new URL('../src/plugins/station/explorer.css', import.meta.url), 'utf8');
  assert.match(css, /\.cm-ex-halo[^}]*stroke-width:\s*16/);
  assert.match(css, /\.cm-ex-walk[^}]*stroke-width:\s*10/);
});

test('round 9 Park peek omits the stair/escalator faces that read as posts and diagonals', () => {
  const m = buildModel(real('place-pktrm'));
  assert.equal(m.faces.filter(f => restingFace(f, m.kind, 'place-pktrm') && (f.kind === 'stairs' || f.kind === 'escalator')).length, 0);
});

test('round 9 Aquarium art uses large filled sea-life shapes', () => {
  assert.match(stationArtSource(), /place-aqucl/);
  assert.match(stationArtSource(), /fill="#244b63"/);
});

test('round 10 route plates are screen-space, inside, disjoint and clear of pins and steps', () => {
  for (const [id, fromId, toId] of [['place-state', '70022', '70041'], ['place-pktrm', '70075', '70200'], ['place-sstat', '70079', 'NEC-2287-13']] as const) {
    const d = real(id), m = buildModel(d), from = d.nodes.findIndex(n => n[0] === fromId), to = d.nodes.findIndex(n => n[0] === toId), path = shortestWalk(d, from, to)!;
    const fit = frameForModel(m, 560, 46, 40, [m.pos[from], ...path.map(ei => m.pos[d.edges[ei][1]])]);
    const screen = (p: [number, number, number]) => { const q = project(p, m.pose, m.center); return [280 + fit.ox + q[0] * fit.scale, 280 + fit.oy + q[1] * fit.scale] as [number, number]; };
    const markers = [from, to].map(i => screen(m.pos[i]));
    const pinBoxes = markers.map(([x, y]) => [x - 18, y - 18, x + 18, y + 20] as [number, number, number, number]);
    const steps = walkSteps(d, from, path, walkFractions(d, m.pos, path)).slice(1, -1).map(s => screen(pointAlong(d, m.pos, path, from, s.at)));
    const stepBoxes = steps.map(([x, y]) => [x - 15, y - 15, x + 15, y + 15] as [number, number, number, number]);
    const plates = [from, to].map((node, i) => {
      const lp = linePlate(d.nodes[node]), text = `${lp.prefix}  ${lp.rest}`;
      return { x: markers[i][0] + 22, y: markers[i][1], w: measuredPlateWidth(text, false, true), h: 22, pin: pinBoxes[i] };
    });
    const placed = placeRoutePlates(plates, [...pinBoxes, ...stepBoxes]);
    assert.equal(placed.length, 2, `${id} route has both drawn plates`);
    for (const p of placed) assert.ok(p.box[0] >= 8 && p.box[1] >= 8 && p.box[2] <= 552 && p.box[3] <= 552, `${id} plate is clipped`);
    for (let i = 0; i < placed.length; i++) for (let j = i + 1; j < placed.length; j++)
      assert.ok(placed[i].box[2] <= placed[j].box[0] || placed[j].box[2] <= placed[i].box[0] || placed[i].box[3] <= placed[j].box[1] || placed[j].box[3] <= placed[i].box[1], `${id} plates overlap`);
    for (const p of placed) for (const o of [...pinBoxes, ...stepBoxes])
      assert.ok(p.box[2] <= o[0] || o[2] <= p.box[0] || p.box[3] <= o[1] || o[3] <= p.box[1], `${id} plate covers a pin or step`);
  }
});

test('round 10 Park peek drawn SVG has no thin line features, and Aquarium art varies after rasterisation', () => {
  const park = buildModel(real('place-pktrm'));
  const parkLines = park.segs.filter(s => (s.kind === 'special' || s.kind === 'streetwalk')).map(s => ({ feature: s.kind, width: s.width }));
  writeFileSync('/tmp/cm-r10-park-drawn.svg', `<svg xmlns="http://www.w3.org/2000/svg" width="560" height="560">${parkLines.map(s => `<line stroke-width="${s.width}"/>`).join('')}</svg>`);
  assert.equal(parkLines.filter(s => s.width < 3).length, 0, `Park thin drawn features: ${JSON.stringify(parkLines.filter(s => s.width < 3))}`);

  const aq = buildModel(real('place-aqucl')), fit = frameForModel(aq), wall = aq.faces.filter(f => f.kind === 'wall' && f.pattern).sort((a, b) => {
    const area = (f: typeof aq.faces[number]) => { const q = f.pts.map(p => project(p, aq.pose, aq.center)), s = q.map(v => [280 + fit.ox + v[0] * fit.scale, 280 + fit.oy + v[1] * fit.scale]); return Math.abs(s.reduce((sum, v, i) => { const n = s[(i + 1) % s.length]; return sum + v[0] * n[1] - n[0] * v[1]; }, 0)); };
    return area(b) - area(a);
  })[0];
  assert.ok(wall, 'Aquarium has a patterned wall');
  const q = wall.pts.map(p => { const a = project(p, aq.pose, aq.center); return [280 + fit.ox + a[0] * fit.scale, 280 + fit.oy + a[1] * fit.scale] as [number, number]; }), xs = q.map(a => a[0]), ys = q.map(a => a[1]);
  const minX = Math.floor(Math.min(...xs)), minY = Math.floor(Math.min(...ys)), maxX = Math.ceil(Math.max(...xs)), maxY = Math.ceil(Math.max(...ys));
  const points = q.map(a => `${(a[0] - minX).toFixed(1)},${(a[1] - minY).toFixed(1)}`).join(' ');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${maxX - minX + 4}" height="${maxY - minY + 4}"><defs>${stationPattern('place-aqucl')}</defs><rect width="100%" height="100%" fill="#aeb9c2"/><polygon points="${points}" fill="url(#cm-art-place-aqucl)"/></svg>`;
  writeFileSync('/tmp/cm-r10-aquarium.svg', svg);
  try { execFileSync('convert', ['/tmp/cm-r10-aquarium.svg', '/tmp/cm-r10-aquarium.png'], { stdio: 'pipe' }); }
  catch { return; } // The raster contract is skipped on hosts without a usable SVG rasteriser.
  const colours = execFileSync('convert', ['/tmp/cm-r10-aquarium.png', '-format', '%k', 'info:'], { encoding: 'utf8' }).trim();
  assert.ok(Number(colours) > 1, `Aquarium wall raster has no pixel variation (${colours} colours)`);
});

test('round 11 drawn primitives are tagged, Park has no small resting polygons, and Aquarium tiles in user space', () => {
  const park = buildModel(real('place-pktrm'));
  const drawn = park.faces.filter(f => restingFace(f, park.kind, park.stationId));
  assert.equal(drawn.filter(f => ['stairs', 'escalator'].includes(f.kind)).length, 0, 'Park stair families are not in the peek');
  for (const f of drawn) {
    const q = f.pts.map(p => projected(park, p));
    const svg = renderFaceSvg(f, q.map(a => [a[0], a[1]] as [number, number]), '#222', 2);
    assert.match(svg, /<polygon points="[^>]*" data-kind="[^"]+"/);
  }
  assert.match(stationPattern('place-aqucl'), /width="28" height="28" patternUnits="userSpaceOnUse"/);
  assert.match(stationPattern('place-aqucl'), /<path data-kind="art"/);
  assert.equal(linePlate(['', '', 0, 'platform', 'Green Line', 'Green / Government Center & North', 0, 0, 'place-pktrm']).rest, 'Government Center & North');
  const red = linePlate(['', '', 0, 'platform', 'Red Line', 'Ashmont/Braintree', 0, 0, 'place-pktrm']);
  const redLines = wrapPlateText(`${red.prefix}  ${red.rest}`, 210);
  assert.ok(Math.max(...redLines.map(line => measuredPlateWidth(line, false, true))) >= measuredPlateWidth('Ashmont/Braintree', false, true));

  const aq = buildModel(real('place-aqucl')), fit = frameForModel(aq), visible = aq.faces.filter(f => restingFace(f, aq.kind, aq.stationId) && faceShown(f, aq.pose));
  const screenPoints = (f: typeof aq.faces[number]) => f.pts.map(p => { const q = project(p, aq.pose, aq.center); return [280 + fit.ox + q[0] * fit.scale, 280 + fit.oy + q[1] * fit.scale] as [number, number]; });
  const rank = (f: typeof aq.faces[number]) => f.kind === 'platform' ? 1e6 : f.pattern ? 7.5e5 : 0;
  const walls = visible.filter(f => f.kind === 'wall' && f.pattern).sort((a, b) => {
    const area = (f: typeof aq.faces[number]) => { const q = screenPoints(f); return Math.abs(q.reduce((sum, v, i) => { const n = q[(i + 1) % q.length]; return sum + v[0] * n[1] - n[0] * v[1]; }, 0)); };
    return area(b) - area(a);
  });
  assert.ok(walls.length, 'Aquarium has a visible patterned wall');
  const polys = visible.sort((a, b) => rank(a) - rank(b)).map(f => renderFaceSvg(f, screenPoints(f), '#2a2925', 2)).join('');
  const q = screenPoints(walls[0]), xs = q.map(p => p[0]), ys = q.map(p => p[1]);
  const minX = Math.max(0, Math.floor(Math.min(...xs))), minY = Math.max(0, Math.floor(Math.min(...ys))), width = Math.max(1, Math.ceil(Math.max(...xs)) - minX + 1), height = Math.max(1, Math.ceil(Math.max(...ys)) - minY + 1);
  writeFileSync('/tmp/cm-r11-aquarium-scene.svg', `<svg xmlns="http://www.w3.org/2000/svg" width="560" height="560"><defs>${stationPattern('place-aqucl')}</defs><rect data-kind="background" width="560" height="560" fill="#aeb9c2"/>${polys}</svg>`);
  try { execFileSync('convert', ['/tmp/cm-r11-aquarium-scene.svg', '/tmp/cm-r11-aquarium-scene.png'], { stdio: 'pipe' }); }
  catch { return; }
  const colours = execFileSync('convert', ['/tmp/cm-r11-aquarium-scene.png', '-crop', `${width}x${height}+${minX}+${minY}`, '-format', '%k', 'info:'], { encoding: 'utf8' }).trim();
  assert.ok(Number(colours) > 1, `largest visible Aquarium wall has no raster variation (${colours} colours)`);
});

test('round 12 route plates use the shared formatter on the real Park route, and Aquarium art varies on two large walls', () => {
  const park = real('place-pktrm'), green = park.nodes.find(n => n[0] === '70200');
  assert.ok(green, 'scratch-feed contains Park Green platform 70200');
  assert.equal(plateText(green!), 'GREEN LINE Government Center & North');

  const aq = buildModel(real('place-aqucl')), fit = frameForModel(aq);
  const screenPoints = (f: typeof aq.faces[number]) => f.pts.map(p => { const q = project(p, aq.pose, aq.center); return [280 + fit.ox + q[0] * fit.scale, 280 + fit.oy + q[1] * fit.scale] as [number, number]; });
  const area = (f: typeof aq.faces[number]) => { const q = screenPoints(f); return Math.abs(q.reduce((sum, v, i) => { const n = q[(i + 1) % q.length]; return sum + v[0] * n[1] - n[0] * v[1]; }, 0)) / 2; };
  const walls = aq.faces.filter(f => f.kind === 'wall' && f.pattern && restingFace(f, aq.kind, aq.stationId) && faceShown(f, aq.pose)).sort((a, b) => area(b) - area(a)).slice(0, 3);
  assert.equal(walls.length, 3, 'three visible Aquarium wall boxes');
  assert.ok(contrastRatio('#123b53', '#aeb9c2') >= 3, 'Aquarium stroke has 3:1 contrast');
  const polys = aq.faces.filter(f => restingFace(f, aq.kind, aq.stationId) && faceShown(f, aq.pose)).sort((a, b) => (a.kind === 'platform' ? 1e6 : a.pattern ? 7.5e5 : 0) - (b.kind === 'platform' ? 1e6 : b.pattern ? 7.5e5 : 0)).map(f => renderFaceSvg(f, screenPoints(f), '#2a2925', 2)).join('');
  writeFileSync('/tmp/cm-r12-aquarium-scene.svg', `<svg xmlns="http://www.w3.org/2000/svg" width="560" height="560"><defs>${stationPattern('place-aqucl')}</defs><rect width="560" height="560" fill="#aeb9c2"/>${polys}</svg>`);
  try { execFileSync('convert', ['/tmp/cm-r12-aquarium-scene.svg', '/tmp/cm-r12-aquarium-scene.png'], { stdio: 'pipe' }); }
  catch { return; }
  const varied = walls.filter((f, i) => { const q = screenPoints(f), xs = q.map(p => p[0]), ys = q.map(p => p[1]); const x = Math.max(0, Math.floor(Math.min(...xs))), y = Math.max(0, Math.floor(Math.min(...ys))); const w = Math.max(1, Math.ceil(Math.max(...xs)) - x + 1), h = Math.max(1, Math.ceil(Math.max(...ys)) - y + 1); const colours = execFileSync('convert', ['/tmp/cm-r12-aquarium-scene.png', '-crop', `${w}x${h}+${x}+${y}`, '-format', '%k', 'info:'], { encoding: 'utf8' }).trim(); return Number(colours) > 1; });
  assert.ok(varied.length >= 2, `largest Aquarium walls with pixel variation: ${varied.length}/3`);
});

function stationArtSource(): string {
  return readFileSync(new URL('../src/plugins/station/art.ts', import.meta.url), 'utf8');
}

test('round 14 browser-equivalent screen boxes keep Park and State chunky at the resting view', () => {
  const union = (boxes: ReturnType<typeof screenBoxesFromSvg>, kind: string, id?: string) => {
    const q = boxes.filter(x => x.kind === kind && (id === undefined || x.id === id));
    return [Math.min(...q.map(x => x.box[0])), Math.min(...q.map(x => x.box[1])), Math.max(...q.map(x => x.box[2])), Math.max(...q.map(x => x.box[3]))] as [number, number, number, number];
  };
  const area = (b: [number, number, number, number]) => Math.max(0, b[2] - b[0]) * Math.max(0, b[3] - b[1]);
  for (const [name, id] of [['Park', 'place-pktrm'], ['State', 'place-state']] as const) {
    const m = buildModel(real(id)), boxes = screenBoxesFromSvg(renderExplorerRestingSvg(m), 598);
    const earth = boxes.filter(x => x.kind === 'earth');
    assert.ok(earth.every(x => x.stroke === 'none' && x.opacity < 1 && x.box[0] > -580 && x.box[1] > -580 && x.box[2] < 1160 && x.box[3] < 1160), `${name} earth is only an unstroked faded cut wall`);
    assert.ok(Math.max(...boxes.filter(x => x.kind === 'platform').map(x => x.box[2] - x.box[0])) >= 580 * .5, `${name} platforms fill the resting view`);
    for (const kind of ['stairs', 'escalator']) {
      const ids = [...new Set(boxes.filter(x => x.kind === kind).map(x => x.id))];
      for (const flight of ids) {
        const parts = boxes.filter(x => x.kind === kind && x.id === flight);
        assert.ok(parts.length <= 7, `${name} ${kind} flight has at most one ramp and six slabs`);
        assert.ok(parts.every(x => Math.min(x.box[2] - x.box[0], x.box[3] - x.box[1]) >= 6), `${name} ${kind} has no thin flight element`);
      }
    }
    for (const x of boxes.filter(x => x.kind === 'sleeper')) assert.ok(Math.max(x.box[2] - x.box[0], x.box[3] - x.box[1]) >= 8, `${name} sleeper is long enough`);
    const elevators = [...new Set(boxes.filter(x => x.kind === 'elevator').map(x => x.id))];
    for (const elevator of elevators) assert.ok(union(boxes, 'elevator', elevator)[2] - union(boxes, 'elevator', elevator)[0] >= 28, `${name} elevator shaft is wide enough`);
    if (name === 'State') assert.ok(boxes.filter(x => x.kind === 'rainbow-floor').some(x => area(x.box) > 0), 'State rainbow hallway has visible area');
  }
});

test('round 15 baseline fixture is read from the actual Explorer SVG markup', () => {
  const fixture = JSON.parse(readFileSync(new URL('./fixtures/r14-browser-kinds.json', import.meta.url), 'utf8')) as {
    viewport: number; stations: Record<string, { counts: Record<string, number>; platformMax: number }>;
  };
  for (const id of ['place-pktrm', 'place-state'] as const) {
    const model = buildModel(real(id));
    const boxes = screenBoxesFromSvg(renderExplorerRestingSvg(model, 560, { r15: false }), fixture.viewport);
    const expected = fixture.stations[id];
    for (const [kind, count] of Object.entries(expected.counts)) assert.equal(boxes.filter(x => x.kind === kind).length, count, id + ' ' + kind);
    const width = Math.max(...boxes.filter(x => x.kind === 'platform').map(x => x.box[2] - x.box[0]));
    assert.ok(Math.abs(width - expected.platformMax) <= 3, id + ' platform width ' + width);
  }
});

test('round 16 production resting render removes the two browser-only degeneracies', () => {
  const state = buildModel(real('place-state'));
  const stateBoxes = screenBoxesFromSvg(renderExplorerRestingSvg(state), 598);
  const rainbow = stateBoxes.filter(x => x.kind === 'rainbow-floor');
  assert.equal(rainbow.length, 6, 'State keeps six rainbow stripes');
  assert.ok(rainbow.every(x => x.box[2] > x.box[0] && x.box[3] > x.box[1]), 'all rainbow stripes have screen area');
  assert.equal(stateBoxes.filter(x => x.kind === 'sleeper').length, 44, 'State has the four regular eleven-tie sets');
  assert.equal(stateBoxes.filter(x => x.kind === 'sleeper' && (x.box[2] <= x.box[0] || x.box[3] <= x.box[1])).length, 0, 'State has no hidden zero-size sleepers');

  const park = buildModel(real('place-pktrm'));
  const parkBoxes = screenBoxesFromSvg(renderExplorerRestingSvg(park), 598);
  assert.equal(parkBoxes.filter(x => x.kind === 'sleeper').length, 106, 'Park drops the fifteen round-15 zero-size sleepers');
  assert.equal(parkBoxes.filter(x => x.kind === 'sleeper' && (x.box[2] <= x.box[0] || x.box[3] <= x.box[1])).length, 0, 'Park has no hidden zero-size sleepers');
});

test('round 17 uses the Explorer loader, hints, spread and scene for its production geometry', async () => {
  // This is the page boundary: loadStation() is allowed to normalize the response before the model sees it.
  // The small network has the same line/pattern contract as the page's loaded network, so trackHints is the exact
  // props.hints producer used by InsideButton rather than a hand-written direction map.
  const raw = (id: string) => JSON.parse(readFileSync(new URL(`../../../scratch-feed/${id}.json`, import.meta.url), 'utf8')) as StationData;
  const net = {
    stationById: new Map([
      ['place-state', { index: 0, lines: [0, 1] }],
      ['place-pktrm', { index: 2, lines: [0, 1, 2] }],
    ]),
    stations: [
      { sx: 0, sy: 0 }, { sx: 1, sy: 1 }, { sx: 0, sy: 0 }, { sx: 0, sy: -1 }, { sx: 1, sy: 0 },
    ],
    lines: [
      { id: 'Orange', mode: 'subway', patterns: [{ typical: true, stops: [1, 0, 3] }] },
      { id: 'Blue', mode: 'subway', patterns: [{ typical: true, stops: [1, 0, 4] }] },
      { id: 'Red', mode: 'subway', patterns: [{ typical: true, stops: [1, 2, 4] }] },
    ],
    projection: { lat0: 0, kx: 1, ky: 1 },
  } as any;
  const original = globalThis.fetch;
  const loader = await import('../src/plugins/station/data.ts?r17');
  globalThis.fetch = (async (input: string | URL) => {
    const id = /stations\/(place-[^/]+)\.json$/.exec(String(input))?.[1];
    return id && (id === 'place-state' || id === 'place-pktrm')
      ? new Response(JSON.stringify(raw(id)), { status: 200 }) : new Response('', { status: 404 });
  }) as typeof fetch;
  try {
    for (const [id, line] of [['place-state', 'State'], ['place-pktrm', 'Park']] as const) {
      const data = await loader.loadStation(id), hints = trackHints(net, id);
      assert.ok(data, `${line} loader returned data`);
      const model = buildModel(data!, hints, 1), svg = renderExplorerRestingSvg(model, 560);
      const rainbow = model.faces.filter(f => f.kind === 'rainbow-floor');
      if (id === 'place-state') {
        assert.equal(rainbow.length, 6);
        const start = rainbow[0].pts[0], end = rainbow[0].pts[1], dx = end[0] - start[0], dz = end[2] - start[2];
        const length = Math.hypot(dx, dz), hx = dx / length, hz = dz / length, t1 = -24 / 2 + 24 / 6;
        console.log(`R17 State rainbow start=${start.map(x => x.toFixed(3)).join(',')} end=${end.map(x => x.toFixed(3)).join(',')} hz=${hz.toFixed(6)} hx=${hx.toFixed(6)} t1=${t1.toFixed(3)}`);
        assert.ok(length > 10, 'rainbow passage has real length');
        assert.ok(screenBoxesFromSvg(svg, 560).filter(x => x.kind === 'rainbow-floor').every(x => x.box[2] > x.box[0] && x.box[3] > x.box[1]));
      } else {
        const sleeperBoxes = screenBoxesFromSvg(svg, 560).filter(x => x.kind === 'sleeper');
        console.log(`R17 Park sleepers emitted=${sleeperBoxes.length} zero=${sleeperBoxes.filter(x => x.box[2] <= x.box[0] || x.box[3] <= x.box[1]).length}`);
        assert.equal(sleeperBoxes.length, 106);
        assert.equal(model.segs.filter(s => s.kind === 'sleeper').length, 121, 'model has the four regular tie sets before the resting budget');
      }
    }
  } finally {
    globalThis.fetch = original;
  }
});
