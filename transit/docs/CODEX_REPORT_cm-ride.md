# Charlie Maps ride tracking and in-car screens

## Causes and changes

- Repeated “I’m on”: the old aboard branch finished a ride when a position calculated from the original planned departure reached the last stop, or when planned arrival plus ten minutes passed. Either could end an actual later or delayed ride. Boarding now creates a timestamped anchor. Automatic boarding covers movement along the route, disappearance of a previously observed platform fix around departure, and the departure of an observed nearby vehicle. A ride remains aboard until evidence or an explicit action ends it.
- Jumping timeline: the previous line projection rounded the last 120 metres of each segment up to the next station, and the Go card treated every index as “at.” The projection now retains a fraction between stops; a single pure phase function chooses next stop, approaching, or this is. Trusted progress establishes a floor; an estimated position can be corrected backwards within the unconfirmed part of the ride when evidence returns.
- No underground GPS: the old fallback divided the planned journey evenly using wall-clock departure and arrival. The planner now sends offsets derived from the scheduled stop-to-stop times. The phone advances from its last trusted GPS or boarded-vehicle anchor using those offsets and 25-second dwell windows. It does not finish from that estimate. After estimated destination plus 15 minutes without evidence, a dismissible check asks once whether the rider is still aboard.
- Wrong train: the old state machine accepted the planned trip's vehicle regardless of what the rider boarded. Go now reads route vehicle snapshots and locks to the identified nearby vehicle observed at boarding or leaving with the rider. Only that ID can provide vehicle position. If identity is unknown, progress uses GPS and schedule instead. Destination fixes, the locked vehicle at the destination, an explicit “I got off,” and a walking-speed departure well away from the line can finish the ride.

The train card preserves the coloured band, transfers, and marquee and presents the three phases with a quiet estimate label. The bus card is a CSS/SVG scene with the app's own ribbon mark, route and stop information, two moving background layers, moving wheels and phase-dependent signs. Animation stops when the card is off-screen or the tab is hidden and respects reduced motion. No MBTA T mark is used.

For screenshot setup, use `?ridedemo=train&phase=next-stop` or `?ridedemo=bus&phase=approaching`; `phase=this-is` is also supported. Demo mode uses fictional names and coordinates and makes no data requests.

## Validation

- `transit/web: npm test` covers automatic boarding, an underground ride without a fix, retiming a later boarding, wrong and unknown vehicles, re-anchoring after signal returns, confirmed progress, phase and dwell rules, finish evidence, grace dismissal, storage and timetable offset extraction.
- `transit/web: npm run build` runs TypeScript and Vite.
- The new API offset helper was independently type-checked. The complete API build was not run: this worktree had no API dependencies, and an attempted npm install did not complete. The API change is limited to adding the helper and calling it when constructing a ride leg.
- The visual demo was not inspected in a browser, and live GPS/vehicle feeds and old-device performance were not tested on this host.

## Limits and assumptions

- Vehicle identity is a proximity heuristic, not proof of boarding; shared platforms, nearby vehicles and imprecise fixes can still make it ambiguous. If no vehicle is observed close enough, no vehicle is locked. The feed does not expose a reliable door side here, so the card omits it.
- The compressed timetable stores departure-to-departure offsets, not distinct arrival and departure times; the added dwell is an approximation. Older saved itineraries without offsets use evenly divided run times until replanned. Stop-to-stop straight lines are also an approximation of the actual track or road, so curves and parallel routes can reduce GPS confidence.
- A vehicle report naming a station after the destination cannot be ordered against this leg's stops, because the leg ends at the destination. Reports at the destination finish the ride; a later report without a usable destination position is left to GPS or the rider's action.
- A local copy of the existing web dependencies was placed in this worktree because the original `node_modules` symlink pointed to another checkout and Vite attempted to write through it. No production services were changed and no commits were made.
