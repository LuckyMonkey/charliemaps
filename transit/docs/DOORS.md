# Door sides (transit/data/doors.json)

Which side the doors open at every MBTA rapid-transit platform (Red, Orange, Blue, Green B/C/D/E, Mattapan), per route
and direction, relative to the direction of travel. For in-station pathfinding and ride screens.

- Build: fetch `tools/doors-overpass.txt` from an Overpass API into `<work>/osm/rt.json`, unzip the GTFS `stops`,
  `trips`, `stop_times`, `shapes` into `<work>/gtfs/`, then `python3 -I tools/build-doors.py <work>`.
- Method: the GTFS shape gives the direction of travel at each stop; MBTA trains keep right on double track, so the
  train's track is the right-hand one of the pair; an OSM platform whose edge runs within 4 m of that track's centre
  line is beside the doors; its side of the track is the door side ("both" when platforms are on both sides).
  Where OSM has no platform, the timetable's per-direction platform stops decide: one shared point = island (left,
  low confidence), one stop on each side = side platforms (right, medium).
- 2026-12-23 build: 326 platform-directions; 315 have a side (239 high, 46 medium, 30 low); 11 terminals unknown
  (Alewife, Forest Hills, Mattapan, Medford/Tufts, Union Square: the side depends on the track the train uses).
- Not yet verified on the ground. Next: riders confirm from the This is screen ("doors opened left / right"), and the
  confirmed answers win over the computed ones.
- Data: (c) OpenStreetMap contributors, ODbL; MBTA GTFS.
- Ride screen (2026-12-24): `tools/build-doors-web.py data/doors.json MBTA_GTFS.zip web/src/plugins/doors-data.json`
  keeps the high and medium sides only and keys them by route, previous station and station (trips know their
  stations in order, not the GTFS direction); 261 pairs. The train screen's band shows DOORS LEFT / RIGHT / BOTH SIDES
  at its left and the announcement says it; nothing is shown where the side isn't known well enough.
