# Map rendering

The map canvas: the MBTA network on its real geometry (GTFS shapes), styled after the official
MBTA map, with panning and zooming. Two layers:
 - static (land, water, every route): painted off the main thread by a Web Worker on an
   OffscreenCanvas (staticWorker.ts), handed back as a bitmap a bit larger than the screen.
   Panning slides that bitmap and zooming scales it, so a drag is one drawImage; a sharp copy
   is requested when the camera rests or leaves the bitmap. Old browsers paint it here instead.
 - overlay, every frame: selection veil + highlighted line, the itinerary, A/B pins, stations,
   labels (placement reused while moving), vehicles, hover.

## Places to visit and Logan Airport (2026-12-31)

`tools/build-landmarks.py` makes `web/src/landmarks.json` (a hand chosen list, each position from a named OpenStreetMap object)
and `web/src/logan.json` (terminals, the airport's own roads, runways). Run it again when a place moves; it stops if one is gone.
The icons are drawn in `web/src/landmarks.ts`, one per kind of place.

- The airport is part of the static layer, under every line (`StaticPainter.paintAirport`).
- Landmarks are part of the overlay. They are placed after the station names and only take free room, so they never cover a station
  or its name. Rank 1 shows from z 1.7, rank 2 from 2.9, rank 3 from 3.9; a name needs half a step more. Logan is one mark until
  z 3.1, then its terminals' letters.
- Massport's shuttles are text on a terminal's card, not lines: there is no open timetable or route shape for them.

`MapView.onMotion` says when a person moves the map (not a flight, not following a train). On phones `body.cm-moving` then shrinks
From and To (the end of `styles.css`).

Sizes: every font size, gap, corner and tap target in `styles.css` is one of the variables at its top. `test/look.test.ts` keeps it so.
