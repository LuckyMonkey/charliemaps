import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildModel, faceShown, hull, ISO, placeNodes, pointAlong, project, walkFractions } from '../src/plugins/station/model.ts';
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
