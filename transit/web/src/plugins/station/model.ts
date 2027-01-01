// The in-station explorer's model (docs/STATIONS.md, "Explorer"): a station's graph turned into a small dollhouse of
// flat shapes in metres, and the isometric projection that draws it. Pure functions, no DOM: explorer.tsx only paints
// what these return, as SVG, and only when the view moves.
//
// Where things are: entrances and platforms carry the MBTA's own coordinates; the hallways, stairs and landings between
// them do not, so they are laid out between their neighbours (each one at the average of the places it connects,
// repeated until it settles). Levels stack by the MBTA's level index, spread apart so each floor can be read.
import { dropOffOnly, exitName, isBus, platformLabel, trackOf, type StationData, type StationNode } from './route.ts';
export { platformLabel };

/** x east, y up, z south; metres from the station's middle. */
export type V3 = [number, number, number];
/** A flat polygon. `n` (outward normal) lets the painter skip faces turned away; `wall` marks a dollhouse wall, drawn
 *  only when it is on the far side of its floor. */
export type Face = { pts: V3[]; fill: string; kind: string; opacity?: number; dash?: boolean; n?: V3; wall?: [number, number] };
export type Seg = { a: V3; b: V3; stroke: string; width: number; kind: string; dash?: boolean };
/** How sure a position is (owner 24 Dec: never pass an estimate off as fact). Official = the MBTA's coordinates;
 *  derived = worked out from official data (a platform snapped onto its line's track); estimated = laid out between
 *  neighbours because the feed gives no position. */
export type Provenance = 'official' | 'derived' | 'estimated';
export type Mark = { at: V3; glyph: Glyph; label: string; kind: 'platform' | 'entrance' | 'elevator' | 'gate'; color: string; node: number;
  /** Marks with one key that are not on the walk share one pin: the tracks of a terminal, the berths of a busway. */
  group?: string; groupLabel?: string;
  /** Shorter words for a crowded spot; an exit's number, drawn in its pin; the MBTA's number for an elevator. */
  short?: string; no?: string; lift?: string;
  /** Pinned only as an end of the walk: a line's whole platform, when the track is not known yet. */
  quiet?: boolean };
export type Glyph = 'elevator' | 'escalator' | 'stairs' | 'faregate' | 'entrance' | 'train' | 'exit';
export type LevelInfo = { value: number; y: number; name: string; street: boolean; anchor: V3 };
export type Model = { pos: V3[]; prov: Provenance[]; faces: Face[]; segs: Seg[]; marks: Mark[]; levels: LevelInfo[]; center: V3; radius: number; spacing: number };
/** Line word ('Orange Line') -> the way its track runs here, a unit vector [east, south] (from the map's stop order). */
export type TrackHints = Record<string, [number, number]>;

export const LINE_COLOR: Record<string, string> = {
  'Red Line': '#da291c', 'Orange Line': '#ed8b00', 'Blue Line': '#003da5', 'Green Line': '#00843d',
  'Mattapan Line': '#da291c', 'Silver Line': '#7c878e', 'Commuter Rail': '#80276c', Bus: '#ffc72c',
};
const PLATFORM_LENGTH: Record<string, number> = { 'Commuter Rail': 200, 'Green Line': 70, 'Mattapan Line': 30, Bus: 24 };

// colours: docs/RUNBOOK-STATION-UI.md section 3 (change the runbook first)
const FLOOR = '#ecebe7', FLOOR_LOW = '#e2e0da', WALL = '#d5d2ca', PLATFORM = '#f7f6f2', PLATFORM_SIDE = '#c9c6bd';
const RAINBOW = ['#e4312b', '#f39a1f', '#f6d32d', '#2fa84f', '#3b6fd8'];
const BED = '#55524d', RAIL = '#2b2a28', STAIR = '#d6d3cb', ESCALATOR = '#c3c8d0', SHAFT = '#cfe0ee', HOUSE = '#e6e3dc';
const EDGE = '#ffc72c', CONCRETE = '#bfc3c7', CANOPY = '#3d4246', ASPHALT = '#c9cccf';

