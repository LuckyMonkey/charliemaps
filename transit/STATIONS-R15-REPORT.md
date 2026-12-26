# Station explorer — round 15

Implemented without committing on `inside-3d`; rounds 5–14 remain uncommitted.

## Renderer-backed screen-box test

The old `drawnScreenBoxes` projection helper was removed. `renderExplorerRestingSvg()` is the shared resting geometry pass used by `Dollhouse.draw()` and by the test. The test takes its SVG markup, then `screenBoxesFromSvg()` computes boxes from polygon/path/circle/line/rect geometry, ancestor transforms, viewBox-to-598px scaling, stroke width, and `display`/`visibility`/`opacity` visibility.

`transit/web/test/fixtures/r14-browser-kinds.json` records Claude's round-14 WebKit fixture values used for the before pass. The test renders the round-14 mode first and matches the exact Park/State stairs, escalator and sleeper counts and platform widths within 3px:

- Park: 203 stairs, 63 escalators, 121 sleepers, platform max 201px.
- State: 112 stairs, 42 escalators, 65 sleepers, platform max 172px, six rainbow stripes.

## Round-15 after measurements from the same helper

| Check | Park Street | State |
|---|---:|---:|
| widest platform | 308.8px | 303.2px |
| stairs / escalators retained | 195 / 39 | 112 / 36 |
| max parts per flight | 7 | 7 |
| minimum stair/escalator short side | 8.65px | 9.61px |
| sleepers; minimum long side | 121; 10.79px | 65; 12.28px |
| minimum elevator width | 30.43px | 49.55px |
| State rainbow stripes; minimum area | — | 6; 191.2px² |
| earth | 45, `stroke="none"`, opacity .72 | 34, `stroke="none"`, opacity .72 |

Degenerate stair/escalator faces are omitted when their projected area is below 20px² or their short side is below 6px. Sleeper geometry is regularized where the OSM extract has rails without ties, and projected zero-length sleepers are omitted. Platforms use the broad resting camera and a longer chunky slab treatment; the State rainbow corridor is retained as six real floor polygons.

## Verification

- `tsc --noEmit` and `npx vite build` — passed
- `npm test` — passed
- `python3 transit/tools/test_build_stations.py` — passed
