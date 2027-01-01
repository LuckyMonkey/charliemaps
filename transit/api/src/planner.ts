import { bufferedLeaveAt } from './walk-buffer.js';
// Journey planner: earliest arrival over the published timetable (Connection Scan Algorithm),
// at station level, with transfer slack and footpaths. A plan is the timetable alone, or (`live`) the timetable with the
// MBTA's predictions laid over it (overlay.ts): then every ride says which of the two its times come from and what the
// timetable had, so predictions are never mixed in silently (docs/TIMING.md). Data: schedule.json
// (tools/build-schedule.py), an in-memory derived index; GTFS remains the source.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { feedDir, onFeedChange } from './feed.js';
import { stopOffsets } from './stop-times.js';
import { sameWay, shiftTrip, type Call, type LiveTrip, type Overlay } from './overlay.js';

export type Raw = {
  stations: [string, string, number, number, number, number][];
  routes: Record<string, [string, string, string, string, string, string]>;
  services: Record<string, [string, string, string, string[], string[]]>;
  patterns: number[][];
  headsigns: string[];
  /** `stay`: the trip this vehicle goes on as, with its riders on board ('' = none). Absent in timetables built before 2027. */
  trips: { id: string[]; route: string[]; service: string[]; pattern: number[]; headsign: number[]; start: number[]; stay?: string[] };
  times: number[];
  walks: [number, number, number][];
};

const TZ = 'America/New_York';
const CHANGE_SLACK = 90;          // seconds to change vehicles inside a station
const STAY_MAX = 3600;            // a vehicle that waits longer than this before it goes on is not offered as one ride
const MAX_HOURS = 6;              // search horizon

let raw: Raw | null = null;
let stationIndex = new Map<string, number>();
let tripTimeStart: Int32Array = new Int32Array(0); // offset into raw.times per trip
let walksFrom: [number, number][][] = [];
let tripIndex = new Map<string, number>();
let cameAs = new Int32Array(0);    // per trip: the trip its vehicle was before, with riders staying on (-1: none)

type FareProduct = { name: string; currency: string; amounts: Record<string, number> };
type FareRule = { group: string; network: string; from: string; to: string; product: string; fromTimeframe: string; toTimeframe: string; transferOnly: boolean };
type FareTransfer = { from: string; to: string; count: number | null; duration: number | null; durationType: number | null; type: number; product: string; filterProduct: string; mediaBehavior: string; productBehavior: string };
export type Fares = { version: string; source: string; routes: Record<string, string>; stations: Record<string, string[]>; products: Record<string, FareProduct>; legRules: FareRule[]; transferRules: FareTransfer[]; timeframes?: { group: string; start: string; end: string; dates: string[] }[] };
let fares: Fares | null | undefined;
let faresMissingAt = 0;

// The feed job backfills fares.json into the folder already in use (the pointer does not move), so a missing
// file is looked for again after a minute instead of being remembered as missing until the next feed.
function loadFares(): Fares | null {
  if (fares || (fares === null && Date.now() - faresMissingAt < 60_000)) return fares;
  try {
    const file = path.join(feedDir(), 'fares.json');
    fares = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) as Fares : null;
  } catch { fares = null; }
  if (!fares) faresMissingAt = Date.now();
  return fares;
}

function load() {
  return raw ?? useTimetable(JSON.parse(readFileSync(path.join(feedDir(), 'schedule.json'), 'utf8')) as Raw);
}
/** Plan from this timetable. The static build gives the days it has downloaded, and calls again when it has more. */
export function useTimetable(next: Raw): Raw {
  raw = next; cached = null; dayTrips = null; patched = null;
  stationIndex = new Map(raw.stations.map((s, i) => [s[0], i]));
  tripTimeStart = new Int32Array(raw.trips.id.length + 1);
  let o = 0;
  raw.trips.pattern.forEach((p, i) => { tripTimeStart[i] = o; o += raw!.patterns[p].length - 1; });
  tripTimeStart[raw.trips.id.length] = o;
  walksFrom = raw.stations.map(() => []);
  for (const [a, b, t] of raw.walks) walksFrom[a].push([b, t]);
  tripIndex = new Map(raw.trips.id.map((id, i) => [id, i]));
  cameAs = new Int32Array(raw.trips.id.length).fill(-1);
  raw.trips.stay?.forEach((id, i) => { const next = id ? tripIndex.get(id) : undefined; if (next !== undefined) cameAs[next] = i; });
  return raw;
}

// A new feed: drop the timetable and the day's connections, then load the new one in the background.
onFeedChange(() => { raw = null; fares = undefined; cached = null; setTimeout(() => { try { load(); } catch (e) { console.error('planner reload', e); } }, 0); });

export function plannerReady() {
  try { load(); return true; } catch { return false; }
}

// ---- service days -------------------------------------------------------------------------------
type Day = { date: string; midnight: number; weekday: number };

