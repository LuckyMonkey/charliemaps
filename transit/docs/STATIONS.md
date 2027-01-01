# Stations: scenes and in-station paths (started 2026-12-23)

Owner brief (23 Dec 2026): while you walk to a station, show a scene of roughly what that stop looks like, with people
walking around it; inside, show the path through the station by level. Reusable pieces, not one painting per station.

## Two views, one kit

1. **Station scene** (walking or biking to a stop): a small street scene built from reusable parts.
   - **Underground** (baseline: Central Square; also Park Street, Downtown Crossing, State): a sidewalk headhouse
     with stairs going down; people walk along the street and go down / come up the stairs.
   - **Elevated** (Malden Center: Orange trains above the station; Charles/MGH: Red Line above): the station under a
     raised track; trains of the line's colour pass overhead.
   - **Street level** (Sutherland Road, Green B): a platform at the kerb with a small shelter; trams stop beside it.
   - Every scene marks the **doors left / right** for the rider's train (transit/data/doors.json, see DOORS.md).
   - Parts: street, sidewalk, headhouse (stairs), elevated deck + track, kerb platform + shelter, train per line
     colour, walkers (several looping paths), bikes. A station picks its kind and its line colours; nothing else.
2. **In-station path** (transfers and entrances): the station drawn in layers (Street, Mezzanines, Platforms),
   isometric (the Explorer, below), the walking route in green from where you are to where you go, and numbered steps beside it
   (Start, Follow, Change level, Arrive). Concept: reference/stations/state/concept-layers-transfer.jpg (State,
   Orange Line southbound to the Blue Line).

## Station specials (owner 23 Dec: what each place is known for, shown in its view)

- **Park Street and Downtown Crossing**: connected stations; the walk between them (Winter St concourse) is part of
  the view, so a Red to Orange transfer can show Park St to Downtown Crossing as one place.
- **State**: the rainbow hallway (the connecting passage between the Orange and Blue platforms) is drawn as the
  rainbow passage it is, in the transfer route.
- **North Station**: Orange and Green below; the Commuter Rail upstairs at the end of a long tunnel/concourse: the
  route shows the long walk and the level change up to the trains.
- **Haymarket**: confusing, so worth the clearest view: a bus level with shops, and a lower level with the Orange and
  Green Line trains; show which level you are on and which way to go.
- More as found ("and such"): each special is a small named feature on a level (a passage, a concourse, a long walk,
  a bus level), drawn from the same kit, not a new scene.

## Rendering (owner 24 Dec: layered dollhouse, SVG, cheap; replaces the 23 Dec fixed three.js view)

- **Explorer** (plugins/station/model.ts + explorer.tsx): the station as an isometric dollhouse. The street on top as a
  dashed outline with a small headhouse and a pin per entrance; each floor below as a pale slab with its far walls
  standing and the near ones cut away (which walls stand follows the view); platforms as raised boxes with the track
  bed, two rails and the line colour along the edge; stairs and escalators as ramps between floors, elevators as glass
  shafts; the walk you pick in green on top of everything, with numbered steps that match the list beside it.
- **You can turn it** (owner 24 Dec: "there isn't a 3d rotate"): drag to turn and tilt, pinch or scroll to zoom, two
  fingers or right-drag to move; arrow keys and +/- too. Buttons: back to the start view, straight down, spread floors.
- **SketchUp look** (owner 24 Dec): flat pale faces with crisp dark outlines, a sky-to-ground backdrop. No lighting.
- **Cheap** (owner 24 Dec: "make it cheap", "we don't want it to lag", "should be like svg"): SVG, not WebGL; no
  animation loop. The model is built once; a redraw (one projection, one back-to-front sort of a few hundred flat
  shapes) happens only when the view or the walk changes. The explorer is its own lazy chunk (~13 KB gzipped) and
  three.js is gone from the app.
- **Pins** (owner 24 Dec): a white disc with a dark ring in the T logo's proportions (ring 0.28 of the radius), the
  thing inside drawn from our own glyph font (tools/make-station-glyphs.py -> glyphs.woff2, 624 bytes, inlined):
  entrance, train (ring in the line colour), elevator, fare gate, stairs, escalator, exit.
- **Where things are**: entrances and platforms at the MBTA's coordinates; hallways and stairs (no coordinates in the
  feed) laid out between their neighbours. Floors stack by the MBTA level index, spread apart to read. Tracks run the
  way the map's stop order says (plugins/station/tracks.ts); without that, lines cross at right angles.
- **Visual contract**: docs/RUNBOOK-STATION-UI.md (clean metro vectors, palette, sign plates, strokes, pins, the three
  primitives, budgets, acceptance). Change the runbook before the code.
