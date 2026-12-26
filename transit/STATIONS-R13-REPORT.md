# Station explorer — round 13

Implemented the 25 Dec “quarry cut” pass on branch `inside-3d` without committing.

## 1. Layer order by depth

`model.ts` now emits explicit opaque earth, rounded `terrace` floors, `trackbed`, rail/sleeper geometry, and platform features. `explorer.tsx` paints earth first, underground geometry by elevation, and the street group last. Street and street-walk output is isolated in the radial edge mask; underground track detail is not promoted into the street layer. All browser-emitted geometry and annotation primitives carry `data-kind`.

## 2. Street level: light and fading

Street/ground/house/road/canopy features are rendered as a low-contrast `street-layer` with `cm-ex-edge-fade`, a radial mask that tapers continuously toward the scene edge. Entrance pins and elevator/platform glyphs remain readable above that treatment.

## 3. Quarry cut

The model adds one terrace polygon per level at that level’s elevation, opaque cut walls, depth-graded earth/floor tones, and rounded contour vertices through `roundedContour`. Existing Aquarium and State art remains attached to the large level walls. The default model center is now set to the platform-band elevation so a station opens with a platform-level glance.

### 3b. Smooth contours / depth map

Terrace outlines use filleted, sampled corners rather than the former boxy hull corners. Each level receives its own stable `terrace-${level}` id, with progressively deeper earth/floor tones.

### 3c. Platform grammar

Platforms remain raised slabs. Their track-side tactile strips are tagged `platform-edge`; adjacent troughs are tagged `trackbed`. Track detail is composed of paired `rail` segments plus repeated `sleeper` segments, while a semantic `track` container is unfilled so no track is represented by a single coloured bar.

### 3d. Unmistakable silhouettes

Elevator shafts are wide `elevator` boxes spanning their served levels and stay visible at the default view. Stairs and escalators use broad ramps plus six shallow step slabs. Platform/track colours stay on the slab edge bands.

## 4. Default view and tilt

The initial target is the platform elevation; route fitting remains unchanged. `clampPitch` limits pitch to 20°–75°. `classifyGesture` distinguishes the first two-finger parallel movement (tilt) from separation (zoom). Right-button or Shift vertical drags tilt, the wheel zooms, and PgUp/PgDn adjust pitch.

## 5. Verification

Passed:

- `npx tsc --noEmit`
- `npx vite build`
- `npm test` — 108 tests passed
- `python3 transit/tools/test_build_stations.py`