const wall = new Intl.DateTimeFormat('en-US', {
  timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
const wallParts = (epochS: number) => Object.fromEntries(wall.formatToParts(new Date(epochS * 1000)).map(p => [p.type, p.value]));

/** Boston's date at an instant (or some days from it), its GTFS midnight ("noon minus 12 h", epoch s) and weekday 0=Mon. */
export function localDay(epochS: number, shiftDays = 0): Day {
  const p = wallParts(epochS);
  const noonUtc = new Date(Date.UTC(+p.year, +p.month - 1, +p.day + shiftDays, 17)); // noon in winter, 1 pm in summer
  const date = noonUtc.toISOString().slice(0, 10).replace(/-/g, '');
  const at = noonUtc.getTime() / 1000;
  const noon = at - (Number(wallParts(at).hour) - 12) * 3600;
  return { date, midnight: noon - 12 * 3600, weekday: (noonUtc.getUTCDay() + 6) % 7 };
}

/** Whether a timetable from `start` to `end` (YYYYMMDD) covers this moment: also the small hours after its last day. */
export function inSeason(at: number, start: string, end: string) {
  const day = localDay(at);
  return (!start || day.date >= start) && (!end || (at - day.midnight < 4 * 3600 ? localDay(at, -1) : day).date <= end);
}

function activeServices(day: Day): Set<string> {
  const r = load();
  const out = new Set<string>();
  for (const [sid, [days, start, end, added, removed]] of Object.entries(r.services)) {
    if (added.includes(day.date)) { out.add(sid); continue; }
    if (removed.includes(day.date)) continue;
    if (day.date >= start && day.date <= end && days[day.weekday] === '1') out.add(sid);
  }
  return out;
}

// ---- connections for a service day (cached) ---------------------------------------------------------
type Conns = { day: Day; dep: Int32Array; arr: Int32Array; from: Int32Array; to: Int32Array; trip: Int32Array; seq: Int16Array; n: number; live?: Patch };
let cached: Conns | null = null;

/** The service days whose trips can be on the road on a day: its own, last night's late trips, and tomorrow's first ones. */
function runsOn(day: Day) {
  const noon = day.midnight + 12 * 3600, before = localDay(noon, -1), after = localDay(noon, 1);
  return [
    { services: activeServices(day), shift: 0, runs: () => true },
    { services: activeServices(before), shift: before.midnight - day.midnight, runs: (start: number) => start >= 20 * 3600 },
    { services: activeServices(after), shift: after.midnight - day.midnight, runs: (start: number) => start < 8 * 3600 },
  ];
}

function connectionsFor(day: Day): Conns {
  if (cached && cached.day.date === day.date) return cached;
  const r = load();
  const days = runsOn(day);
  const list: number[] = []; // flat: dep, arr, from, to, trip, seq
  const T = r.trips;
  for (let t = 0; t < T.id.length; t++) {
    const stops = r.patterns[T.pattern[t]];
    for (const { services, shift, runs } of days) {
      if (!services.has(T.service[t]) || !runs(T.start[t])) continue;
      let time = T.start[t] + shift;
      for (let k = 0; k + 1 < stops.length; k++) {
        const next = time + r.times[tripTimeStart[t] + k];
        if (next >= 0 || shift === 0) list.push(time, next, stops[k], stops[k + 1], t, k);
        time = next;
      }
    }
  }
  const c = sortedConns(day, list);
  cached = c;
  return c;
}

/** Connections in order of departure, from a flat list of dep, arr, from, to, trip, seq. */
function sortedConns(day: Day, list: number[]): Conns {
  const n = list.length / 6;
  const order = new Int32Array(n);
  for (let i = 0; i < n; i++) order[i] = i;
  order.sort((a, b) => list[a * 6] - list[b * 6] || list[a * 6 + 1] - list[b * 6 + 1]);
  const c: Conns = {
    day, n, dep: new Int32Array(n), arr: new Int32Array(n), from: new Int32Array(n), to: new Int32Array(n), trip: new Int32Array(n), seq: new Int16Array(n),
  };
  for (let i = 0; i < n; i++) {
    const o = order[i] * 6;
    c.dep[i] = list[o]; c.arr[i] = list[o + 1]; c.from[i] = list[o + 2]; c.to[i] = list[o + 3]; c.trip[i] = list[o + 4]; c.seq[i] = list[o + 5];
  }
  return c;
}

// ---- the same day with live times ---------------------------------------------------------------------
/** A trip whose times come from the MBTA. `t` is its timetable index, or -1 for a trip that is not in the timetable. */
type LiveRun = { t: number; live: LiveTrip; stops: number[]; calls: Call[] };
type Patch = { runs: LiveRun[]; base: number; unseen: Set<number>; runOf: Map<number, number> };
let patched: { base: Conns; overlay: Overlay; start: number; conns: Conns } | null = null;
const PATCH_HOURS = MAX_HOURS + 3;

const stationsOf = (t: number) => { const r = load(); return r.patterns[r.trips.pattern[t]].map(i => r.stations[i][0]); };
function timesOf(t: number, from: number): number[] {
  const r = load(), n = r.patterns[r.trips.pattern[t]].length, out = [from + r.trips.start[t]];
  for (let k = 0; k + 1 < n; k++) out.push(out[k] + r.times[tripTimeStart[t] + k]);
  return out;
}

/** The overlay's trips against one day's timetable: which are moved or gone, which are new, which nobody has seen. */
function liveRuns(day: Day, overlay: Overlay) {
  const r = load(), days = runsOn(day), asked = overlay.stations && new Set(overlay.stations);
  const gone = new Set<number>(), runs: LiveRun[] = [];
  // Where each predicted trip is next, and the way it goes (an added trip seen at one stop goes the way its direction goes).
  const ways = new Map<string, { at: string; time: number; way: string[] }[]>(), wayOf = new Map<string, string[]>();
  for (const x of overlay.trips) { const t = tripIndex.get(x.trip); if (t !== undefined) wayOf.set(`${x.route}|${x.dir}`, stationsOf(t)); }
  for (const trip of overlay.trips) {
    const calls = trip.calls.filter(c => c.skipped || (c.dep ?? c.arr) !== null);
    const t = tripIndex.get(trip.trip), ahead = calls.find(c => (c.dep ?? c.arr ?? 0) >= (overlay.asOf ?? 0) - 120);
    if (ahead && !trip.cancelled) {
      const way = t !== undefined ? stationsOf(t) : calls.length > 1 ? calls.map(c => c.station) : wayOf.get(`${trip.route}|${trip.dir}`);
      if (way) (ways.get(trip.route) ?? ways.set(trip.route, []).get(trip.route)!).push({ at: ahead.station, time: (ahead.dep ?? ahead.arr)!, way });
    }
    if (t === undefined) {
      if (trip.cancelled) continue;
      const kept = calls.filter(c => !c.skipped && stationIndex.has(c.station));
      if (kept.length < 2) continue;
      let floor = 0;
      runs.push({ t: -1, live: trip, stops: kept.map(c => stationIndex.get(c.station)!), calls: kept.map((c, at) => {
        const dep = Math.max((c.dep ?? c.arr)!, floor), arr = Math.max(Math.min(c.arr ?? dep, dep), floor); floor = dep;
        return { at, arr, dep, sched: null, known: true };
      }) });
      continue;
    }
    if (trip.cancelled) { gone.add(t); continue; }
    for (const { services, shift, runs: runsToday } of days) {
      if (!services.has(r.trips.service[t]) || !runsToday(r.trips.start[t])) continue;
      const moved = shiftTrip(stationsOf(t), timesOf(t, day.midnight + shift), calls, asked);
      if (!moved) continue;
      gone.add(t);
      runs.push({ t, live: trip, stops: r.patterns[r.trips.pattern[t]], calls: moved });
      break;
    }
  }
  // Timetable trips the live data should show and does not. The MBTA tracks every bus that is out or due within about half an
  // hour, and replaces scheduled trains with its own entries. A train missing from the data is not offered; a bus is, marked.
  const unseen = new Set<number>();
  const now = overlay.asOf ?? 0;
  const seen = new Set(overlay.trips.map(x => x.trip));
  for (const t of todaysTrips(day, overlay.routes)) {
    if (seen.has(r.trips.id[t.t])) continue;
    const route = r.trips.route[t.t], list = ways.get(route);
    if (!list) continue;
    const start = day.midnight + t.shift + r.trips.start[t.t];
    if (start > now + 2 * 3600 || start < now - 3 * 3600) continue;
    const mine = stationsOf(t.t), times = timesOf(t.t, day.midnight + t.shift);
    if (times[times.length - 1] < now) continue;
    const same = list.filter(w => sameWay(w.way, mine));
    const covered = start <= now + 10 * 60 || same.some(w => { const k = mine.indexOf(w.at); return k >= 0 && times[k] <= w.time; });
    if (!covered) continue;
    if (['subway', 'mattapan'].includes(r.routes[route]?.[2])) { if (same.length) gone.add(t.t); } else unseen.add(t.t);
  }
  return { gone, runs, unseen };
}
let dayTrips: { date: string; byRoute: Map<string, { t: number; shift: number }[]> } | null = null;
function todaysTrips(day: Day, routes?: string[]) {
  const T = load().trips;
  if (dayTrips?.date !== day.date) {
    const byRoute = new Map<string, { t: number; shift: number }[]>(), days = runsOn(day);
    for (let t = 0; t < T.id.length; t++) for (const d of days) if (d.services.has(T.service[t]) && d.runs(T.start[t])) {
      (byRoute.get(T.route[t]) ?? byRoute.set(T.route[t], []).get(T.route[t])!).push({ t, shift: d.shift });
    }
    dayTrips = { date: day.date, byRoute };
  }
  return (routes ?? [...dayTrips.byRoute.keys()]).flatMap(x => dayTrips!.byRoute.get(x) ?? []);
}
onFeedChange(() => { dayTrips = null; patched = null; });

/** The day's connections from `start` (epoch s) on, with the overlay's trips moved, removed and added. */
function withLive(c: Conns, overlay: Overlay | undefined, start: number): Conns {
  if (!overlay?.live || !overlay.trips.length) return c;
  const now = overlay.asOf ?? start;
  if (start > now + 3 * 3600) return c; // too far ahead for live data to say anything
  const from = Math.min(start, now) - c.day.midnight;
  if (patched && patched.base === c && patched.overlay === overlay && from >= patched.start) return patched.conns;
  const { gone, runs, unseen } = liveRuns(c.day, overlay);
  const base = load().trips.id.length, until = from + PATCH_HOURS * 3600, list: number[] = [];
  runs.forEach((run, i) => {
    for (let k = 0; k + 1 < run.calls.length; k++) {
      const a = run.calls[k], b = run.calls[k + 1];
      if (a.dep - c.day.midnight >= from) list.push(a.dep - c.day.midnight, b.arr - c.day.midnight, run.stops[a.at], run.stops[b.at], base + i, k);
    }
  });
  const extra = sortedConns(c.day, list);
  let lo = 0, hi = c.n;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (c.dep[mid] < from) lo = mid + 1; else hi = mid; }
  let end = lo;
  while (end < c.n && c.dep[end] <= until) end++;
  const size = end - lo + extra.n;
  const out: Conns = {
    day: c.day, n: 0, dep: new Int32Array(size), arr: new Int32Array(size), from: new Int32Array(size), to: new Int32Array(size), trip: new Int32Array(size), seq: new Int16Array(size),
    live: { runs, base, unseen, runOf: new Map(runs.flatMap((run, i) => (run.t < 0 ? [] : [[run.t, base + i] as [number, number]]))) },
  };
  const put = (s: Conns, i: number) => { const n = out.n++; out.dep[n] = s.dep[i]; out.arr[n] = s.arr[i]; out.from[n] = s.from[i]; out.to[n] = s.to[i]; out.trip[n] = s.trip[i]; out.seq[n] = s.seq[i]; };
  let j = 0;
  for (let i = lo; i < end; i++) {
    if (gone.has(c.trip[i])) continue;
    while (j < extra.n && extra.dep[j] <= c.dep[i]) put(extra, j++);
    put(c, i);
  }
  while (j < extra.n) put(extra, j++);
  patched = { base: c, overlay, start: from, conns: out };
  return out;
}

// ---- the scan -------------------------------------------------------------------------------------
export type Leg =
  | { kind: 'ride'; route: string; routeName: string; short: string; mode: string; color: string; text: string; trip: string; headsign: string;
      shuttle?: boolean; replaces?: string;
      /** The same vehicle as the ride before it: nobody gets off, and it is not a change. */
      stay?: true;
      from: Place; to: Place; dep: number; arr: number; stops: Place[]; stopTimes: number[];
      /** What the timetable says, when dep and arr come from the MBTA's live data (absent: an added trip, not in it). */
      sched?: { dep: number; arr: number };
      /** Where dep and arr come from. Absent: the timetable, and nobody looked. */
      times?: TimesFrom }
  | { kind: 'walk'; from: Place; to: Place; dep: number; arr: number; seconds: number };
/** live: predicted now. added: predicted, and not in the timetable. timetable: no prediction yet.
 * unseen: no prediction although the MBTA should have one by now, so it may not come. */
export type TimesFrom = 'live' | 'added' | 'timetable' | 'unseen';
export type Place = { id: string; name: string; lat: number; lon: number };
export type Itinerary = { dep: number; arr: number; leaveAt: number; duration: number; transfers: number; walkS: number; legs: Leg[]; notes: string[]; fare: Fare };

export type Fare = { card: number | null; cash: number | null; currency: 'USD'; parts: { legIndex: number; product: string; amount: number }[]; notes: string[] };

function fareDateTime(epoch: number) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(new Date(epoch * 1000)).map(x => [x.type, x.value]));
  return { date: `${p.year}${p.month}${p.day}`, seconds: Number(p.hour) * 3600 + Number(p.minute) * 60 };
}

