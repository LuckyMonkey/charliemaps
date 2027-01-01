// The bus plugins (src/regional, docs/REGIONAL.md): what is accepted, what is fetched and when, how one fails, and times.
import assert from 'node:assert/strict';
import test from 'node:test';
import { BadPlugin, readIndex, readManifest, readMap, readTimes } from '../src/regional/format.ts';
import { BusPlugins, KEY, savedIds } from '../src/regional/store.ts';
import { addDays, bostonNow, clockOf, coverage, departures, holiday } from '../src/regional/times.ts';
import { overlay, setOverlay, watchOverlay } from '../src/mapOverlay.ts';

const manifest = (id = 'bat', data: object = {}, rest: object = {}) => ({
  format: 1, id, name: 'Brockton Area Transit', short: 'BAT', kind: 'local', color: '#1f5fa8', covers: 'Brockton', site: 'https://example.org/',
  source: { name: 'Feed', url: 'https://example.org/feed.zip', checked: '20261231' },
  licence: { name: 'A licence', url: 'https://example.org/licence', credit: 'Data provided by someone', stated: true },
  data: { version: 'abc', built: '20261231', times: true, from: '20261231', to: '20270104', shapes: 'feed', routes: 2, stops: 3, mapBytes: 10, bytes: 20, box: [42, -71.1, 42.1, -71], ...data }, ...rest,
});
// Thursday 31 December to Monday 4 January; service 0 runs on all days but the holiday, service 1 only on the holiday
const map = (id = 'bat') => ({
  format: 1, id, from: '20261231', services: ['10111', '01000'],
  stops: [['Centre', 4200000, -7110000], ['Mill Street', 4205000, -7105000], ['Station', 4210000, -7100000]],
  routes: [{ short: '1', name: 'Mill', color: '#aa0000', stops: [0, 1, 2], paths: [[4200000, -7110000, 5000, 5000, 5000, 5000]] },
    { short: '2', name: 'Express', color: '#00aa00', stops: [0, 2], paths: [[4200000, -7110000, 10000, 10000]] }],
});
const times = (route: number, id = 'bat') => route === 0
  ? { format: 1, id, route, patterns: [{ to: 'Station', stops: [0, 1, 2], quiet: [1] }, { to: 'Centre', stops: [2, 1, 0] }], profiles: [[0, 5, 5]], trips: [0, 0, 480, 0, 0, 0, 480, 0, 0, 0, 1445, 0, 1, 0, 540, 0, 0, 1, 600, 0] }
  : { format: 1, id, route, patterns: [{ to: 'Station', stops: [0, 2] }], profiles: [[0, 7]], trips: [0, 0, 470, 0] };

function server(files: Record<string, unknown>) {
  const asked: string[] = [];
  return { asked, get: async (path: string) => { asked.push(path); const f = files[path.split('?')[0]]; if (f === undefined) throw new Error('404'); if (f instanceof Error) throw f; return structuredClone(f); } };
}
function keep(start?: string) {
  const kept = new Map<string, string>(start === undefined ? [] : [[KEY, start]]);
  return { kept, getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => { kept.set(k, v); } };
}
const files = () => ({ 'index.json': { format: 1, plugins: [manifest(), manifest('lrta')] },
  'bat/manifest.json': manifest(), 'bat/map.json': map(), 'bat/times-0.json': times(0), 'bat/times-1.json': times(1),
  'lrta/manifest.json': manifest('lrta'), 'lrta/map.json': map('lrta'), 'lrta/times-0.json': times(0, 'lrta'), 'lrta/times-1.json': times(1, 'lrta') });

test('a good manifest is read, and a bad one is refused', () => {
  assert.equal(readManifest(manifest(), 'bat').data.to, '20270104');
  const bad: [string, unknown][] = [
    ['not an object', 7], ['another format', { ...manifest(), format: 2 }], ['another id', manifest('lrta')], ['a path as id', manifest('../x')],
    ['a colour that is code', manifest('bat', {}, { color: 'red;background:url(x)' })], ['a script address', manifest('bat', {}, { site: 'javascript:alert(1)' })],
    ['times without an end', manifest('bat', { to: null })], ['an impossible day', manifest('bat', { to: '20271345' })], ['another continent', manifest('bat', { box: [48, 2, 49, 3] })],
    ['times from a source with no licence', manifest('bat', {}, { licence: { name: 'None', url: '', credit: 'x', stated: false } })],
    ['no credit', manifest('bat', {}, { licence: { name: 'x', url: '', stated: true } })], ['a name that never ends', manifest('bat', {}, { name: 'x'.repeat(500) })],
  ];
  for (const [what, m] of bad) assert.throws(() => readManifest(m, 'bat'), BadPlugin, what);
});

