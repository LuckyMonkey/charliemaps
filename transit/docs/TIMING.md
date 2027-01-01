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

A rider saw bus times 10 minutes off. Measured that evening:

NUMBERS

Not the cause: the timetable was the MBTA's newest in both copies, all its trips and stop times matched the MBTA's file, and the holiday
services were right.

The cause: the list of trips, the big time in an opened trip and the leave time of a saved commute came from the timetable alone, and did
not say so. Live times were asked for only after opening a trip, and shown as a small note. A bus running late had "gone". On the Go screen
a live time counted only when two updates in a row gave the same second, and a lost connection quietly brought back the timetable's time.
On the server, the first look at a trip after a quiet spell had no live times, because an answer up to an hour old was given first.
