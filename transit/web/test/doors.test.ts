import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { doorSide, doorWords } from '../src/plugins/doors.ts';

const data = JSON.parse(readFileSync(new URL('../src/plugins/doors-data.json', import.meta.url), 'utf8'));

test('door sides: every entry is route|previous|station -> L, R or B, and each has words', () => {
  const entries = Object.entries(data.sides) as [string, string][];
  assert.ok(entries.length > 200, `only ${entries.length} entries`);
  for (const [k, v] of entries) {
    assert.equal(k.split('|').length, 3, k);
    assert.ok(v === 'L' || v === 'R' || v === 'B', `${k}: ${v}`);
    assert.ok(doorWords[v as 'L'].band.startsWith('DOORS'), v);
  }
});

test('door sides: looked up by the station the train comes from; unknown or first stop says nothing', () => {
  const [k, v] = Object.entries(data.sides)[0] as [string, string];
  const [route, prev, here] = k.split('|');
  assert.equal(doorSide(route, prev, here), v);
  assert.equal(doorSide(route, undefined, here), null);          // boarding stop: no previous station
  assert.equal(doorSide(route, here, here), null);
  assert.equal(doorSide('Red', 'place-nowhere', 'place-pktrm'), null);
  assert.equal(doorSide('Red', 'place-chmnl', 'place-pktrm'), data.sides['Red|place-chmnl|place-pktrm'] ?? null);
});
