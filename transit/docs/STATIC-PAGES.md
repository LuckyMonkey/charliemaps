# Charlie Maps as plain files (GitHub Pages)

`npm run build:static` in `transit/web` makes `dist-static/`: the whole app as files, for any folder of any web host.
There is no server of ours. The browser does the work, and live times come from the MBTA's public API.
The normal build (`npm run build`, the Docker image) is unchanged.

## How it works

The page asks for the same addresses as before (`api/v1/plan`, `api/v1/lines/Red/live`, ...). In the static build
`src/backend.ts` is swapped for `static/backend.ts`, which answers them in the browser:

| Part | Where |
|---|---|
| Trip planner, search, stations, one line's day | **The server's own files** (`api/src/planner.ts`, `search.ts`, `schedule.ts` and the routes in `api/src/plugins/`), run in a worker. `static/node.ts`, `static/feed.ts` and `static/router.ts` stand in for Node, the feed folder and Express. There is no second planner to keep in step. |
| Live times, vehicles, alerts | `static/live.ts` asks the MBTA V3 API, puts the answers in the shape of the MBTA's bulk feed and gives them to the server's own `api/src/realtime.ts`. (The bulk feeds do not allow other web pages to read them.) |
| Saved trips | `static/trips.ts`: this browser's storage |
| The bar, About and credits | `static/AppBar.tsx` |
| Look | `static/public/base.css`, cut from the shared style sheets by `tools/make-base-css.mjs` |
| Icons | `tools/make-static-icons.py`: the app's own mark |

Two workers run (`static/server.ts`). "maps" loads the network and one line's timetable at a time (`data/lines/<line>.json`). "planner"
loads the timetable in pieces, only the days asked about (`data/timetable/`, [TIMING.md](TIMING.md)), once someone starts choosing a place or opens a stop.

Every view is the front page plus a query, so a refresh always works. An unknown path gets `404.html`, which goes to the
front page and keeps the query.

## What is different from the server version

| Feature | Static version |
|---|---|
| Map, T map, lines, stations, 3D stations, search, planner, fares, Go screen, trip links, history, usual trips | the same |
| Next departures in search results | appear about a second after typing stops, to save requests |
| Live times | asked by each browser; can pause if the shared limit is used up (below) |
| Saved trips | kept in the browser, no sign-in; not shared between devices |
| "Ding me" | rings while the app is open; alerts to a closed app need a server |
| Sharing a live position with people | not there: it needs a server |
| `/__search`, `/api/geo/*.geojson`, `/api/*` for other apps | not there: other apps cannot call a page |
| T sign and stop sign in the walking pictures | a plain train sign, and no MBTA address: their marks may not be used with their data |

## Live data limits

