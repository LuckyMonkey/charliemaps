// Landmarks in fridge.run's search: found by name and by other words, a page never longer than asked, pages without gaps.
import test from 'node:test';
import assert from 'node:assert/strict';
import { findPlaces } from '../src/places.js';
import { searchNode } from '../src/search.js';

type Node = { items: { title: string; link: string }[]; results: { id: string; href: string }[]; next_cursor: string | null };
test('a landmark is found by its name, by what people call it, and not by a stray letter', () => {
  assert.equal(findPlaces('fenway park')[0]?.link, '/transit/?place=fenway-park');
  assert.equal(findPlaces('red sox')[0]?.id, 'fenway-park');
  assert.equal(findPlaces('logan')[0]?.id, 'logan');
  assert.deepEqual(findPlaces('f'), []);
  assert.deepEqual(findPlaces('zzzz'), []);
});
test('places are in both answers, and pages hold what was asked for without repeats', () => {
  const first = searchNode('park', 5) as Node;
  assert.ok(first.items.some(i => i.link.startsWith('/transit/?place=')));
  assert.ok(first.results.some(r => r.id.startsWith('charlie-maps:landmark:')));
  const seen = first.results.map(r => r.id);
  let cursor = first.next_cursor;
  for (let n = 0; cursor && n < 4; n++) {
    const page = searchNode('park', 5, cursor) as Node;
    assert.ok(page.results.length <= 5);
    assert.ok(!page.results.some(r => r.id.includes(':landmark:')));
    seen.push(...page.results.map(r => r.id)); cursor = page.next_cursor;
  }
  assert.ok(first.results.length <= 5);
  assert.equal(new Set(seen).size, seen.length);
});
test('a place whose own name was asked for comes before stations that only mention it', () => {
  const { items } = searchNode('fenway park', 5) as Node;
  assert.equal(items[0].link, '/transit/?place=fenway-park');
});
