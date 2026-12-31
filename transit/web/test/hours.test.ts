import test from 'node:test';
import assert from 'node:assert/strict';
import { hourLabel, hoursFor, stepTime } from '../src/plugins/when.ts';

test('another day offers every hour, today only those still to come', () => {
  const all = hoursFor(false, '17:40');
  assert.equal(all[0], '05:00'); assert.equal(all.at(-1), '23:00');
  assert.deepEqual(hoursFor(true, '20:10'), ['21:00', '22:00', '23:00']);
  assert.deepEqual(hoursFor(true, '23:30'), []);
});
test('hours read as people say them', () => {
  assert.deepEqual(['05:00', '12:00', '18:00'].map(hourLabel), ['5 AM', 'Noon', '6 PM']);
});
test('a quarter earlier or later lands on the quarter and stays within the day', () => {
  assert.equal(stepTime('17:40', 1), '17:45'); assert.equal(stepTime('17:40', -1), '17:30');
  assert.equal(stepTime('17:45', 1), '18:00'); assert.equal(stepTime('18:00', -1), '17:45');
  assert.equal(stepTime('23:50', 1), '23:45'); assert.equal(stepTime('00:05', -1), '00:00');
});
