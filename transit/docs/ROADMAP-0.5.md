# Charlie Maps 0.5 "Commute": roadmap and contracts

Owner brief (2026-12-18): fold Charlie Maps in. A decoupled API, plugins for modularity, a mostly static HTML app.
Readable and efficient on a phone. Plan trips like a commuter app: from/to, when to leave, buses and shuttles. Saved
daily routes and location sharing between fridge users (fridge sign-in). An optional schematic "T map" view (the
layout of a metro diagram, not a street map). Stress test: the Blue Line is suspended Orient Heights–Bowdoin until
20 Dec with shuttle buses.

Found on 2026-12-18: production planned from the Fall 2026 timetable, which ended 2026-12-12, so `/api/plan` returned
nothing. The feed must refresh itself (part A). The current feed (Winter 2027) holds today's Blue Line trips (318) and
shuttle trips (Haymarket–Orient Heights, local and express: 1,587).

## Checklist

### A. Data that stays current (Claude)
- [ ] `tools/refresh-feed.py`: download MBTA_GTFS.zip (ETag/If-Modified-Since), build `network.json`, `server.json`,
      `schedule.json` into `/data/feed/<version>/`, validate (service today and the next 7 days, counts, rapid
      transit present), then switch `/data/feed/current` (a symlink). Keep the previous two versions.
- [ ] Runs as a Kubernetes CronJob from the app's own image (Python added), every 6 hours, its own 1.5 GiB limit
      (the timetable build peaks at 1.1 GB; the app stays at 768 MiB).
- [ ] The API reads from `/data/feed/current` and reloads when it changes; the image's own data is the fallback.
- [ ] `/api/v1/feed`: version, dates, age, days until it ends; the page warns when the timetable is out of date.
- [ ] Shuttles: on the map only on days they run, drawn as dashed replacement buses; plans label them "Shuttle bus
      (replaces Blue Line)".

### B. A decoupled API with plugins (Codex job `cm-api`)
- [ ] `api/src/plugins/*.ts`, one per feature, each `{ name, mount(router, ctx), start?, stop?, health? }`:
      feed, network, realtime, search, planner, geo, me, trips, share. `index.ts` only loads plugins.
- [ ] Everything under `/api/v1/...`; the old `/api/...` paths stay as aliases until the web app has moved.
- [ ] Planner: from/to may be a coordinate (`ll:42.36,-71.06`): walk to/from the nearest stops (up to 800 m, at
      1.3 m/s straight-line × 1.25), several origins at once. `mode=arrive` (latest departure that arrives by a time).
      Each itinerary has `leaveAt` (when to leave the start point).
- [ ] `/api/v1/plan/live` also returns `leaveAt` recomputed from predictions.

### C. The page: static, mobile first (Codex job `cm-web`)
- [ ] `index.html` is static: the fridge app bar is drawn by the page from `/api/v1/me` (no server templating).
- [ ] Web plugins (`web/src/plugins/registry.ts`): planner, lines, alerts, vehicles, saved trips, sharing, and the
      map views (geographic, schematic) register themselves.
- [ ] Planner sheet: From and To fields (search, current location, saved places, recent), swap, Leave now /
      Depart at / Arrive by. Results as cards: "Leave in 6 min", total time, legs as coloured chips, walk minutes,
      shuttle and disruption badges. A trip opens step by step with live times; Go mode counts down to leaving.
- [ ] Readable on a phone: 17 px body text minimum, 44 px touch targets, high contrast, the sheet over the map.

### D. Schematic T map (Codex job `cm-schematic`)
- [ ] An optional view: rapid transit (Red with both branches and Mattapan, Orange, Blue, Green B/C/D/E, Silver
      Line) on an octilinear grid in the familiar topology of a metro diagram, drawn by Charlie Maps itself (own
      layout file, own drawing: not a copy of any published map's artwork).
- [ ] Same interactions as the map: tap a line or station, A/B picks, live vehicles between stations, disruptions
      (suspended segments greyed with the shuttle drawn beside them).

### E. With fridge sign-in (Codex job `cm-api`, then `cm-web`)
- [ ] Saved trips: name, from, to, arrive-by time, weekdays; the page shows today's next commute first ("Work:
      leave in 12 min").
- [ ] Share my location: pick fridge users by handle and a duration (15 min to 4 h, or until I arrive); they see me
      on their map with my trip's ETA. Positions live in memory only, never written to disk, gone when sharing ends.

### F. Release
- [ ] Tests (planner fixtures: Airport → Park Street over the shuttle today, coordinate origins, arrive-by),
      typecheck, build; dev copy; review in Whale → Acceptance; changelog; wiki.

## Contracts

### Identity
Production's route is behind fridge sign-in; Caddy sets `X-Fridge-User` (handle), `X-Fridge-Name`, `X-Fridge-Id`
(stable id) and `X-Fridge-Groups`. The API trusts them only because Caddy strips them from every request first.
Without `X-Fridge-User`, `me` answers `{signedIn:false}` and trips/share answer 401.

Writes (`POST`/`PATCH`/`DELETE`/`PUT`) also require `X-Requested-With: charliemaps` and, when present, an `Origin`
on the same host (a page elsewhere cannot write).

### API v1 (JSON, `Cache-Control: no-store`)
| Route | Answer |
|---|---|
| `GET /api/v1/me` | `{signedIn, handle, name}` |
| `GET /api/v1/feed` | `{version, start, end, builtAt, ageS, daysLeft, stale}` |
| `GET /api/v1/network` | the map projection (same shape as today's `network.json`) |
| `GET /api/v1/search?q=` | as `/api/search` |
| `GET /api/v1/plan?from=&to=&at=&mode=depart\|arrive&count=` | `{from, to, at, mode, itineraries:[{dep, arr, leaveAt, duration, transfers, walkS, legs, notes}]}`; legs as today plus `shuttle`, `replaces`; walk legs may start/end at `{kind:'point', lat, lon, name}` |
| `GET /api/v1/plan/live?legs=` | as `/api/plan/live` plus `leaveAt` |
| `GET /api/v1/trips` / `POST` / `PATCH /:id` / `DELETE /:id` | `{trips:[{id, name, from:{id?,lat?,lon?,label}, to:{…}, arriveBy?:"08:45", days?:[0..6], createdAt}]}`, at most 50 per person |
| `GET /api/v1/shares` | `{outgoing:[{id, to:[handles], until, trip?}], incoming:[{id, from, name, lat, lon, acc, ts, until, eta?}]}` |
| `POST /api/v1/shares` `{to:[handles], minutes, trip?}` | `{id, until}` (1–240 minutes, at most 10 people) |
| `PUT /api/v1/shares/:id/position` `{lat, lon, acc}` | `204` (only its owner; at most every 10 s) |
| `DELETE /api/v1/shares/:id` | `204` |

### Storage
- Feed: `/data/feed/<version>/` + `/data/feed/current` (symlink), written only by the CronJob.
- Saved trips: `/data/users/<sha256(id) first 32 hex>.json`, mode 600, atomic write (temp + rename). Not transit
  data, so outside the graph doctrine; the store is one plugin and can move to the graph later.
- Shares and positions: memory only.

### Web plugins
`registerPlugin({ id, title, order, icon?, panel?, view?, mapLayer? })`: `panel` is a React component given
`{ net, sel, actions }`; `view` is a full map view (`geographic`, `schematic`) with `{ id, title, component }`;
`mapLayer` draws on the geographic canvas. `App.tsx` only composes plugins.