- **Three primitives** (owner 24 Dec): underground (State, Central), elevated (Malden Center, Fields Corner: viaduct deck,
  piers, canopies), street level (Longwood Medical Area, Sutherland Road: low platforms, shelters, asphalt). The
  station file says which (`kind`, from the platforms' level index).
- **Data** (owner 24 Dec, MBTA_GTFS.zip): the feed puts every platform of a station at one point, so the builder snaps
  each rail platform onto its own line's track centreline (shapes.txt via route_patterns/trips) and keeps a short
  stretch of rail; street-level rail stops with no pathways get a platforms-only file (268 stations in all).
- **Provenance** (owner 24 Dec: never pass an estimate off as fact): official (MBTA coordinates), derived (snapped onto
  a track), estimated (laid out between neighbours). Estimated walkways are hidden unless asked for, dashed when shown;
  the walk itself always comes from the pathways graph, never from the drawing.
- Later sources (owner's research, 24 Dec): MBTA V3 live_facilities + alerts for step-free walks around outages;
  OpenStreetMap Simple Indoor Tagging polygons; MassGIS building footprints and the city's 3D model for the street
  around a station; passenger floor plans if the MBTA can share them (the owner decides on contacting them).
- **Ways in**: every mapped station's card ("Inside the station, in 3D"), the trip card's "See the way through" (opens
  on that change), and a link: `?inside=place-state`, or `?stationdemo=place-state&fr=Orange&ft=Forest Hills&tr=Blue&tt=Bowdoin`.
- Still to draw from the owner's fire-annunciator photos (24 Dec; private refs, never in a repo): headhouse shapes,
  vent shafts, the North Station tunnel to the Commuter Rail, platform-end rooms as greyed boxes.

## Checking the stations

`node --experimental-strip-types tools/audit-stations.mjs GTFS_DIR STATIONS_DIR` (Node 24 needs no flag) goes through
every station: floors, platforms, doors, stairs, elevators, signs, names on a phone, and a walk between every platform
and every other platform and door. It counts each kind of problem and lists the 15 worst stations; `--list KIND` prints
the cases. It reads the page's own code, so it counts what a rider meets. Run it after changing the builder or `route.ts`.

What stays, because the MBTA's data says so: platforms that are not joined inside (Kendall/MIT, Central, Copley, ...),
doors that are exits only, and doors the MBTA calls just "Parking" or "Buses". The page says it instead of hiding it.

## Words and signs

- A sign is quoted only when it names the line (not another direction of it), the direction, the track, the exit or its
  street. The feed gives a hallway one sign text for everybody, so a sign for somewhere else is left out.
- Exits go by the MBTA's number ("Exit 7, Franklin St"); elevators by theirs ("elevator 804"), as on the door.
- No walk goes through one more fare gate to save a few metres.

## Out of service

The explorer asks `api/v1/alerts?station=...` when it opens and every two minutes while it is on the screen. On the
static site that is the one alerts answer the page already keeps for two minutes: at most one MBTA request in two
minutes, none when the station card or the map asked just before. On a server it costs the MBTA nothing. An alert is
matched to an elevator or escalator by the MBTA's number (`informed_entity.facility` = `pathways.facility_id`). Walks go
around what is broken; when nothing else is left the step says so and the MBTA's own advice is shown.

## Where station layouts come from

- MBTA GTFS (public): levels.txt and pathways.txt (walkways, stairs, escalators, elevators, fare gates between
  entrances, mezzanines and platforms, with levels) cover the network; build them into one station format.
- OpenStreetMap indoor tags where GTFS is thin; owner photos (like State's panel) are the canon when they exist.
- Fire alarm annunciator plans are not published; nobody needs to photograph every station.

## References

- `reference/stations/state/concept-layers-transfer.jpg`: owner's concept for the layered path view (not to scale).
- `reference/stations/state/annunciator-panel-{1,2}.jpg`: owner's photos of the State Street station fire alarm
  annunciator panel (posted in the station), the canon for State's layout: entrances (Milk St, Water St, Historic
  headhouse/Old State House, 28 State, 53 State, 60 State), Headhouse north/south mezzanines, Milk St and 28 State
  mezzanines, 53/60 State corridors, Orange upper (southbound) and lower (northbound) platforms, Blue platforms,
  elevators. Used to draw State's layers by hand; zone numbers and alarm details are not shown in the app.
- Location data stripped from the photos before they were committed.

## Order of work

1. Scene kit (SVG parts, one renderer), the three kinds, walkers, doors marker; Central Square first, then Malden
   Center, Charles/MGH, Park Street, Downtown Crossing, Sutherland Road.
2. Layered path view for State (from the panel), then a station data format so others can be drawn the same way.