function timeframeApplies(f: Fares, group: string, epoch: number) {
  if (!group) return true;
  const t = fareDateTime(epoch);
  const rows = f.timeframes;
  if (!rows) return true;
  const matching = rows.filter(x => x.group === group);
  return matching.some(x => {
    if (x.dates.length && !x.dates.includes(t.date)) return false;
    if (!x.start && !x.end) return true;
    const sec = t.seconds;
    const start = x.start ? hms(x.start) : 0, end = x.end ? hms(x.end) : 86400;
    return sec >= start && sec < end;
  });
}
function hms(x: string) { const p = x.split(':').map(Number); return p[0] * 3600 + p[1] * 60 + p[2]; }
function mediaProduct(f: Fares, id: string, medium: 'card' | 'cash') {
  const p = f.products[id]; if (!p) return null;
  const keys = medium === 'cash' ? ['cash'] : ['charliecard', 'contactless_credit_debit'];
  const key = keys.find(k => p.amounts[k] !== undefined) ?? (p.amounts[''] !== undefined ? '' : undefined);
  return key === undefined ? null : { id, name: p.name, amount: p.amounts[key] };
}
function areasFor(f: Fares, id: string) { return f.stations[id] ?? []; }

function fareLeg(f: Fares, leg: Extract<Leg, { kind: 'ride' }>, medium: 'card' | 'cash', epoch: number) {
  const network = f.routes[leg.route];
  if (!network || leg.shuttle) return null;
  const from = new Set(areasFor(f, leg.from.id)), to = new Set(areasFor(f, leg.to.id));
  let choices = f.legRules.filter(r => r.network === network && !r.transferOnly && mediaProduct(f, r.product, medium)
    && (!r.from || from.has(r.from)) && (!r.to || to.has(r.to))
    && timeframeApplies(f, r.fromTimeframe, epoch) && timeframeApplies(f, r.toTimeframe, leg.arr));
  // MBTA marks the general cash subway rule transfer_only=1 even though it is also
  // the ordinary cash boarding fare. Use it only when no normal boarding rule matches.
  if (!choices.length) choices = f.legRules.filter(r => r.network === network && r.transferOnly && mediaProduct(f, r.product, medium)
    && (!r.from || from.has(r.from)) && (!r.to || to.has(r.to))
    && timeframeApplies(f, r.fromTimeframe, epoch) && timeframeApplies(f, r.toTimeframe, leg.arr));
  // Prefer a named-area rule over a wildcard, then a timeframe rule over regular.
  choices.sort((a, b) => (Number(!!b.from) + Number(!!b.to) - Number(!!a.from) - Number(!!a.to)) || Number(!!b.fromTimeframe) - Number(!!a.fromTimeframe));
  if (!choices.length) return null;
  const r = choices[0], p = mediaProduct(f, r.product, medium)!;
  return { group: r.group, product: p, rule: r };
}

