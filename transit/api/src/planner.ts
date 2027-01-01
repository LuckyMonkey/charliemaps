import { bufferedLeaveAt } from './walk-buffer.js';
// Journey planner: earliest arrival over the published timetable (Connection Scan Algorithm),
// at station level, with transfer slack and footpaths. Schedule only: realtime deltas are a
// separate, later call (/api/plan/live), so a plan never silently mixes predictions into the
// timetable (docs/ARCHITECTURE.md rule 3 and 8). Data: schedule.json (tools/build-schedule.py),
// an in-memory derived index; GTFS remains the source.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { feedDir, onFeedChange } from './feed.js';
import { stopOffsets } from './stop-times.js';

type Raw = {
  stations: [string, string, number, number, number, number][];
  routes: Record<string, [string, string, string, string, string, string]>;
  services: Record<string, [string, string, string, string[], string[]]>;
  patterns: number[][];
  headsigns: string[];
  trips: { id: string[]; route: string[]; service: string[]; pattern: number[]; headsign: number[]; start: number[] };
  times: number[];
  walks: [number, number, number][];
};

const TZ = 'America/New_York';
const CHANGE_SLACK = 90;          // seconds to change vehicles inside a station
const MAX_HOURS = 6;              // search horizon

let raw: Raw | null = null;
let stationIndex = new Map<string, number>();
let tripTimeStart: Int32Array = new Int32Array(0); // offset into raw.times per trip
let walksFrom: [number, number][][] = [];
let tripIndex = new Map<string, number>();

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
  if (raw) return raw;
  const file = path.join(feedDir(), 'schedule.json');
  raw = JSON.parse(readFileSync(file, 'utf8')) as Raw;
  stationIndex = new Map(raw.stations.map((s, i) => [s[0], i]));
  tripTimeStart = new Int32Array(raw.trips.id.length + 1);
  let o = 0;
  raw.trips.pattern.forEach((p, i) => { tripTimeStart[i] = o; o += raw!.patterns[p].length - 1; });
  tripTimeStart[raw.trips.id.length] = o;
  walksFrom = raw.stations.map(() => []);
  for (const [a, b, t] of raw.walks) walksFrom[a].push([b, t]);
  tripIndex = new Map(raw.trips.id.map((id, i) => [id, i]));
  return raw;
}

// A new feed: drop the timetable and the day's connections, then load the new one in the background.
onFeedChange(() => { raw = null; fares = undefined; cached = null; setTimeout(() => { try { load(); } catch (e) { console.error('planner reload', e); } }, 0); });

export function plannerReady() {
  try { load(); return true; } catch { return false; }
}

// ---- service days -------------------------------------------------------------------------------
type Day = { date: string; midnight: number; weekday: number };

/** The local date, its midnight (epoch s; GTFS "noon minus 12h") and weekday 0=Mon, for an instant. */
function localDay(epochS: number, shiftDays = 0): Day {
  const d = new Date((epochS + shiftDays * 86400) * 1000);
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(d).map(p => [p.type, p.value]));
  const date = `${parts.year}${parts.month}${parts.day}`;
  const secOfDay = Number(parts.hour) * 3600 + Number(parts.minute) * 60 + Number(parts.second);
  // noon minus 12 h, so DST days still line up with GTFS times
  const noon = epochS + shiftDays * 86400 - secOfDay + 12 * 3600;
  const weekday = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(parts.weekday);
  return { date, midnight: noon - 12 * 3600, weekday };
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
type Conns = { day: Day; dep: Int32Array; arr: Int32Array; from: Int32Array; to: Int32Array; trip: Int32Array; seq: Int16Array; n: number };
let cached: Conns | null = null;

