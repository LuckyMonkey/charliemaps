import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { findPlatform, layoutWalk, lineWord, nearestEntrance, shortestWalk, walkSteps, type StationData } from '../src/plugins/station/route.ts';
// State (MBTA GTFS levels + pathways, built by tools/build-stations.py): the owner's concept transfer, Orange toward
// Forest Hills to the Blue Line.
const state: StationData = JSON.parse(readFileSync(new URL('./fixtures/place-state.json', import.meta.url), 'utf8'));

test('ride legs map to platform words', () => {
  assert.equal(lineWord('Orange'), 'Orange Line'); assert.equal(lineWord('Green-B'), 'Green Line');
  assert.equal(lineWord('CR-Haverhill'), 'Commuter Rail'); assert.equal(lineWord('Mattapan'), 'Mattapan Trolley'); assert.equal(lineWord('39'), 'Bus');
});
test('platforms are found by line and direction', () => {
  assert.equal(state.nodes[findPlatform(state, 'place-state', 'Orange Line', 'Forest Hills')][0], '70022');
  assert.equal(state.nodes[findPlatform(state, 'place-state', 'Orange Line', 'Oak Grove')][0], '70023');
  assert.equal(state.nodes[findPlatform(state, 'place-state', 'Blue Line', 'Wonderland')][0], '70042');
  assert.equal(findPlatform(state, 'place-state', 'Red Line', 'Alewife'), -1);
});
test('Orange (Forest Hills) to Blue (Bowdoin): a walk with steps that start and end on the platforms', () => {
  const from = findPlatform(state, 'place-state', 'Orange Line', 'Forest Hills'), to = findPlatform(state, 'place-state', 'Blue Line', 'Bowdoin');
  const path = shortestWalk(state, from, to);
  assert.ok(path && path.length > 0);
  assert.equal(state.edges[path![0]][0], from); assert.equal(state.edges[path![path!.length - 1]][1], to);
  for (let k = 1; k < path!.length; k++) assert.equal(state.edges[path![k]][0], state.edges[path![k - 1]][1], 'the walk is connected');
  const layout = layoutWalk(state, from, path!);
  assert.equal(layout.points.length, path!.length + 1);
  assert.ok(layout.points.every((p, k) => k === 0 || p.x >= layout.points[k - 1].x), 'left to right');
  const steps = walkSteps(state, from, path!, layout.at);
  assert.equal(steps[0].kind, 'start'); assert.match(steps[0].text, /Orange Line platform toward Forest Hills/);
  assert.equal(steps[steps.length - 1].kind, 'arrive'); assert.match(steps[steps.length - 1].text, /Blue Line platform toward Bowdoin/);
  assert.ok(steps.every((s, k) => k === 0 || s.at >= steps[k - 1].at), 'steps in route order');
});
test('Forest Hills to Oak Grove changes level; step-free avoids stairs and escalators', () => {
  const from = findPlatform(state, 'place-state', 'Orange Line', 'Forest Hills'), to = findPlatform(state, 'place-state', 'Orange Line', 'Oak Grove');
  const steps = walkSteps(state, from, shortestWalk(state, from, to)!, layoutWalk(state, from, shortestWalk(state, from, to)!).at);
  assert.ok(steps.some(s => s.kind === 'level' && /down/.test(s.text)), JSON.stringify(steps));
  const free = shortestWalk(state, from, to, true)!;
  assert.ok(free.every(ei => !['stairs', 'escalator'].includes(state.edges[ei][2])));
});
test('the street to a platform starts at the nearest entrance', () => {
  const door = nearestEntrance(state, 'place-state', 42.3594, -71.0576);
  assert.equal(state.nodes[door][3], 'entrance');
  assert.ok(shortestWalk(state, door, findPlatform(state, 'place-state', 'Blue Line', 'Wonderland')));
});
test('no route between unknown nodes; same node is an empty walk', () => {
  assert.equal(shortestWalk(state, -1, 3), null); assert.deepEqual(shortestWalk(state, 3, 3), []);
});
test('level names read naturally; a ramp between levels is a step', async () => {
  const { levelPhrase } = await import('../src/plugins/station/route.ts');
  assert.equal(levelPhrase('Lobby'), 'the lobby'); assert.equal(levelPhrase('Oak Grove platform'), 'the Oak Grove platform');
  assert.equal(levelPhrase('Upper platforms'), 'the upper platforms'); assert.equal(levelPhrase('On street'), 'the street');
  const from = findPlatform(state, 'place-state', 'Orange Line', 'Forest Hills'), to = findPlatform(state, 'place-state', 'Blue Line', 'Bowdoin');
  const path = shortestWalk(state, from, to)!, steps = walkSteps(state, from, path, layoutWalk(state, from, path).at);
  assert.ok(steps.some(s => /ramp up to the lobby/.test(s.text)), JSON.stringify(steps.map(s => s.text)));
  assert.ok(!steps.some(s => /oak grove platform/.test(s.text)), 'names keep their capitals');
});
test('signs are short and name where you are going', async () => {
  const { signText } = await import('../src/plugins/station/route.ts');
  assert.equal(signText('Exits | Concourse transfer to OL - All trains | GL - Gov Ctr & North', 'Orange Line'), 'Concourse transfer to Orange Line - All trains');
  assert.equal(signText('Causeway St, TD Garden, Commuter Rail, Amtrak, Green Line - All Trains | Buses', 'Commuter Rail'), 'Commuter Rail, Amtrak');
  assert.equal(signText('Washington St, Milk St', 'Blue Line'), 'Washington St, Milk St');
});
test('the walking scene picks the station kind from the platform level', async () => {
  const { sceneKind } = await import('../src/plugins/station/scene-kind.ts');
  assert.equal(sceneKind(state, 'place-state', 'Orange', 'subway', 'Oak Grove'), 'under');
  assert.equal(sceneKind(null, 'place-sthld', 'Green-B', 'subway', 'Boston College'), 'street');
  assert.equal(sceneKind(state, 'place-state', 'Red', 'subway', 'Alewife'), 'street', 'no such platform: a plain stop');
});