function calculateFare(it: Itinerary, supplied?: Fares | null): Fare {
  const f = supplied === undefined ? loadFares() : supplied;
  const unknown = (note: string): Fare => ({ card: null, cash: null, currency: 'USD', parts: [], notes: [note] });
  if (!f) return unknown('MBTA fare data is not available.');
  // Staying on a vehicle that goes on as another trip is one ride: paid once, from where it was boarded to where it is left.
  const rides: { l: Extract<Leg, { kind: 'ride' }>; i: number }[] = [];
  it.legs.forEach((l, i) => {
    if (l.kind !== 'ride') return;
    const on = l.stay ? rides[rides.length - 1] : undefined;
    if (on) on.l = { ...on.l, to: l.to, arr: l.arr }; else rides.push({ l, i });
  });
  if (!rides.length) return { card: 0, cash: 0, currency: 'USD', parts: [], notes: [] };
  const all: Record<'card' | 'cash', { value: number | null; chosen: ReturnType<typeof fareLeg>[]; extras: { legIndex: number; product: string; amount: number }[]; covered: Set<number> }> = {
    card: { value: 0, chosen: [], extras: [], covered: new Set() }, cash: { value: 0, chosen: [], extras: [], covered: new Set() },
  };
  for (const medium of ['card', 'cash'] as const) {
    for (const x of rides) {
      const r = fareLeg(f, x.l, medium, x.l.dep);
      if (!r) { all[medium].value = null; break; }
      all[medium].value = (all[medium].value ?? 0) + r.product.amount; all[medium].chosen.push(r);
    }
    if (all[medium].value === null) continue;
    for (let n = 1; n < rides.length; n++) {
      const prior = all[medium].chosen[n - 1]!, current = all[medium].chosen[n]!;
      const seconds = rides[n].l.dep - rides[n - 1].l.dep;
      const rule = f.transferRules.find(t => t.from === prior.group && t.to === current.group
        && (!t.filterProduct || t.filterProduct === prior.product.id) && (t.duration == null || seconds <= t.duration));
      if (rule?.product) {
        const extra = mediaProduct(f, rule.product, medium);
        if (!extra) { all[medium].value = null; break; }
        all[medium].value -= current.product.amount;
        all[medium].value += extra.amount;
        all[medium].covered.add(rides[n].i);
        all[medium].extras.push({ legIndex: rides[n].i, product: extra.name, amount: extra.amount });
      } else if (rule && !rule.product) { all[medium].value -= current.product.amount; all[medium].covered.add(rides[n].i); }
    }
  }
  const use = all.card.value !== null ? all.card : all.cash;
  if (all.card.value === null && all.cash.value === null) return unknown('Fare not known for this itinerary.');
  const parts: { legIndex: number; product: string; amount: number }[] = use.chosen.flatMap((x, n) => use.covered.has(rides[n].i) ? [] : [{ legIndex: rides[n].i, product: x!.product.name, amount: x!.product.amount }]);
  parts.push(...use.extras);
  return { card: all.card.value, cash: all.cash.value, currency: 'USD', parts, notes: [] };
}
export const fareForItinerary = calculateFare;

const place = (i: number): Place => { const s = load().stations[i]; return { id: s[0], name: s[1], lat: s[4], lon: s[5] }; };

const CHANGE_WORTH = 600; // what one change is worth in seconds: for fewer changes, arriving this much later is still a good trip

