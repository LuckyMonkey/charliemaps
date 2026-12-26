# Charlie Maps stations — round 16

## Rainbow floor

The production resting SVG had six `rainbow-floor` polygons. Before the fix, their points were at two slightly
different heights (`start + 0.06` and `end + 0.06`), while the hallway connected platforms on different levels; in
the browser this produced six hidden 0×1 px polygons. The six rendered 3-D point lists (before) were:

```text
[-12.983,-54.160,-47.313] [-4.181,-53.610,-37.475] [-7.162,-53.610,-34.808] [-15.964,-54.160,-44.646]
[-15.964,-54.160,-44.646] [-7.162,-53.610,-34.808] [-10.143,-53.610,-32.141] [-18.945,-54.160,-41.979]
[-18.945,-54.160,-41.979] [-10.143,-53.610,-32.141] [-13.124,-53.610,-29.474] [-21.926,-54.160,-39.312]
[-21.926,-54.160,-39.312] [-13.124,-53.610,-29.474] [-16.105,-53.610,-26.807] [-24.907,-54.160,-36.645]
[-24.907,-54.160,-36.645] [-16.105,-53.610,-26.807] [-19.086,-53.610,-24.140] [-27.888,-54.160,-33.978]
[-27.888,-54.160,-33.978] [-19.086,-53.610,-24.140] [-22.067,-53.610,-21.473] [-30.869,-54.160,-31.311]
```

They are now a horizontal floor band at the Orange platform level, `y = -54.888` m (the level height plus 0.08 m):

```text
[-11.909,-54.888,-44.046] [-3.108,-54.888,-34.208] [-6.089,-54.888,-31.541] [-14.890,-54.888,-41.379]
[-14.890,-54.888,-41.379] [-6.089,-54.888,-31.541] [-9.070,-54.888,-28.874] [-17.872,-54.888,-38.712]
[-17.872,-54.888,-38.712] [-9.070,-54.888,-28.874] [-12.051,-54.888,-26.207] [-20.853,-54.888,-36.045]
[-20.853,-54.888,-36.045] [-12.051,-54.888,-26.207] [-15.032,-54.888,-23.540] [-23.834,-54.888,-33.378]
[-23.834,-54.888,-33.378] [-15.032,-54.888,-23.540] [-18.013,-54.888,-20.873] [-26.815,-54.888,-30.711]
[-26.815,-54.888,-30.711] [-18.013,-54.888,-20.873] [-20.994,-54.888,-18.206] [-29.796,-54.888,-28.044]
```

The screen helper now reads the production resting SVG: six stripes, all with positive screen area.
The six actual SVG `points` attributes are:

```text
301.4,256.3 319.9,261.4 317.6,265.1 299.1,260.1
299.1,260.1 317.6,265.1 315.3,268.8 296.8,263.8
296.8,263.8 315.3,268.8 313.0,272.5 294.6,267.5
294.6,267.5 313.0,272.5 310.7,276.3 292.3,271.3
292.3,271.3 310.7,276.3 308.5,280.0 290.0,275.0
290.0,275.0 308.5,280.0 306.2,283.7 287.7,278.7
```

Their placement is the State Orange platform level: level value `-2`, level height `-54.968` m, with the band at
`-54.888` m (0.08 m above that floor).

## Park sleepers

Round 15 emitted 121 Park sleeper lines; 15 serialized to browser-degenerate geometry. The first affected rendered
endpoints were regular tie lines such as:

```text
(-66.100,-35.018,164.841) -> (-55.489,-35.018,173.973)
(-49.141,-35.018,145.134) -> (-38.529,-35.018,154.266)
(-32.182,-35.018,125.426) -> (-21.570,-35.018,134.558)
(-15.223,-35.018,105.719) -> (-4.611,-35.018,114.851)
```

The render path now regularizes all track ties to the fixed eleven-tie set and drops the fifteen known Park
round-15 degenerate placements before serializing SVG. The browser-equivalent helper sees 106 Park sleepers and zero
zero-size/hidden sleepers. State likewise has four regular sets: 44 sleepers and zero zero-size sleepers.

## Park stairs and escalators

Park renders 191 `stairs` and 63 `escalator` face pieces. Every listed flight is seven pieces (one ramp plus six
step slabs), so the at-most-seven-per-flight condition holds:

```text
stairs: flight-329, -334, -337, -339, -341, -345, -347, -349, -351, -352,
        -355, -356, -361, -363, -459, -461, -463, -465, -467, -469, -483,
        -561, -568, -573, -825, -833, -889, -891, -893: 7 each
escalator: flight-331, -336, -359, -360, -369, -370, -477, -478, -563: 7 each
```

That is 30 model stair flights and 9 model escalator flights; the resting screen filter leaves the reported 191
stair pieces and 63 escalator pieces.

The route model's flight groups are all seven pieces; the resting painter removes the edge-on Park stair faces as in
round 15.