test('round 7 routes never revisit a node and default directions stay to five steps', () => {
  for (const id of ['place-state', 'place-pktrm', 'place-sstat']) {
    const data: StationData = JSON.parse(readFileSync(new URL(`../../../scratch-feed/${id}.json`, import.meta.url), 'utf8'));
    const platforms = data.nodes.map((n, i) => [n, i] as const).filter(([n]) => n[3] === 'platform' && n[4] && !/shuttle|exit only/i.test(n[5]));
    if (platforms.length < 2) continue;
    const from = platforms[0][1], to = platforms[platforms.length - 1][1], path = shortestWalk(data, from, to);
    assert.ok(path, `${id} has a default walk`);
    const nodes = [from, ...(path ?? []).map(e => data.edges[e][1])];
    assert.equal(new Set(nodes).size, nodes.length, `${id} walk has no loop`);
    assert.ok(walkSteps(data, from, path!, path!.map((_, i) => i / Math.max(1, path!.length))).length <= 5, `${id} has <= 5 steps`);
  }
});

test('round 7 street pins choose an entrance relative to the destination', () => {
  const door = nearestEntrance(state, 'place-state', 42.3594, -71.0576);
  const other = nearestEntrance(state, 'place-state', 42.3587, -71.0572);
  assert.notEqual(door, other);
  assert.equal(state.nodes[door][3], 'entrance');
  assert.equal(state.nodes[other][3], 'entrance');
});

test('round 8 review node ids resolve to short, non-looping walks', () => {
  const review: [string, string, string][] = [
    ['place-state', '70022', '70041'],
    ['place-pktrm', '70075', '70200'],
    ['place-sstat', '70079', 'NEC-2287-13'],
  ];
  for (const [id, fromId, toId] of review) {
    const data: StationData = JSON.parse(readFileSync(new URL(`../../../scratch-feed/${id}.json`, import.meta.url), 'utf8'));
    const from = data.nodes.findIndex(n => n[0] === fromId), to = data.nodes.findIndex(n => n[0] === toId), path = shortestWalk(data, from, to);
    assert.ok(from >= 0 && to >= 0 && path, `${id} review nodes resolve`);
    const nodes = [from, ...(path ?? []).map(e => data.edges[e][1])];
    assert.equal(new Set(nodes).size, nodes.length, `${id} review route revisits a node`);
    assert.ok(walkSteps(data, from, path!, path!.map((_, i) => i / Math.max(1, path!.length))).length <= 5, `${id} review route has too many steps`);
  }
});
