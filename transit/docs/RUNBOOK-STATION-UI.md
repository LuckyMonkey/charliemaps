# Runbook: station explorer UI (clean metro vectors)

Started 2026-12-24. Owner brief: "a layered 3D station map, outlines on the surface level, details below, isometric
dollhouse cutaway walls, showing tracks, layers, and pathing between trains"; "you can only pan, there isn't a 3D
rotate"; "SketchUp style", "make it cheap", "we don't want it to lag", "should be like svg"; "pin circles with a round
outline, similar ratio to the T logo"; "style it like the MBTA would"; "clean lines", "clean metro vectors".
Code: `web/src/plugins/station/` (model.ts, explorer.tsx, explorer.css, tracks.ts, inside.tsx). Data:
`tools/build-stations.py`. Design notes: STATIONS.md. This runbook is the visual contract; change it before the code.

## 1. What it is

One explorer, three station primitives, one visual language. A station is drawn as an isometric dollhouse you can turn:
the street on top as an outline, the floors below, the near walls cut away, the tracks and platforms in the line's
colour, and the walk you asked for drawn over everything like a line on a metro map.

## 2. Principles

1. **Clean metro vectors.** Flat fills, one outline weight, no gradients on objects, no shadows, no textures. If two
   lines say the same thing, draw one.
2. **The walk is the hero.** Everything else is quieter: pale neutrals, thin outlines. The walk and the line colours
   are the only saturated things on screen.
3. **Say how sure we are.** Official positions solid, derived positions solid with a "derived" note, estimates dashed
   or hidden. Never draw an estimate as if surveyed (owner 24 Dec). The drawing never changes the route: the walk
   comes from the MBTA's pathways graph only.
