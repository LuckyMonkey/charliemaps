# Charlie Maps stations — round 8

The round 7 changes remain uncommitted in this worktree; round 8 builds on them.

1. **State slabs.** OSM platform polygons now have their own `osm-platform` kind and are omitted from the calm peek; the route-colour slabs are painted above floor hulls. The real `scratch-feed/place-state.json` test checks Orange and Blue slab polygons and their projected thickness (≥14 px).

2. **Calm geometry.** Resting SVG output now admits only the outer earth box, floors/walls, route slabs, chunky stairs/escalators, rainbow floors and surface street planes; rails, trains, posts, halls, buildings and shafts stay out. The rendered primitive test covers State, Park Street, South, Aquarium, Government Center and Reservoir and checks there are no thin resting strokes.

3. **Green Line camera.** `frameForModel()` fits all real marks and reserves a 40-unit viewport margin. The real Reservoir/Green Line-area test checks every pin centre is inside that margin.

4. **Aquarium art.** The wall pattern is now twice the scale, darker and higher contrast (`#244b63`, 2.4 px, 0.9 opacity). The Aquarium rendered-model test verifies the pattern is attached to a wall and its contrast remains at least 1.6:1.

5. **Review hook.** The standalone explorer accepts `?inside=<station>&from=<node>&to=<node>` and `&enter=<place pin id>` (either the place node id or its `place-*` station id). Direct node routes start immediately; `enter` selects the entrance nearest that place before routing to `to`. The route tests enforce no revisits and at most five steps.

Review node ids and URLs:

- State, Orange → Blue: `70022` → `70041` — `/?inside=place-state&from=70022&to=70041`
- Park Street, Red → Green: `70075` → `70200` — `/?inside=place-pktrm&from=70075&to=70200`
- South Station, Red → Commuter Rail: `70079` → `NEC-2287-13` — `/?inside=place-sstat&from=70079&to=NEC-2287-13`

To regenerate the local review data, run:

```sh
python3 transit/tools/build-stations.py <GTFS-directory-or-zip> scratch-feed
```

No `/srv` data is involved. Validation: `tsc`, `npx vite build`, `npm test`, and `python3 transit/tools/test_build_stations.py`.
