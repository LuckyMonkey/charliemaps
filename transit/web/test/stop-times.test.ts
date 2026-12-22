import test from 'node:test';
import assert from 'node:assert/strict';
import { stopOffsets } from '../../api/src/stop-times.ts';
test('planner extracts cumulative offsets for only the boarded part of a trip', () => {
  assert.deepEqual(stopOffsets([17, 31, 80, 120, 45, 200], 2, 1, 2), [0, 120, 165]);
});