test('the list leaves out a bad or repeated entry and keeps the others', () => {
  assert.deepEqual(readIndex({ format: 1, plugins: [manifest(), { id: 'x' }, manifest(), manifest('lrta')] }).map(m => m.id), ['bat', 'lrta']);
  assert.throws(() => readIndex({ format: 1 }), BadPlugin);
});

test('map and timetable files are checked against each other', () => {
  const m = readManifest(manifest()), good = readMap(map(), m);
  assert.deepEqual(good.routes[0].paths[0].at(-1), [42.1, -71]);
  assert.throws(() => readMap(map('lrta'), m), BadPlugin);
  assert.throws(() => readMap({ ...map(), routes: [{ ...map().routes[0], stops: [9] }] }, m), BadPlugin);
  assert.throws(() => readMap({ ...map(), services: ['1x'] }, m), BadPlugin);
  assert.throws(() => readMap({ ...map(), stops: [['Nowhere', 0, 0]] }, m), BadPlugin);
  assert.throws(() => readTimes(times(1), m, good, 0), BadPlugin);
  assert.throws(() => readTimes({ ...times(0), trips: [0, 0, 480] }, m, good, 0), BadPlugin);
  assert.throws(() => readTimes({ ...times(0), trips: [0, 5, 480, 0] }, m, good, 0), BadPlugin);
  assert.throws(() => readTimes({ ...times(0), profiles: [[0, 5]] }, m, good, 0), BadPlugin);
});

test('nothing is fetched while every plugin is off', async () => {
  const s = server(files()), p = new BusPlugins(s.get, keep());
  await p.start();
  assert.deepEqual(s.asked, []);
  assert.deepEqual(p.shown, []);
  assert.equal(overlay(), null);
});

test('switching on fetches that plugin only, its times only at a stop, and is remembered', async () => {
  const s = server(files()), k = keep(), p = new BusPlugins(s.get, k);
  await p.turn('bat', true);
  assert.deepEqual(s.asked, ['bat/manifest.json', 'bat/map.json?v=abc']);
  assert.equal(k.kept.get(KEY), '["bat"]');
  const got = await p.timesAt(p.shown[0], 1);
  assert.deepEqual([...got.times.keys()], [0]);
  await p.timesAt(p.shown[0], 1);
  assert.deepEqual(s.asked.slice(2), ['bat/times-0.json?v=abc'], 'one file, asked for once');

  const again = server(files()), q = new BusPlugins(again.get, k); // the next visit
  await q.start();
  assert.deepEqual(q.shown.map(x => x.manifest.id), ['bat']);
  await q.turn('bat', false);
  assert.deepEqual(q.shown, []);
  assert.equal(k.kept.get(KEY), '[]');
  const third = server(files());
  await new BusPlugins(third.get, k).start();
  assert.deepEqual(third.asked, [], 'off again: nothing is fetched');
});

test('one broken plugin does not touch the others', async () => {
  const f = { ...files(), 'bat/map.json': { ...map(), routes: 'broken' } } as Record<string, unknown>;
  const s = server(f), p = new BusPlugins(s.get, keep('["bat","lrta","gone"]'));
  p.watch(() => { throw new Error('a listener that fails'); });
  await p.start();
  assert.deepEqual(p.shown.map(x => x.manifest.id), ['lrta']);
  assert.match(p.state('bat').error!, /damaged/);
  assert.match(p.state('gone').error!, /could not be loaded/);
  f['bat/map.json'] = map();
  await p.turn('bat', true); // try again
  assert.equal(p.state('bat').error, null);
  assert.equal(p.shown.length, 2);
});

test('a bad timetable file names its route and leaves the others', async () => {
  const f = files() as Record<string, unknown>; f['bat/times-1.json'] = new Error('offline');
  const p = new BusPlugins(server(f).get, keep('["bat"]'));
  await p.start();
  const got = await p.timesAt(p.shown[0], 0);
  assert.deepEqual([[...got.times.keys()], got.missing], [[0], [1]]);
  f['bat/times-1.json'] = times(1);
  assert.deepEqual((await p.timesAt(p.shown[0], 0)).missing, [], 'asked again next time');
});