4. **Like the MBTA would.** Line colours, Helvetica, sign plates, yellow platform edges. Our own marks only: never the
   MBTA "T" roundel, never their wordmark (the pins borrow the roundel's proportions, not the logo).
5. **Cheap.** SVG, redrawn only when something changes. No WebGL, no animation loop, no images.

## 3. Palette

| Role | Colour | Notes |
|---|---|---|
| Red Line, Mattapan | `#DA291C` | MBTA line colours: only for lines, platform pins, line blocks on signs |
| Orange Line | `#ED8B00` | |
| Blue Line | `#003DA5` | |
| Green Line | `#00843D` | |
| Silver Line | `#7C878E` | |
| Commuter Rail | `#80276C` | |
| Bus | `#FFC72C` | text on it is black |
| Walk | `#0F9D58` with a white casing | the only green that isn't the Green Line: keep the casing so they never merge |
| Outline | `#2B2B2B` | every face, 1 px |
| Floor (underground) | `#ECEBE7` | granite-pale |
| Floor (mezzanine, street-level slabs) | `#E2E0DA` | |
| Wall (cutaway) | `#D5D2CA` at 50 % | |
| Platform top | `#F7F6F2` | |
| Platform edge | `#FFC72C` | the yellow tactile strip, on the track side |
| Track bed | `#55524D`, rails `#2B2A28` | |
| Viaduct, piers | `#BFC3C7` | concrete grey |
| Canopy | `#3D4246` | dark steel, like MBTA elevated/surface shelters |
| Street (asphalt) | `#C9CCCF`, lane marks white | surface stations only |
| Ground outline | `#7D8C74`, dashed 6/4 | the station's footprint on the street |
| Sky backdrop | `#DCE9F4` to `#F4F6F8` to `#EFECE5` | the stage only, never objects |

## 4. Type

- Family: `"Helvetica Neue", Helvetica, Arial, sans-serif`. Bold for signs, regular for steps.
- **Sign plates** (platform and entrance names): white bold text on a `#1C1C1C` plate, 2 px corner radius, 4 px padding;
  platforms carry a square block of the line colour on the left ("Orange Line → Forest Hills").
- **Floor names**: small caps, `#6B5F45`, letter-spaced, at the floor's west corner, no plate.
- Sizes: platform plate 12 px, entrance plate 10.5 px, floor name 11 px, step numbers 10 px. Minimum 10 px anywhere.

## 5. Strokes

| Thing | Weight | Style |
|---|---|---|
| Face outline | 1 px | `#2B2B2B`, round joins |
| Ground footprint | 1.2 px | dashed 6 4 |
| Rails | 1 px | pairs, 1.44 m apart |
| Platform edge (yellow) | 2.5 px | track side only |
| Walk | 5 px over an 9 px white casing | round caps and joins, arrowheads at each turn |
| Estimated walkways | off by default; 1 px dashed 3 3 when "All walkways" is on | |
| Stairs | no step lines: a ramp face; the glyph pin says "stairs" | |

## 6. Pins

A white disc, a ring 0.28 of the radius thick (the roundel's proportions), a glyph from our font
(`tools/make-station-glyphs.py`, U+E000-E006) inside. Platform pins ring in the line colour and stand on a 1.5 px stem;
entrance pins ring black on a stem; elevator and fare-gate pins are small (0.62 r), no stem, sitting on the spot. Pins
that share a spot stack upward. Labels that would overlap are dropped, never squeezed.

## 7. The three primitives

Picked from the data (`kind` in the station file, from the platforms' level index).

| Primitive | Examples | Drawn as |
|---|---|---|
| **Underground** | State, Central | Street footprint dashed on the ground; a headhouse box at each entrance; floors stacked below (granite slabs, far walls standing); platforms raised 1.1 m over the track bed; stairs/escalators as ramps, elevators as glass shafts |
| **Elevated** | Malden Center, Fields Corner | The street with the footprint; the platform level on a viaduct deck held by piers every ~25 m down to the street; a dark canopy over each platform on thin posts; stairs from the ground-level lobby up to the deck |
| **Street level** | Longwood Medical Area, Sutherland Road | Asphalt either side with white lane marks; the tracks at grade; low platforms (0.3 m) with a short dark shelter canopy; no floors, no walls |

Heights are exaggerated for reading: floors below ground spread by the station's width; an elevated deck stands at
~2.5 floors of the street scale, never more than 18 m drawn.

## 8. Interaction

Drag turns and tilts (tilt clamped 7°-86°), pinch or wheel zooms (0.4x-8x), two fingers or right-drag pans; arrow keys,
+ and -. Buttons (round, 34 px, black ring): reset view, look straight down, spread floors, all walkways. From/To
pickers above the stage; numbered steps below; tapping a step marks its spot. Back/Esc closes the sheet.

## 9. Budgets (checked in review)

- Explorer chunk ≤ 10 KB gzipped (JS + CSS), glyph font inlined (< 1 KB).
- ≤ 700 SVG elements for the largest station (North Station) at the default view.
- A redraw under 8 ms on the owner's laptop; no work at all while nothing moves.
- Works without WebGL; text stays text (selectable labels in the step list, an aria-label on the stage).

## 10. Acceptance (screenshots, desktop and phone width, both directions of turn)

1. State: Orange north-south under Washington St, Blue east-west under State St, the rainbow hallway named in the
   steps, Orange (Forest Hills) to Blue (Bowdoin) walk readable.
2. Central: one floor below, the Red Line both ways, entrances on Mass Ave.
3. Malden Center: viaduct, piers, canopy, Orange and Commuter Rail platforms above the street.
4. Fields Corner: viaduct and canopy, the busway at ground.
5. Longwood Medical Area: street-level, two low platforms, shelters, tracks in the street.
6. Sutherland Road: the same primitive, nothing indoors claimed.
No overlapping labels; no hairline clutter; the walk visible at every angle.

## 11. Order of work

1. This runbook. 2. Data: `kind`, snapped tracks, street-level files (build-stations.py). 3. Primitives in model.ts.
4. Sign plates, strokes, palette in explorer.tsx/css. 5. Acceptance shots for the six stations. 6. Release.
Later: live elevator outages in the step-free walk (MBTA V3 `live_facilities`, alerts); OSM indoor polygons and the
city's 3D model for surface context; provenance per face once more sources join (see STATIONS.md).

## 12. R1 station complexes, features, and decluttering

- `tools/station-complexes.json` names groups drawn as one place. The first group is `Cleveland Circle · Reservoir ·
  Chestnut Hill Ave`, members `place-clmnl`, `place-rsmnl`, and `place-chill`, kind `surface`.
- A complex is one merged graph and is written to every member file. Members are connected by `street` walks when OSM
  streets connect them within roughly 400 m; otherwise the builder adds a straight dashed derived/estimated edge.
  These edges are never presented as surveyed pathways.
- Existing pathway-joined graphs remain joined and must read as one complex: South Station's Red, Silver Line busway and
  Commuter Rail levels; North Station's stacked Orange/Green and street-level Commuter Rail shed; and Park Street ·
  Downtown Crossing with the Winter Street concourse.
- Specials are drawn from the MBTA feed or OSM only: State's rainbow hallway is a real-length corridor (at least
  `min_metres`, even when its feed endpoints coincide), Winter Street concourse is a wide named corridor, North's
  Commuter Rail walk is a named long corridor to the street-level shed, and Haymarket's bus level is a named level.
  Missing features are listed in the R1 report instead of invented.
- South Station has one headhouse envelope around the Red, Silver Line busway, and Commuter Rail shed, with every level
  named. North's levels are stacked and named. Park/Downtown Crossing share one framed scene. The Cleveland Circle
  complex is entirely street-level: tracks, platforms, walks, and streets share street height; no underground slab,
  floating platform, or below-street track is drawn.

## 13. R1 visual rules

- Fixed camera: pan and zoom only; never rotate. Each station has a good fixed starting pose.
- The dollhouse fills the square stage. Underground earth is a light, trimmed margin around the content, not a dominant
  brown block. Floors have visible slab thickness; platforms and track beds are thick enough to read; pins are at least
  24 px in the scene; outlines are 2 px; the walk is 7 px over a 12 px white casing; labels are at least 13 px and
  platform plates are 15 px.
- Default From/To is a real rapid-transit pair, never `Commuter Rail Shuttle` or another shuttle pseudo-line. Shuttle
  pseudo-lines are absent from pickers unless the feed marks them running today.
- Entrances within about 25 m are clustered into one counted pin. Bus pins are hidden by default and return with All
  walkways or a Buses toggle. Step dots at one spot fan out. Trees never overlap labels or pins. Default labels are
  capped at about eight per scene; remaining labels appear on hover/tap.
- Every label is clamped inside the stage or dropped. A label never overlaps a pin or another label; it may flip to the
  other side of its pin. No clipped text is allowed.
- Streets, kerbs, lane marks, and track stretches fade transparent across their last roughly 25% at each end. One shared
  SVG linear-gradient/mask definition per scene is used for this effect.
- Green Line and the Blue Line beyond Airport retain catenary. The walk remains a green marching-ants line with arrows.
  Never draw the MBTA T roundel or wordmark.

## 14. Owner 25 Dec: fixed scenes, real data, nothing on stilts

- **One fixed square scene** (560 x 560 viewBox) on every screen, scaled as a whole: pins, signs and bus stops keep
  their proportions on a phone and a desk. Every station starts from the same isometric view, framed on its pins and
  floors (long platform ends may run off the sides, a pan away). The stage is square, at most 600 px.
- **Nothing on stilts**: pins sit on their spot (no stems; pins sharing a spot step sideways); no piers; floors 10-36 m
  apart (not towers), the shafts between them wide and light; the spread button still pulls floors apart.
- **Small circles**: pins r 7-12 scene units, tool buttons 28 px (32 px for fingers), the chooser's buttons 26 px.

## 15. Owner 25 Dec round 2: make the asks visible

- South Station shows one default Commuter Rail plate, `Commuter Rail · tracks 1–13`; individual track pins are a
  floor/zoom detail. Its one headhouse shell visibly encloses the Commuter Rail shed, Silver Line busway and Red Line,
  with those three levels named on the shell. Entrance pins are clustered, never more than four at default scale.
- Cleveland Circle · Reservoir · Chestnut Hill Ave is a street-level diorama: no whole-complex polygon, no below-street
  slab, and no floating `PLATFORM` label. Derived member walks are dashed green street lines with `~N min walk` plates.
  The default endpoints are the main Green Line platforms, not a bus ramp or an exit-only item.
- State's rainbow hallway is a visible long corridor at its real/minimum length with six parallel rainbow stripes and a
  default-view plate reading `The rainbow hallway`.
- Park Street · Downtown Crossing has a visible 14 px Winter Street concourse plate/corridor and at most ten default
  entrance/platform pins; low-value street/tree detail is omitted first to stay below 700 SVG elements.
- North Station labels `The long walk to the Commuter Rail`; its Commuter Rail shed is a separate street-level box with
  named levels. Major complex outlines are at least 2.5 px, platform edges are 3 px with a 6 px face, and the walk is
  7 px over a 12 px white casing. All street, kerb and track ends fade over their last quarter. Every plate is clamped
  inside the 560 px stage and rejected when it overlaps a pin or another plate.
- **Signs only for what matters and fits**: floor names, then the walk's two ends, train platforms (with their
  direction), entrances, bus berths once zoomed in; never over a pin, a word, the tools or the edge; off screen, none.
- **Tap a place** to start or end the walk there (Start here / Go here).
- **Real data (OpenStreetMap, tools/fetch-osm.py -> tools/osm-stations.json, credited on the stage)**: tracks at their
  real height (embankment = a solid bank, bridge = a deck, tunnel = open at platform level), platform outlines with the
  yellow edge where a track runs beside, canopies only where covered (never underground), busway platforms at true size,
  station buildings as open shells, named streets on the ground with their names, a compass that turns with the view.