/** The vehicle of this trip index and what it goes on as with its riders on board. */
function vehicleOf(c: Conns, first: number): Set<number> {
  const r = load(), all = new Set<number>();
  for (let x = first; !all.has(x);) {
    all.add(x);
    const t = c.live && x >= c.live.base ? c.live.runs[x - c.live.base].t : x;
    const next = t >= 0 && r.trips.stay?.[t] ? tripIndex.get(r.trips.stay[t]) : undefined;
    if (next === undefined) break;
    x = c.live?.runOf.get(next) ?? next;
  }
  return all;
}

/** `only`: ride nothing but these trips and arrive by then ("what if I just stay seated?"). `first` is the trip boarded first. */
function scan(c: Conns, origins: number[], targets: Set<number>, startS: number, only?: { trips: Set<number>; by: number }): { it: Itinerary; first: number } | null {
  const r = load();
  const N = r.stations.length;
  const arrive = new Int32Array(N).fill(2 ** 30);   // earliest arrival
  const ready = new Int32Array(N).fill(2 ** 30);    // earliest time a NEW vehicle can be boarded
  const how = new Int32Array(N).fill(-1);           // connection index that got us here, or -2 walk, -3 origin
  const walkFrom = new Int32Array(N).fill(-1);
  const walkSecs = new Int32Array(N).fill(0);
  const size = r.trips.id.length + (c.live?.runs.length ?? 0);
  const boarded = new Int32Array(size).fill(-1); // connection where the trip was boarded
  const ended = new Int32Array(size).fill(-1);   // its last connection, once ridden
  const stayed = new Map<number, number>();      // trip boarded by staying on -> the last connection of the trip before it
  /** The last connection of the trip we are on that goes on as the one leaving with connection i, or -1. */
  const stayFrom = (i: number): number => {
    const x = c.trip[i], run = c.live && x >= c.live.base ? c.live.runs[x - c.live.base] : null;
    if (c.seq[i] !== 0 || (run && (run.t < 0 || run.calls[0].at !== 0))) return -1;
    const before = cameAs[run ? run.t : x];
    if (before < 0) return -1;
    const e = ended[c.live?.runOf.get(before) ?? before];
    return e >= 0 && c.to[e] === c.from[i] && c.arr[e] <= c.dep[i] && c.dep[i] - c.arr[e] <= STAY_MAX ? e : -1;
  };
  /** Whether connection i is its trip's last one (a live trip that skips its last stop has none). */
  const isLast = (i: number): boolean => {
    const x = c.trip[i], run = c.live && x >= c.live.base ? c.live.runs[x - c.live.base] : null;
    return run ? run.calls[c.seq[i] + 1].at === run.stops.length - 1 : c.seq[i] + 2 === r.patterns[r.trips.pattern[x]].length;
  };
  const relaxWalks = (s: number, t: number) => {
    for (const [to, secs] of walksFrom[s]) {
      const at = t + secs;
      if (at < arrive[to]) { arrive[to] = at; ready[to] = at; how[to] = -2; walkFrom[to] = s; walkSecs[to] = secs; }
    }
  };
  for (const o of origins) { arrive[o] = startS; ready[o] = startS; how[o] = -3; }
  for (const o of origins) relaxWalks(o, startS);
  let best = 2 ** 30;
  for (const tgt of targets) best = Math.min(best, arrive[tgt]);
  const horizon = startS + MAX_HOURS * 3600;
  // first connection departing at or after start
  let lo = 0, hi = c.n;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (c.dep[mid] < startS) lo = mid + 1; else hi = mid; }
  for (let i = lo; i < c.n; i++) {
    const dep = c.dep[i];
    if (dep > best || dep > horizon || (only && dep > only.by)) break;
    const t = c.trip[i];
    if (only && !only.trips.has(t)) continue;
    if (boarded[t] < 0) {
      if (ready[c.from[i]] > dep) {
        const e = stayFrom(i); // no time to change, but the vehicle we are on may be this one
        if (e < 0) continue;
        stayed.set(t, e);
      }
      boarded[t] = i;
    }
    if (isLast(i)) ended[t] = i;
    const to = c.to[i];
    if (c.arr[i] < arrive[to]) {
      arrive[to] = c.arr[i];
      ready[to] = c.arr[i] + CHANGE_SLACK;
      how[to] = i;
      relaxWalks(to, c.arr[i]);
      if (targets.has(to)) best = Math.min(best, c.arr[i]);
      for (const [w] of walksFrom[to]) if (targets.has(w)) best = Math.min(best, arrive[w]);
    }
  }
  let target = -1;
  for (const tgt of targets) if (arrive[tgt] < 2 ** 30 && (target < 0 || arrive[tgt] < arrive[target])) target = tgt;
  if (target < 0) return null;
  // walk back
  const legs: Leg[] = [];
  let s = target;
  let guard = 0;
  let firstTrip = -1;
  let on = -1; // the last connection of the trip before, when the ride just written was boarded by staying on
  while ((on >= 0 || how[s] !== -3) && guard++ < 64) {
    if (on < 0 && how[s] === -2) {
      const from = walkFrom[s];
      legs.push({ kind: 'walk', from: place(from), to: place(s), dep: arrive[s] - walkSecs[s], arr: arrive[s], seconds: walkSecs[s] });
      s = from;
      continue;
    }
    const exit = on >= 0 ? on : how[s];
    const trip = firstTrip = c.trip[exit];
    const enter = boarded[trip];
    // Also when there was time to change: coming off the trip that becomes this one is staying on.
    const e = stayFrom(enter);
    on = stayed.get(trip) ?? (e >= 0 && how[c.from[enter]] === e ? e : -1);
    const run = c.live && trip >= c.live.base ? c.live.runs[trip - c.live.base] : null;
    const first = c.seq[enter], final = c.seq[exit] + 1;
    // the stations ridden through, in order, and seconds from departure to each
    const pat = run ? run.stops : r.patterns[r.trips.pattern[trip]];
    const ridden = run ? run.calls.slice(first, final + 1) : null;
    const stops = ridden ? ridden.map(x => place(run!.stops[x.at])) : pat.slice(first, final + 1).map(place);
    const stopTimes = ridden ? ridden.map((x, k) => (k ? x.arr - ridden[0].dep : 0)) : stopOffsets(r.times, tripTimeStart[trip], first, c.seq[exit]);
    const t = run ? run.t : trip;
    const route = t >= 0 ? r.trips.route[t] : run!.live.route;
    const ri = r.routes[route] ?? [route, '', 'other', '#7C878E', '#FFFFFF', ''];
    const shuttle = ri[2] === 'shuttle' || /shuttle/i.test(`${route} ${ri[0]} ${ri[1]}`);
    // the shuttle names the line it stands in for ("Blue Line Shuttle"); otherwise the line serving most of its stations
    const named = /\b(Red|Orange|Blue|Green|Silver)\s+Line\b|\bMattapan\b/i.exec(`${ri[1]} ${ri[0]}`);
    const replaces = shuttle ? (named ? (named[1] ? `${named[1][0].toUpperCase()}${named[1].slice(1).toLowerCase()} Line` : 'Mattapan Trolley') : replacedLine(pat)) : undefined;
    const sched = ridden && ridden[0].sched !== null ? { dep: ridden[0].sched, arr: ridden[ridden.length - 1].sched! } : null;
    legs.push({
      kind: 'ride', route, routeName: ri[0], short: ri[1], mode: ri[2], color: ri[3], text: ri[4], trip: t >= 0 ? r.trips.id[t] : run!.live.trip,
      stopTimes,
      headsign: t >= 0 ? r.headsigns[r.trips.headsign[t]] : run!.live.to, from: place(c.from[enter]), to: place(s), dep: c.dep[enter], arr: c.arr[exit], stops,
      ...(c.live ? { times: run ? (sched ? 'live' as const : 'added' as const) : c.live.unseen.has(trip) ? 'unseen' as const : 'timetable' as const } : {}),
      ...(sched ? { sched } : {}),
      ...(shuttle ? { shuttle: true, replaces } : {}),
      ...(on >= 0 ? { stay: true as const } : {}),
    });
    s = c.from[enter];
  }
  legs.reverse();
  // Drop walking at either end of the trip when it leads nowhere new.
  const toEpoch = (x: number) => c.day.midnight + x;
  for (const l of legs) { l.dep = toEpoch(l.dep); l.arr = toEpoch(l.arr); }
  const rides = legs.filter(l => l.kind === 'ride');
  if (!rides.length && !legs.length) return null;
  const first = legs[0], last = legs[legs.length - 1];
  const walkS = legs.filter(l => l.kind === 'walk').reduce((n, l) => n + l.seconds, 0);
  const itinerary = {
    dep: first.dep, arr: last.arr, leaveAt: bufferedLeaveAt(legs, first.dep), duration: last.arr - first.dep, transfers: Math.max(0, rides.filter(l => l.kind === 'ride' && !l.stay).length - 1), walkS,
    notes: rides.filter(l => l.kind === 'ride' && l.shuttle).map(l => `Shuttle bus${l.replaces ? ` (replaces ${l.replaces})` : ''}`), legs,
  } as Itinerary;
  itinerary.fare = calculateFare(itinerary);
  return { it: itinerary, first: firstTrip };
}

