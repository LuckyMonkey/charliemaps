// In-station routes (docs/STATIONS.md): the shortest walk through a station's graph (tools/build-stations.py, from
// the MBTA's levels and pathways), the steps to read beside it, and a presentation layout: the route laid out left to
// right, levels stacked by height. Pure functions; the walk card and the explorer (model.ts, explorer.tsx) draw from these.

export type Mode = 'walk' | 'street' | 'stairs' | 'moving' | 'escalator' | 'elevator' | 'faregate' | 'exitgate';
export type StationNode = [id: string, name: string, level: number, kind: 'platform' | 'entrance' | 'node' | 'area', line: string, toward: string, lat: number, lon: number, station: string];
export type StationEdge = [from: number, to: number, mode: Mode, metres: number, seconds: number, signs: string, special: number];
export type StationData = {
  id: string; stations: string[]; names: string[];
  levels: [id: string, index: number, name: string][];
  nodes: StationNode[]; edges: StationEdge[];
  specials: { label: string; style: string; min_metres?: number }[];
  /** Platforms snapped onto their line's track (tools/build-stations.py): node# -> [lat, lon, east, south, rail]. */
  tracks?: Record<string, [number, number, number, number, [number, number][]]>;
  /** Below, above or at the street (tools/build-stations.py, from the platforms' level index). */
  kind?: 'under' | 'elevated' | 'surface';
  /** OpenStreetMap around the station (tools/fetch-osm.py): track structure, platform outlines, station buildings, streets. */
  osm?: {
    tracks: [form: 'bridge' | 'embankment' | 'tunnel' | 'cutting' | 'ground', name: string, pts: [number, number][]][];
    platforms: [covered: number, bus: number, name: string, pts: [number, number][]][];
    buildings: [name: string, levels: number, pts: [number, number][]][];
    streets: [name: string, pts: [number, number][]][];
    credit: string;
  };
};

/** The platform word a ride leg uses: 'Orange' -> 'Orange Line', 'Green-B' -> 'Green Line', 'CR-Haverhill' -> 'Commuter Rail'. */
export function lineWord(route: string, mode = ''): string {
  if (/^CR-/.test(route) || mode === 'rail') return 'Commuter Rail';
  if (/^Green/.test(route)) return 'Green Line';
  if (route === 'Mattapan') return 'Mattapan Trolley';
  if (['Red', 'Orange', 'Blue'].includes(route)) return `${route} Line`;
  return 'Bus';
}

const words = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(' ').filter(w => w.length > 2);

/** The platform in this station for a line toward a terminus (a ride leg's headsign); best word match wins. */
export function findPlatform(data: StationData, station: string, line: string, toward: string): number {
  let best = -1, bestScore = -1;
  const want = words(toward);
  data.nodes.forEach((n, i) => {
    if (n[3] !== 'platform' || n[8] !== station) return;
    const sameLine = n[4] === line || (line === 'Bus' && n[4] === '');
    if (!sameLine) return;
    const have = words(`${n[5]} ${n[1]}`);
    const score = 1 + want.filter(w => have.includes(w)).length;
    if (score > bestScore) { best = i; bestScore = score; }
  });
  return best;
}

/** The entrance of a station nearest a point (where the walk comes from or goes to). */
export function nearestEntrance(data: StationData, station: string, lat: number, lon: number): number {
  let best = -1, bestD = Infinity;
  data.nodes.forEach((n, i) => {
    if (n[3] !== 'entrance' || n[8] !== station) return;
    const d = (n[6] - lat) ** 2 + ((n[7] - lon) * Math.cos(lat * Math.PI / 180)) ** 2;
    if (d < bestD) { best = i; bestD = d; }
  });
  return best;
}

