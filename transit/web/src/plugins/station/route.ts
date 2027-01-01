// In-station routes (docs/STATIONS.md): the shortest walk through a station's graph (tools/build-stations.py, from
// the MBTA's levels and pathways), the steps to read beside it, and a presentation layout: the route laid out left to
// right, levels stacked by height. Pure functions; the walk card and the explorer (model.ts, explorer.tsx) draw from these.

export type Mode = 'walk' | 'stairs' | 'moving' | 'escalator' | 'elevator' | 'faregate' | 'exitgate';
export type StationNode = [id: string, name: string, level: number, kind: 'platform' | 'entrance' | 'node' | 'area', line: string, toward: string, lat: number, lon: number, station: string];
export type StationEdge = [from: number, to: number, mode: Mode, metres: number, seconds: number, signs: string, special: number,
  /** Stairs: how many steps (up +, down -). Elevator or escalator: the MBTA's number for it, as in the outage alerts. */
  extra?: number | string];
export type StationData = {
  id: string; stations: string[]; names: string[];
  levels: [id: string, index: number, name: string][];
  nodes: StationNode[]; edges: StationEdge[];
  specials: { label: string; style: string }[];
  /** Platforms snapped onto their line's track (tools/build-stations.py): node# -> [lat, lon, east, south, rail]. */
  tracks?: Record<string, [number, number, number, number, [number, number][]]>;
  /** Below, above or at the street (tools/build-stations.py, from the platforms' level index). */
  kind?: 'under' | 'elevated' | 'surface';
};

/** The platform word a ride leg uses: 'Orange' -> 'Orange Line', 'Green-B' -> 'Green Line', 'CR-Haverhill' -> 'Commuter Rail'. */
export function lineWord(route: string, mode = ''): string {
  if (/^CR-/.test(route) || mode === 'rail') return 'Commuter Rail';
  if (/^Green/.test(route)) return 'Green Line';
  if (route === 'Mattapan') return 'Mattapan Line';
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

/** Seconds a walk may be longer to save going through one more fare gate: never in and out again for a short cut. */
const GATE_COST = 300;

/** Shortest walk by time (Dijkstra; graphs are a few hundred edges). Returns edge indexes in order, or null.
 *  `shut`: numbers of the elevators and escalators that are out of service, not used. */
export function shortestWalk(data: StationData, from: number, to: number, stepFree = false, shut?: ReadonlySet<string>): number[] | null {
  if (from < 0 || to < 0) return null;
  if (from === to) return [];
  const out: number[][] = data.nodes.map(() => []);
  data.edges.forEach((e, i) => { if (!(stepFree && (e[2] === 'stairs' || e[2] === 'escalator')) && !shut?.has(String(e[7]))) out[e[0]].push(i); });
  const best = new Float64Array(data.nodes.length).fill(Infinity), via = new Int32Array(data.nodes.length).fill(-1), done = new Uint8Array(data.nodes.length);
  best[from] = 0;
  for (;;) {
    let u = -1;
    for (let i = 0; i < best.length; i++) if (!done[i] && best[i] < Infinity && (u < 0 || best[i] < best[u])) u = i;
    if (u < 0) return null;
    if (u === to) break;
    done[u] = 1;
    for (const ei of out[u]) {
      const e = data.edges[ei], cost = best[u] + Math.max(1, e[4]) + (e[2] === 'faregate' ? GATE_COST : 0);
      if (cost < best[e[1]]) { best[e[1]] = cost; via[e[1]] = ei; }
    }
  }
  const path: number[] = [];
  for (let n = to; n !== from; n = data.edges[via[n]][0]) path.unshift(via[n]);
  return path;
}

export type Step = { kind: 'start' | 'signs' | 'gate' | 'level' | 'walk' | 'special' | 'arrive'; text: string; at: number;
  /** The elevator or escalator this step rides (its MBTA number), to mark it when it is out of service. */
  lift?: string };

const levelOf = (data: StationData, node: number) => data.levels[data.nodes[node][2]];

// ---- names, as the signs say them ---------------------------------------------------------------------------
/** What a platform's name says after its line: 'Forest Hills', 'Track 2 (Boston)'. */
const tail = (n: StationNode) => (n[5].toLowerCase().startsWith((n[4] || '~').toLowerCase()) ? n[5].slice(n[4].length).replace(/^[\s-]+/, '') : n[5]).replace(/ ?\(All Trains\)$/i, '');
const isPlace = (t: string) => /^Track \w+|Platform$/i.test(t);          // the tail is where the platform is, not where its trains go
/** 'Track 5' when the platform is named by its track, else ''. */
export const trackOf = (n: StationNode) => /^Track \w+/.exec(tail(n))?.[0] ?? '';
/** Where a platform's trains go: 'Forest Hills'; '' when its name does not say. */
export const towardOf = (n: StationNode) => { const t = tail(n); return isPlace(t) ? /\(([^)]+)\)/.exec(t)?.[1] ?? '' : t; };
export const isBus = (n: StationNode) => n[3] === 'platform' && (!n[4] || n[4] === 'Bus' || /shuttle/i.test(n[4]));
/** 'Upper Busway Berth A1', 'Causeway St opp Beverly St', or just 'Buses'. */
const busName = (n: StationNode) => [n[5], / - (.+)$/.exec(n[1])?.[1]].filter(Boolean).join(', ') || 'Buses';
const berthOf = (n: StationNode) => (isBus(n) ? /\bBerth [\w-]+/.exec(n[5])?.[0] ?? '' : '');
/** Platform label words: 'Orange Line → Forest Hills', 'Commuter Rail Track 5', 'Upper Busway Berth A1'. */
export function platformLabel(n: StationNode): string {
  const t = tail(n);
  return isBus(n) ? busName(n) : isPlace(t) ? `${n[4]} ${t}` : `${n[4]}${t ? ` → ${t}` : ''}`;
}
/** Trains only let people off here: never somewhere to go to board. */
export const dropOffOnly = (n: StationNode) => n[3] === 'platform' && /drop-?off only|exit only|arrival/i.test(n[5]);

