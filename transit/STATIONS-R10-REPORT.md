# Charlie Maps stations — round 10

Round 10 builds on the uncommitted rounds 5–9 work on `inside-3d`. No commits, browser screenshots, or `/srv`
writes were made.

## Changes and tests

1. **Route plates.** `placeRoutePlates()` now allocates the From and To plates together in the fitted 560-unit
   screen space. It uses an 8 px inset, reserves every pin and separated step disc, rejects pairwise overlap, and
   searches the viewport when the four local slots are unavailable. A moved plate gets a short `cm-ex-leader` to
   its platform marker. The real State, Park Street, and South Station review URLs (`70022→70041`, `70075→70200`,
   `70079→NEC-2287-13`) are tested from `scratch-feed`; their drawn plate boxes are inside the viewport, disjoint,
   and clear of pins and steps.

2. **Park Street peek.** The drawn resting SVG segment set is still restricted to `special` and `streetwalk`.
   The Park dump test writes `/tmp/cm-r10-park-drawn.svg` and scans every drawn line element by feature kind:
   there are no elements with stroke/width below 3 px. The stair and escalator face families remain excluded from
   Park's resting painter, which removes the thin posts and long diagonals while preserving route data.

3. **Aquarium art.** The pattern was the weak link: a fixed `userSpaceOnUse` 48 px tile could miss a narrow,
   projected wall face, so the wall appeared flat. `stationPattern()` now uses `patternUnits="objectBoundingBox"`
   with a `24×24` viewBox; the exact pattern is shared by the browser painter and the test. The test rasterizes the
   drawn Aquarium wall SVG using ImageMagick `convert` (the available host rasterizer), then measures the wall
   sample: it contains 2 colors rather than the old 1-color result. The pattern id remains `cm-art-place-aqucl`
   and the polygon still emits `fill="url(#cm-art-place-aqucl)"`.

## Verification

```text
cd transit/web && npx tsc --noEmit
✓ passed

cd transit/web && npx vite build
✓ passed

cd transit/web && npm test
✓ 106 tests, 106 passed

python3 transit/tools/test_build_stations.py
✓ passed
```
