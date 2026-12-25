# Charlie Maps stations — round 3 report

Inspection was done with the new `--png` path in `tools/station-svg.mjs`, using `/tmp/cm-resvg` and the generated station data in `/tmp/cm-st`. The five final PNGs are in `/tmp/cm-r3-final/`.

## 1. Plate sizing

Added a real-font per-character width table and shared `plateTextWidth`/`plateWidth` helpers in `web/src/plugins/station/model.ts:56-70`. The browser placer now uses those widths for feature and platform/entrance plates in `web/src/plugins/station/explorer.tsx:195-198,245-251`; the inspection renderer uses the same helper in `tools/station-svg.mjs:53,63`. The regression test covers the long round-3 strings in `web/test/station-model.test.ts:41-46`.

PNG check: State shows the rainbow label fully inside its green plate; South/North long labels and the two Winter Street labels are no longer visibly clipped. Cleveland’s `~5 min walk` plates also fit.

## 2. Shuttle pseudo-lines

Centralized shuttle/exit-only detection in `web/src/plugins/station/model.ts:191-193`. Model marks omit those platforms at `web/src/plugins/station/model.ts:211,221`; defaults and pickers use the same predicate at `web/src/plugins/station/explorer.tsx:59,65,362`; the inspection renderer also excludes them at `tools/station-svg.mjs:48`.

PNG check: South has no “Shuttle → Bus Gate …” label, and North has no “Commuter Rail Shuttle” labels. The test loads the real South/North JSONs from `/tmp/cm-st` and verifies the filtered marks (`web/test/station-model.test.ts:48-56`).

## 3. State rainbow hallway

The model now enforces a 120 m minimum for State’s special corridor, adds a white casing and six saturated parallel stripes at `web/src/plugins/station/model.ts:380-387`, and includes the feature in the normal framing path. The label remains `The rainbow hallway` from the station special data.

PNG check: State’s rainbow is now a strong, clearly visible six-stripe corridor crossing the default scene, with its label visible. It is no longer the faint short stripe at the top.

## 4. North Station

Added a separate street-level Commuter Rail shed box and small `Commuter Rail shed` plate at `web/src/plugins/station/model.ts:424-431`. The existing named long-walk special is retained and receives the corrected measured plate width.

PNG check: North shows the long-walk corridor and label, no shuttle labels, and a separate shed label/box at street level. The shed outline is present, though it is visually quiet against the larger cutaway shell; see remaining issues below.

## 5. South Station

Kept one headhouse shell around the complex at `web/src/plugins/station/model.ts:451-453` and added four small side plates—`BUS TERMINAL`, `MEZZANINE`, `COMMUTER RAIL SHED`, and `RED / SILVER LOBBY`—at `web/src/plugins/station/model.ts:433-439`. The plates use the shared measured metrics and small CSS size.

PNG check: South has one light outlined envelope and the four level names are readable as individual small plates rather than stacked floor-name text. The plates are concentrated on the right side of this fixed inspection angle, but no longer overlap each other.

## 6. Cleveland Circle area

Surface complexes now flatten all node/platform heights to street level and skip floor slabs entirely at `web/src/plugins/station/model.ts:205-207,222,280-282`. The default candidate selection excludes both shuttle and exit-only pseudo-platforms at `web/src/plugins/station/explorer.tsx:59-65,362`.

PNG check: Cleveland has no below-street slab and no floating `PLATFORM` floor label. Its default visible endpoints are real Green Line platforms; the `Exit Only` platform is not shown as a default label.

## 7. Chonk / R1 strokes

Production SVG now uses 2.5 px outlines for major faces, ground, platforms and the shed, 3 px minimum platform-edge strokes, and retains the 7 px walk over a 12 px casing at `web/src/plugins/station/explorer.tsx:122-129`. The inspection renderer follows the 2.5 px outline rule at `tools/station-svg.mjs:37-40`.

PNG check: the headhouse/shed outlines and platform edges read as deliberate heavy geometry instead of 1–1.5 px hairlines. The walk remains the strongest line in the scene.

## 8. Fading street and track ends

Replaced the stage-centered radial mask with explicit five-piece end fades in the browser at `web/src/plugins/station/explorer.tsx:127-130` and in the PNG renderer at `tools/station-svg.mjs:41-45`. OSM street centerlines are now emitted as pale fading segments from `web/src/plugins/station/osm.ts:18,237-239`.

PNG check: pale street traces and rail stretches visibly taper at both ends, including Cleveland’s surrounding streets and the track ends in the larger stations. The fade is deliberately subtle so it does not compete with the walk.

## Tests and build output

```text
# tests 83
# suites 0
# pass 83
# fail 0
# cancelled 0
# skipped 0

vite build
✓ built in 3.82s
```

## Final PNG element counts

The `--png` renderer reported these default-view SVG element counts; all are below the 700-element ceiling:

| Station | Count | PNG observation |
|---|---:|---|
| State | 324 | Rainbow corridor and label are the visual hero. |
| South Station | 545 | One shell, four level plates, no shuttle labels. |
| North Station | 450 | Long-walk label and separate shed label/box; no shuttle labels. |
| Park/Downtown Crossing | 649 | Both Winter Street concourse labels fit. |
| Cleveland Circle complex | 473 | Street-level scene, walk plates, no lower platform slab. |

## What still does not look right

- North’s shed box is technically separate, but the current fixed isometric angle and pale shell make the separation less obvious than the requirement asks for.
- South’s four small side plates are readable but visually clustered on the right side at this fixed angle; a browser screenshot may still feel denser there than ideal.
- The inspection PNG renderer is intentionally a model-only view, not the full 1280×900 browser sheet, so it does not reproduce the From/To controls, layer pills, or CSS font rendering exactly.
- The five-piece fade is visible, but because source OSM geometry is already segmented, some short rail pieces also soften at their local ends. That is honest visual progress toward the requested fade, not a perfect continuous-run fade.