Without a key the MBTA allows **20 requests a minute per internet address**
([best practices](https://www.mbta.com/developers/v3-api/best-practices), read 29 Dec 2026). A key allows 1,000, but a key
in a public page is a published key, so there is none.

- One request per thing on screen, filtered to it. The table is in [TIMING.md](TIMING.md): 0 to 6.5 a minute.
- A page nobody is looking at asks for nothing.
- One page never sends more than 14 a minute (10, with 4 kept for the trip in hand).
- After a "too many requests" answer the page asks for nothing for a minute. Live times older than 3 minutes are not shown.
- The limit is shared by everyone behind one address. Four people on the Go screen on one Wi-Fi can use it up. The
  timetable, search and planner do not depend on it.

## Data

`CM_DATA` is a feed folder made by `tools/refresh-feed.py` from the MBTA's timetable. `static/build-data.mjs` copies it,
cuts it by line, and refuses a build with an ended timetable, a fridge address, a private address, a key, an unknown
kind of file, or a size GitHub Pages will not take. The land and water shapes are `transit/data/basemap.json`.

`.github/workflows/charlie-maps-pages.yml` does all of it on GitHub, started by hand. It can also look every six hours for a newer
timetable and publish it; that is off until the repository variable `CHARLIE_AUTO_PUBLISH` is `yes`. With "publish" ticked it puts the
folder on the `gh-pages` branch as a single commit, so old timetables do not pile up. It does not store an artifact.
The timetable must be rebuilt before it ends (the map's credit names its season, and the page warns when it is over), and
whenever the MBTA changes service: twice a week is enough.

## Size

36.7 MB in all (3.1 MB compressed). A first visit is about 0.8 MB on the wire, of which the network file may be sent
twice (once to the page, once to the worker) if the browser does not reuse it. Choosing a place loads today's timetable: about 0.5 MB the first
time (0.4 MB of it is the same for every day), then only the trips of a new kind of day, about 0.13 MB, until the MBTA publishes another one.

## Checks

```
cd transit/web
CM_DATA=<feed> npm run build:static && npm run check:static && npm test

# the planner, line days and search against the real server on the same feed
cd ../api && TRANSIT_DATA_DIR=<feed> MBTA_REALTIME_ENABLED=0 npx tsx src/index.ts &
cd ../web && node static/compare.mjs http://127.0.0.1:4100

# live answers from both MBTA sources, recorded in the same few seconds
cd ../api && TRANSIT_DATA_DIR=<feed> npx tsx ../web/static/compare-live.ts <recordings>
```

## Licences

- MBTA and MassDOT data: [MassDOT Developers License Agreement](https://cdn.mbta.com/sites/default/files/2023-08/mbta-massdot-develop-license-agreement.pdf).
  It allows use and redistribution. It asks us to name MassDOT as the provider, not to use their logos or trademarks with
  the data, not to speak for them, and not to claim the data. The About box does this.
- Land, water and platform sides (`basemap.json`, `doors-data.json`): © OpenStreetMap contributors, ODbL. Credited on the
  map and in About; the shapes can be downloaded.
- Buses of other companies: REGIONAL.md. Far land (`regional/land.json`): Natural Earth, public domain.
- The station drawings, ribbons and station glyphs are the app's own.
- `docs/reference/` (photos of a station's fire panel) is not part of the site.

## Publishing, first time

1. Merge or keep the `static-pages` branch; the workflow file must also be on the repository's default branch, or GitHub
   does not show its "Run workflow" button.
2. Actions, "Charlie Maps pages", Run workflow with "publish" off. It builds and tests only.
3. Run it again with "publish" on. It creates `gh-pages`.
4. Settings, Pages: deploy from a branch, `gh-pages`, `/ (root)`.
5. Open the address, plan one trip, and look at one line's live vehicles.
6. When it has run well by hand a few times, set the repository variable `CHARLIE_AUTO_PUBLISH` to `yes`. The workflow file must be on the
   default branch too.

## The test version

One build the owner can open beside the live site, at `<live site>/dev/`. Not published yet.

- `npm run build:test` makes it: the same app, marked "Test", not for search engines.
- **Saved data:** both versions are on one web address, so a browser gives them one storage. `static/testing.js` runs first
  and puts a prefix on every saved name. The test version can neither read nor change what the live site saved.
- **Offline copy:** the same file puts the prefix on kept files too, and the build adds it to the top of the test version's
  workers. The live site's worker covers `dev/` as well, so the build makes it leave every request there alone.
- To publish: Actions, "Charlie Maps pages", choose the branch to test, target `test`, "publish" on.
- `tools/publish-pages.sh` replaces only `dev/` for `test`, and everything except `dev/` for `live`. Each refuses a build
  made for the other.
- The branch that publishes the live site must have this workflow before the first test is published: the older one
  replaces the whole branch and would remove `dev/`.
- The timetables in the test version end like the live ones. To remove it, delete `dev/` on `gh-pages`.

## Retiring the server copy, in order

Nothing here has been done.

1. Publish the static version and use it for a week or more.
2. Change what calls the server's API, because a page cannot answer another program: the map plugin in the neighbouring
   maps app (lines, stations, vehicles, search) and the home page's search (`/__search`).
3. Change what only links: the home tile, link previews, touch icons, wiki pages.
4. Tell the people who use location sharing, closed-app alerts or synced saved trips that these stop. Offer the saved
   trips as a file. Never copy the notification key.
5. Make the old address redirect to the new one and **keep the query**, so shared trip links still open. The old service
   worker must be replaced by one that removes itself, or installed copies keep the old app.
6. Stop the timetable refresh job, then the app, then remove its infrastructure entries. Keep the image and a copy of the
   data until nobody has missed it for a month.