function connectionsFor(day: Day): Conns {
  if (cached && cached.day.date === day.date) return cached;
  const r = load();
  const today = activeServices(day);
  const yesterday = activeServices(localDay(day.midnight + 12 * 3600, -1));
  const list: number[] = []; // flat: dep, arr, from, to, trip, seq
  const T = r.trips;
  for (let t = 0; t < T.id.length; t++) {
    const onToday = today.has(T.service[t]);
    const onYesterday = yesterday.has(T.service[t]) && T.start[t] >= 20 * 3600;
    if (!onToday && !onYesterday) continue;
    const stops = r.patterns[T.pattern[t]];
    for (const shift of [onToday ? 0 : null, onYesterday ? -86400 : null]) {
      if (shift === null) continue;
      let time = T.start[t] + shift;
      for (let k = 0; k + 1 < stops.length; k++) {
        const next = time + r.times[tripTimeStart[t] + k];
        if (next >= 0 || shift === 0) list.push(time, next, stops[k], stops[k + 1], t, k);
        time = next;
      }
    }
  }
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
  cached = c;
  return c;
}

// ---- the scan -------------------------------------------------------------------------------------
export type Leg =
  | { kind: 'ride'; route: string; routeName: string; short: string; mode: string; color: string; text: string; trip: string; headsign: string;
      shuttle?: boolean; replaces?: string;
      from: Place; to: Place; dep: number; arr: number; stops: Place[]; stopTimes: number[] }
  | { kind: 'walk'; from: Place; to: Place; dep: number; arr: number; seconds: number };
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
  const rides = it.legs.map((l, i) => ({ l, i })).filter((x): x is { l: Extract<Leg, { kind: 'ride' }>; i: number } => x.l.kind === 'ride');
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

