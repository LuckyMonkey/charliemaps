import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildModel, faceShown, hull, ISO, placeNodes, pointAlong, project, walkFractions } from '../src/plugins/station/model.ts';
import { frame, layPlates, PHONE_STAGE } from '../src/plugins/station/plates.ts';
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
  assert.ok(m.marks.filter(x => x.kind === 'entrance').length === 7);
  assert.ok(m.radius > 20 && m.radius < 1000);
  assert.ok(m.segs.some(x => x.kind === 'special'), "State's rainbow hallway is drawn");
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

test('three primitives: Malden Center is a viaduct with piers and canopies; Longwood is a street-level stop', () => {
  const malden: StationData = JSON.parse(readFileSync(new URL('./fixtures/place-mlmnl.json', import.meta.url), 'utf8'));
  const longwood: StationData = JSON.parse(readFileSync(new URL('./fixtures/place-lngmd.json', import.meta.url), 'utf8'));
  assert.equal(malden.kind, 'elevated'); assert.equal(longwood.kind, 'surface'); assert.equal(state.kind, 'under');
  const km = new Set(buildModel(malden).faces.map(f => f.kind)), kl = new Set(buildModel(longwood).faces.map(f => f.kind)), ks = new Set(buildModel(state).faces.map(f => f.kind));
  for (const k of ['deck', 'pier', 'canopy']) assert.ok(km.has(k), `Malden has ${k}`);
  for (const k of ['road', 'canopy', 'platform']) assert.ok(kl.has(k), `Longwood has ${k}`);
  for (const k of ['deck', 'pier', 'canopy', 'road']) assert.ok(!ks.has(k), `State has no ${k}`);
  // the deck stays a deck: under 20 m drawn, whatever the station's width
  assert.ok(Math.max(...buildModel(malden).faces.filter(f => f.kind === 'deck').flatMap(f => f.pts.map(p => p[1]))) < 20);
});

test('a phone shows the walk: both ends are on the screen with their names, and no two names touch', () => {
  const m = buildModel(state), [W, H] = PHONE_STAGE;
  const from = findPlatform(state, 'place-state', 'Orange Line', 'Forest Hills'), to = findPlatform(state, 'place-state', 'Blue Line', 'Bowdoin');
  const path = shortestWalk(state, from, to)!, walk = [from, ...path.map(k => state.edges[k][1])], f = frame(m, W, H, walk.map(i => m.pos[i])), whole = frame(m, W, H);
  assert.ok(f.scale >= whole.scale, 'the walk is never drawn smaller than the whole station');
  const P = (p: [number, number, number]) => { const q = project(p, ISO, m.center); return [W / 2 + f.ox + q[0] * f.scale, H / 2 + f.oy + q[1] * f.scale, q[2]] as const; };
  for (const i of walk) { const [x, y] = P(m.pos[i]); assert.ok(x > 0 && x < W && y > 0 && y < H, `node ${i} at ${x},${y}`); }
  const { shown, hidden } = layPlates(m, P, 1, from, to, W, H, new Set(walk), false);
  for (const name of ['Orange Line → Forest Hills', 'Blue Line → Bowdoin']) { assert.ok(shown.some(s => s.text === name && s.cls === 'sign on'), name); assert.ok(!hidden.some(s => s.text === name)); }
  for (const a of shown) { assert.ok(a.x >= 0 && a.x + a.w <= W && a.y >= 0 && a.y + a.h <= H); for (const b of shown) if (a !== b) assert.ok(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y, `${a.text} / ${b.text}`); }
});
