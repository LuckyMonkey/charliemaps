// The T map: Charlie Maps' own schematic of rapid transit (Red with both branches and Mattapan, Orange, Blue,
// Green B/C/D/E, Silver Line SL1–SL3). Drawn here, not copied: a few hand-placed key points per line on a grid of
// 0/45/90° segments, laid out so a rider finds the familiar shape (Park Street at the centre, Red running
// north-west to Alewife and south to its two branches, Orange north–south, Blue out east under the harbour, the
// Green Line branches fanning west from Kenmore and Copley). The stations between key points come from the
// timetable's own stop order and are spaced evenly along the path, so a new station appears by itself.
import type { Network } from '../../data';

export type Pt = readonly [number, number];
/** A key point: a station id fixed at x,y, or null for a bend. */
type Key = readonly [string | null, number, number];
/** One drawn run: a route, a pattern that contains every key station, and its key points in stop order. */
type Run = { route: string; keys: Key[] };

const RUNS: Run[] = [
  { route: 'Red', keys: [['place-alfcl', -11, -5], ['place-knncl', -6, 0], ['place-chmnl', -3, 0], ['place-pktrm', 0, 0], ['place-dwnxg', 3, 0], ['place-sstat', 5, 2], ['place-jfk', 5, 6], [null, 6, 7], ['place-brntn', 6, 12]] },
  { route: 'Red', keys: [['place-jfk', 5, 6], [null, 4, 7], ['place-asmnl', 4, 11]] },
  { route: 'Mattapan', keys: [['place-asmnl', 4, 11], ['place-matt', 0, 15]] },
  { route: 'Orange', keys: [['place-ogmnl', 5, -14], ['place-sull', 5, -10], ['place-north', 3, -8], ['place-haecl', 3, -6], ['place-state', 3, -3], ['place-dwnxg', 3, 0], ['place-tumnl', 3, 2], [null, 3, 3], ['place-rcmnl', -2, 8], ['place-forhl', -2, 12]] },
  { route: 'Blue', keys: [['place-wondl', 16, -10], ['place-aport', 10, -4], ['place-mvbcl', 9, -3], ['place-aqucl', 6, -3], ['place-state', 3, -3], ['place-gover', 0, -3], ['place-bomnl', -3, -3]] },
  { route: 'Green-E', keys: [['place-mdftf', 1, -15], ['place-lech', 1, -10], ['place-north', 3, -8], ['place-haecl', 3, -6], ['place-gover', 0, -3], ['place-pktrm', 0, 0], ['place-boyls', 0, 2], ['place-coecl', -4, 2], [null, -9, 7], ['place-hsmnl', -9, 13]] },
  { route: 'Green-D', keys: [['place-unsqu', -1, -10], ['place-lech', 1, -10], ['place-north', 3, -8], ['place-haecl', 3, -6], ['place-gover', 0, -3], ['place-pktrm', 0, 0], ['place-boyls', 0, 2], ['place-coecl', -4, 2], ['place-kencl', -8, 2], [null, -12, 6], ['place-river', -26, 6]] },
  { route: 'Green-C', keys: [['place-gover', 0, -3], ['place-pktrm', 0, 0], ['place-boyls', 0, 2], ['place-coecl', -4, 2], ['place-kencl', -8, 2], ['place-clmnl', -24, 2]] },
  { route: 'Green-B', keys: [['place-gover', 0, -3], ['place-pktrm', 0, 0], ['place-boyls', 0, 2], ['place-coecl', -4, 2], ['place-kencl', -8, 2], [null, -10, 0], ['place-lake', -28, 0]] },
  { route: '741', keys: [['place-sstat', 5, 2], ['place-conrd', 10, 2], ['17091', 13, -1]] },
  { route: '742', keys: [['place-conrd', 10, 2], ['30250', 10, 5]] },
  { route: '743', keys: [['place-conrd', 10, 2], ['place-aport', 10, -4], ['place-chels', 10, -9]] },
];

export type Schematic = {
  /** station id -> grid position */
  pos: Map<string, Pt>;
  /** drawn segments: a to b (grid), the route and its colour, and the two station ids at its ends */
  segs: { a: Pt; b: Pt; route: string; color: string; from: string; to: string }[];
  stations: { id: string; name: string; at: Pt; routes: string[]; interchange: boolean; terminus: boolean }[];
  routes: Set<string>;
};

/** Ends of the lines: always labelled, drawn as bars. */
const TERMINI = new Set(['place-alfcl', 'place-brntn', 'place-asmnl', 'place-matt', 'place-ogmnl', 'place-forhl', 'place-wondl',
  'place-bomnl', 'place-mdftf', 'place-unsqu', 'place-hsmnl', 'place-river', 'place-clmnl', 'place-lake', '17091', '30250', 'place-chels']);

