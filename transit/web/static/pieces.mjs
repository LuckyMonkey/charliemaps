// The timetable in pieces. A phone takes `version.json` (about 1 KB), the `base` (stations, walks, calendar) and only the
// blocks of trips that run on the days it is asked about: 0.5 MB compressed instead of the whole season.
// A block holds the trips of the services that always run on the same days, so no trip is in two blocks.
// Names carry a hash of the contents: a piece never changes, and an old piece can be kept for ever.
import { createHash } from 'node:crypto';

const dateOf = t => new Date(t).toISOString().slice(0, 10).replaceAll('-', '');
/** Every date from start to end (YYYYMMDD), with its weekday (0 = Monday). */
export function dates(start, end) {
  const out = [];
  for (let t = Date.UTC(+start.slice(0, 4), +start.slice(4, 6) - 1, +start.slice(6), 12); dateOf(t) <= end; t += 86400000)
    out.push([dateOf(t), (new Date(t).getUTCDay() + 6) % 7]);
  return out;
}
/** The same rule as activeServices() in api/src/planner.ts. */
const runs = ([days, start, end, added, removed], date, weekday) =>
  added.includes(date) || (!removed.includes(date) && date >= start && date <= end && days[weekday] === '1');

/** @returns {{version: object, files: Map<string, string>}} */
export function timetablePieces(raw, starts, feed, builtAt) {
  const files = new Map();
  const put = (name, value) => {
    const text = JSON.stringify(value), file = `${name}.${createHash('sha256').update(text).digest('hex').slice(0, 10)}.json`;
    files.set(file, text);
    return file;
  };
  const all = dates(feed.start, feed.end);
  const block = new Map(), of = new Map(), on = [];
  for (const [id, s] of Object.entries(raw.services)) {
    const days = all.map(([d, w]) => (runs(s, d, w) ? '1' : '0')).join('');
    if (!days.includes('1')) continue;
    if (!block.has(days)) { block.set(days, on.length); on.push(days); }
    of.set(id, block.get(days));
  }
  const T = raw.trips;
  // `stay` (the trip a vehicle goes on as) is missing in a timetable built before it existed
  const parts = on.map(() => ({ trips: { id: [], route: [], service: [], pattern: [], headsign: [], start: [], ...(T.stay ? { stay: [] } : {}) }, times: [] }));
  for (let t = 0; t < T.id.length; t++) {
    const p = parts[of.get(T.service[t])];
    if (!p) continue; // never runs in this season
    for (const k of Object.keys(p.trips)) p.trips[k].push(T[k][t]);
    const n = raw.patterns[T.pattern[t]].length - 1;
    for (let k = 0; k < n; k++) p.times.push(raw.times[starts[t] + k]);
  }
  const { trips: _trips, times: _times, ...base } = raw;
  const version = {
    feed: { version: feed.version, start: feed.start, end: feed.end }, builtAt,
    base: put('base', base), blocks: parts.map((p, i) => put(`trips-${i}`, p)),
    // date -> the blocks that run on it
    days: Object.fromEntries(all.map(([d], i) => [d, on.flatMap((days, b) => (days[i] === '1' ? [b] : []))])),
  };
  return { version, files };
}
