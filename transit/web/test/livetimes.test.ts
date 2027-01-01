import test from 'node:test';
import assert from 'node:assert/strict';
import { age, cardNote, keepKnown, lateText, missedChange, rideNow, worthAsking } from '../src/plugins/livetimes.ts';

const ride = (dep: number, arr: number, more = {}) => ({ kind: 'ride' as const, dep, arr, ...more });
const said = (dep: number | null, arr: number | null = null, status = 'predicted') => ({ status, depPredicted: dep, arrPredicted: arr });

test('the best known time wins, and late is counted from the timetable', () => {
  assert.deepEqual(rideNow(ride(1000, 1600), undefined), { dep: 1000, arr: 1600, live: false, old: false, late: null });
  assert.deepEqual(rideNow(ride(1000, 1600), said(700, 1250)), { dep: 700, arr: 1250, live: true, old: false, late: -300 });
  // planned with live times, and it moved again since
  assert.deepEqual(rideNow(ride(1300, 1900, { times: 'live', sched: { dep: 1000, arr: 1600 } }), said(1400)), { dep: 1400, arr: 2000, live: true, old: false, late: 400 });
  assert.equal(rideNow(ride(1300, 1900, { times: 'live', sched: { dep: 1000, arr: 1600 } }), said(null, null, 'unavailable')).old, true);
  assert.equal(rideNow(ride(1300, 1900, { times: 'added' }), said(1300)).late, null);
  assert.equal(rideNow(ride(1000, 1600), said(null, null, 'no_prediction')).live, false);
});
test('words', () => {
  assert.deepEqual([lateText(20), lateText(300), lateText(-180), lateText(null)], ['on time', '5 min late', '3 min early', 'live']);
  assert.deepEqual([age(100, 130), age(100, 290)], ['just now', '3 min ago']);
  assert.ok(worthAsking(1000, 500)); assert.ok(!worthAsking(90000, 500));
});
test('a card says where its time comes from and when it is old', () => {
  const live = { legs: [ride(1300, 1900, { times: 'live', sched: { dep: 1000, arr: 1600 } })] };
  assert.deepEqual(cardNote(live, 'live', 1000, 1030), { text: 'Live: 5 min late', kind: 'late' });
  assert.equal(cardNote(live, 'live', 1000, 1200)!.text, 'Live: 5 min late, 3 min ago');
  const plain = { legs: [ride(1000, 1600, { times: 'timetable' })] };
  assert.equal(cardNote(plain, 'live', 1000, 1030)!.text, 'Timetable. No live time yet.');
  assert.equal(cardNote(plain, 'none', null, 1030)!.kind, 'warn');
  assert.equal(cardNote({ legs: [ride(1000, 1600, { times: 'unseen' })] }, 'live', 1000, 1030)!.kind, 'warn');
  assert.equal(cardNote(plain, 'off', null, 1030), null);
});
test('when the MBTA stops answering the last live times stay for ten minutes, with their age', () => {
  const old = { live: true, asOf: 1000, legs: [said(1300)] }, none = { live: false, asOf: null, legs: [said(null, null, 'unavailable')] };
  assert.equal(keepKnown(old, none, 1200), old);
  assert.equal(keepKnown(old, none, 1700), none);
  const next = { live: true, asOf: 1100, legs: [] };
  assert.equal(keepKnown(old, next, 1200), next);
});
test('a change that no longer works is named', () => {
  const legs = [ride(1000, 1600), { kind: 'walk' as const, seconds: 120 }, ride(1800, 2400)];
  assert.equal(missedChange({ legs }, null), -1);
  assert.equal(missedChange({ legs }, { live: true, asOf: 1, legs: [said(1200, 1800), said(1810)] }), 2);
  assert.equal(missedChange({ legs }, { live: true, asOf: 1, legs: [said(1200, 1800), said(2000)] }), -1);
});