export type ExitName = { no: string; text: string; lift: boolean };
/** '7 | Franklin St (Elevator)' -> exit 7, 'Franklin St', by elevator. The number is the one on the MBTA's signs. */
export function exitName(n: StationNode): ExitName {
  const m = /^\s*(\d+\w?)\s*\|\s*(.*)$/.exec(n[1]), text = (m ? m[2] : n[1]).trim();
  return { no: m ? m[1] : '', text: (text.replace(/\s*\(Elevator\)/i, '') || text).replace(/\s+-\s+/g, ' '), lift: /\(Elevator\)|^Elevator$/i.test(text) };
}
export const exitText = (n: StationNode) => { const e = exitName(n); return `${e.no ? `Exit ${e.no}, ` : ''}${e.text}${e.lift && !/elevator/i.test(e.text) ? ' (elevator)' : ''}`; };
const placeName = (n: StationNode) => n[3] !== 'platform' ? exitText(n) : isBus(n) ? (n[5] ? busName(n) : 'the buses')
  : isPlace(tail(n)) ? `${n[4]} ${tail(n)}` : `the ${n[4]} platform${tail(n) ? ` toward ${tail(n)}` : ''}`;
const MOVER: Partial<Record<Mode, string>> = { stairs: 'stairs', escalator: 'escalator', elevator: 'elevator', moving: 'moving walkway' };
// "the lobby", "the upper platforms", but "the Oak Grove platform": generic level words lose their capital, names keep it
const GENERIC = new Set(['lobby', 'upper', 'lower', 'street', 'mezzanine', 'landing', 'platform', 'platforms', 'concourse', 'ground', 'paid', 'unpaid', 'busway', 'bus', 'middle', 'main', 'track', 'tracks', 'passageway', 'bridge', 'plaza', 'building']);
export function levelPhrase(name: string): string {
  if (/^on street$/i.test(name) || /^street( level)?$/i.test(name) || /^ground( level)?$/i.test(name)) return 'the street';
  if (/^the /i.test(name)) return name.charAt(0).toLowerCase() + name.slice(1);
  if (/^garage /i.test(name) || /(street|avenue|road|broadway)$/i.test(name)) return name.replace(/^Garage (?=\d)/, 'garage level ');
  const first = name.split(/\s+/)[0].toLowerCase();
  return `the ${GENERIC.has(first) ? name.charAt(0).toLowerCase() + name.slice(1) : name}`;
}

