import assert from 'node:assert/strict';
import test from 'node:test';
import { loadStation, stationIndex } from '../src/plugins/station/data.ts';

test('station loader caches station and index fetches and treats 404 as missing', async () => {
  const original = globalThis.fetch;
  const calls: string[] = [];
  globalThis.fetch = (async (input: string | URL) => {
    const url = String(input);
    calls.push(url);
    if (url.endsWith('/index.json')) return new Response(JSON.stringify(['place-state', 'place-park']), { status: 200 });
    if (url.endsWith('/place-state.json')) return new Response(JSON.stringify({ id: 'place-state' }), { status: 200 });
    return new Response('', { status: 404 });
  }) as typeof fetch;
  try {
    assert.equal((await loadStation('place-state'))?.id, 'place-state');
    assert.equal((await loadStation('place-state'))?.id, 'place-state');
    assert.equal(await loadStation('place-missing'), null);
    assert.equal(await loadStation('place-missing'), null);
    assert.deepEqual(await stationIndex(), new Set(['place-state', 'place-park']));
    assert.deepEqual(await stationIndex(), new Set(['place-state', 'place-park']));
    assert.deepEqual(calls, [
      '/transit/data/stations/place-state.json',
      '/transit/data/stations/place-missing.json',
      '/transit/data/stations/index.json',
    ]);
  } finally {
    globalThis.fetch = original;
  }
});

test('a failed fetch is not kept: the next open tries again; bad ids never fetch', async () => {
  const { loadStation: load } = await import('../src/plugins/station/data.ts?again');
  const original = globalThis.fetch;
  let n = 0;
  globalThis.fetch = (async () => { n++; return n === 1 ? new Response('', { status: 503 }) : new Response(JSON.stringify({ id: 'place-x' }), { status: 200 }); }) as typeof fetch;
  try {
    assert.equal(await load('place-x'), null);
    assert.equal((await load('place-x'))?.id, 'place-x');
    assert.equal(await load('../secrets'), null);
    assert.equal(n, 2);
  } finally {
    globalThis.fetch = original;
  }
});
