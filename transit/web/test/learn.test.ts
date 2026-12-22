import test from 'node:test';
import assert from 'node:assert/strict';
import { forgetLearning, gpsUsuallyGood, loadLearning, recordSegment, recordStation } from '../src/plugins/learn.ts';
test('learning is capped, ranked, and forgotten', () => {
  const m = new Map<string, string>(); const s = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
  let x = recordStation(recordStation(loadLearning(s), 'A'), 'A');
  for (let i = 0; i < 30; i++) x = recordSegment(x, 'A', 'B', i, undefined, true);
  assert.equal(x.segments['A|B'].running.length, 20); assert.equal(gpsUsuallyGood(x, 'A', 'B'), true);
  forgetLearning(s); assert.equal(loadLearning(s).stations.A, undefined);
});

test('learns where GPS is usually lost', async () => {
  const { recordSignal, signalUsuallyLost } = await import('../src/plugins/learn.ts');
  let l = { version: 1 as const, stations: {}, segments: {} };
  l = recordSignal(l, 'park', false); l = recordSignal(l, 'park', false);
  assert.equal(signalUsuallyLost(l, 'park'), false);
  l = recordSignal(l, 'park', false);
  assert.equal(signalUsuallyLost(l, 'park'), true);
  for (let i = 0; i < 40; i++) l = recordSignal(l, 'park', true);
  assert.equal(signalUsuallyLost(l, 'park'), false);
  assert.equal(l.signal.park[1], 20);
});