/** Shortest walk by time (Dijkstra; graphs are a few hundred edges). Returns edge indexes in order, or null. */
export function shortestWalk(data: StationData, from: number, to: number, stepFree = false): number[] | null {
  if (from < 0 || to < 0) return null;
  if (from === to) return [];
  const out: number[][] = data.nodes.map(() => []);
  data.edges.forEach((e, i) => { if (!(stepFree && (e[2] === 'stairs' || e[2] === 'escalator'))) out[e[0]].push(i); });
  const best = new Float64Array(data.nodes.length).fill(Infinity), via = new Int32Array(data.nodes.length).fill(-1), done = new Uint8Array(data.nodes.length);
  best[from] = 0;
  for (;;) {
    let u = -1;
    for (let i = 0; i < best.length; i++) if (!done[i] && best[i] < Infinity && (u < 0 || best[i] < best[u])) u = i;
    if (u < 0) return null;
    if (u === to) break;
    done[u] = 1;
    for (const ei of out[u]) {
      const e = data.edges[ei], cost = best[u] + Math.max(1, e[4]);
      if (cost < best[e[1]]) { best[e[1]] = cost; via[e[1]] = ei; }
    }
  }
  const path: number[] = [];
  for (let n = to; n !== from; n = data.edges[via[n]][0]) path.unshift(via[n]);
  return path;
}

export type Step = { kind: 'start' | 'signs' | 'gate' | 'level' | 'special' | 'arrive'; text: string; at: number };

const levelOf = (data: StationData, node: number) => data.levels[data.nodes[node][2]];
export const towardOf = (n: StationNode) => n[5] && !n[5].toLowerCase().startsWith((n[4] || '~').toLowerCase()) ? n[5] : '';
const placeName = (n: StationNode) => n[3] === 'platform' ? `the ${n[4] || 'bus'} platform${towardOf(n) ? ` toward ${towardOf(n)}` : ''}` : n[1];
const MOVER: Partial<Record<Mode, string>> = { stairs: 'stairs', escalator: 'escalator', elevator: 'elevator', moving: 'moving walkway' };
// "the lobby", "the upper platforms", but "the Oak Grove platform": generic level words lose their capital, names keep it
const GENERIC = new Set(['lobby', 'upper', 'lower', 'street', 'mezzanine', 'landing', 'platform', 'platforms', 'concourse', 'ground', 'paid', 'unpaid', 'busway', 'bus', 'middle', 'main', 'track', 'tracks']);
export function levelPhrase(name: string): string {
  if (/^on street$/i.test(name) || /^street( level)?$/i.test(name) || /^ground( level)?$/i.test(name)) return 'the street';
  if (/^the /i.test(name)) return name.charAt(0).toLowerCase() + name.slice(1);
  const first = name.split(/\s+/)[0].toLowerCase();
  return `the ${GENERIC.has(first) ? name.charAt(0).toLowerCase() + name.slice(1) : name}`;
}

/** The steps to read beside the animation; `at` = where along the route (0..1, by presentation distance) each begins. */
const ABBR: Record<string, string> = { OL: 'Orange Line', BL: 'Blue Line', RL: 'Red Line', GL: 'Green Line', CR: 'Commuter Rail' };
/** A sign's text, short: the parts that name where you're going (the line you change to), else the first two. */
export function signText(signs: string, goingTo: string): string {
  const parts = signs.split(/\s*[|,;]\s*/).map(x => x.trim()).filter(Boolean);
  const line = goingTo.toLowerCase(), short = Object.entries(ABBR).find(([, v]) => v.toLowerCase() === line)?.[0];
  const mentions = parts.filter(x => x.toLowerCase().includes(line) || (short && new RegExp(`\\b${short}\\b`).test(x)) || (line === 'commuter rail' && /amtrak|commuter/i.test(x)));
  const keep = (mentions.length ? mentions : parts).slice(0, 2).map(x => x.replace(/\b(OL|BL|RL|GL|CR)\b/g, m => ABBR[m]));
  return keep.join(', ');
}
/** A walk names a special once per kind (Park Street and Downtown Crossing share one graph, so both concourse names
 *  are on it: only the first one met is the one you walk). */
export function specialsOnWalk(data: StationData, path: number[]): Map<number, number> {
  const firstOfStyle = new Map<string, number>(), out = new Map<number, number>();
  path.forEach((ei, k) => {
    const sp = data.edges[ei][6];
    if (sp < 0) return;
    const style = data.specials[sp].style;
    if (!firstOfStyle.has(style)) firstOfStyle.set(style, sp);
    if (firstOfStyle.get(style) === sp) out.set(k, sp);
  });
  return out;
}

