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
   isometric, the walking route in green from where you are to where you go, and numbered steps beside it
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

## Rendering (owner 23 Dec: "three.js for these maps")

- The layered in-station view is a three.js scene with a FIXED camera (owner 23 Dec: no panning or moving around a
  station): one slab per level (Street, Mezzanines, Platforms) stacked in 3D, stairs/escalators/elevators as
  connectors, platforms in the line colour. It plays a looping animation of the transfer: a walker follows the green
  route from the start spot (e.g. the Orange southbound platform) through each level change to the end spot (the Blue
  platform), the numbered step lighting as the walker reaches it, then starts again. Nothing to drag or orbit.
- Simple, like a presentation slide (owner 23 Dec): a few clean slabs and the route, as in the concept image. Not a
  walking simulator: no hallway-by-hallway indoor model, no sprawl; only the pieces the transfer passes through.
- Loaded only when a station view opens (its own module, fetched on demand and cached), never with the map.
- Station geometry is data (levels, outlines, connectors, platform edges), so stations are drawn from one format.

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
