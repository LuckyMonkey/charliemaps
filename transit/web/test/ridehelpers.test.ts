import { test } from 'node:test';
import assert from 'node:assert/strict';
import { connections, fittingPills, vehicleWord } from '../src/plugins/ridehelpers.ts';
import { walkPhase, mapsWalkingUrl } from '../src/plugins/walkhelpers.ts';

test('passenger vehicle words', () => {
  assert.equal(vehicleWord({mode:'bus'}), 'bus'); assert.equal(vehicleWord({mode:'silver'}), 'bus'); assert.equal(vehicleWord({mode:'subway', shuttle:true}), 'bus');
  assert.equal(vehicleWord({mode:'ferry'}), 'boat'); assert.equal(vehicleWord({mode:'rail'}), 'train'); assert.equal(vehicleWord({mode:'subway'}), 'train');
});
test('walking phases and platform handoff', () => {
  assert.equal(walkPhase(500, 300, false), 'walk'); assert.equal(walkPhase(80, 300, false), 'almost');
  assert.equal(walkPhase(500, 60, false), 'almost'); assert.equal(walkPhase(0, 0, true), 'at');
});
test('walking directions choose Apple or Android and encode the destination', () => {
  const p = {lat:42.3, lon:-71.1, name:'A & B'};
  assert.equal(mapsWalkingUrl(p, 'iPhone'), 'https://maps.apple.com/?daddr=42.3,-71.1&dirflg=w');
  assert.equal(mapsWalkingUrl(p, 'Macintosh'), 'https://maps.apple.com/?daddr=42.3,-71.1&dirflg=w');
  assert.equal(mapsWalkingUrl(p, 'Android'), 'geo:42.3,-71.1?q=42.3,-71.1(A%20%26%20B)');
  assert.equal(mapsWalkingUrl(p, 'Linux'), 'https://maps.apple.com/?daddr=42.3,-71.1&dirflg=w');
});

test('pills fit two rows and reserve room for the overflow count', () => {
  assert.equal(fittingPills([30,30,30,30], 70, 5, 20), 4);
  assert.equal(fittingPills([30,30,30,30,30], 70, 5, 20), 3);
  assert.equal(fittingPills([], 70, 5, 20), 0);
});

test('connections group subway branches and order buses, silver, subway, rail and ferry', () => {
  const lines = [
    {id:'Orange', mode:'subway', group:'orange', name:'Orange Line'},
    {id:'CR-Haverhill', mode:'rail', name:'Haverhill Line'},
    {id:'749', mode:'silver', short:'SL5', name:'Silver'},
    {id:'Green-B', mode:'subway', group:'green', groupName:'Green Line', name:'Green B'},
    {id:'Green-C', mode:'subway', group:'green', groupName:'Green Line', name:'Green C'},
    {id:'132', mode:'bus', short:'132', name:'132'}, {id:'9', mode:'bus', short:'9', name:'9'},
    {id:'boat', mode:'ferry', name:'Ferry'},
  ].map(l => ({color:'#888', text:'#fff', ...l}));
  const station = {lines:[0], connections:lines.map((_,i) => i)};
  const net = {lines, stationById:new Map([['s',station]])};
  assert.deepEqual(connections(net as never, 's', {route:'Orange'} as never).map(p => p.label), ['9','132','SL5','Green Line','Haverhill','Ferry']);
  assert.deepEqual(connections(net as never, 'missing', {route:'Orange'} as never), []);
});
