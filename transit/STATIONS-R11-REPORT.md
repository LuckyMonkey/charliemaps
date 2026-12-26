# Charlie Maps stations — round 11

Round 11 builds on the uncommitted rounds 5–10 work on `inside-3d`. No commits, browser screenshots, or `/srv`
writes were made.

## Changes and rendered-output tests

1. **Tagged drawn geometry.** `renderFaceSvg()` now puts `data-kind` on every drawn face polygon and preserves an
   optional `data-id`. Resting lines, walk primitives, step/plate leaders, pins, compass paths, tree primitives,
   plate rectangles, the edge mask, and the art motif are tagged at their emission sites as well. Special walks use
   `special-N` IDs and street walks use their edge ID. The R11 test serializes the real Park resting face list and
   checks each polygon for `data-kind`.

2. **Park Street peek.** The painter now excludes both `stairs` and `escalator` faces for the Park alias used by the
   browser (`place-dwnxg`, opened as `place-pktrm`), not just the public station URL. The test uses the drawn resting
   face list, not `segs`. The report list of resting polygons with a screen box whose short side is under 20 px is:
   **none**; no resting polygon remains in that category. Route geometry still retains the stair/escalator faces.

3. **Aquarium art.** Aquarium’s pattern is now a repeating user-space tile:
   `width="28" height="28" patternUnits="userSpaceOnUse" viewBox="0 0 24 24" preserveAspectRatio="none"`.
   Patterned front-facing walls receive painter rank 750,000: floors and earth first, patterned walls next, route
   slabs at 1,000,000, then walk/labels/markers. This keeps the wall above the floor hull and below the readable
   platform blocks; the SVG edge-gradient is in `<defs>` and is not painted over the scene. The R11 test rasterizes
   the whole 560×560 Aquarium scene with ImageMagick `convert`, crops the largest visible patterned-wall box at its
   on-screen position, and requires more than one pixel colour.

4. **Plate text.** Destination cleanup removes a repeated leading line word such as `Green /`, so Park’s Green plate
   is `GREEN LINE B / Government Center & North`. Route plates wrap at a wider measured allowance and size to their
   widest wrapped line, rather than clamping the plate to 150 px; `Ashmont/Braintree` therefore fits at Park and
   South. The R11 test checks the cleaned destination and measured plate width for the long Red destination.

## Verification

```text
cd transit/web && npx tsc --noEmit       ✓ passed
cd transit/web && npx vite build         ✓ passed
cd transit/web && npm test               ✓ passed
python3 transit/tools/test_build_stations.py  ✓ passed
```