test('switched off while it loads: it stays off', async () => {
  let go: (v: unknown) => void = () => undefined;
  const p = new BusPlugins(path => (path.includes('manifest') ? new Promise(r => { go = r; }) : Promise.resolve(map())), keep());
  const on = p.turn('bat', true);
  await p.turn('bat', false);
  go(manifest());
  await on;
  assert.deepEqual([p.shown, p.state('bat').on], [[], false]);
});

test('a damaged or forbidden record on the phone is an empty one', () => {
  for (const v of ['{', '7', '{"a":1}', '["../../x", 3, null]']) assert.deepEqual(savedIds(keep(v)), []);
  assert.deepEqual(savedIds({ getItem: () => { throw new Error('private'); } }), []);
  assert.deepEqual(savedIds(keep('["bat","bat","lrta"]')), ['bat', 'lrta']);
});

test('the list is fetched once, and again after it failed', async () => {
  const f: Record<string, unknown> = {}, s = server(f), p = new BusPlugins(s.get, keep());
  await assert.rejects(p.index());
  f['index.json'] = files()['index.json'];
  assert.equal((await p.index()).length, 2);
  await p.index();
  assert.equal(s.asked.length, 2);
});

const loaded = () => {
  const m = readManifest(manifest()), g = readMap(map(), m);
  return { m, g, t: new Map([0, 1].map(i => [i, readTimes(times(i), m, g, i)])) };
};
const at = (stop: number, date: string) => { const { m, g, t } = loaded(); return departures(m, g, t, stop, date).map(d => `${clockOf(d.minute)} ${g.routes[d.route].short} ${d.to}`); };

test('a stop shows the buses that leave it on that day', () => {
  assert.deepEqual(at(0, '20261231'), ['7:50 AM 2 Station', '8:00 AM 1 Station', '12:05 AM 1 Station'], 'the same bus twice is one line, the last stop is not a departure');
  assert.deepEqual(at(1, '20261231'), ['9:05 AM 1 Centre'], 'no time for a stop that only lets people off');
  assert.deepEqual(at(2, '20261231'), ['9:00 AM 1 Centre']);
  assert.deepEqual(at(0, '20270101'), ['12:05 AM 1 Station', '10:00 AM 1 Station'], 'the holiday, and last night’s bus after midnight');
  assert.deepEqual(at(0, '20270102'), ['7:50 AM 2 Station', '8:00 AM 1 Station', '12:05 AM 1 Station'], 'the holiday had no late bus');
});

test('after its last day a timetable shows nothing', () => {
  const { m, g, t } = loaded();
  assert.equal(coverage(m, '20270104'), 'ok');
  assert.ok(departures(m, g, t, 0, '20270104').length);
  assert.equal(coverage(m, '20270105'), 'ended');
  assert.deepEqual(departures(m, g, t, 0, '20270105'), []);
  assert.equal(coverage(m, '20261230'), 'early');
  assert.equal(coverage(readManifest(manifest('bat', { times: false, from: null, to: null })), '20261231'), 'none');
});

test('days and clocks are Boston’s', () => {
  assert.deepEqual(bostonNow(Date.parse('2027-01-01T04:59:00Z')), { date: '20261231', minute: 1439 });
  assert.deepEqual(bostonNow(Date.parse('2027-01-01T05:00:00Z')), { date: '20270101', minute: 0 });
  assert.equal(addDays('20261231', 1), '20270101');
  assert.equal(addDays('20270315', -1), '20270314');
  assert.deepEqual([0, 720, 1439, 1445].map(clockOf), ['12:00 AM', '12:00 PM', '11:59 PM', '12:05 AM']);
});

test('holidays are known, so the app can warn about them', () => {
  const in2027 = Array.from({ length: 365 }, (_, i) => addDays('20270101', i)).filter(holiday);
  assert.deepEqual(in2027, ['20270101', '20270118', '20270215', '20270419', '20270531', '20270619', '20270704', '20270906', '20271011', '20271111', '20271125', '20271225']);
});

test('the map hears about the extra layer and can stop listening', () => {
  let heard = 0;
  const stop = watchOverlay(() => { heard++; });
  const layer = { box: null, far: null, draw: () => undefined, labels: () => undefined, hits: () => [] };
  setOverlay(layer); assert.equal(overlay(), layer);
  stop(); setOverlay(null);
  assert.deepEqual([heard, overlay()], [1, null]);
});