/** A station or stop id (parent or child) -> station indices to start/end at. */
function resolve(id: string, stopParent: Record<string, string>): number[] {
  load();
  const own = stationIndex.get(id) ?? stationIndex.get(stopParent[id] ?? '');
  return own === undefined ? [] : [own];
}

export function stationPlace(id: string, stopParent: Record<string, string>) {
  const found = resolve(id, stopParent)[0];
  return found === undefined ? null : place(found);
}

function point(value: string): Place | null {
  const m = /^ll:([+-]?\d+(?:\.\d+)?),\s*([+-]?\d+(?:\.\d+)?)(?:\|(.+))?$/.exec(value);
  if (!m) return null;
  const lat = Number(m[1]), lon = Number(m[2]);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
  return { id: `ll:${lat},${lon}`, name: m[3]?.trim() || 'Your location', lat, lon };
}

function distanceM(a: Place, b: Place) {
  const y = (a.lat - b.lat) * 111_320;
  const x = (a.lon - b.lon) * 111_320 * Math.cos((a.lat + b.lat) * Math.PI / 360);
  return Math.hypot(x, y);
}

function candidates(p: Place) {
  const near = load().stations.map((_s, i) => place(i)).map(s => ({ s, d: distanceM(p, s) })).filter(x => x.d <= 1600).sort((a, b) => a.d - b.d);
  const close = near.filter(x => x.d <= 800);
  return (close.length ? close.slice(0, 12) : near.slice(0, 3))   // nothing close (Castle Island): the nearest few, with the longer walk shown
    .map(x => ({ ...x, walk: Math.ceil(x.d * 1.25 / 1.3) }));
}

function addPointWalk(it: Itinerary, start: Place, end: Place, fromWalk: number, toWalk: number) {
  const first = it.legs[0], last = it.legs[it.legs.length - 1];
  if (fromWalk) it.legs.unshift({ kind: 'walk', from: start, to: first.from, dep: it.dep - fromWalk, arr: it.dep, seconds: fromWalk });
  if (toWalk) it.legs.push({ kind: 'walk', from: last.to, to: end, dep: it.arr, arr: it.arr + toWalk, seconds: toWalk });
  it.dep -= fromWalk; it.arr += toWalk; it.leaveAt = bufferedLeaveAt(it.legs, it.dep); it.duration = it.arr - it.dep; it.walkS += fromWalk + toWalk;
  return it;
}

export type PlanRequest = { from: string; to: string; at: number; mode?: 'depart' | 'arrive'; arriveAt?: number; count?: number; stopParent: Record<string, string>; live?: Overlay };

/** For "arrive by": leaving later is better, unless it costs one more change for less than ten minutes. */
const ease = (it: Itinerary) => it.dep - it.transfers * CHANGE_WORTH - it.walkS;
/** Drops a trip when another leaves no earlier, arrives no later and has no more changes. */
export function withoutWorse<T extends { dep: number; arr: number; transfers: number }>(all: T[]): T[] {
  return all.filter((a, i) => !all.some((b, j) => j !== i && b.dep >= a.dep && b.arr <= a.arr && b.transfers <= a.transfers
    && (j < i || b.dep > a.dep || b.arr < a.arr || b.transfers < a.transfers)));
}