function scan(c: Conns, origins: number[], targets: Set<number>, startS: number) {
  const r = load();
  const N = r.stations.length;
  const arrive = new Int32Array(N).fill(2 ** 30);   // earliest arrival
  const ready = new Int32Array(N).fill(2 ** 30);    // earliest time a NEW vehicle can be boarded
  const how = new Int32Array(N).fill(-1);           // connection index that got us here, or -2 walk, -3 origin
  const walkFrom = new Int32Array(N).fill(-1);
  const walkSecs = new Int32Array(N).fill(0);
  const boarded = new Int32Array(r.trips.id.length).fill(-1); // connection where the trip was boarded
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
    if (dep > best || dep > horizon) break;
    const t = c.trip[i];
    if (boarded[t] < 0) {
      if (ready[c.from[i]] > dep) continue;
      boarded[t] = i;
    }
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
  while (how[s] !== -3 && guard++ < 64) {
    if (how[s] === -2) {
      const from = walkFrom[s];
      legs.push({ kind: 'walk', from: place(from), to: place(s), dep: arrive[s] - walkSecs[s], arr: arrive[s], seconds: walkSecs[s] });
      s = from;
      continue;
    }
    const exit = how[s];
    const trip = c.trip[exit];
    const enter = boarded[trip];
    const stops: Place[] = [];
    // the stations ridden through, in order
    const pat = r.patterns[r.trips.pattern[trip]];
    for (let k = c.seq[enter]; k <= c.seq[exit] + 1; k++) stops.push(place(pat[k]));
    const route = r.trips.route[trip];
    const ri = r.routes[route] ?? [route, '', 'other', '#7C878E', '#FFFFFF', ''];
    const shuttle = ri[2] === 'shuttle' || /shuttle/i.test(`${route} ${ri[0]} ${ri[1]}`);
    // the shuttle names the line it stands in for ("Blue Line Shuttle"); otherwise the line serving most of its stations
    const named = /\b(Red|Orange|Blue|Green|Silver)\s+Line\b|\bMattapan\b/i.exec(`${ri[1]} ${ri[0]}`);
    const replaces = shuttle ? (named ? (named[1] ? `${named[1][0].toUpperCase()}${named[1].slice(1).toLowerCase()} Line` : 'Mattapan Trolley') : replacedLine(pat)) : undefined;
    const stopTimes = stopOffsets(r.times, tripTimeStart[trip], c.seq[enter], c.seq[exit]);
    legs.push({
      kind: 'ride', route, routeName: ri[0], short: ri[1], mode: ri[2], color: ri[3], text: ri[4], trip: r.trips.id[trip],
      stopTimes,
      headsign: r.headsigns[r.trips.headsign[trip]], from: place(c.from[enter]), to: place(s), dep: c.dep[enter], arr: c.arr[exit], stops,
      ...(shuttle ? { shuttle: true, replaces } : {}),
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
    dep: first.dep, arr: last.arr, leaveAt: bufferedLeaveAt(legs, first.dep), duration: last.arr - first.dep, transfers: Math.max(0, rides.length - 1), walkS,
    notes: rides.filter(l => l.kind === 'ride' && l.shuttle).map(l => `Shuttle bus${l.replaces ? ` (replaces ${l.replaces})` : ''}`), legs,
  } as Itinerary;
  itinerary.fare = calculateFare(itinerary);
  return itinerary;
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

export type PlanRequest = { from: string; to: string; at: number; mode?: 'depart' | 'arrive'; arriveAt?: number; count?: number; stopParent: Record<string, string> };

/** For "arrive by": leaving later is better, unless it costs one more change for less than ten minutes. */
const ease = (it: Itinerary) => it.dep - it.transfers * 600 - it.walkS;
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
      let low = deadline - MAX_HOURS * 3600, high = deadline, best: Itinerary | null = null;
      for (let n = 0; n < 10 && low <= high; n++) {
        const mid = Math.floor((low + high) / 2);
        const candidate = plan(o.s.id, t.s.id, mid + Math.ceil(o.walk * 1.2) + 120, req.stopParent, 1);
        if ('error' in candidate || !candidate.itineraries.length || candidate.itineraries[0].arr > deadline) high = mid - 60;
        else { best = candidate.itineraries[0]; low = candidate.itineraries[0].dep + 60; }
      }
      // The latest departure can be a dash with a change too many. Offer the calmer trips just before it as well.
      const before = best && plan(o.s.id, t.s.id, best.dep - 45 * 60, req.stopParent, wanted + 3);
      itineraries = best ? withoutWorse([best, ...(before && !('error' in before) ? before.itineraries.filter(x => x.arr <= deadline) : [])]) : [];
    } else {
      const base = plan(o.s.id, t.s.id, req.at + Math.ceil(o.walk * 1.2) + 120, req.stopParent, wanted + 1);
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
  return { from: fromPoint ?? stationPlace(req.from, req.stopParent), to: toPoint ?? stationPlace(req.to, req.stopParent), at: req.mode === 'arrive' ? req.arriveAt : req.at, mode: req.mode ?? 'depart', source: 'schedule' as const, itineraries: out.slice(0, wanted) };
}

export function plan(fromId: string, toId: string, atEpochS: number, stopParent: Record<string, string>, count = 3) {
  const from = resolve(fromId, stopParent);
  const to = resolve(toId, stopParent);
  if (!from.length || !to.length) return { error: 'unknown_place' as const };
  if (from[0] === to[0]) return { error: 'same_place' as const };
  const out: Itinerary[] = [];
  const targets = new Set(to);
  let start = atEpochS;
  for (let k = 0; k < count + 2 && out.length < count; k++) {
    // Service day of the departure; before 3 a.m. the previous day's late trips are included.
    const day = localDay(start);
    const c = connectionsFor(day);
    const it = scan(c, from, targets, start - day.midnight);
    if (!it) break;
    const firstRide = it.legs.find(l => l.kind === 'ride');
    if (!out.some(o => o.dep === it.dep && o.arr === it.arr)) out.push(it);
    start = (firstRide ? firstRide.dep : it.dep) + 60;
  }
  return { from: place(from[0]), to: place(to[0]), at: atEpochS, source: 'schedule' as const, itineraries: out };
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
  const today = activeServices(day);
  const yesterday = activeServices(localDay(day.midnight + 12 * 3600, -1));
  const stationMap = new Map<number, number>();
  const patternMap = new Map<number, number>();
  const profileMap = new Map<string, number>();
  const out: LineDay = { route, date: day.date, midnight: day.midnight, feed: feedVersion, stations: [], patterns: [], profiles: [], trips: [] };
  const T = r.trips;
  for (let t = 0; t < T.id.length; t++) {
    if (T.route[t] !== route) continue;
    const shifts: number[] = [];
    if (today.has(T.service[t])) shifts.push(0);
    if (yesterday.has(T.service[t]) && T.start[t] >= 24 * 3600 - 4 * 3600) shifts.push(-86400);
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
