import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { byUse, quickPlaces, useAgain } from '../src/plugins/quickplaces.ts';
import type { Quick, Used } from '../src/plugins/quickplaces.ts';

const s = (id: string): Quick => ({ id, name: id.toUpperCase(), kind: 'station' });
const station = (id: string) => (id === 'gone' ? undefined : s(id));
const base = { saved: [], used: [], learned: [], popular: ['a', 'b', 'c', 'd'], station };

test('a first visit gets the busiest stations, in order', () => {
  assert.deepEqual(quickPlaces(base), { yours: [], busy: ['a', 'b', 'c', 'd'].map(s) });
});
test('own places come first: saved, then most used, then learned, each once', () => {
  const r = quickPlaces({ ...base, saved: [s('home')], used: [{ ...s('x'), n: 1 }, { ...s('b'), n: 5 }, s('home')], learned: ['x', 'y'] });
  assert.deepEqual(r.yours.map(p => p.id), ['home', 'b', 'x', 'y']);
  assert.deepEqual(r.busy.map(p => p.id), ['a', 'c', 'd']);
});
test('the other end of the trip is not offered, nor a station the timetable no longer has', () => {
  const r = quickPlaces({ ...base, popular: ['a', 'gone', 'b'], not: ['a', undefined] });
  assert.deepEqual(r.busy.map(p => p.id), ['b']);
});
test('limits hold', () => {
  const r = quickPlaces({ ...base, used: ['1', '2', '3', '4'].map(s), yours: 2, total: 4 });
  assert.equal(r.yours.length, 2); assert.equal(r.busy.length, 2);
});
test('use is counted, old lists without a count still work', () => {
  let l: Used[] = [s('a'), s('b')];
  l = useAgain(l, s('b'));
  assert.deepEqual(l.map(x => [x.id, x.n]), [['b', 2], ['a', undefined]]);
  l = useAgain(l, s('c'), 2);
  assert.deepEqual(l.map(x => x.id), ['c', 'b']);
  assert.deepEqual(byUse(l).map(x => x.id), ['b', 'c']);
});
test('the built list is real: counted days, falling counts, station ids', () => {
  const d = JSON.parse(readFileSync(new URL('../src/popular.json', import.meta.url), 'utf8'));
  assert.ok(d.weekdays >= 20 && d.stations.length >= 12);
  d.stations.forEach(([id, n]: [string, number], i: number) => { assert.match(id, /^place-/); assert.ok(!i || n <= d.stations[i - 1][1]); });
});
