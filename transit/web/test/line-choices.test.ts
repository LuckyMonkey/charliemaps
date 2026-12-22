import { test } from 'node:test';
import { deepStrictEqual } from 'node:assert';
import { sortRoutes } from '../src/routeSort.ts';
import { linesNear } from '../src/mapCandidates.ts';

test('bus numbers sort numerically before lettered routes', () => {
  const routes = ['CT2', '39', '7', '1', '4', 'CT1', '10'].map(id => ({ id, short: id }));
  deepStrictEqual(routes.sort(sortRoutes).map(r => r.id), ['1', '4', '7', '10', '39', 'CT1', 'CT2']);
});

test('parallel lines and segment endpoints yield all candidates in radius', () => {
  const line = (id: string, y: number) => ({ id, bbox: [0, y, 100, y] as [number, number, number, number], paths: [new Float32Array([0, y, 100, y])] });
  const lines = [line('orange', 0), line('rail', 8), line('far', 30)];
  deepStrictEqual(linesNear(lines, 50, 3, 6).map(l => l.id), ['orange', 'rail']);
  deepStrictEqual(linesNear(lines, 50, 0, 3).map(l => l.id), ['orange']);
  deepStrictEqual(linesNear(lines, -2, 0, 3).map(l => l.id), ['orange']);
  deepStrictEqual(linesNear(lines, 50, 60, 3), []);
});
