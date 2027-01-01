# Bus plugins (More buses)

Buses of companies other than the MBTA, each in its own folder of data that a phone fetches only when its switch is on.
On screen: Map options, **More buses**. In the code: `web/src/regional` (`web/src/plugins` is something else: the app's
own panels and views).

With every switch off the app fetches nothing extra, draws nothing extra and works as before.

## A plugin is data

`web/public/regional/<id>/`, no code, no pictures:

| file | fetched | holds |
|---|---|---|
| `manifest.json` | when switched on | id, name, colour, what it covers, site, source, licence and credit, first and last day of its data, counts and sizes |
| `map.json` | when switched on | stops, routes, lines, and the days each service runs |
| `times-N.json` | when a stop of route N is opened | the trips of route N |

`web/public/regional/index.json` is every manifest in one file, fetched when the list is opened.
`web/public/regional/land.json` is plain land for towns beyond the detailed map, fetched with the first plugin.

`src/regional/format.ts` describes every field and checks every file as it is loaded. What does not fit is refused: the
company shows an error with Try again, the others and the rest of the app carry on. Text from a plugin is only ever shown
as text, and its links must be https. The phone remembers the switches under `charliemaps.bus-plugins`.

After the last day of its data a company shows that its timetable has ended and no times.

## Making and refreshing the data

```
python3 tools/build-regional.py                 # all, Python 3 only, no packages
python3 tools/build-regional.py --only bat lrta
cd web && node --experimental-strip-types --test test/regional-data.test.ts
```

* `tools/regional/feeds.json`: companies with an official GTFS feed. To add one, add an entry.
* `tools/regional/drawn.json`: companies without an open feed: stops and lines drawn by hand from the company's own pages,
  never times.
* A feed that cannot be fetched or read keeps its old folder, and the builder ends with code 1. The publishing workflow
  refreshes the feeds, and goes back to the copy in the repository if the result is not sound.
* Lines are simplified by up to 8 metres. At most 200 days ahead are kept.
* `printed_until`: the last day of the company's printed timetable, used only when the feed's own end date has passed
  but its services run on (Cape Cod, 31 December 2026).
* `leave_out`: route ids in a feed that are not for riders, with the reason.
* `tools/regional/build-land.py` makes `land.json` from Natural Earth (public domain).

## Licences

The regional transit authorities, and the companies that publish through MassDOT, are under the MassDOT Developers
Licence Agreement: use and redistribution are allowed, MassDOT must be named as the provider, no logos. Times are only
built for a source whose licence is stated. `"times": false` in `feeds.json` marks a company whose official file has no
stated licence: its routes and stops are drawn, its times are not copied.

## The test version

`npm run build:test` makes the same static site marked "Test". It is meant for `/charliemaps/dev/`, inside the live site's
folder. See STATIC-PAGES.md for publishing.

## Later: trips that mix the MBTA and these buses

Not built. It needs:

1. **Places to change.** Pairs of plugin stop and MBTA station (Brockton Centre, Lowell's Gallagher Terminal, South
   Station) with a walking time. Nearest stop by distance is not enough: a stop can be across a motorway or a river.
2. **One calendar.** The planner reads the MBTA schedule by service and day. Plugins use day strings from their first
   day. Both must answer "does this trip run on this date", with trips after midnight belonging to the day before.
3. **Patterns in the planner's form.** `times-N.json` already holds stops, running times and starts for each pattern.
   The search needs them for the routes near a trip only, so a small table of routes by area, or it would download all.
4. **Timetable only.** No live times or alerts exist here for these buses. A result must say so, and leave more time to
   change, above all where the next bus is an hour later.
5. **Gaps.** No trip past a company's last day, and no trip with a company that has no times.
6. **Fares.** Each company has its own. Show "pay on board, see the company" until fares are read from `fare_*.txt`.
7. **Booking.** Buses between towns often need a ticket in advance. Link to the company, never promise a seat.
