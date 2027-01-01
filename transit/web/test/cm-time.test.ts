import test from 'node:test';
import assert from 'node:assert/strict';
import { smoothClock, countdown, confirmDelay } from '../src/plugins/calm-time.ts';
import { parseSession, explicitTripLink } from '../src/plugins/trip-session.ts';
import { atFor, dateFor, whenFromUrl } from '../src/plugins/when.ts';
import { bufferedLeaveAt } from '../../api/src/walk-buffer.ts';

test('access buffer includes slower walking and two minutes, preserving transfers', () => {
  const legs = [{kind:'walk', dep:700, seconds:100}, {kind:'ride', dep:800}, {kind:'walk', dep:900, seconds:300}, {kind:'ride', dep:1300}];
  assert.equal(bufferedLeaveAt(legs, 700), 560);
  assert.equal(bufferedLeaveAt([{kind:'ride', dep:800}], 800), 680);
  assert.equal(bufferedLeaveAt([{kind:'walk', dep:700, seconds:100}], 700), 700);
});
test('clock ignores small changes, glides and never counts upward', () => {
  let s = smoothClock(null, 1000, 0);
  s = smoothClock(s, 1029, 1); assert.equal(s.shown, 1000);
  s = smoothClock(s, 1100, 2); assert.ok(s.shown <= 1001);
  const left = s.shown - 2;
  s = smoothClock(s, 1100, 3); assert.ok(s.shown - 3 <= left);
  assert.equal(countdown(121), '3 min'); assert.equal(countdown(120), '2:00');
});
test('a big change shows at once: a bus that comes sooner, or much later', () => {
  let s = smoothClock(null, 1000, 0);
  s = smoothClock(s, 700, 10); assert.equal(s.shown, 700);
  s = smoothClock(s, 1300, 20); assert.equal(s.shown, 1300);
});
test('a later time needs two updates that agree, an earlier one counts at once', () => {
  let s = {value:0, candidate:null as number | null, count:0};
  s = confirmDelay(s, 60); assert.equal(s.value, 0);
  s = confirmDelay(s, 200); assert.equal(s.value, 0);
  s = confirmDelay(s, 213); assert.equal(s.value, 213);   // never the same second twice
  s = confirmDelay(s, -240); assert.equal(s.value, -240);
  assert.equal(confirmDelay({ value: 0, candidate: null, count: -1 }, 600, true).value, 600);   // the first thing we hear
});
test('wall-clock planning is DST-correct in New York', () => {
  assert.equal(atFor('2026-03-08', '01:30') - atFor('2026-03-08', '03:30'), -3600);
  assert.equal(atFor('2026-11-01', '00:30') - atFor('2026-11-01', '02:30'), -3 * 3600);
  assert.equal(dateFor(atFor('2026-11-01', '23:45')), '2026-11-01');
});
test('the seven-day URL state round-trips a picked date', () => {
  const w = whenFromUrl('?when=depart&time=08%3A45&date=2026-12-27');
  assert.deepEqual(w, { mode: 'depart', time: '08:45', date: '2026-12-27' });
});
test('session is versioned, expires, validates input, and links take precedence', () => {
  const s = {version:2, updatedAt:1000, from:null, to:null, when:{mode:'now',time:''}, itinerary:null, active:null, screen:'map'};
  assert.deepEqual(parseSession(JSON.stringify(s), 1001), s);
  assert.equal(parseSession(JSON.stringify(s), 11800), null);
  assert.equal(parseSession('{', 1000), null);
  assert.equal(parseSession(JSON.stringify({...s, screen:'go'}), 1000), null);
  assert.equal(parseSession(JSON.stringify({...s, from:{id:3}}), 1000), null);
  assert.equal(explicitTripLink('?a='), true); assert.equal(explicitTripLink('?line=Red'), false);
});
test('restores a selected itinerary and screen, and rejects damaged legs', () => {
  const a = {id:'a',name:'A',lat:1,lon:1}, b = {id:'b',name:'B',lat:2,lon:2};
  const itinerary = {dep:1100,arr:1200,duration:100,transfers:0,legs:[{kind:'ride',route:'r',routeName:'R',short:'R',mode:'bus',color:'#000',text:'#fff',trip:'t',headsign:'B',from:a,to:b,dep:1100,arr:1200,stops:[a,b]}]};
  const from = {...a,kind:'station'}, to = {...b,kind:'station'};
  const active = {version:1,startedAt:1000,from,to,itinerary};
  const session = {version:2,updatedAt:1000,from,to,when:{mode:'arrive',time:'12:30'},itinerary,active,screen:'steps'};
  assert.deepEqual(parseSession(JSON.stringify(session), 1001),session);
  assert.equal(parseSession(JSON.stringify({...session, itinerary:{...itinerary,legs:[null]}}), 1001),null);
  assert.deepEqual(parseSession(JSON.stringify({...session,screen:'go'}), 1001)?.active,active);
});
