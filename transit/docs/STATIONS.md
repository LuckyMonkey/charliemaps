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

## Rendering (owner 23 Dec: "three.js for these maps")

- The layered in-station view is a three.js scene: one flat slab per level (Street, Mezzanines, Platforms) stacked in
  real 3D, stairs/escalators/elevators as connectors, platforms with the line colour, the route as a green tube with
  moving arrows; orbit/tilt by drag, tap a level to lift it out. The station scenes can share the same kit later.
- Loaded only when a station view opens (its own module, fetched on demand and cached), never with the map.
- Station geometry is data (levels, outlines, connectors, platform edges), so stations are drawn from one format.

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
