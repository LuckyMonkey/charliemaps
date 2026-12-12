# Charlie Maps (`dev:charlie-maps`)

Charlie Maps is the schedule-first MBTA map and journey planner. The production app is at `/transit/`, behind the Fridge member gate. Its Node/Express API serves a React canvas UI. The staging namespace serves production: `fridge-staging/charliemaps-transit`, image `fridge-charliemaps-transit:0.4.1`. Caddy strips `/transit`; the server also accepts that prefix. Use the same prefix for the API routes below when accessing through Fridge.

## API

- `GET /api/search?q=` searches stops, stations and routes; `/__search?s=` supplies the Fridge search node.
- `GET /api/plan?from=&to=&at=` plans against the timetable; `at` is optional epoch seconds. `GET /api/plan/live?legs=trip|from|to|dep|arr|route,...` checks those legs against realtime.
- `/api/geo/lines.geojson`, `/api/geo/stations.geojson`, and `/api/geo/vehicles.geojson` provide map integrations. `/api/health` returns 503 if Neo4j is unreachable. `/api/events` streams realtime updates.

## Data and graph

The image contains generated schedule and map projections under `web/dist/data`; `network.json`, `server.json`, and `schedule.json` come from the MBTA GTFS ZIP using `tools/build-network-data.py` and `tools/build-schedule.py`. `tools/build-basemap.py` builds the backdrop. The production data mount is `/srv/data/charliemaps-transit` → `/data`; the source archive is `gtfs/MBTA_GTFS.zip`. Realtime is fetched centrally from MBTA and shared with browsers; stale observations are not shown as live. See `transit/README.md` for build and graph import commands.

Neo4j is shared with WingMaps in production at `wingmaps-neo4j.fridge-staging.svc.cluster.local:7687`; credentials come from the staging Secret. Graph schema and import details are in `graph/` and the README. The application checks graph connectivity for readiness; its schedule planner uses the generated files. Never use production graph credentials or endpoint for a dev instance. A separate empty dev Neo4j with separate credentials suffices for health, but graph content is needed to exercise graph-backed work.

## Deploy and rollback

Build and review a tagged image from the intended source, including generated data; retain the current image and back up app data and graph independently. Follow `infrastructure/TRANSIT_PLAYBOOK.md` in defrost-go for the state hand-off and dev route. Review the production plan and deploy only through the authorized operator workflow. Check `/transit/`, `/transit/api/health`, search, planning, GeoJSON and realtime after rollout. To roll back an image release, restore the previous reviewed image/spec and verify the rollout and these routes; restore data or graph only from independently verified backups when needed. The old `/srv/apps/charliemaps-transit` source tree is not mounted by the running pod and is a removal candidate after operator review; do not treat it as the deployed source.
