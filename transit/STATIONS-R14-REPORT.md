# Station explorer — round 14

Implemented without committing on `inside-3d`; rounds 5–13 remain uncommitted.

## What changed and how the screen-box test proves it

1. **Quarry cut, not dollhouse.** Removed the outer earth box. Underground earth is now only the terrace risers around each station level, with `stroke="none"` and `opacity=".72"`; station walls are also unoutlined. `drawnScreenBoxes(model, 580)` uses the renderer's fit, pose and projection and asserts every `earth` box is unstroked and never full-opacity at a viewport edge. Park has 54 earth risers and State has 41.

2. **Platform-level opening frame.** The resting fit is established by platform slabs; routes still pass their own focus and retain route fitting. Park's platform box is 333.8 px wide and State's is 329.1 px in a 580 px viewport (57.6% and 56.7%). Park's visual slabs are lengthened to the chunky 120 m treatment used by this complex.

3. **Chunky vertical circulation.** Every stairs/escalator flight has one ramp plus six step slabs, tagged with a flight id. The screen-box test groups by id and asserts no flight has more than 7 elements and no element has a short side below 6 px. Park: 29 stair flights and 9 escalator flights, 7 elements maximum, 6.34 px minimum short side. State: 16 and 6 flights, 7 maximum, 11.26 px minimum across both families.

4. **Tracks read as tracks.** Rails are 2.2 px strokes over a dark trackbed; sleepers are 2 px strokes with 7 m screen geometry and even spacing. The test checks the projected sleeper boxes' long side is at least 8 px and rejects zero-area sleepers. State's five drawn sleepers measure 19.98 px minimum long side; Park's OSM track extract supplies rails but no sleeper segments.

5. **Elevators read as shafts.** Elevator shaft boxes are widened to 14 m, span their served levels, and share an elevator id so the test measures the union of all visible shaft faces. Park's ten shafts are at least 52.71 px wide; State's four are at least 59.04 px, both above the 28 px requirement.

6. **State rainbow hallway restored.** Rainbow floor faces remain at the platform level, visible with positive projected area. The screen-box test finds all 6 State stripes, with a minimum box area of 736.07 px².

The helper and assertions are in `transit/web/src/plugins/station/model.ts` and `transit/web/test/station-model.test.ts`.

## Verification

- `npm run build` — passed (`tsc --noEmit`, Vite build)
- `npm test` — 109 passed
- `python3 transit/tools/test_build_stations.py` — passed
