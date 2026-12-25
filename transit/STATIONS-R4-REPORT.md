# Charlie Maps stations, round 4

## 1. Browser-measured plate widths

Changed `web/src/plugins/station/model.ts:72-80` with `plateWidthFromText` and injectable
`measuredPlateWidth`. The table remains the first estimate for non-browser renderers.

Changed `web/src/plugins/station/explorer.tsx:100-104,202-205,230-276,289-306`:

- rendered label text now carries its font size;
- after mounting, the SVG text nodes are measured with `getComputedTextLength()`;
- the measured widths are retained by text/font and trigger a second layout pass;
- plates, floor labels, street names, feature labels, and collision boxes use those widths;
- South feature plates try a wider set of collision-free positions.

The regression test at `web/test/station-model.test.ts:49-61` injects a 1.35x text
measurement and asserts plate padding plus non-overlap. This is checked by the test
suite; I did not run Firefox or Frown in this round, so the final browser screenshot
still needs to confirm the exact fallback metrics.

## 2. Pseudo-lines

`web/src/plugins/station/model.ts:200-202` now treats `shuttle`, `Exit Only`,
`Drop-off Only`, and `Arrival only` as pseudo-platforms. The shared predicate is used
by model marks, default endpoints, chooser entries, and `tools/station-svg.mjs`.

Across the 268 station JSON files, 27 rows are hidden. The platform names/rows are:

- Airport: `Blue Line Shuttle` (2 rows)
- Ashmont: `Exit Only`
- Back Bay: `Commuter Rail Outbound Shuttle` / `Outbound Shuttle`
- Belsq: `Commuter Rail Shuttle`
- Bowdoin: `Exit Only`
- Chelsea: `Exit Only`
- Cleveland Circle: `Exit Only` (3 rows)
- Downtown Crossing: `Drop-off Only` (2 rows)
- Lake: `Exit Only`
- Mattapan: `Exit Only`
- Newton Centre: `Green Line Shuttle`
- North Station: `Commuter Rail Shuttle` (2 rows)
- Riverside: `Commuter Rail Shuttle` / `Busway`
- South Station: `Commuter Rail Shuttle`, `Shuttle` / `Bus Gates 28-29`,
  `Shuttle` / `Bus Gate 36`, `Shuttle` / `Bus Gate 37`, `Shuttle` / `Bus Gates 4-6`,
  and `Exit Only`
- Wellington: `Busway Drop-off Only`
- Wonderland: `Exit Only` and `Busway Drop-off Only`

The data scan found no `Arrival only` row, but the predicate and unit test cover it.

## 3. State rainbow hallway

`web/src/plugins/station/model.ts:383-400` now ignores State’s duplicate special
edges until it reaches the feed edge explicitly labelled `OL - Oak Grove, BL -
Bowdoin`. That puts the six saturated stripes and white casing on the Orange/Blue
change corridor used by the default route, with the named feature label generated at
the corridor midpoint. The existing State model test still verifies the special
geometry. This was verified in the model/inspection renderer, not in Firefox.

## 4. Floor labels

Floor labels at `web/src/plugins/station/explorer.tsx:230-236` now use the same
measured text widths and occupied-box collision guard as plates. Labels that cannot
fit on the default `All floors` view are dropped; the floor buttons remain the
unambiguous names. The expanded feature search also prevents North’s `Commuter Rail
shed` and `LECHMERE PLATFORM` from competing for the same small area. Firefox/Frown
visual confirmation remains outstanding.

## 5. South level plates

The four model features remain at `web/src/plugins/station/model.ts:433-439`:
`BUS TERMINAL`, `MEZZANINE`, `COMMUTER RAIL SHED`, and `RED / SILVER LOBBY`.
The browser placer now measures their text and tries eleven candidate positions per
feature (`explorer.tsx:251-266`), keeping collision checks against pins, trees, floor
names, and earlier plates. The expected browser result is all four visible in the
default scene where a clean placement exists. The inspection SVG contains all four
model features; I could not verify the final browser visibility without a browser
shoot.

## 6. Cleveland Circle

The street walk is emitted at `y = 0.12` in `web/src/plugins/station/model.ts:401-405`,
with its walk label at `y = 0.2`; surface-station nodes are flattened to street level
earlier in the model. Thus the long dashed segment is ground-plane geometry over the
fading street context, not a raised platform. This is code/model verified; no browser
camera inspection was available in this round.

## Checks

From `transit/web/`:

- `nice -n 15 npm test`: 85 passed.
- `nice -n 15 npm run build`: passed (`tsc --noEmit` and Vite build).
- Inspection SVG element counts: State 324, South 545, North 450, Park/Downtown
  Crossing 553, Cleveland Circle 473. All are below 700.

The resvg inspection PNGs remain useful for geometry and collision regressions, but
plate widths are now checked in the browser measurement pass and should be re-shot in
Firefox and Frown headless.