// ---- signs ---------------------------------------------------------------------------------------------------
const ABBR: Record<string, string> = { OL: 'Orange Line', BL: 'Blue Line', RL: 'Red Line', GL: 'Green Line', CR: 'Commuter Rail' };
const LINE = /\b(Red|Orange|Blue|Green|Silver|Mattapan) (?:Line|Trolley)\b|\bCommuter Rail\b/i;
// Green Line trains to these all go by Copley, so "Copley & West" is their sign
const WEST = /Boston College|Cleveland Circle|Riverside|Heath Street/i;
const wordsIn = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length > 2 && !['and', 'the', 'street', 'station', 'line', 'ave', 'avenue', 'square'].includes(w));

/** The parts of a sign that lead to `end`, best first, at most two; '' when the sign only names other places. The feed
 *  gives one sign text to a hallway many walks share, so a part is used only when it names the line (and not another
 *  direction of it), the direction, the track, the exit or its street. `last`: the sign stands at the platform itself. */
export function signText(signs: string, end: StationNode, stationName = '', last = false): string {
  const parts = signs.split(/\s*[|,;]\s*/).map(x => x.trim().replace(/\b(OL|BL|RL|GL|CR)\b/g, m => ABBR[m]).replace(/\bGov Ctr\b/g, 'Government Center')).filter(Boolean);
  const door = end[3] !== 'platform', exit = door ? exitName(end) : null, bus = isBus(end);
  const goal = new Set(wordsIn(door ? exit!.text : `${towardOf(end)} ${WEST.test(end[5]) ? 'Copley' : ''}`)), track = trackOf(end);
  const score = (part: string): number => {
    const no = /^exits? (\d+\w?)$/i.exec(part)?.[1], line = LINE.exec(part)?.[0].toLowerCase(), tracks = /\bTracks? ([\d, &-]+)/i.exec(part)?.[1];
    if (/do not enter|no exit/i.test(part) || (/elevator/i.test(part) && !exit?.lift) || /^(elevators?|stairs?|escalators?|ramp|l|lobby)$/i.test(part)) return 0;
    if (door) return no ? (no === exit!.no ? 4 : 0) : line ? 0 : wordsIn(part).some(w => goal.has(w)) ? 3 : /^(exits?|street|exits? to street|ways? out)$/i.test(part) ? 1 : 0;
    if (no || /^exit/i.test(part)) return 0;
    if (bus) return /\b(bus(es|way)?|berth)\b/i.test(part) && (!/berth/i.test(part) || (!!berthOf(end) && part.toLowerCase().includes(berthOf(end).toLowerCase()))) ? 2 : 0;
    if (tracks) return track && new RegExp(`\\b${track.slice(6)}\\b`).test(tracks) ? 4 : last && !track ? 2 : 0;
    const rest = wordsIn(part.replace(LINE, '').replace(/all trains|to trains|terminus|platforms?|concourse|transfer|inbound|outbound/gi, ''));
    if (line) return line !== end[4].toLowerCase() ? 0 : !rest.length ? 2 : rest.some(w => goal.has(w)) ? 4 : 0;
    if (rest.some(w => goal.has(w))) return 3;
    if (stationName && part.toLowerCase() === stationName.toLowerCase()) return 2;
    return /^(all|to)? ?trains$/i.test(part) ? 1 : last && /^(inbound|outbound)/i.test(part) ? 1 : 0;
  };
  const ranked = parts.map((p, i) => [p, score(p), i] as const).filter(x => x[1] > 0).sort((a, b) => b[1] - a[1] || a[2] - b[2]);
  return ranked.filter(x => x[1] >= Math.min(3, ranked[0][1])).slice(0, 2).map(x => x[0].replace(/\s+-\s+/g, ' ').replace(/\.$/, '')).join(', ');
}

/** A walk names a special once per kind. */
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

const about = (metres: number) => metres < 95 ? Math.max(10, Math.round(metres / 10) * 10) : Math.round(metres / 50) * 50;