const len = (a: Pt, b: Pt) => Math.hypot(b[0] - a[0], b[1] - a[1]);

/** Points at equal arc length along a polyline (n intervals -> n + 1 points, both ends included). */
function along(poly: Pt[], n: number): Pt[] {
  const total = poly.slice(1).reduce((s, p, i) => s + len(poly[i], p), 0);
  const out: Pt[] = [];
  for (let k = 0; k <= n; k++) {
    let d = (total * k) / n;
    let i = 0;
    while (i < poly.length - 2 && d > len(poly[i], poly[i + 1])) { d -= len(poly[i], poly[i + 1]); i++; }
    const seg = len(poly[i], poly[i + 1]) || 1;
    const t = Math.min(1, d / seg);
    out.push([poly[i][0] + (poly[i + 1][0] - poly[i][0]) * t, poly[i][1] + (poly[i + 1][1] - poly[i][1]) * t]);
  }
  return out;
}

/** Build the T map from the network's own stop orders. Runs whose route or key stations are missing are skipped. */
export function buildSchematic(net: Network): Schematic {
  const pos = new Map<string, Pt>();
  const segs: Schematic['segs'] = [];
  const routesAt = new Map<string, Set<string>>();
  for (const run of RUNS) {
    const line = net.lineById.get(run.route);
    if (!line) continue;
    const keyIds = run.keys.filter(k => k[0]).map(k => k[0] as string);
    // The usual pattern that calls at every key station (the longest of those, so branches are complete).
    const pattern = line.patterns
      .filter(p => keyIds.every(id => p.stops.some(i => net.stations[i].id === id)))
      .sort((a, b) => Number(b.typical) - Number(a.typical) || b.stops.length - a.stops.length)
      .map(p => p.stops.map(i => net.stations[i].id))[0];
    if (!pattern) continue;
    const order = keyIds[0] && pattern.indexOf(keyIds[0]) > pattern.indexOf(keyIds[keyIds.length - 1]) ? [...pattern].reverse() : pattern;
    // Walk key station to key station; bends between them shape the path.
    let poly: Pt[] = [];
    let fromIdx = -1;
    for (const [id, x, y] of run.keys) {
      poly.push([x, y]);
      if (!id) continue;
      const idx = order.indexOf(id);
      if (fromIdx >= 0 && idx > fromIdx) {
        const stops = order.slice(fromIdx, idx + 1);
        const pts = along(poly, stops.length - 1);
        stops.forEach((s, k) => { if (!pos.has(s)) pos.set(s, pts[k]); });
        for (let k = 0; k + 1 < stops.length; k++) {
          segs.push({ a: pos.get(stops[k])!, b: pos.get(stops[k + 1])!, route: run.route, color: line.color, from: stops[k], to: stops[k + 1] });
        }
        // Bends between two stations: draw through them (replace the straight segment that spans the bend).
        const bends = poly.slice(1, -1);
        if (bends.length) fixBends(segs, run.route, stops, poly);
        for (const s of stops) (routesAt.get(s) ?? routesAt.set(s, new Set()).get(s)!).add(run.route);
      } else if (fromIdx < 0) {
        if (!pos.has(id)) pos.set(id, [x, y]);
        (routesAt.get(id) ?? routesAt.set(id, new Set()).get(id)!).add(run.route);
      }
      if (idx >= 0) fromIdx = idx;
      poly = [[x, y]];
    }
  }
  const stations = [...pos.entries()].map(([id, at]) => {
    const s = net.stationById.get(id);
    const routes = [...(routesAt.get(id) ?? [])];
    const colours = new Set(routes.map(r => net.lineById.get(r)?.color));
    return { id, name: s?.name ?? id, at, routes, interchange: colours.size > 1, terminus: TERMINI.has(id) };
  });
  return { pos, segs, stations, routes: new Set(RUNS.map(r => r.route)) };
}

/** A segment whose two stations sit on either side of a bend is split at the bend, so the line keeps to 0/45/90°. */
function fixBends(segs: Schematic['segs'], route: string, stops: string[], poly: Pt[]) {
  // cumulative distance of each polyline vertex and each station
  const cum: number[] = [0];
  for (let i = 1; i < poly.length; i++) cum.push(cum[i - 1] + len(poly[i - 1], poly[i]));
  const total = cum[cum.length - 1];
  const at = stops.map((_, k) => (total * k) / (stops.length - 1));
  for (let v = 1; v < poly.length - 1; v++) {
    const k = at.findIndex((d, i) => i + 1 < at.length && d < cum[v] && at[i + 1] > cum[v]);
    if (k < 0) continue;
    const i = segs.findIndex(s => s.route === route && s.from === stops[k] && s.to === stops[k + 1]);
    if (i < 0) continue;
    const s = segs[i];
    segs.splice(i, 1, { ...s, b: poly[v] }, { ...s, a: poly[v] });
  }
}