export function walkSteps(data: StationData, from: number, path: number[], layoutAt: number[]): Step[] {
  const first = data.nodes[from];
  const steps: Step[] = [{ kind: 'start', text: `Walk from ${placeName(first)}${first[3] === 'platform' ? '' : ` (${levelOf(data, from)[2]})`}.`, at: 0 }];
  let gate = false, signed = '', special = -1;
  const lastNode = path.length ? data.edges[path[path.length - 1]][1] : from, goingTo = data.nodes[lastNode][4] || 'Bus';
  const named = specialsOnWalk(data, path), told = new Set<number>();
  path.forEach((ei, k) => {
    const e = data.edges[ei], at = layoutAt[k];
    const sp = named.get(k) ?? -1;
    if (sp >= 0 && sp !== special && !told.has(sp)) { special = sp; told.add(sp); steps.push({ kind: 'special', text: `${data.specials[sp].label}.`, at }); }
    if ((e[2] === 'faregate' || e[2] === 'exitgate') && !gate) { gate = true; steps.push({ kind: 'gate', text: e[2] === 'faregate' ? 'Go through the fare gates.' : 'Go out through the exit gates.', at }); }
    const a = levelOf(data, e[0]), b = levelOf(data, e[1]);
    // a walk between levels is a ramp (or a sloped passage): the MBTA marks it as walking
    const mover = MOVER[e[2]] ?? (e[2] === 'walk' && a[1] !== b[1] ? (/ramp/i.test(`${data.nodes[e[0]][1]} ${data.nodes[e[1]][1]}`) ? 'ramp' : 'slope') : undefined);
    if (mover && a[1] !== b[1]) {
      const prev = steps[steps.length - 1];
      const text = `${mover === 'slope' ? 'Walk' : `Take the ${mover}`} ${b[1] > a[1] ? 'up' : 'down'} to ${levelPhrase(b[2])}.`;
      if (prev.kind === 'level' && prev.text.startsWith(text.split(' ').slice(0, 3).join(' '))) prev.text = text; else steps.push({ kind: 'level', text, at });
    }
    if (e[5] && e[5] !== signed && e[2] === 'walk') { signed = e[5]; const t = signText(e[5], goingTo); if (t) steps.push({ kind: 'signs', text: `Follow signs for ${t}.`, at }); }
  });
  steps.push({ kind: 'arrive', text: `Walk to ${placeName(data.nodes[lastNode])}.`, at: 1 });
  // the sign sentences repeat the destination; keep at most two of them
  let signs = 0;
  const concise = steps.filter(s => s.kind !== 'signs' || ++signs <= 2);
  if (concise.length <= 5) return concise;
  return [concise[0], ...concise.slice(1, -1).filter(s => s.kind === 'level' || s.kind === 'special').slice(0, 3), concise[concise.length - 1]];
}

export type LayoutPoint = { x: number; y: number; level: number; node: number };
export type Layout = { points: LayoutPoint[]; at: number[]; levels: number[]; width: number };

/** The presentation: the route left to right (long walks shortened, short ones lengthened), each level at its height. */
export function layoutWalk(data: StationData, from: number, path: number[], levelHeight = 3): Layout {
  const points: LayoutPoint[] = [{ x: 0, y: data.levels[data.nodes[from][2]][1] * levelHeight, level: data.nodes[from][2], node: from }];
  let x = 0;
  for (const ei of path) {
    const e = data.edges[ei];
    const a = data.levels[data.nodes[e[0]][2]], b = data.levels[data.nodes[e[1]][2]];
    const climbs = a[1] !== b[1];
    const run = e[2] === 'elevator' ? 0.25 : climbs ? 1.6 : Math.min(6, 0.6 + Math.sqrt(Math.max(0, e[3])) * 0.35);
    x += run;
    points.push({ x, y: b[1] * levelHeight, level: data.nodes[e[1]][2], node: e[1] });
  }
  const width = x || 1;
  const at = points.slice(0, -1).map(p => p.x / width);
  const levels = [...new Set(points.map(p => p.level))];
  return { points, at, levels, width };
}
