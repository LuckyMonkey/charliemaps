// The timetable in pieces: each day gets exactly its trips, pieces are fetched once, kept, and replaced when the season changes.
import assert from 'node:assert/strict';
import test from 'node:test';
import { timetablePieces } from '../static/pieces.mjs';
import { tripStarts } from '../static/build-data.mjs';
import { timetable } from '../static/timetable.ts';

const raw = (shift = 0) => ({
  stations: [['a'], ['b'], ['c']], routes: { 1: ['One'] }, headsigns: ['C'], walks: [], patterns: [[0, 1, 2], [2, 0]],
  services: { wk: ['1111100', '20261228', '20270103', [], ['20270101']], wk2: ['1111100', '20261228', '20270103', [], ['20270101']], hol: ['0000000', '20270101', '20270101', ['20270101'], []], old: ['1111111', '20260101', '20260102', [], []] },
  trips: { id: ['t1', 't2', 't3', 't4'], route: ['1', '1', '1', '1'], service: ['wk', 'hol', 'wk2', 'old'], pattern: [0, 1, 0, 0], headsign: [0, 0, 0, 0], start: [100 + shift, 200 + shift, 300, 400] },
  times: [1, 2, 3, 4, 5, 6, 7],
});
const site = (r: ReturnType<typeof raw>) => {
  const { version, files } = timetablePieces(r, tripStarts(r), { version: 'v', start: '20261228', end: '20270103' }, 'now');
  return new Map<string, string>([...files, ['version.json', JSON.stringify(version)]]);
};
function shelf() {
  const m = new Map<string, string>();
  return { m, match: async (k: any) => (m.has(k.url ?? k) ? new Response(m.get(k.url ?? k)) : undefined), put: async (k: any, r: Response) => { m.set(k, await r.text()); },
    delete: async (k: any) => m.delete(k.url ?? k), keys: async () => [...m.keys()].map(url => ({ url })) } as any;
}

test('pieces, storage, no connection, and a new season', async t => {
  let files: Map<string, string> | null = site(raw()), clock = 0;
  const asked: string[] = [];
  t.mock.method(globalThis, 'fetch', async (u: string) => {
    const name = u.split('/').pop()!;
    asked.push(name);
    if (!files) throw new TypeError('no connection');
    return files.has(name) ? new Response(files.get(name)) : new Response('', { status: 404 });
  });
  const kept = shelf(), open = () => Promise.resolve(kept);
  const one = timetable('http://x/', open, () => clock);
  const thursday = await one.days(['20261231']);
  assert.deepEqual(thursday.trips.id, ['t1', 't3']); assert.deepEqual(thursday.times, [1, 2, 4, 5]);
  assert.equal(asked.length, 3, 'version, base and one piece for both weekday services');
  assert.equal(await one.days(['20261231']), thursday); assert.equal(asked.length, 3);
  assert.deepEqual((await one.days(['20270101', '20261231'])).trips.id.sort(), ['t1', 't2', 't3']);
  assert.equal(asked.length, 4);
  // opened again with no connection
  files = null;
  assert.deepEqual((await timetable('http://x/', open, () => clock).days(['20270101'])).trips.id, ['t2']);
  await assert.rejects(timetable('http://x/', async () => null).days(['20270101']), /no connection/);
  // an hour later the site has another timetable: the old pieces go, the new ones come
  files = site(raw(50)); clock = 3_700_000;
  assert.deepEqual((await one.days(['20261231'])).trips.start, [150, 300]);
  assert.ok([...kept.m.keys()].every(k => files!.has(k.split('/').pop()!)));
  // the site changed again before our next look: the piece is gone, so we look at once
  files = site(raw(90));
  assert.deepEqual((await one.days(['20270101'])).trips.start, [290]);
  assert.deepEqual((await one.days(['20261231'])).trips.start, [290, 190, 300]);
});

test('the trip a bus goes on as reaches the phone, and a timetable or a kept piece without it still works', async t => {
  let files = new Map<string, string>();
  t.mock.method(globalThis, 'fetch', async (u: string) => (files.has(u.split('/').pop()!) ? new Response(files.get(u.split('/').pop()!)) : new Response('', { status: 404 })));
  const none = async () => null, old = raw(), now = { ...old, trips: { ...old.trips, stay: ['t3', '', '', ''] } };
  files = site(now as typeof old);
  const got = await timetable('http://x/', none).days(['20261231', '20270101']);
  assert.deepEqual(got.trips.id.map((id, i) => [id, got.trips.stay![i]]), [['t1', 't3'], ['t3', ''], ['t2', '']]);
  files = site(old);
  assert.ok(![...files.values()].some(x => x.includes('"stay"')));
  assert.deepEqual((await timetable('http://x/', none).days(['20261231'])).trips.stay, ['', '']);
});