const levelValue = (data: StationData, i: number) => data.levels[data.nodes[i][2]]?.[1] ?? 0;
/** Height of a level: below the street spread by the station's width (to read the floors), above it ~14 m a level
 *  (an elevated deck stays a deck, not a tower). */
export const levelY = (value: number, spacing: number) => value < 0 ? value * spacing : value * Math.min(spacing, 14);
const hasCoords = (n: StationNode) => !!(n[6] && n[7]);
const key = (a: number, b: number) => a < b ? `${a}-${b}` : `${b}-${a}`;

export type Geo = { lat0: number; lon0: number; kx: number; kz: number };
export const toMetres = (g: Geo, lat: number, lon: number): [number, number] => [(lon - g.lon0) * g.kx, (g.lat0 - lat) * g.kz];

/** Lay every node out in metres (x east, z south), y from its level. Platforms snapped onto their track use that spot. */
export function placeNodes(data: StationData, spacing: number): { pos: V3[]; anchored: boolean[]; prov: Provenance[]; geo: Geo } {
  const latlon = data.nodes.map((n, i): [number, number] | null => { const t = data.tracks?.[i]; return t ? [t[0], t[1]] : hasCoords(n) ? [n[6], n[7]] : null; });
  const anchors = latlon.map(Boolean);
  const prov: Provenance[] = data.nodes.map((_, i) => data.tracks?.[i] ? 'derived' : anchors[i] ? 'official' : 'estimated');
  const fixed = latlon.filter((p): p is [number, number] => !!p);
  const lat0 = fixed.length ? fixed.reduce((s, p) => s + p[0], 0) / fixed.length : 0;
  const lon0 = fixed.length ? fixed.reduce((s, p) => s + p[1], 0) / fixed.length : 0;
  const geo: Geo = { lat0, lon0, kx: 111320 * Math.cos(lat0 * Math.PI / 180), kz: 110540 };
  const xz: [number, number][] = latlon.map((p, i) => p ? toMetres(geo, p[0], p[1])
    : [Math.cos(i * 2.4) * 3, Math.sin(i * 2.4) * 3]);   // a small spiral, so unconnected nodes don't all coincide
  const near: number[][] = data.nodes.map(() => []);
  for (const e of data.edges) { near[e[0]].push(e[1]); near[e[1]].push(e[0]); }
  // each free node moves to the average of its neighbours; anchors stay put (converges: a harmonic layout)
  for (let round = 0; round < 160; round++) {
    for (let i = 0; i < xz.length; i++) {
      if (anchors[i] || !near[i].length) continue;
      let x = 0, z = 0;
      for (const j of near[i]) { x += xz[j][0]; z += xz[j][1]; }
      xz[i] = [x / near[i].length, z / near[i].length];
    }
  }
  return { pos: data.nodes.map((_, i) => [xz[i][0], levelY(levelValue(data, i), spacing), xz[i][1]] as V3), anchored: anchors, prov, geo };
}

/** Convex hull (monotone chain) of points in the xz plane. */
export function hull(points: [number, number][]): [number, number][] {
  const p = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const cross = (o: [number, number], a: [number, number], b: [number, number]) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: [number, number][] = [], upper: [number, number][] = [];
  for (const q of p) { while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop(); lower.push(q); }
  for (const q of p.reverse()) { while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop(); upper.push(q); }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}

const pad = (x: number, z: number, r: number): [number, number][] => [[x - r, z - r], [x + r, z - r], [x + r, z + r], [x - r, z + r]];

