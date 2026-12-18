# cm-api job report

Implemented roadmap 0.5 parts B and E for the API.

## Changed

- Split API HTTP handlers into `transit/api/src/plugins/`: feed, network, realtime, search, planner, geo, me, trips, and share.
- Rebuilt `src/index.ts` as Express setup, plugin loader, `/api/v1` routes, legacy `/api` aliases, static page serving, SSE, and compatibility `__search` handling.
- Added Fridge identity parsing and same-host CSRF checks for writes.
- Added coordinate-origin/destination walking, multi-candidate origins, shuttle annotations, walking totals, `leaveAt`, notes, and arrive-by planning.
- Added authenticated atomic trip storage with per-user hashed filenames, mode 600 files, validation, and a 50-trip limit.
- Added memory-only location sharing with recipient filtering, expiry sweeping, coordinate bounds, owner-only updates, and update rate limiting.
- Added `npm test` and tests for identity/CSRF, shares, and the real Winter feed planner scenarios.
- Updated the README API section with the `/api/v1` surface.

## Verification

- `nice -n 10 npm test` — 3 tests passed.
- `nice -n 10 npm run build` — TypeScript strict check passed.
- `git diff --check` — passed.
- Planner tests used `TRANSIT_DATA_DIR=/home/fridge/work/.cm-gtfs/out` and the 2026-12-18 08:00 America/New_York Airport → Park Street case.

## Open

- I did not run a production deployment or connect to Neo4j; those are outside this worktree-only job.
- Shared saved-trip ETAs are computed from the latest position with a 60-second in-memory cache; no share or position data is persisted.