/** The steps to read beside the map; `at` = where along the route (0..1, by presentation distance) each begins. */
export function walkSteps(data: StationData, from: number, path: number[], layoutAt: number[]): Step[] {
  const first = data.nodes[from], lastNode = path.length ? data.edges[path[path.length - 1]][1] : from, end = data.nodes[lastNode];
  const stationName = end[8] !== first[8] ? data.names[data.stations.indexOf(end[8])] ?? '' : '';
  const steps: Step[] = [{ kind: 'start', text: first[3] === 'platform' ? `Start at ${placeName(first)}.` : `Go in at ${placeName(first)}.`, at: 0 }];
  const named = specialsOnWalk(data, path), told = new Set<string>();
  const tokens = (t: string) => t.toLowerCase().replace(/\bst\b/g, 'street').split(/[^a-z0-9]+/).filter(w => w && !['all', 'trains', 'line'].includes(w));
  const sign = (k: number) => {
    const e = data.edges[path[k]];
    const fresh = (e[5] && signText(e[5], end, stationName, k === path.length - 1) || '').split(', ').filter(t => t && (tokens(t).length ? tokens(t).some(w => !told.has(w)) : !told.size));
    for (const t of fresh) for (const w of [t.toLowerCase(), ...tokens(t)]) told.add(w);
    return fresh.join(', ');
  };
  // a station with two floors called Street (Ruggles): say which
  const streets = data.levels.filter(l => levelPhrase(l[2]) === 'the street').map(l => l[1]), top = Math.max(...streets), low = Math.min(...streets);
  const floor = (l: StationData['levels'][number]) => top !== low && levelPhrase(l[2]) === 'the street' ? l[1] === top ? 'the upper street level' : l[1] === low ? 'the lower street level' : 'the street' : levelPhrase(l[2]);
  let metres = 0;                                     // walked since the last step
  // the last ride or flight, so the next one of the same kind and way joins it instead of repeating it
  let ride: { mover: string; up: boolean; step: Step; lift?: string } | null = null;
  path.forEach((ei, k) => {
    const e = data.edges[ei], at = layoutAt[k], a = levelOf(data, e[0]), b = levelOf(data, e[1]);
    // out on the street and in by another door
    if (k && data.nodes[e[0]][3] === 'entrance') { steps.push({ kind: 'walk', text: `Go by ${exitText(data.nodes[e[0]])}.`, at }); ride = null; metres = 0; }
    const sp = named.get(k) ?? -1;
    if (sp >= 0) { steps.push({ kind: 'special', text: `${data.specials[sp].label}.`, at }); ride = null; metres = 0; sign(k); return; }
    if (e[2] === 'faregate' || e[2] === 'exitgate') { steps.push({ kind: 'gate', text: e[2] === 'faregate' ? 'Go through the fare gates.' : 'Go out through the exit gates.', at }); ride = null; metres = 0; return; }
    const flight = e[2] === 'stairs' && typeof e[7] === 'number' ? e[7] : 0;
    // a walk between levels is a ramp (or a sloped passage): the MBTA marks it as walking
    const mover = MOVER[e[2]] ?? (e[2] === 'walk' && a[1] !== b[1] ? (/ramp/i.test(`${data.nodes[e[0]][1]} ${data.nodes[e[1]][1]}`) ? 'ramp' : 'slope') : undefined);
    if (mover && mover !== 'moving walkway' && (a[1] !== b[1] || flight)) {
      const up = a[1] !== b[1] ? b[1] > a[1] : flight > 0, lift = typeof e[7] === 'string' ? e[7] : undefined;
      const say = (to: string) => a[1] === b[1] ? `Go ${up ? 'up' : 'down'} ${Math.abs(flight)} steps`
        : `${mover === 'slope' ? 'Walk' : mover === 'elevator' && lift ? `Take elevator ${lift}` : `Take the ${mover}`} ${up ? 'up' : 'down'} to ${to}`;
      const text = say(floor(b));
      if (ride && ride.mover === mover && ride.up === up && ride.lift === lift && metres < 15 && a[1] !== b[1]) ride.step.text = `${text}.`;
      else {
        const t = mover === 'elevator' ? '' : sign(k);
        ride = { mover, up, lift, step: { kind: 'level', text: `${text}${t ? `, signs for ${t}` : ''}.`, at, ...(lift ? { lift } : {}) } };
        steps.push(ride.step);
      }
      metres = 0;
      return;
    }
    metres += e[3];
    const t = sign(k);
    if (t) { steps.push({ kind: 'signs', text: `Follow signs for ${t}.`, at }); ride = null; }
  });
  // the same words twice are the next stairs or the next gates
  steps.forEach((s, k) => { if (steps.findIndex(x => x.text === s.text) < k) s.text = s.text.replace(/\bthe (stairs|escalator|ramp|fare gates|exit gates)/, 'the next $1'); });
  const whole = path.reduce((m, ei) => m + data.edges[ei][3], 0);
  if (steps.length === 1 && whole > 30) steps.push({ kind: 'walk', text: `Walk about ${about(whole)} m on the level.`, at: 0 });
  steps.push({ kind: 'arrive', text: end[3] === 'platform' ? `Arrive at ${placeName(end)}.` : `Come out at ${placeName(end)}.`, at: 1 });
  return steps;
}

