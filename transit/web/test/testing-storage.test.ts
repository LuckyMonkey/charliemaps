// The test version's own storage (static/testing.js): the live site's saved things can be neither read nor changed.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

test('the test version keeps its own saved things', () => {
  class Storage {
    #m = new Map<string, string>();
    get length() { return this.#m.size; }
    getItem(k: string) { return this.#m.get(k) ?? null; }
    setItem(k: string, v: string) { this.#m.set(String(k), String(v)); }
    removeItem(k: string) { this.#m.delete(k); }
    key(i: number) { return [...this.#m.keys()][i] ?? null; }
    clear() { this.#m.clear(); }
  }
  const raw = { get: Storage.prototype.getItem, size: Object.getOwnPropertyDescriptor(Storage.prototype, 'length')!.get! };
  const local = new Storage();
  local.setItem('charliemaps.bus-plugins', '["bat"]'); // saved by the live site
  vm.runInNewContext(readFileSync(new URL('../static/testing.js', import.meta.url), 'utf8'), { Storage, Object });
  assert.equal(local.getItem('charliemaps.bus-plugins'), null);
  assert.equal(local.length, 0);
  local.setItem('charliemaps.bus-plugins', '["lrta"]'); local.setItem('b', '2');
  assert.equal(local.getItem('charliemaps.bus-plugins'), '["lrta"]');
  assert.deepEqual([local.length, local.key(0), local.key(1), local.key(2)], [2, 'charliemaps.bus-plugins', 'b', null]);
  local.removeItem('b');
  assert.equal(local.length, 1);
  local.clear();
  assert.equal(local.length, 0);
  assert.equal(raw.get.call(local, 'charliemaps.bus-plugins'), '["bat"]', 'the live site still has its own');
  assert.equal(raw.size.call(local), 1);
});

test('the test version keeps its own copies of files', async () => {
  const all = new Map<string, Map<string, string>>();
  class CacheStorage {
    async open(k: string) { if (!all.has(k)) all.set(k, new Map()); const c = all.get(k)!; return { match: async (r: string) => c.get(r), put: async (r: string, v: string) => { c.set(r, v); } }; }
    async has(k: string) { return all.has(k); }
    async delete(k: string) { return all.delete(k); }
    async keys() { return [...all.keys()]; }
    async match(r: string) { for (const c of all.values()) if (c.has(r)) return c.get(r); return undefined; }
  }
  const caches = new CacheStorage();
  await (await caches.open('charlie-page')).put('/', 'live');
  vm.runInNewContext(readFileSync(new URL('../static/testing.js', import.meta.url), 'utf8'), { CacheStorage, Promise });
  assert.deepEqual([await caches.keys(), await caches.has('charlie-page'), await caches.match('/')], [[], false, undefined]);
  await (await caches.open('charlie-page')).put('/', 'test');
  assert.deepEqual([await caches.keys(), await caches.match('/')], [['charlie-page'], 'test']);
  await caches.delete('charlie-page');
  assert.deepEqual([...all.keys()], ['charlie-page'], 'the live copy is still there');
  assert.equal(all.get('charlie-page')!.get('/'), 'live');
});

test('the live worker leaves the test folder alone', async () => {
  const { LEAVE_TEST } = await import('../static/build-data.mjs');
  let listen: (e: object) => void = () => undefined;
  vm.runInNewContext(LEAVE_TEST, { self: { registration: { scope: 'https://x.org/charliemaps/' }, addEventListener: (_: string, f: typeof listen) => { listen = f; } } });
  const stopped = (url: string) => { let s = false; listen({ request: { url }, stopImmediatePropagation: () => { s = true; } }); return s; };
  assert.deepEqual(['dev/', 'dev/assets/a.js', '', 'data/network.json', '?a=dev/'].map(p => stopped(`https://x.org/charliemaps/${p}`)), [true, true, false, false, false]);
});