/** A box as faces with outward normals (the painter skips the ones turned away). */
function box(c: V3, along: [number, number], len: number, wid: number, y0: number, y1: number, top: string, side: string, kind: string): Face[] {
  const [dx, dz] = along, px = -dz, pz = dx;
  const corner = (s: number, t: number, y: number): V3 => [c[0] + dx * len / 2 * s + px * wid / 2 * t, y, c[2] + dz * len / 2 * s + pz * wid / 2 * t];
  const ring0 = [corner(-1, -1, y0), corner(1, -1, y0), corner(1, 1, y0), corner(-1, 1, y0)];
  const ring1 = [corner(-1, -1, y1), corner(1, -1, y1), corner(1, 1, y1), corner(-1, 1, y1)];
  const faces: Face[] = [{ pts: ring1, fill: top, kind, n: [0, 1, 0] }];
  const normals: V3[] = [[-px, 0, -pz], [dx, 0, dz], [px, 0, pz], [-dx, 0, -dz]];
  for (let k = 0; k < 4; k++) faces.push({ pts: [ring0[k], ring0[(k + 1) % 4], ring1[(k + 1) % 4], ring1[k]], fill: side, kind, n: normals[k] });
  return faces;
}

/** One way round for a direction (east-ish first), so a line's two platforms on one spot lay out symmetrically. */
const canonical = (d: [number, number]): [number, number] => d[0] < -1e-6 || (Math.abs(d[0]) <= 1e-6 && d[1] < 0) ? [-d[0], -d[1]] : d;

/** The way a platform's track runs: the snapped track, else the map's stop order, else across to its partner. */
function trackDirection(data: StationData, pos: V3[], i: number, hints: TrackHints): [number, number] {
  return canonical(rawDirection(data, pos, i, hints));
}
function rawDirection(data: StationData, pos: V3[], i: number, hints: TrackHints): [number, number] {
  const n = data.nodes[i], hint = hints[n[4]];
  const t = data.tracks?.[i];
  if (t && (t[2] || t[3])) { const l = Math.hypot(t[2], t[3]); return [t[2] / l, t[3] / l]; }
  if (hint && (hint[0] || hint[1])) { const l = Math.hypot(hint[0], hint[1]); return [hint[0] / l, hint[1] / l]; }
  for (let j = 0; j < data.nodes.length; j++) {
    const m = data.nodes[j];
    if (j === i || m[3] !== 'platform' || m[4] !== n[4] || m[2] !== n[2]) continue;
    const gx = pos[j][0] - pos[i][0], gz = pos[j][2] - pos[i][2], d = Math.hypot(gx, gz);
    if (d > 2) return [-gz / d, gx / d];              // side platforms face each other across the tracks
  }
  // no clue: lines cross at right angles (the usual change: Orange under Washington St, Blue under State St)
  const lines = [...new Set(data.nodes.filter(m => m[3] === 'platform').map(m => m[4]))];
  const k = Math.max(0, lines.indexOf(n[4]));
  return k % 4 === 0 ? [1, 0] : k % 4 === 1 ? [0, 1] : k % 4 === 2 ? [Math.SQRT1_2, Math.SQRT1_2] : [Math.SQRT1_2, -Math.SQRT1_2];
}

/** Which side of a platform its track is on: toward its partner, or alternate for platforms that share a spot. */
function trackSide(data: StationData, pos: V3[], i: number, perp: [number, number]): number {
  const n = data.nodes[i];
  let shared = 0;
  for (let j = 0; j < data.nodes.length; j++) {
    const m = data.nodes[j];
    if (j === i || m[3] !== 'platform' || m[4] !== n[4] || m[2] !== n[2]) continue;
    const gx = pos[j][0] - pos[i][0], gz = pos[j][2] - pos[i][2];
    if (Math.hypot(gx, gz) > 2) return Math.sign(gx * perp[0] + gz * perp[1]) || 1;
    if (j < i) shared++;
  }
  return shared % 2 ? -1 : 1;
}

