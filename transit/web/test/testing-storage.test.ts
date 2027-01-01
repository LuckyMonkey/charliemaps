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
