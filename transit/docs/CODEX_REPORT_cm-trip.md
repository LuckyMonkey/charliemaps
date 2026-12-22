# Charlie Maps trip changes

- Go keeps a versioned copy of the itinerary, origin, destination and start time on the phone. Opening Go adds a history entry; Back closes it to the saved trip steps, and the planner offers “Back to your trip”. Screen wake lock is requested while Go is open and again when visible, where supported.
- Reworked the bus stop plate with the Charlie Maps mark, route pill, destination, frequent-service marker and yellow stop-name band. Added a walking card with a moving street and destination marker, location or planned-time estimates, and `?ridedemo=walk` (use `&phase=approaching` for the marker).
- A final or walk-only leg remains in walking state until a good GPS fix reaches its destination. The estimate without GPS uses the scheduled remaining fraction and straight-line distance; it is not a route measurement. Without a good fix a final walk cannot automatically complete, so Cancel remains available.

## Resume lifecycle

`cm-active-trip` contains version 1, the full itinerary, from/to and `startedAt` (epoch seconds). Go replaces this record and starts fresh progress for the selected itinerary. Progress is stored separately in the existing `charliemaps.open-trip.<leg identifiers>` key. On load a valid, unexpired, non-arrived active trip opens directly in Go and restores its progress. A malformed or incompatible record, or one at or beyond planned arrival plus three hours, is discarded. Cancel clears the active record and the current progress. Arrival prevents resumption; dismissing the arrival screen clears the active record, as does the ten-minute timer while the app is running. If the page is closed, the expired arrival record is removed on a subsequent load after that deadline. Storage and wake-lock failures are silent.

## Validation and limitations

`nice -n 10 npm test` and `nice -n 10 npm run build` in `transit/web` passed. Tests use fictional names and coordinates with real MBTA stop IDs. The visual and wake-lock behavior was not checked on a physical phone; GPS, browser history and wake-lock availability depend on the browser. No network, privileged operations or deployment were used.
