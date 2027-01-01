import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dropOffOnly, exitName, exitNote, findPlatform, layoutWalk, lineWord, nearestEntrance, noWalk, platformLabel, shortestWalk, signText, walkFacts, walkSteps, type StationData, type StationNode } from '../src/plugins/station/route.ts';
import { outagesFrom } from '../src/plugins/station/outages.ts';
// State (MBTA GTFS levels + pathways, built by tools/build-stations.py): the owner's concept transfer, Orange toward
// Forest Hills to the Blue Line.
const state: StationData = JSON.parse(readFileSync(new URL('./fixtures/place-state.json', import.meta.url), 'utf8'));

test('ride legs map to platform words', () => {
  assert.equal(lineWord('Orange'), 'Orange Line'); assert.equal(lineWord('Green-B'), 'Green Line');
  assert.equal(lineWord('CR-Haverhill'), 'Commuter Rail'); assert.equal(lineWord('Mattapan'), 'Mattapan Line'); assert.equal(lineWord('39'), 'Bus');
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
const node = (kind: 'platform' | 'entrance', name: string, line = '', toward = ''): StationNode => ['x', name, 0, kind, line, toward, 0, 0, 'place-x'];
test('a sign is used only when it leads where you are going', () => {
  const oak = node('platform', 'State', 'Orange Line', 'Oak Grove'), any = (line: string) => node('platform', 'x', line);
  assert.equal(signText('Exits | Concourse transfer to OL - All trains | GL - Gov Ctr & North', oak), 'Concourse transfer to Orange Line All trains');
  assert.equal(signText('Causeway St, TD Garden, Commuter Rail, Amtrak, Green Line - All Trains | Buses', any('Commuter Rail')), 'Commuter Rail');
  assert.equal(signText('Washington St, Milk St', any('Blue Line')), '', 'a street is no way to a train');
  assert.equal(signText('Orange Line - Forest Hills', oak), '', 'never the other direction');
  assert.equal(signText('Red Line - Alewife, Orange Line - Oak Grove', oak), 'Orange Line Oak Grove');
  assert.equal(signText('Exit 2 | Congress St', node('entrance', '2 | Congress St')), 'Exit 2, Congress St');
  assert.equal(signText('Exit 2 | Seaport Blvd', node('entrance', '5 | Atlantic Ave')), '');
  assert.equal(signText('Tracks 1 & 3', node('platform', 'x', 'Commuter Rail', 'Commuter Rail - Track 3')), 'Tracks 1 & 3');
  assert.equal(signText('Track 1', node('platform', 'x', 'Commuter Rail', 'Commuter Rail - Track 13')), '');
});
test('names as the signs say them: exit numbers, tracks, directions', () => {
  assert.deepEqual(exitName(node('entrance', '7 | Franklin St (Elevator)')), { no: '7', text: 'Franklin St', lift: true });
  assert.deepEqual(exitName(node('entrance', 'Milk St')), { no: '', text: 'Milk St', lift: false });
  assert.equal(platformLabel(node('platform', 'x', 'Commuter Rail', 'Commuter Rail - Track 5')), 'Commuter Rail Track 5');
  assert.equal(platformLabel(node('platform', 'x', 'Red Line', 'Ashmont/Braintree')), 'Red Line → Ashmont/Braintree');
  assert.equal(platformLabel(node('platform', 'x', '', 'Busway Berth A')), 'Busway Berth A');
  assert.ok(dropOffOnly(node('platform', 'x', 'Green Line', 'Drop-off Only')));
});
// A made-up station: a door, a lobby and a platform, joined by stairs, by elevator 9, and a second door with no way in.
const box = (): StationData => ({ id: 'place-x', stations: ['place-x'], names: ['X'], specials: [], levels: [['a', 0, 'On street'], ['b', -1, 'Lobby'], ['c', -2, 'Platform']],
  nodes: [['d1', '1 | Main St', 0, 'entrance', '', '', 42, -71, 'place-x'], ['l', 'x', 1, 'node', '', '', 42, -71, 'place-x'], ['p', 'X', 2, 'platform', 'Red Line', 'Alewife', 42, -71, 'place-x'],
    ['d2', '2 | Side St', 0, 'entrance', '', '', 42, -71, 'place-x'], ['g', 'x', 1, 'node', '', '', 42, -71, 'place-x']],
  edges: [[0, 1, 'stairs', 0, 12, 'Trains', -1, -20], [1, 0, 'stairs', 0, 12, 'Exit 1', -1, 20], [0, 1, 'elevator', 0, 60, '', -1, '9'], [1, 0, 'elevator', 0, 60, '', -1, '9'],
    [1, 4, 'faregate', 0, 8, '', -1], [4, 1, 'exitgate', 0, 8, '', -1], [4, 2, 'stairs', 0, 12, 'Red Line - Alewife', -1, -20], [2, 4, 'stairs', 0, 12, '', -1, 20],
    [4, 2, 'elevator', 0, 60, '', -1, '8'], [2, 4, 'elevator', 0, 60, '', -1, '8'], [4, 3, 'stairs', 0, 12, '', -1, 20]] });
test('step free walks use the elevators by number, and not one that is out of service', () => {
  const d = box(), p = shortestWalk(d, 0, 2, true)!;
  assert.deepEqual(walkFacts(d, p), { minutes: 2, stepFree: true, elevators: ['9', '8'] });
  const steps = walkSteps(d, 0, p, layoutWalk(d, 0, p).at);
  assert.deepEqual(steps.map(s => s.lift).filter(Boolean), ['9', '8']);
  assert.equal(steps[1].text, 'Take elevator 9 down to the lobby.');
  assert.equal(shortestWalk(d, 0, 2, true, new Set(['8'])), null);
  assert.ok(shortestWalk(d, 0, 2, false, new Set(['8', '9'])), 'the stairs still work');
});
test('steps: stairs carry the right sign, gates are named, the end says which platform', () => {
  const d = box(), p = shortestWalk(d, 0, 2)!;
  assert.deepEqual(walkSteps(d, 0, p, layoutWalk(d, 0, p).at).map(s => s.text), ['Go in at Exit 1, Main St.', 'Take the stairs down to the lobby, signs for Trains.', 'Go through the fare gates.',
    'Take the stairs down to the platform, signs for Red Line Alewife.', 'Arrive at the Red Line platform toward Alewife.']);
});
test('a door nobody can go in by is an exit only, and says so', () => {
  const d = box();
  assert.equal(exitNote(d, 3), 'Exit only'); assert.equal(exitNote(d, 0), '');
  assert.equal(shortestWalk(d, 3, 2), null); assert.match(noWalk(d, 3, 2, false), /Exit 2, Side St is an exit only/);
});
test('one more fare gate is never a short cut', () => {
  const d = box();                     // a second platform door, quicker through the gates and out again
  d.nodes.push(['q', 'X', 1, 'platform', 'Red Line', 'Ashmont', 42, -71, 'place-x']);
  d.edges.push([1, 5, 'walk', 200, 160, '', -1], [4, 5, 'exitgate', 0, 1, '', -1]);
  assert.ok(shortestWalk(d, 1, 5)!.every(k => d.edges[k][2] !== 'faregate'));
});
test('outages come from the alert\'s facilities, else from its own words', () => {
  const row = (effect: string, header: string, facilities?: string[]) => ({ effect, header, description: 'To board: use 9.', facilities });
  const got = outagesFrom([row('ELEVATOR_CLOSURE', 'Kenmore Elevator 948 (Lobby to Commonwealth Avenue) is unavailable due to maintenance.'), row('ESCALATOR_CLOSURE', 'x', ['113']),
    row('ACCESS_ISSUE', 'Lynn Elevators 929 (Street to parking garage) and 930 (Street to parking garage) are unavailable.'), row('DELAY', 'Elevator 1 is unavailable')]);
  assert.deepEqual([...got.keys()], ['948', '113', '929', '930']); assert.equal(got.get('948')!.advice, 'To board: use 9.');
});
test('the walking scene picks the station kind from the platform level', async () => {
  const { sceneKind } = await import('../src/plugins/station/scene-kind.ts');
  assert.equal(sceneKind(state, 'place-state', 'Orange', 'subway', 'Oak Grove'), 'under');
  assert.equal(sceneKind(null, 'place-sthld', 'Green-B', 'subway', 'Boston College'), 'street');
  assert.equal(sceneKind(state, 'place-state', 'Red', 'subway', 'Alewife'), 'street', 'no such platform: a plain stop');
});
