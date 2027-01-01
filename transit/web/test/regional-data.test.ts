// Every bus plugin in public/regional, read by the app's own code. The publishing workflow runs this on refreshed feeds.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import test from 'node:test';
import { readIndex, readManifest, readMap, readTimes } from '../src/regional/format.ts';
import { departures } from '../src/regional/times.ts';

const root = new URL('../public/regional/', import.meta.url);
const read = (p: string) => JSON.parse(readFileSync(new URL(p, root), 'utf8'));
const ids = readdirSync(root, { withFileTypes: true }).filter(d => d.isDirectory() && !d.name.startsWith('.')).map(d => d.name).sort();

test('the list names every folder, and nothing else', () => {
  assert.ok(ids.length > 0);
  assert.deepEqual(readIndex(read('index.json')).map(m => m.id).sort(), ids);
});

for (const id of ids) test(`${id} is sound`, () => {
  const m = readManifest(read(`${id}/manifest.json`), id), map = readMap(read(`${id}/map.json`), m);
  const names = readdirSync(new URL(`${id}/`, root)).sort();
  const wanted = ['manifest.json', 'map.json', ...(m.data.times ? map.routes.map((_, i) => `times-${i}.json`) : [])].sort();
  assert.deepEqual(names, wanted, 'data files only, one timetable for each route');
  assert.deepEqual([map.routes.length, map.stops.length], [m.data.routes, m.data.stops]);
  assert.equal(names.filter(n => n !== 'manifest.json').reduce((n, f) => n + statSync(new URL(`${id}/${f}`, root)).size, 0), m.data.bytes);
  assert.ok(m.data.bytes < 3_000_000, 'small enough for a phone');
  const used = new Set(map.routes.flatMap(r => r.stops));
  assert.equal(used.size, map.stops.length, 'no stop without a route');
  if (!m.data.times) return;
  const times = new Map(map.routes.map((_, i) => [i, readTimes(read(`${id}/times-${i}.json`), m, map, i)]));
  for (const t of times.values()) assert.ok(t.trips.length > 0);
  let days = 0;
  for (let n = 0; n < 7; n++) { // the week after it was built: some stop has buses on some day
    const d = new Date(Date.UTC(+m.data.built.slice(0, 4), +m.data.built.slice(4, 6) - 1, +m.data.built.slice(6, 8) + n)).toISOString().slice(0, 10).replaceAll('-', '');
    if (map.routes.some(r => r.stops.slice(0, 2).some(s => departures(m, map, times, s, d).length))) days++;
  }
  assert.ok(days > 0, 'no buses in the first week');
});
