# cm-web report

## Changed

- `web/index.html` is static and no longer contains `<!--fridge-bar-->`; the app bar is rendered by `web/src/AppBar.tsx` from `GET api/v1/me`, using the fridge asset URLs and signed-out-safe chip/sign-out behavior.
- Added the v1 API helpers and web plugin registry in `web/src/plugins/{api,registry}.ts`.
- Registered planner, layers, lines, alerts, vehicles, saved trips, sharing, and geographic view plugins. `App.tsx` composes registered panels while retaining `MapView.ts` for geographic rendering.
- Added a mobile-first planner sheet with search, coordinate-aware current location, recent picks (localStorage, max 8), swap, depart/arrive modes, v1 planning with legacy `/api/plan` fallback, itinerary chips, shuttle labeling, live countdown refresh, trip details, and Go mode.
- Added signed-in saved trip create/edit/delete UI and signed-in sharing UI with requested headers, visibility-gated position updates, incoming-share polling, and stop banner.
- Added feed staleness warning, registered view switcher hook, touch/readability sizing, safe mobile layout behavior, and reduced-motion-compatible styling.
- `npm install` produced `web/package-lock.json` without adding runtime dependencies.

## Verification

- `npm_config_cache=/tmp/cm-web-npm-cache npm install` — passed; 70 packages installed, 0 vulnerabilities.
- `nice npm run build` — passed; TypeScript check and Vite production build completed.
- `nice npx tsc --noEmit` — passed.

## Not verified / open

- I did not run the browser against a live v1 API or authenticated fridge session, so 401/404/503 response presentation and exact server payloads should still be acceptance-tested in Whale.
- The geographic map remains the existing canvas implementation; incoming share records currently render in the sharing list, but a dedicated per-person map marker layer/ETA visualization needs the share-marker drawing contract from the API/map side.
- The schematic view is intentionally only a registered view slot; its implementation belongs to the separate `cm-schematic` job.

## Pass 2

### Changed

- Reworked the planner into separate place fields, time picker, itinerary cards, trip steps, and Go mode concerns. Search now consumes the real `{q, results}` v1 response, with per-field 180 ms search, keyboard selection, current-location feedback, saved/recent places, local-date time conversion, route-coloured leg chips, walk/shuttle labels, countdowns, traces, and plan live checks.
- Made the planner the only rendered A/B planning path; map picks and planner fields share the same selection state.
- Switched map vehicle fetching to `useFocusedLine`: no line means no vehicle realtime request. Focused lines combine timetable vehicles with live differences, and map symbols distinguish scheduled, live, delayed, and added trips.
- Added incoming share markers to `MapView` using its own world-to-screen transform, with visibility-gated location updates retained in the sharing panel. Expanded saved-trip editing to include arrive-by and weekday chips.
- Added `/api/v1/search`, `/api/v1/plan`, and `/api/v1/plan/live` aliases required by the roadmap contract.
- Added the mobile sheet height state and planner/dropdown/Go-mode styling while retaining the wide side panel and 17 px phone body sizing.

### Verification

- `nice npm run build` in `transit/web` — passed (TypeScript and Vite production build).
- `git diff --check` — passed.
- `nice npm run build` in `transit/api` — not runnable: API dependencies are not installed in this worktree (`sh: tsc: not found`).

### Open / not verified

- This worktree's API source does not contain `/api/v1/me`, `/api/v1/trips`, or `/api/v1/shares` handlers, so authenticated saved-trip persistence and sharing cannot be browser-verified here; the UI remains signed-in-safe and uses the documented request headers.
- The former `PlanView` function remains in `App.tsx` only as an explicitly referenced compatibility implementation; it is no longer rendered. It should be deleted in a cleanup pass once any external deep-link dependency is confirmed absent.
- I did not run a live browser session against MBTA realtime or an authenticated fridge session.
