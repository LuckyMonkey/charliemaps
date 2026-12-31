import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { GO, tripOpened } from '../src/plugins/playtest.ts';

const now = 1767200400; // 31 December 2025, noon in Boston

test('a trip today, and a trip on a day you picked, are two events', () => {
  assert.equal(tripOpened({ mode: 'now', date: '' }, now).name, 'trip-opened');
  assert.equal(tripOpened({ mode: 'depart', date: '' }, now).name, 'trip-opened');
  assert.equal(tripOpened({ mode: 'arrive', date: '2025-12-31' }, now).name, 'trip-opened');
  assert.equal(tripOpened({ mode: 'arrive', date: '2026-01-03' }, now).name, 'trip-other-day');
  assert.equal(tripOpened({ mode: 'now', date: '2026-01-03' }, now).name, 'trip-opened');
});

test('the message holds a name and nothing else, and goes to go.fridge.run only', () => {
  assert.deepEqual(tripOpened({ mode: 'arrive', date: '2026-01-03' }, now), { fridgePlaytest: 'event', name: 'trip-other-day' });
  assert.equal(GO, 'https://go.fridge.run');
  const planner = readFileSync(new URL('../src/plugins/planner.tsx', import.meta.url), 'utf8');
  assert.equal(planner.split('postMessage(').length, 2);
  assert.ok(planner.includes('window.parent.postMessage(tripOpened(when, now), GO)'));
});