export function planRequest(req: PlanRequest) {
  const fromPoint = point(req.from), toPoint = point(req.to);
  if (!fromPoint && req.from.startsWith('ll:') || !toPoint && req.to.startsWith('ll:')) return { error: 'invalid_coordinate' as const };
  const origins = fromPoint ? candidates(fromPoint) : [{ s: stationPlace(req.from, req.stopParent), d: 0, walk: 0 }].filter(x => x.s) as {s: Place; d: number; walk: number}[];
  const targets = toPoint ? candidates(toPoint) : [{ s: stationPlace(req.to, req.stopParent), d: 0, walk: 0 }].filter(x => x.s) as {s: Place; d: number; walk: number}[];
  if (!origins.length || !targets.length) return { error: 'unknown_place' as const };
  const out: Itinerary[] = [];
  const wanted = Math.max(1, Math.min(5, req.count ?? 3));
  for (const o of origins) for (const t of targets) {
    let itineraries: Itinerary[] = [];
    if (req.mode === 'arrive' && req.arriveAt) {
      // Find the latest feasible departure without turning the timetable into a second index.
      const deadline = req.arriveAt - (toPoint ? t.walk : 0);
      let low = Math.max(deadline - MAX_HOURS * 3600, req.live?.live ? req.live.asOf ?? 0 : 0), high = deadline, best: Itinerary | null = null;
      for (let n = 0; n < 10 && low <= high; n++) {
        const mid = Math.floor((low + high) / 2);
        const candidate = plan(o.s.id, t.s.id, mid + Math.ceil(o.walk * 1.2) + 120, req.stopParent, 1, req.live);
        if ('error' in candidate || !candidate.itineraries.length || candidate.itineraries[0].arr > deadline) high = mid - 60;
        else { best = candidate.itineraries[0]; low = candidate.itineraries[0].dep + 60; }
      }
      // The latest departure can be a dash with a change too many. Offer the calmer trips just before it as well.
      const before = best && plan(o.s.id, t.s.id, best.dep - 45 * 60, req.stopParent, wanted + 3, req.live);
      itineraries = best ? withoutWorse([best, ...(before && !('error' in before) ? before.itineraries.filter(x => x.arr <= deadline) : [])]) : [];
    } else {
      const base = plan(o.s.id, t.s.id, req.at + Math.ceil(o.walk * 1.2) + 120, req.stopParent, wanted + 1, req.live);
      if ('error' in base) continue;
      itineraries = base.itineraries;
    }
    for (const it of itineraries) {
      if (fromPoint || toPoint) addPointWalk(it, fromPoint ?? o.s, toPoint ?? t.s, fromPoint ? o.walk : 0, toPoint ? t.walk : 0);
      if (!out.some(x => x.dep === it.dep && x.arr === it.arr)) out.push(it);
    }
  }
  // Earliest arrival first; of two arriving together, the one that leaves later (less waiting).
  out.sort((a, b) => a.arr - b.arr || b.dep - a.dep);
  if (req.mode === 'arrive' && req.arriveAt) out.sort((a, b) => ease(b) - ease(a));
  return { from: fromPoint ?? stationPlace(req.from, req.stopParent), to: toPoint ?? stationPlace(req.to, req.stopParent), at: req.mode === 'arrive' ? req.arriveAt : req.at, mode: req.mode ?? 'depart', ...sourceOf(req.live), itineraries: out.slice(0, wanted) };
}

const sourceOf = (live?: Overlay) => (live?.live ? { source: 'live' as const, asOf: live.asOf } : { source: 'schedule' as const, asOf: null });

export function plan(fromId: string, toId: string, atEpochS: number, stopParent: Record<string, string>, count = 3, live?: Overlay) {
  const from = resolve(fromId, stopParent);
  const to = resolve(toId, stopParent);
  if (!from.length || !to.length) return { error: 'unknown_place' as const };
  if (from[0] === to[0]) return { error: 'same_place' as const };
  const out: Itinerary[] = [], seated: Itinerary[] = [];
  const targets = new Set(to);
  let start = atEpochS;
  for (let k = 0; k < count + 2 && out.length < count; k++) {
    // Service day of the departure; before 3 a.m. the previous day's late trips are included.
    const day = localDay(start);
    const c = withLive(connectionsFor(day), live, start);
    const found = scan(c, from, targets, start - day.midnight);
    if (!found) break;
    const it = found.it;
    // Arriving first can cost a change that saves a minute or two. Staying seated on the same vehicle is offered as well.
    if (count > 1 && it.transfers > 0 && found.first >= 0) {
      const by = it.arr - day.midnight + CHANGE_WORTH;
      const sit = scan(c, from, targets, start - day.midnight, { trips: vehicleOf(c, found.first), by })?.it;
      if (sit && sit.transfers < it.transfers && sit.arr - day.midnight <= by) seated.push(sit);
    }
    const firstRide = it.legs.find(l => l.kind === 'ride');
    if (!out.some(o => o.dep === it.dep && o.arr === it.arr)) out.push(it);
    start = (firstRide ? firstRide.dep : it.dep) + 60;
  }
  const all = [...out, ...seated.filter(a => !out.some(b => b.dep >= a.dep && b.arr <= a.arr && b.transfers <= a.transfers))].sort((a, b) => a.arr - b.arr || b.dep - a.dep);
  return { from: place(from[0]), to: place(to[0]), at: atEpochS, ...sourceOf(live), itineraries: all };
}

/** One line of a departures board. `time` is the best known one; `scheduled` the timetable's (null: an added trip). */
export type Departure = { route: string; to: string; time: number; scheduled: number | null; trip: string; vehicle: string | null; status: 'predicted' | 'scheduled' | 'unseen' | 'cancelled' };

