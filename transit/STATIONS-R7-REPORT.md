# Charlie Maps stations — round 7

Round 7 builds on the uncommitted rounds 5–6 changes. No browser screenshots were made here; Claude's WebKit review remains the visual check. The tests use the real station JSON in `scratch-feed/`, build the same `Model` used by the explorer, and inspect the SVG polygon primitive emitted by `renderFaceSvg`.

## Changes and rendered-output tests

1. **Step numbers.** The browser now separates every projected step point before drawing its 24 px disc, adds a leader to moved points, and reserves the disc boxes during plate placement. The real State, Park Street and Government Center route tests assert pairwise 22-unit spacing after the same projection/separation pass.

2. **Chunky platforms.** Every real platform gets a solid route-colour slab even when OSM supplies an outline; slabs use darker side faces and a thicker footprint. Real State, Park Street and Government Center platform faces are projected and serialized as SVG polygons; tests assert their drawn bounds and fill.

3. **Thin structure lines.** The resting painter emits only named features and street walks from `segs`; rails, hall webs, posts, wires and lane detail are suppressed. State, Park Street and South Station tests assert that the resting drawn-segment filter has no stroke under 2 px.

4. **State rainbow hallway.** The special is now six solid floor quads running from the Orange Oak Grove slab to the Blue slab, with a 24 m corridor width. The real State model test checks six stripes and both slab endpoints.

5. **Aquarium art.** Wall faces carry the Aquarium pattern ID and the browser serializes them as `fill="url(#cm-art-place-aqucl)"`; the real Aquarium test checks that exact drawn fill rather than merely checking that an art table entry exists.

6. **Green Line area.** The merged scratch-feed area has four calm named street pins, a street plane, and dotted street walks. Duplicate graph nodes are collapsed to one pin per stop; the real Reservoir area model test checks Cleveland Circle, Reservoir, Chestnut Hill Avenue and Sutherland Road plus the street face. Tapping a place pin shows its name, and the choice popover offers **Enter here**.

7. **From/To plates.** Opening a station no longer creates a route: the scene is calm and the step area says **Where to?**. From/To changes, platform/place/entrance choices, and **Enter here** are the only route starts. The real station geometry tests cover resting output; the route tests cover the resulting route shape.

## Matt's peek-first rule

- Ground place/street pins resolve **Enter here** through `nearestEntrance`, using the destination pin's coordinates; surface-area stops count as ground level.
- Walk paths are Dijkstra paths with a no-revisited-node test for State, Park Street and South Station. The displayed default routes are compacted to at most five steps.
- The walk is a white-cased dotted ribbon with white marching footstep marks. Step prose uses “Walk”; train platforms retain their line-colour discs.

## Checks

From `transit/web`:

- `npx tsc --noEmit` — passed
- `npx vite build` — passed
- `npm test` — 95 passed

From the repository root:

- `python3 transit/tools/test_build_stations.py` — passed (`builder fixture: complex merge and street edges ok`)

The Green Line dev data is regenerated into the repository-local `scratch-feed/` by the existing station builder workflow; it is never written to `/srv`.
