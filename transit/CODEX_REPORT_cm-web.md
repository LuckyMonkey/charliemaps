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
