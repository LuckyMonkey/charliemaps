# Fares

Trip fares come from the MBTA's own GTFS Fares v2 files, never from numbers typed into the app.

- `transit/tools/build-fares.py <MBTA_GTFS.zip> <fares.json>` projects fare_products, fare_leg_rules,
  fare_transfer_rules, areas/stop_areas (at parent-station level), timeframes and routes.network_id.
- The feed job (`refresh-feed.py`) builds `fares.json` beside `schedule.json` for every new feed and backfills it
  into the current feed when it is missing. A failed fare build never stops a timetable; the status says why.
- The API prices each itinerary (`fare` on `/api/plan`): `card` (CharlieCard or contactless) and `cash` in cents,
  `null` when the MBTA's data has no price for that way of paying, plus `parts` per ride. Walking is free,
  shuttles and unknown routes are never guessed, and transfer limits use the real departure times.
- Staying on a vehicle that goes on as another trip (`stay`, TIMING.md) is one ride and is paid once.
- The Silver Line from the airport terminals is free, from the MBTA's own area rule. The terminals are stops without a station;
  until January 2027 the builder left their area out, and the app said $2.40.
- Reduced fares (TAP, seniors, students, youth) are not in the MBTA's data (no rider_categories), so the app says so
  and links mbta.com/fares instead of inventing them.
- The Commuter Rail has no CharlieCard product in the data, so its trips show the cash/ticket price only.