/** Build the dollhouse. `spread` stretches the gaps between floors (1 = default). */
export function buildModel(data: StationData, hints: TrackHints = {}, spread = 1): Model {
  const kind = data.kind ?? (data.nodes.some((n, i) => n[3] === 'platform' && levelValue(data, i) < 0) ? 'under'
    : data.nodes.some((n, i) => n[3] === 'platform' && levelValue(data, i) > 0) ? 'elevated' : 'surface');
  // floors far enough apart that one doesn't cover the next at a 35-degree look-down: a share of the station's width
  const first = placeNodes(data, 1);
  const flat = first.pos.map(p => Math.hypot(p[0], p[2]));
  const span = Math.max(30, ...flat);
  const spacing = Math.min(140, Math.max(12, span * 0.45)) * spread;
  const { pos, prov, geo } = placeNodes(data, spacing);
  const faces: Face[] = [], segs: Seg[] = [], marks: Mark[] = [];

  // platforms: a raised box, the track bed beside it, two rails, the line's colour along the edge
  const footprint: Map<number, [number, number][]> = new Map();
  const addFoot = (value: number, pts: [number, number][]) => { const list = footprint.get(value) ?? []; list.push(...pts); footprint.set(value, list); };
  // a line's whole platform ('Commuter Rail') is not one more track beside its own: it is a place to pick, not to draw
  const drawn = (n: StationNode, i: number) => n[3] === 'platform' && (isBus(n) || !!n[5] || !data.nodes.some((m, j) => j !== i && m[3] === 'platform' && m[4] === n[4] && m[8] === n[8] && m[5]));
  data.nodes.forEach((n, i) => {
    if (!drawn(n, i)) {
      if (n[3] === 'platform' && !dropOffOnly(n)) marks.push({ at: [pos[i][0], levelY(levelValue(data, i), spacing) + 1.5, pos[i][2]], glyph: 'train', label: platformLabel(n), kind: 'platform', color: LINE_COLOR[n[4]] ?? '#1d1d1b', node: i, quiet: true });
      return;
    }
    const value = levelValue(data, i), y = levelY(value, spacing);
    if (isBus(n)) {
      // a bus berth: a kerb pad and its pin, no track, no canopy (clean lines)
      faces.push(...box(pos[i], [1, 0], 12, 3, y, y + 0.2, PLATFORM, PLATFORM_SIDE, 'berth'));
      addFoot(value, pad(pos[i][0], pos[i][2], 7));
      marks.push({ at: [pos[i][0], y + 1, pos[i][2]], glyph: 'train', label: platformLabel(n), kind: 'platform', color: LINE_COLOR.Bus, node: i, group: `bus ${n[8]} ${value}`, groupLabel: 'Buses' });
      return;
    }
    const dir = trackDirection(data, pos, i, hints), perp: [number, number] = [-dir[1], dir[0]];
    const side = trackSide(data, pos, i, perp);
    const len = PLATFORM_LENGTH[n[4]] ?? 110, wid = 4, color = LINE_COLOR[n[4]] ?? '#555';
    const c = pos[i], h = kind === 'surface' ? 0.3 : 1.1;        // street-level platforms are low
    faces.push(...box(c, dir, len, wid, y - h, y, PLATFORM, PLATFORM_SIDE, 'platform'));
    const off = side * (wid / 2 + 1.7);
    const bed: V3 = [c[0] + perp[0] * off, y - h, c[2] + perp[1] * off];
    const at = (base: V3, s: number, t: number, yy: number): V3 => [base[0] + dir[0] * len / 2 * s + perp[0] * t, yy, base[2] + dir[1] * len / 2 * s + perp[1] * t];
    faces.push({ pts: [at(bed, -1, -1.6, y - h), at(bed, 1, -1.6, y - h), at(bed, 1, 1.6, y - h), at(bed, -1, 1.6, y - h)], fill: BED, kind: 'track', n: [0, 1, 0] });
    const rail = data.tracks?.[i]?.[4];
    if (rail && rail.length > 1) {
      // the real track (derived from the MBTA's track line), shifted to this platform's side, a little beyond the platform
      // keep the rail to the platform and a little beyond (the builder keeps more)
      const keep = len / 2 + 25;
      const m = rail.map(([la, lo]) => toMetres(geo, la, lo)).filter(([x, z]) => Math.hypot(x - c[0], z - c[2]) <= keep);
      for (let k = 0; k + 1 < m.length; k++) {
        const [x0, z0] = m[k], [x1, z1] = m[k + 1], l = Math.hypot(x1 - x0, z1 - z0) || 1;
        const qx = -(z1 - z0) / l, qz = (x1 - x0) / l, sgn = qx * perp[0] + qz * perp[1] >= 0 ? 1 : -1;
        for (const t of [off - 0.72, off + 0.72]) segs.push({ a: [x0 + qx * t * sgn, y - 1.0, z0 + qz * t * sgn], b: [x1 + qx * t * sgn, y - 1.0, z1 + qz * t * sgn], stroke: RAIL, width: 1, kind: 'rail' });
      }
    } else for (const t of [-0.72, 0.72]) segs.push({ a: at(bed, -1, t, y - 1.0), b: at(bed, 1, t, y - 1.0), stroke: RAIL, width: 1, kind: 'rail' });
    const edge = side * wid / 2;
    // the yellow tactile strip on the track side; the line's colour along the back
    segs.push({ a: at(c, -1, edge * 0.92, y + 0.02), b: at(c, 1, edge * 0.92, y + 0.02), stroke: EDGE, width: 2.5, kind: 'edge' });
    segs.push({ a: at(c, -1, -edge * 0.96, y + 0.02), b: at(c, 1, -edge * 0.96, y + 0.02), stroke: color, width: 2, kind: 'band' });
    const mid: V3 = [(c[0] + bed[0]) / 2, 0, (c[2] + bed[2]) / 2], deckW = wid + 4.4;
    if (kind === 'elevated' && y > 0) {
      // the viaduct: a deck under platform and track, piers every ~25 m down to the street
      faces.push(...box(mid, dir, len + 16, deckW, y - h - 1.3, y - h, CONCRETE, CONCRETE, 'deck'));
      const piers = Math.max(2, Math.round((len + 16) / 25));
      for (let k = 0; k <= piers; k++) {
        const t = -1 + 2 * k / piers, px = mid[0] + dir[0] * (len + 12) / 2 * t, pz = mid[2] + dir[1] * (len + 12) / 2 * t;
        faces.push(...box([px, 0, pz], dir, 1.3, 1.3, 0, y - h - 1.3, CONCRETE, CONCRETE, 'pier'));
      }
    }
    if (kind === 'elevated' || kind === 'surface') {
      // a dark canopy over the platform on thin posts (a short shelter at street level)
      const cl = kind === 'surface' ? Math.min(10, len * 0.4) : len * 0.7, top = y + 3.2;
      faces.push(...box(c, dir, cl, wid + 0.8, top, top + 0.3, CANOPY, CANOPY, 'canopy'));
      for (const s0 of [-1, 1]) for (const t of [-wid / 2 + 0.4, wid / 2 - 0.4]) {
        const q = at(c, s0 * cl / len * 0.9, t, y);
        segs.push({ a: q, b: [q[0], top, q[2]], stroke: CANOPY, width: 1.5, kind: 'post' });
      }
    }
    if (kind === 'surface') {
      // the street either side: asphalt with a dashed white lane line
      for (const sgn of [-1, 1]) {
        const o = sgn * (deckW / 2 + 4) + off / 2;
        const road = (s0: number, t: number): V3 => [c[0] + dir[0] * (len + 30) / 2 * s0 + perp[0] * t, y - h - 0.02, c[2] + dir[1] * (len + 30) / 2 * s0 + perp[1] * t];
        faces.push({ pts: [road(-1, o - 3.5), road(1, o - 3.5), road(1, o + 3.5), road(-1, o + 3.5)], fill: ASPHALT, kind: 'road', n: [0, 1, 0] });
        for (let k = 0; k < 6; k++) { const t0 = -1 + k / 3; segs.push({ a: road(t0, o), b: road(t0 + 0.16, o), stroke: '#ffffff', width: 1.5, kind: 'lane' }); }
      }
    }
    for (const s of [-1, 1]) for (const t of [-wid / 2 - 0.5, wid / 2 + 0.5]) { const q = at(c, s, t, y); addFoot(value, [[q[0], q[2]]]); }
    for (const s of [-1, 1]) for (const t of [-1.6, 1.6]) { const q = at(bed, s, t, y); addFoot(value, [[q[0], q[2]]]); }
    if (!dropOffOnly(n)) marks.push({ at: [c[0], y + 1.5, c[2]], glyph: 'train', label: platformLabel(n), kind: 'platform', color, node: i,
      ...(n[4] === 'Commuter Rail' && trackOf(n) ? { group: `rail ${n[8]}`, groupLabel: 'Commuter Rail' } : {}) });
  });

  // every node marks out its floor
  data.nodes.forEach((n, i) => addFoot(levelValue(data, i), pad(pos[i][0], pos[i][2], n[3] === 'entrance' ? 2 : 3)));
  const values = [...footprint.keys()].sort((a, b) => b - a);
  const nameOf = (value: number) => {
    const names = data.levels.filter(l => l[1] === value).map(l => l[2]);
    const inside = names.find(x => !/^(on )?street$/i.test(x));
    return inside ? names.some(x => /^(on )?street$/i.test(x)) ? `${inside} and street` : inside : names[0] ?? '';
  };
  const levels: LevelInfo[] = [];
  const all = [...footprint.values()].flat();
  for (const value of values) {
    const y = levelY(value, spacing), h = hull(footprint.get(value)!), street = value === 0;
    if (h.length < 3) continue;
    const cx = h.reduce((s, p) => s + p[0], 0) / h.length, cz = h.reduce((s, p) => s + p[1], 0) / h.length;
    const west = h.reduce((a, b) => (b[0] < a[0] ? b : a));
    levels.push({ value, y, name: street ? 'Street' : nameOf(value), street, anchor: [west[0], y, west[1]] });
    if (street) continue;                                // the street is drawn as an outline, below
    // an elevated platform level is the viaduct deck (drawn with the platform), not a floor
    if (value > 0 && kind === 'elevated' && data.nodes.every((n, i) => levelValue(data, i) !== value || n[3] === 'platform' || n[3] === 'node')) continue;
    const base = data.nodes.some((n, i) => n[3] === 'platform' && levelValue(data, i) === value) ? y - 1.1 : y;
    faces.push({ pts: h.map(([x, z]) => [x, base, z] as V3), fill: value < 0 ? FLOOR : FLOOR_LOW, kind: 'floor', opacity: 0.6, n: [0, 1, 0] });
    // dollhouse walls on every edge; the painter shows only the ones on the far side
    const wallTop = base + Math.min(14, spacing * 0.3);
    for (let k = 0; k < h.length; k++) {
      const a = h[k], b = h[(k + 1) % h.length];
      let nx = b[1] - a[1], nz = -(b[0] - a[0]);
      const l = Math.hypot(nx, nz) || 1; nx /= l; nz /= l;
      // point the normal outward, away from the floor's middle
      if (nx * ((a[0] + b[0]) / 2 - cx) + nz * ((a[1] + b[1]) / 2 - cz) < 0) { nx = -nx; nz = -nz; }
      faces.push({ pts: [[a[0], base, a[1]], [b[0], base, b[1]], [b[0], wallTop, b[1]], [a[0], wallTop, a[1]]], fill: WALL, kind: 'wall', opacity: 0.5, wall: [nx, nz] });
    }
  }
  // the street: the whole station's outline on the ground, dashed, and a little headhouse at each entrance
  const ground = hull(all);
  if (ground.length >= 3) faces.push({ pts: ground.map(([x, z]) => [x, 0, z] as V3), fill: '#e4ecdf', kind: 'ground', opacity: 0.35, dash: true, n: [0, 1, 0] });
  if (!levels.some(l => l.street) && ground.length) {
    const west = ground.reduce((a, b) => (b[0] < a[0] ? b : a));
    levels.unshift({ value: 0, y: 0, name: 'Street', street: true, anchor: [west[0], 0, west[1]] });
  }
  data.nodes.forEach((n, i) => {
    if (n[3] !== 'entrance') return;
    const y = levelY(levelValue(data, i), spacing);
    faces.push(...box(pos[i], [1, 0], 3, 3, y, y + 2.6, HOUSE, WALL, 'house'));
    marks.push({ at: [pos[i][0], y + 4, pos[i][2]], glyph: 'entrance', label: exitName(n).text, short: exitName(n).text.split(/, | \(/)[0], no: exitName(n).no, kind: 'entrance', color: '#1d1d1b', node: i });
  });

  // between floors: stairs and escalators as sloped ramps, elevators as glass shafts; on a floor, the hallways
  const seen = new Set<string>(), shafts: { x: number; z: number; y0: number; y1: number; node: number; lift: string }[] = [];
  const gates: V3[] = [];
  data.edges.forEach(e => {
    const k = key(e[0], e[1]);
    if (seen.has(k)) return;
    seen.add(k);
    const a = pos[e[0]], b = pos[e[1]];
    if (e[2] === 'faregate' || e[2] === 'exitgate') {
      const m: V3 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
      if (!gates.some(g => Math.hypot(g[0] - m[0], g[2] - m[2]) < 10 && Math.abs(g[1] - m[1]) < 1)) gates.push(m);
    }
    if (a[1] === b[1]) {
      // a named passage keeps its look: State's rainbow hallway is five coloured stripes
      if (e[6] >= 0 && data.specials[e[6]]?.style === 'rainbow') {
        let hx = b[0] - a[0], hz = b[2] - a[2];
        const hl = Math.hypot(hx, hz) || 1; hx /= hl; hz /= hl;
        RAINBOW.forEach((c, k) => { const o = (k - 2) * 0.5; segs.push({ a: [a[0] - hz * o, a[1] + 0.06, a[2] + hx * o], b: [b[0] - hz * o, b[1] + 0.06, b[2] + hx * o], stroke: c, width: 2.2, kind: 'special' }); });
        return;
      }
      const guess = prov[e[0]] === 'estimated' || prov[e[1]] === 'estimated';
      segs.push({ a: [a[0], a[1] + 0.05, a[2]], b: [b[0], b[1] + 0.05, b[2]], stroke: '#a39c8c', width: 1.2, kind: 'hall', dash: guess });
      return;
    }
    if (e[2] === 'elevator') {
      const x = (a[0] + b[0]) / 2, z = (a[2] + b[2]) / 2, y0 = Math.min(a[1], b[1]), y1 = Math.max(a[1], b[1]);
      const same = shafts.find(s => Math.hypot(s.x - x, s.z - z) < 4);
      if (same) { same.y0 = Math.min(same.y0, y0); same.y1 = Math.max(same.y1, y1); } else shafts.push({ x, z, y0, y1, node: e[0], lift: String(e[7] ?? '') });
      return;
    }
    // a ramp from a to b, 1.8 m wide, across the direction of travel
    let hx = b[0] - a[0], hz = b[2] - a[2];
    const hl = Math.hypot(hx, hz);
    if (hl < 0.5) { hx = 1; hz = 0; } else { hx /= hl; hz /= hl; }
    const w = 0.9, px = -hz * w, pz = hx * w;
    const pts: V3[] = [[a[0] - px, a[1], a[2] - pz], [a[0] + px, a[1], a[2] + pz], [b[0] + px, b[1], b[2] + pz], [b[0] - px, b[1], b[2] - pz]];
    const stair = e[2] === 'stairs';
    faces.push({ pts, fill: stair ? STAIR : ESCALATOR, kind: stair ? 'stairs' : 'escalator' });
  });
  for (const s of shafts) {
    faces.push(...box([s.x, 0, s.z], [1, 0], 2.4, 2.4, s.y0, s.y1 + 2.4, SHAFT, SHAFT, 'shaft').map(f => ({ ...f, opacity: 0.55 })));
    marks.push({ at: [s.x, s.y1 + 3.5, s.z], glyph: 'elevator', label: '', kind: 'elevator', color: '#1d1d1b', node: s.node, lift: s.lift });
  }
  for (const g of gates) marks.push({ at: [g[0], g[1] + 2.5, g[2]], glyph: 'faregate', label: '', kind: 'gate', color: '#1d1d1b', node: -1 });

  // the middle and size, for the camera
  const pts = [...faces.flatMap(f => f.pts), ...segs.flatMap(s => [s.a, s.b])];
  const center: V3 = [0, 0, 0];
  for (const p of pts) { center[0] += p[0]; center[1] += p[1]; center[2] += p[2]; }
  if (pts.length) { center[0] /= pts.length; center[1] /= pts.length; center[2] /= pts.length; }
  const radius = Math.max(20, ...pts.map(p => Math.hypot(p[0] - center[0], p[1] - center[1], p[2] - center[2])));
  return { pos, prov, faces, segs, marks, levels, center, radius, spacing };
}

// ---- the projection ------------------------------------------------------------------------------------
/** az turns around the vertical (0 = looking north), el looks down (radians). */
export type View = { az: number; el: number };
export const ISO: View = { az: Math.PI / 4, el: Math.atan(1 / Math.SQRT2) };   // the classic isometric angle

/** Screen x, screen y (down) and depth (bigger = nearer the viewer), before scale and pan. */
export function project(p: V3, v: View, c: V3): [number, number, number] {
  const dx = p[0] - c[0], dy = p[1] - c[1], dz = p[2] - c[2];
  const ca = Math.cos(v.az), sa = Math.sin(v.az), ce = Math.cos(v.el), se = Math.sin(v.el);
  const x1 = dx * ca - dz * sa, z1 = dx * sa + dz * ca;
  return [x1, -dy * ce + z1 * se, z1 * ce + dy * se];
}

/** The direction toward the viewer, in world terms. */
export function toViewer(v: View): V3 {
  return [Math.sin(v.az) * Math.cos(v.el), Math.sin(v.el), Math.cos(v.az) * Math.cos(v.el)];
}

/** Is this face drawn from this view? Walls only on the far side (the dollhouse cut), boxes only their front faces. */
export function faceShown(f: Face, v: View): boolean {
  const t = toViewer(v);
  if (f.wall) return f.wall[0] * t[0] + f.wall[1] * t[2] < 0;
  if (f.n) return f.n[0] * t[0] + f.n[1] * t[1] + f.n[2] * t[2] > -1e-6;
  return true;
}

/** Fractions along a walk (by real distance) where each edge starts: what walkSteps() wants as `layoutAt`. */
export function walkFractions(data: StationData, pos: V3[], path: number[]): number[] {
  const lens = path.map(ei => { const e = data.edges[ei], a = pos[e[0]], b = pos[e[1]]; return Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) || 1; });
  const total = lens.reduce((s, x) => s + x, 0) || 1;
  let run = 0;
  return lens.map(l => { const at = run / total; run += l; return at; });
}

/** A point a fraction of the way along a walk. */
export function pointAlong(data: StationData, pos: V3[], path: number[], from: number, t: number): V3 {
  if (!path.length) return pos[from];
  const at = walkFractions(data, pos, path);
  let k = at.length - 1;
  while (k > 0 && at[k] > t) k--;
  const e = data.edges[path[k]], a = pos[e[0]], b = pos[e[1]];
  const end = k + 1 < at.length ? at[k + 1] : 1, f = end > at[k] ? Math.min(1, Math.max(0, (t - at[k]) / (end - at[k]))) : 0;
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
}
