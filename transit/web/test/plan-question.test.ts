import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// The planner is a .tsx file, which this runner cannot load, so this looks at the source: the one effect that asks for a plan
// must follow the whole question. A list of single fields once left out the day (playtest, 2026-12-31).
const src = readFileSync(new URL('../src/plugins/planner.tsx', import.meta.url), 'utf8');
test('a plan is asked for again when any part of the question changes', () => {
  const use = src.slice(src.indexOf('function usePlan('), src.indexOf('// ---- the plugin'));
  assert.match(use, /const asked = a && b \? planUrl\(a, b, when\) : null;/);
  assert.match(use, /\}, \[asked, tick\]\);/);
  const url = src.slice(src.indexOf('export function planUrl('), src.indexOf('function usePlan('));
  for (const part of ['a.id', 'b.id', 'when.mode', 'when.time', 'when.date']) assert.ok(url.includes(part), part);
});
