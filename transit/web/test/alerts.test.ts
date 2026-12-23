import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tripAlerts } from '../src/plugins/alerts.ts';

const clock = (t: number) => `t${t}`;
const P = (name: string) => ({ name });
const legs = [
  { kind: 'walk', from: P('Home'), to: P('Wakefield'), seconds: 420 },
  { kind: 'ride', mode: 'rail', short: '', routeName: 'Haverhill Line', from: P('Wakefield'), to: P('Oak Grove'), dep: 2000, arr: 3000 },
  { kind: 'ride', mode: 'subway', short: 'OL', routeName: 'Orange Line', from: P('Oak Grove'), to: P('State'), dep: 3200, arr: 4400 },
];

test('a trip gets a heads-up, a time-to-go ding and get-off alerts', () => {
  const a = tripAlerts(legs, 1500, 0, clock);
  assert.deepEqual(a.map(x => [x.at, x.title]), [
    [1200, 'Leave in 5 minutes'], [1500, 'Ding ding! Time to go'], [2880, 'Get off soon: Oak Grove'], [4280, 'Your stop is next: State'],
  ]);
  assert.equal(a[1].body, 'Walk 7 min to Wakefield for the t2000 Haverhill Line.');
  assert.equal(a[2].body, 'Then change to the t3200 Orange Line.');
});

test('nothing in the past; no heads-up when leaving within 6 minutes', () => {
  const a = tripAlerts(legs, 1500, 1200, clock);
  assert.equal(a[0].title, 'Ding ding! Time to go');
  assert.ok(a.every(x => x.at > 1200));
  assert.deepEqual(tripAlerts(legs, 1500, 5000, clock), []);
});

test('buses say their number', () => {
  const bus = [{ kind: 'ride', mode: 'bus', short: '137', routeName: 'Reading Depot', from: P('Main St'), to: P('Malden'), dep: 900, arr: 1900 }];
  assert.equal(tripAlerts(bus, 900, 0, clock)[0].body, 'Head to Main St for the t900 bus 137.');
});
