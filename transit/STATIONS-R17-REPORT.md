# Charlie Maps stations — round 17

## Page-equivalent diagnostic

The regression now fetches State and Park through `loadStation`, obtains `hints` through `trackHints`, calls
`buildModel(data, hints, 1)`, and renders with the Explorer's fixed `SCENE = 560`.

Before round 17, the page-equivalent path could lose position-bearing `tracks` entries when the station loader merged
an extra graph: nodes were remapped, but the `tracks` map remained keyed to the extra graph's old node numbers. The
model then fell back to identical station coordinates. The observed collapsed State markup was:

```text
350.0,300.3 350.0,300.3 350.0,300.3 350.0,300.3
```

Park's prior resting pass emitted 121 sleeper candidates; 15 serialized as zero-screen-length lines and were hidden.
Representative pre-fix endpoints from the round-16 browser pass were:

```text
(-66.100,-35.018,164.841) -> (-55.489,-35.018,173.973)
(-49.141,-35.018,145.134) -> (-38.529,-35.018,154.266)
(-32.182,-35.018,125.426) -> (-21.570,-35.018,134.558)
(-15.223,-35.018,105.719) -> (-4.611,-35.018,114.851)
```

The page-equivalent test now prints:

```text
R17 State rainbow start=-11.909,-54.888,-44.046 end=-3.108,-54.888,-34.208 hz=0.745270 hx=0.666763 t1=-8.000
R17 Park sleepers emitted=106 zero=0
```

The six rainbow stripes therefore share a real floor-level passage, with nonzero length and area, and the resting SVG
contains 106 Park sleepers with no zero-size sleeper line.

## Fix

When `data.ts` remaps nodes from an extra graph, it now remaps that graph's `tracks` entries to the new node indexes as
well. This keeps snapped platform positions and headings with their platforms. The test also uses the same loader,
hint producer, spread value, and scene as the page, so the screen-box assertions exercise the production data path.