/** What leaves a station in the next hour and a half: predicted times where there are any, the timetable for the rest. */
export function departuresAt(id: string, at: number, stopParent: Record<string, string>, live?: Overlay, limit = 40) {
  const si = resolve(id, stopParent)[0];
  if (si === undefined) return null;
  const r = load(), day = localDay(at), c = withLive(connectionsFor(day), live, at), from = at - day.midnight, out: Departure[] = [];
  let lo = 0, hi = c.n;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (c.dep[mid] < from) lo = mid + 1; else hi = mid; }
  for (let i = lo; i < c.n && c.dep[i] <= from + 5400 && out.length < limit; i++) {
    if (c.from[i] !== si) continue;
    const t = c.trip[i], run = c.live && t >= c.live.base ? c.live.runs[t - c.live.base] : null, k = run ? run.t : t;
    out.push({
      route: k >= 0 ? r.trips.route[k] : run!.live.route, to: k >= 0 ? r.headsigns[r.trips.headsign[k]] : run!.live.to, time: day.midnight + c.dep[i],
      scheduled: run ? run.calls[c.seq[i]].sched : day.midnight + c.dep[i], trip: k >= 0 ? r.trips.id[k] : run!.live.trip, vehicle: run?.live.vehicle ?? null,
      status: run ? 'predicted' : c.live?.unseen.has(t) ? 'unseen' : 'scheduled',
    });
  }
  const own = r.stations[si][0], have = new Set(out.map(x => x.trip));
  for (const x of live?.live ? live.trips : []) {
    const t = tripIndex.get(x.trip);
    if (x.cancelled && t !== undefined) {
      const k = stationsOf(t).indexOf(own), run = runsOn(day).find(d => d.services.has(r.trips.service[t]) && d.runs(r.trips.start[t]));
      if (k < 0 || !run || k === r.patterns[r.trips.pattern[t]].length - 1) continue;
      const time = timesOf(t, day.midnight + run.shift)[k];
      if (time >= at && time <= at + 5400) out.push({ route: x.route, to: r.headsigns[r.trips.headsign[t]], time, scheduled: time, trip: x.trip, vehicle: null, status: 'cancelled' });
    } else if (!x.cancelled && !have.has(x.trip) && t === undefined) {
      // an added trip of which we only know this one stop
      const call = x.calls.find(y => y.station === own && !y.skipped && (y.dep ?? 0) >= at);
      if (call && x.calls.length === 1) out.push({ route: x.route, to: x.to, time: call.dep!, scheduled: null, trip: x.trip, vehicle: x.vehicle, status: 'predicted' });
    }
  }
  out.sort((a, b) => a.time - b.time);
  return { station: own, ...sourceOf(live), departures: out.slice(0, limit) };
}

export function tripKnown(tripId: string) { load(); return tripIndex.has(tripId); }

// ---- One line's timetable for a service day (the page runs scheduled vehicles from it) -----------------------

export type LineDay = {
  route: string; date: string; midnight: number; feed: string;
  stations: string[]; patterns: number[][]; profiles: number[][];
  /** [trip id, pattern, profile, start (s after midnight; yesterday's late trips are negative), headsign] */
  trips: [string, number, number, number, string][];
};
const lineDays = new Map<string, LineDay>();
onFeedChange(() => lineDays.clear());

/** Every trip of a route on the service day of epochS, with times per stop as offsets from the trip start. */
export function lineDay(route: string, epochS: number, feedVersion = ''): LineDay | null {
  const r = load();
  if (!r.routes[route]) return null;
  const day = localDay(epochS);
  const key = `${route}|${day.date}`;
  const hit = lineDays.get(key);
  if (hit) return hit;
  const days = runsOn(day).slice(0, 2); // a line's day ends with its own last trip
  const stationMap = new Map<number, number>();
  const patternMap = new Map<number, number>();
  const profileMap = new Map<string, number>();
  const out: LineDay = { route, date: day.date, midnight: day.midnight, feed: feedVersion, stations: [], patterns: [], profiles: [], trips: [] };
  const T = r.trips;
  for (let t = 0; t < T.id.length; t++) {
    if (T.route[t] !== route) continue;
    const shifts: number[] = [];
    for (const d of days) if (d.services.has(T.service[t]) && d.runs(T.start[t])) shifts.push(d.shift);
    if (!shifts.length) continue;
    let pi = patternMap.get(T.pattern[t]);
    if (pi === undefined) {
      pi = out.patterns.length;
      patternMap.set(T.pattern[t], pi);
      out.patterns.push(r.patterns[T.pattern[t]].map(si => {
        let li = stationMap.get(si);
        if (li === undefined) { li = out.stations.length; stationMap.set(si, li); out.stations.push(r.stations[si][0]); }
        return li;
      }));
    }
    const n = r.patterns[T.pattern[t]].length;
    const offsets = [0];
    for (let k = 0; k + 1 < n; k++) offsets.push(offsets[k] + r.times[tripTimeStart[t] + k]);
    const pk = offsets.join(',');
    let prof = profileMap.get(pk);
    if (prof === undefined) { prof = out.profiles.length; profileMap.set(pk, prof); out.profiles.push(offsets); }
    for (const shift of shifts) {
      const start = T.start[t] + shift;
      if (start + offsets[offsets.length - 1] < 0) continue; // finished before today began
      out.trips.push([T.id[t], pi, prof, start, r.headsigns[T.headsign[t]] ?? '']);
    }
  }
  out.trips.sort((a, b) => a[3] - b[3]);
  if (lineDays.size > 96) lineDays.delete(lineDays.keys().next().value as string);
  lineDays.set(key, out);
  return out;
}

/** Whether the timetable knows this trip id (realtime trips it does not know were added by MBTA). */
export function knownTrip(id: string) {
  load();
  return tripIndex.has(id);
}

// ---- which line a rail-replacement shuttle stands in for -----------------------------------------------------

const RAPID_ROUTES = ['Red', 'Orange', 'Blue', 'Green-B', 'Green-C', 'Green-D', 'Green-E', 'Mattapan'];
let rapidAt: Map<number, Set<string>> | null = null;
onFeedChange(() => { rapidAt = null; });

/** The rapid transit line serving most of a shuttle pattern's stations ("Blue Line"), from the timetable itself. */
function replacedLine(stations: number[]): string | undefined {
  const r = load();
  if (!rapidAt) {
    rapidAt = new Map();
    const seen = new Set<number>();
    r.trips.route.forEach((route, t) => {
      if (!RAPID_ROUTES.includes(route) || seen.has(r.trips.pattern[t])) return;
      seen.add(r.trips.pattern[t]);
      for (const si of r.patterns[r.trips.pattern[t]]) (rapidAt!.get(si) ?? rapidAt!.set(si, new Set()).get(si)!).add(route.startsWith('Green') ? 'Green' : route);
    });
  }
  const count = new Map<string, number>();
  for (const si of stations) for (const route of rapidAt.get(si) ?? []) count.set(route, (count.get(route) ?? 0) + 1);
  const best = [...count.entries()].sort((a, b) => b[1] - a[1])[0];
  if (!best || best[1] < 2) return undefined;
  return best[0] === 'Green' ? 'Green Line' : best[0] === 'Mattapan' ? 'Mattapan Trolley' : r.routes[best[0]]?.[0] ?? best[0];
}
