# Right times

The rule: **the best known time is the one in bold, and a time that is not live says so.** Too early costs a rider a few
minutes. Too late costs them the bus.

## Where a time comes from

| Word on screen | Meaning | In the data (`times`, `status`) |
|---|---|---|
| Live: on time, 4 min late, 3 min early | The MBTA predicts this very trip at this stop | `live` |
| Live: extra trip | Predicted, and not in the timetable | `added` |
| Timetable. No live time yet. (`*` on a stop's board) | The MBTA has nothing on it yet. Usual for trips more than 45 minutes ahead | `timetable`, `scheduled` |
| The MBTA does not see this trip (`?` on a board) | Due soon or already due, and missing from the data while other buses on its route are in it | `unseen` |
| Cancelled | Never offered in a plan; named on the board | `cancelled` |

Buses of other companies (REGIONAL.md) have no live times here: every time has the `*`, and the stop's card says "Timetable only".

Live data older than 3 minutes is not used for a new answer. A trip that is already open keeps the last live times for up to
10 minutes, with their age, because they are still better than the timetable.

## How a plan is made

1. The timetable's answer is shown at once.
2. `GET /api/v1/plan?...&live=1` plans again over the timetable **with the MBTA's predictions laid over it**
   (`api/src/overlay.ts`, `withLive()` in `api/src/planner.ts`): late and early trips moved, cancelled ones gone, added ones
   in. So a bus that is 10 minutes late can still be caught, and one that left early is not offered.
3. A ride has `dep` and `arr` (best known), `sched` (the timetable's, when they differ in source) and `times`.
4. `GET /api/v1/departures?station=...&live=1` is the same for a stop's board.

Details that matter: a stop between two predictions takes the smaller delay. A bus that calls at a stop twice is matched to the
visit that fits. The same trip on another day (over 3 hours away) is not a match. A scheduled train that the MBTA replaced with its own
entry is dropped; a bus that is missing is kept and marked.

## Staying on the bus

Some vehicles reach the end of a trip and carry on as the next one with everybody on board: the Silver Line from South Station is
trip 1 as far as Terminal A, and the same bus is trip 2 to Terminals B, C, E and back. The MBTA says which (`transfers.txt`,
`transfer_type` 4: 6,974 pairs in the winter feed). Only those count. Trips that share a `block_id` and nothing else do not.

- `build-schedule.py` writes them in the trips column `stay`: the id of the trip this vehicle goes on as. The pieces for phones carry it.
  A timetable without the column works as before. `refresh-feed.py` has the builder's fingerprint in the feed folder's name, so a
  changed builder reaches the server on the next run with the same feed.
- `planner.ts`: a new vehicle needs 90 seconds to change to. The next part of the one you are on does not. It may not leave before
  this one arrives (with live times, where there are any) nor more than an hour after, and neither part may be cancelled. When a late bus
  has a live time and its next part has none yet, the plan does not guess: it waits for the MBTA's time.
- The result has two rides, because each has its own live times. The second has `stay: true`: not a change, not a second fare.
- On screen it is one ride (`web/src/plugins/stay.ts`): one badge, "Stay on the bus at Terminal A", and no alarm to get off there.

Tests: `api/test/stay.test.ts`, `web/test/stay.test.ts`, `tools/test_build_schedule.py`.

## Late buses catch up

A prediction far ahead is right on average and still risky for a late bus: the driver makes up time.

Buses that left before a rider who followed the app would be at the stop (76 minutes recorded, 31 December, buses with a timetable):

| Prediction made | Buses | Left too early, with the usual 2 min to spare | With the margin below | Median wait, before and with it |
|---|---|---|---|---|
| 5 to 10 min ahead | 10,893 | 4.7% | 2.2% | 2.8, 3.2 min |
| 10 to 15 | 10,030 | 7.9% | 2.7% | 2.9, 3.8 |
| 20 to 25 | 8,313 | 12.0% | 1.2% | 2.9, 4.2 |
| 30 to 35 | 6,630 | 12.2% | 1.5% | 2.9, 4.2 |

The margin was chosen on the same evening it was measured on, so check it again on a working day.

So "Leave at" goes earlier than the live time asks for (`catchUp()` in `livetimes.ts`): a quarter of a minute for each minute ahead beyond
five, at most 5 minutes, and never more than the delay itself. It shrinks to nothing as the bus gets near. The bold time at the stop
stays the MBTA's.

## Service days

`runsOn()` in `planner.ts`: a date has its own trips, last night's that started after 20:00, and tomorrow's that start before 8:00.
Holidays come from `calendar_dates.txt`. Midnight is noon minus 12 hours, so the two nights the clocks change are right.
A day outside the timetable answers `no_timetable`, not an empty list.

## Who asks for what

**The timetable** (static site): `data/timetable/version.json` (at most once an hour), one `base` file, and the blocks of trips that run
on the days asked about. Names carry a hash of the contents, so a piece is fetched once. They are kept in Cache Storage and
used when there is no connection. `static/pieces.mjs` cuts them, `static/timetable.ts` loads them. The service worker keeps the
page's own files the same way.

**Live times** (static site): the phone asks the MBTA's V3 API, with no key. Only one source can be read from a page: the
MBTA's bulk files do not allow it (no cross-origin header, checked 31 December 2026). The server copy reads the bulk files, once for everybody.

| On screen | Requests a minute from one phone |
|---|---|
| Nothing, or the page is hidden | 0 |
| The list of trips | 1, and alerts 0.5 |
| One open trip | 2, and alerts 0.5 |
| A stop or station | 2, and alerts 0.5 |
| The Go screen | 2 for the rides, 4 for the vehicles, alerts 0.5 |
| A line | 4, and alerts 0.5 |
| **Worst case, whatever is open** | **14**, a hard limit in `static/live.ts`; 10 unless a trip is in hand |

The MBTA allows 20 a minute for each internet address. After "too many requests" the page is silent for a minute. Each answer is shared by
everything on screen that needs it, for 14 to 25 seconds.

## The check

```
cd transit/api
TRANSIT_DATA_DIR=<feed folder> npx tsx ../tools/check-times.mts --stops 10
```

Runs the app's own code for busy bus stops on different routes and compares every time with the MBTA's bulk file, which it reads by
itself. It fails when the median difference is over 1 minute, when more than 2% are over 3 minutes too late, or when more than 5%
of departures are missing. `--files` runs it on a saved `TripUpdates_enhanced.json`, through the server's path.
Tests: `api/test/timing.test.ts`, `web/test/livetimes.test.ts`, `web/test/timetable-pieces.test.ts`.

## What was wrong (31 December 2026)

A rider saw bus times 10 minutes off. Measured that evening (a real departure is the last prediction before the bus left the data, within 2.5 minutes):

| Measure | Result |
|---|---|
| Timetable against the MBTA's prediction, 11,511 bus calls due within the hour | middle half between 0.7 min early and 3.0 min late; 17% over 5 min apart, 3.9% 10 min or more |
| Timetable against the real departure, 11,966 bus calls in 76 minutes | median 2.0 min late; 10% over 7.7 min; 5.7% off by 10 min or more |
| MBTA prediction 5 to 10 min ahead against the real departure, 10,893 of them | median 0.8 min late; 0.9% off by 10 min or more |

Busy bus stops, the largest difference at each, 11:40 PM (times at the stop). The old list showed the "Timetable" column:

| Stop | Route | Timetable | MBTA | App now | Timetable off by |
|---|---|---|---|---|---|
| Mt Auburn St @ University Rd | 73 to Harvard | 11:22 | 12:09 | 12:09 | 47 min |
| Harvard | 71 to Watertown Square | 11:35 | 12:11 | 12:11 | 36 min |
| Brighton Ave @ Cambridge St | 66 to Nubian | 11:32 | 11:53 | 11:53 | 21 min |
| Blue Hills Pkwy @ River St | 28 to Mattapan | 12:47 | 12:34 | 12:34 | 12 min, bus EARLY |
| Elm St opp Haskell Ave | 110 to Wellington | 11:31 | 11:43 | 11:43 | 12 min |
| Arborway opp Courthouse | 31 to Forest Hills | 11:34 | 11:44 | 11:45 | 11 min |
| Boylston St @ Clarendon St | 39 to Back Bay | 12:19 | 12:28 | 12:28 | 10 min |
| Nubian | 47 to Broadway | 11:56 | 12:05 | 12:05 | 9 min |
| Blue Hill Ave @ Ellington St | 28 to Ruggles | 11:46 | 11:53 | 11:53 | 8 min |
| Washington Ave @ Broadway | 104 to Airport | 12:35 | 12:39 | 12:39 | 4 min |

All 291 departures at the 12 stops of that run: the timetable alone was a median 1.3 min off, 15 of them over 3 minutes too late, 9 off
by 10 or more. The app now: median 0.0, none over 3 minutes too late. "MBTA" is the prediction, not the bus itself.

One winter holiday evening is a small sample. Run it again on a working day.

Not the cause: the timetable was the MBTA's newest in both copies, all its trips and stop times matched the MBTA's file, and the holiday
services were right.

The cause: the list of trips, the big time in an opened trip and the leave time of a saved commute came from the timetable alone, and did
not say so. Live times were asked for only after opening a trip, and shown as a small note. A bus running late had "gone". On the Go screen
a live time counted only when two updates in a row gave the same second, and a lost connection quietly brought back the timetable's time.
On the server, the first look at a trip after a quiet spell had no live times, because an answer up to an hour old was given first.
