import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { inkOn } from '../src/ink.ts';
import { fareLine } from '../src/plugins/fare.ts';
import { cardNote } from '../src/plugins/livetimes.ts';
import { ICONS, LANDMARKS, LOGAN, findLandmarks, landmarkName, landmarkPlace, withLandmarks } from '../src/landmarks.ts';

const css = ['../src/styles.css', '../src/regional/regional.css'].map(f => readFileSync(new URL(f, import.meta.url), 'utf8')).join('\n');

test('one scale: no size outside it, except the pictures of a bus stop sign and the in-car screen', () => {
  const stray = css.split('\n').filter(l => /font(-size)?:[^;}]*\d(px|rem)/.test(l))
    .filter(l => !/--t[1-5]:|cm-bus-(route b|frequent|tow|band|code)|max\(14px|clamp\((2[4-9]|3\d)px/.test(l));
  assert.deepEqual(stray, []);
  assert.match(css, /--t1: max\(14px/);
});

test('words on a line colour read at 4.5 to 1 or better', () => {
  const lum = (h: string) => { const [r, g, b] = [1, 3, 5].map(i => { const v = parseInt((h.length === 4 ? h.replace(/\w/g, '$&$&') : h).slice(i, i + 2), 16) / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  for (const c of ['#DA291C', '#ED8B00', '#00843D', '#003DA5', '#7C878E', '#80276C', '#008EAA', '#006595', '#FFC72C']) {
    const [a, b] = [lum(c), lum(inkOn(c))].sort((x, y) => y - x);
    assert.ok((a + 0.05) / (b + 0.05) >= 4.5, c);
  }
});

test('landmarks: about sixty, each in Greater Boston, with its own id and a drawing', () => {
  const places = LANDMARKS.filter(m => m.icon !== 'plane');
  assert.ok(places.length >= 40 && places.length <= 62);
  assert.equal(new Set(LANDMARKS.map(m => m.id)).size, LANDMARKS.length);
  for (const m of LANDMARKS) {
    assert.ok(ICONS[m.icon], m.icon);
    assert.ok(m.lat > 42 && m.lat < 42.6 && m.lon > -71.4 && m.lon < -70.8, m.name);
  }
});

test('landmarks are found by name and by what people call them', () => {
  assert.equal(findLandmarks('fenway')[0].id, 'fenway-park');
  assert.equal(findLandmarks('MFA')[0].id, 'museum-of-fine-arts');
  assert.equal(findLandmarks('logan')[0].id, 'logan');
  assert.equal(findLandmarks('red sox')[0].id, 'fenway-park');
  assert.deepEqual(findLandmarks('x'), []);
});

test('a station people mean stays ahead of a landmark', () => {
  const r = (name: string) => ({ name });
  assert.deepEqual(withLandmarks('park', [r('Park Street'), r('Lake Park')], [r('Fenway Park')]).map(x => x.name), ['Park Street', 'Lake Park', 'Fenway Park']);
  assert.equal(withLandmarks('fenway park', [r('Ipswich St @ Fenway')], [r('Fenway Park')])[0].name, 'Fenway Park');
  assert.equal(withLandmarks('harvard', [r('Harvard'), r('Harvard Ave')], [r('Harvard Yard')])[0].name, 'Harvard');
});

test('a place in a link keeps its name; a terminal is the bus stop at its door', () => {
  const fenway = LANDMARKS.find(m => m.id === 'fenway-park')!;
  assert.equal(landmarkName(landmarkPlace(fenway).id), 'Fenway Park');
  assert.deepEqual(LOGAN.terminals.map(t => t.id), ['A', 'B', 'C', 'E']);
  assert.equal(landmarkPlace(LANDMARKS.find(m => m.terminal === 'A')!).id, '17091');
});
test('a trip that costs nothing says Free, and a late one is marked late from the first minute', () => {
  const f = (card: number | null, cash: number | null) => fareLine({ card, cash, currency: 'USD', parts: [], notes: [] });
  assert.equal(f(0, 0), 'Free');
  assert.equal(f(240, 240), '$2.40 with a CharlieCard, contactless or cash');
  assert.equal(f(170, 200), '$1.70 with a CharlieCard or contactless · $2.00 cash');
  assert.equal(f(null, null), 'Fare not known');
  const late = (s: number) => cardNote({ legs: [{ kind: 'ride', dep: 1000 + s, arr: 1600 + s, times: 'live', sched: { dep: 1000, arr: 1600 } }] } as never, 'live', 1000, 1010);
  assert.deepEqual(late(0), { text: 'Live: on time', kind: 'live' });
  assert.deepEqual(late(60), { text: 'Live: 1 min late', kind: 'late' });
});