// ---- answers at a glance --------------------------------------------------------------------------------------
/** Minutes by the MBTA's own lengths and ride times, whether it has stairs or escalators, and the elevators it rides. */
export function walkFacts(data: StationData, path: number[]): { minutes: number; stepFree: boolean; elevators: string[] } {
  const es = path.map(i => data.edges[i]);
  return { minutes: Math.max(1, Math.round(es.reduce((s, e) => s + e[4], 0) / 60)), stepFree: !es.some(e => e[2] === 'stairs' || e[2] === 'escalator'),
    elevators: [...new Set(es.filter(e => e[2] === 'elevator').map(e => String(e[7] ?? '')))] };
}

/** Every place that can be walked to from here (`back`: that can walk here) inside the station. */
export function reach(data: StationData, from: number, back = false, stepFree = false, shut?: ReadonlySet<string>): Set<number> {
  const next: number[][] = data.nodes.map(() => []), seen = new Set([from]), todo = [from];
  for (const e of data.edges) if (!(stepFree && (e[2] === 'stairs' || e[2] === 'escalator')) && !shut?.has(String(e[7]))) next[e[back ? 1 : 0]].push(e[back ? 0 : 1]);
  while (todo.length) for (const v of next[todo.pop()!]) if (!seen.has(v)) { seen.add(v); todo.push(v); }
  return seen;
}

const trains = (data: StationData) => data.nodes.flatMap((n, i) => n[3] === 'platform' && !isBus(n) && !dropOffOnly(n) ? [i] : []);
/** What to know about a door: an exit only, or one that leads to some of the trains only. '' when it is an ordinary one. */
export function exitNote(data: StationData, door: number): string {
  const all = trains(data), inn = reach(data, door), some = all.filter(i => inn.has(i));
  if (!all.length || some.length === all.length) return '';
  if (!some.length) { const out = reach(data, door, true); return all.some(i => out.has(i)) ? 'Exit only' : ''; }
  const to = [...new Set(some.map(i => towardOf(data.nodes[i]) || trackOf(data.nodes[i]) || data.nodes[i][4]))];
  return to.length <= 2 ? `Only to trains for ${to.join(' and ')}` : '';
}
/** Why there is no walk, in the words a rider needs. */
export function noWalk(data: StationData, from: number, to: number, stepFree: boolean): string {
  if (stepFree && shortestWalk(data, from, to)) return 'There is no step free way between these on the MBTA\'s map.';
  const a = data.nodes[from], b = data.nodes[to];
  if (a[3] === 'entrance' && exitNote(data, from) === 'Exit only') return `${exitText(a)} is an exit only. Go in by another entrance.`;
  return a[3] === 'platform' && b[3] === 'platform' ? 'These platforms are not joined inside the station. Go out to the street and in again at the entrance for the other one.'
    : `${exitText(a[3] === 'entrance' ? a : b)} does not join this platform inside the station. Use another ${a[3] === 'entrance' ? 'entrance' : 'exit'}.`;
}
/** The places a rider can pick: every platform but the drop-off ones, and every door. */
export const choosable = (data: StationData): number[] => data.nodes.flatMap((n, i) => (n[3] === 'platform' && !dropOffOnly(n)) || n[3] === 'entrance' ? [i] : []);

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
