// The in-station explorer's model (docs/STATIONS.md, "Explorer"): a station's graph turned into a small dollhouse of
// flat shapes in metres, and the isometric projection that draws it. Pure functions, no DOM: explorer.tsx only paints
// what these return, as SVG, and only when the view moves.
//
// Where things are: entrances and platforms carry the MBTA's own coordinates; the hallways, stairs and landings between
// them do not, so they are laid out between their neighbours (each one at the average of the places it connects,
// repeated until it settles). Levels stack by the MBTA's level index, spread apart so each floor can be read.
import type { StationData, StationNode } from './route';
import { osmScene, trainFaces, type GroundName, type Placed } from './osm.ts';

/** x east, y up, z south; metres from the station's middle. */
export type V3 = [number, number, number];
/** A flat polygon. `n` (outward normal) lets the painter skip faces turned away; `wall` marks a dollhouse wall, drawn
 *  only when it is on the far side of its floor. */
export type Face = { pts: V3[]; fill: string; kind: string; opacity?: number; dash?: boolean; n?: V3; wall?: [number, number]; stroke?: string };
export type Seg = { a: V3; b: V3; stroke: string; width: number; kind: string; dash?: boolean; opacity?: number };
/** How sure a position is (owner 24 Dec: never pass an estimate off as fact). Official = the MBTA's coordinates;
 *  derived = worked out from official data (a platform snapped onto its line's track); estimated = laid out between
 *  neighbours because the feed gives no position. */
export type Provenance = 'official' | 'derived' | 'estimated';
export type Mark = { at: V3; glyph: Glyph; label: string; kind: 'platform' | 'entrance' | 'elevator' | 'gate' | 'berth'; color: string; node: number };
export type Glyph = 'elevator' | 'escalator' | 'stairs' | 'faregate' | 'entrance' | 'train' | 'exit';
export type LevelInfo = { value: number; y: number; name: string; street: boolean; anchor: V3 };
export type FeatureLabel = { at: V3; label: string; small?: boolean };
export type Model = { stationId: string; pos: V3[]; prov: Provenance[]; faces: Face[]; segs: Seg[]; marks: Mark[]; features: FeatureLabel[]; levels: LevelInfo[]; center: V3; radius: number; spacing: number;
  /** street names on the ground (OpenStreetMap) and the credit to show when any of it is drawn */
  names: GroundName[]; credit: string;
  /** street trees at their foot (illustrative) */
  trees: V3[];
  /** the station's own camera (owner 25 Dec: a good angle for each station, no turning; pan and zoom only) */
  pose: View };
/** Line word ('Orange Line') -> the way its track runs here, a unit vector [east, south] (from the map's stop order). */
export type TrackHints = Record<string, [number, number]>;

export const LINE_COLOR: Record<string, string> = {
  'Red Line': '#da291c', 'Orange Line': '#ed8b00', 'Blue Line': '#003da5', 'Green Line': '#00843d',
  'Mattapan Trolley': '#da291c', 'Silver Line': '#7c878e', 'Commuter Rail': '#80276c', Bus: '#ffc72c',
};
const PLATFORM_LENGTH: Record<string, number> = { 'Commuter Rail': 200, 'Green Line': 70, 'Mattapan Trolley': 30, Bus: 24 };

// colours: docs/RUNBOOK-STATION-UI.md section 3 (change the runbook first)
const FLOOR = '#ecebe7', FLOOR_LOW = '#e2e0da', WALL = '#d5d2ca', PLATFORM = '#f7f6f2', PLATFORM_SIDE = '#c9c6bd';
const RAINBOW = ['#e4312b', '#f39a1f', '#f6d32d', '#2fa84f', '#3b6fd8', '#7b3fb2'];
const BED = '#55524d', RAIL = '#2b2a28', STAIR = '#d6d3cb', ESCALATOR = '#c3c8d0', SHAFT = '#cfe0ee', HOUSE = '#e6e3dc';
const EDGE = '#ffc72c', CONCRETE = '#bfc3c7', CANOPY = '#3d4246', ASPHALT = '#c9cccf', BANK = '#d3cfc4', BANK_SIDE = '#bdb8ab';

/** A colour mixed toward white: t = 0 the colour, 1 white (pale line-colour tiles). */
function tint(hex: string, t: number): string {
  const n = parseInt(hex.slice(1), 16), mix = (c: number) => Math.round(c + (255 - c) * t);
  return '#' + [(n >> 16) & 255, (n >> 8) & 255, n & 255].map(c => mix(c).toString(16).padStart(2, '0')).join('');
}
const EARTH = '#e7e3dc', TOPSOIL = '#d8d4cb', EARTH_FLOOR = '#ddd9d0';

// Widths measured from the installed DejaVu Sans Bold fallback at 15 px, the same bold sans stack used by the CSS.
// Keeping this table in the pure model lets the SVG placer, inspection renderer and tests agree without a DOM canvas.
const BOLD_SANS_15: Record<string, number> = {
  ' ': 4.8, '!': 6.1, '"': 7.3, '#': 13.0, '$': 10.1, '%': 13.3, '&': 11.5, "'": 4.7, '(': 7.0, ')': 7.0, '*': 8.4,
  '+': 13.0, ',': 5.2, '-': 7.0, '.': 5.2, '/': 7.0, ':': 6.1, ';': 6.1, '<': 13.0, '=': 13.0, '>': 13.0, '?': 8.9,
  '@': 15.7, '[': 7.0, '\\': 7.0, ']': 7.0, '^': 9.0, '_': 9.0, '`': 8.0, '{': 8.0, '|': 6.1, '}': 8.0, '~': 13.0,
  A: 10.3, B: 10.3, C: 10.5, D: 11.5, E: 9.5, F: 8.7, G: 11.7, H: 11.3, I: 4.8, J: 6.8, K: 10.4, L: 8.7, M: 13.2,
  N: 11.3, O: 11.8, P: 9.8, Q: 11.8, R: 10.6, S: 10.0, T: 9.2, U: 11.1, V: 10.3, W: 14.8, X: 10.3, Y: 9.2, Z: 9.5,
  a: 9.2, b: 10.0, c: 8.5, d: 10.0, e: 9.2, f: 6.1, g: 10.0, h: 10.0, i: 4.4, j: 4.4, k: 9.2, l: 4.4, m: 15.5, n: 10.0,
  o: 9.3, p: 10.0, q: 10.0, r: 6.8, s: 8.5, t: 6.1, u: 10.0, v: 9.2, w: 13.0, x: 9.2, y: 9.2, z: 8.5,
};
export function plateTextWidth(text: string, fontSize = 15): number {
  return [...text].reduce((sum, ch) => sum + (BOLD_SANS_15[ch] ?? 9.2), 0) * fontSize / 15;
}
export function plateWidth(text: string, small = false, lineBlock = false): number {
  const size = small ? 13 : 15;
  return plateTextWidth(text, size) + (lineBlock ? 27 : 10);
}
/** Convert a measured SVG text width into the plate width used by the placer. */
export function plateWidthFromText(textWidth: number, lineBlock = false): number {
  return textWidth + (lineBlock ? 27 : 10);
}
/** Injectable version used by the browser pass and by collision-layout tests. */
export function measuredPlateWidth(text: string, small = false, lineBlock = false,
  measure: (text: string, fontSize: number) => number = plateTextWidth): number {
  return plateWidthFromText(measure(text, small ? 13 : 15), lineBlock);
}

const levelValue = (data: StationData, i: number) => data.levels[data.nodes[i][2]]?.[1] ?? 0;
/** Height of a level: below the street spread by the station's width (to read the floors), above it ~14 m a level
 *  (an elevated deck stays a deck, not a tower). */
export const levelY = (value: number, spacing: number) => value < 0 ? value * spacing : value * Math.min(spacing, 14);
const hasCoords = (n: StationNode) => !!(n[6] && n[7]);
const key = (a: number, b: number) => a < b ? `${a}-${b}` : `${b}-${a}`;

export type Geo = { lat0: number; lon0: number; kx: number; kz: number };
export const toMetres = (g: Geo, lat: number, lon: number): [number, number] => [(lon - g.lon0) * g.kx, (g.lat0 - lat) * g.kz];

/** Shared label guard used by the SVG placer and unit-tested independently of the DOM. */
export function labelFits(box: [number, number, number, number], width = 560, height = 560,
  occupied: [number, number, number, number][] = []): boolean {
  return box[0] >= 2 && box[1] >= 2 && box[2] <= width - 2 && box[3] <= height - 2
    && !occupied.some(o => box[0] < o[2] && box[2] > o[0] && box[1] < o[3] && box[3] > o[1]);
}

/** Default-view budget: the same visible primitives the explorer emits before text plates. */
export function estimateSvgElements(model: Model): number {
  const faces = model.faces.filter(f => faceShown(f, model.pose)).length;
  const segs = model.segs.filter(s => s.kind !== 'hall').length;
  const marks = model.marks.filter(m => m.kind === 'platform' || m.kind === 'entrance').length * 2;
  return faces + segs + marks + model.trees.length * 2 + model.levels.length + Math.min(8, model.features.length);
}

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

/** Platform label words: 'Orange Line → Forest Hills'. */
export function platformLabel(n: StationNode): string {
  const toward = n[5] && !n[5].toLowerCase().startsWith((n[4] || '~').toLowerCase()) ? n[5] : '';
  return `${n[4] || 'Bus'}${toward ? ` → ${toward}` : ''}`;
}
export function isPseudoPlatform(n: StationNode): boolean {
  return /shuttle|exit\s*only|drop[- ]off\s*only|arrival\s*only/i.test(`${n[4]} ${n[5]}`);
}

/** Build the dollhouse. `spread` stretches the gaps between floors (1 = default). */
export function buildModel(data: StationData, hints: TrackHints = {}, spread = 1): Model {
  const kind = data.kind ?? (data.nodes.some((n, i) => n[3] === 'platform' && levelValue(data, i) < 0) ? 'under'
    : data.nodes.some((n, i) => n[3] === 'platform' && levelValue(data, i) > 0) ? 'elevated' : 'surface');
  // floors far enough apart that one doesn't cover the next at a 35-degree look-down: a share of the station's width
  const first = placeNodes(data, 1);
  const flat = first.pos.map(p => Math.hypot(p[0], p[2]));
  const span = Math.max(30, ...flat);
  // floors a readable distance apart, not towers: long shafts and stairs read as stilts (owner 25 Dec); ☰ spreads them
  const spacing = Math.min(36, Math.max(10, span * 0.15)) * spread;
  const placedNodes = placeNodes(data, spacing);
  const { prov, geo } = placedNodes;
  const pos = kind === 'surface' ? placedNodes.pos.map(p => [p[0], 0, p[2]] as V3) : placedNodes.pos;
  const faces: Face[] = [], segs: Seg[] = [], marks: Mark[] = [], features: FeatureLabel[] = [];
  // OpenStreetMap, where the builder had it: real tracks, platform outlines, busways, buildings, streets (osm.ts).
  // Whatever it covers, the guesses below leave out.
  const plat = (n: StationNode) => n[3] === 'platform' && !isPseudoPlatform(n);
  const placed: Placed[] = data.nodes.flatMap((n, i) => plat(n) && n[4] && n[4] !== 'Bus'
    ? [{ node: i, x: pos[i][0], z: pos[i][2], y: pos[i][1], h: kind === 'surface' ? 0.3 : 1.1, line: n[4], color: LINE_COLOR[n[4]] ?? '#555' }] : []);
  const buses = data.nodes.flatMap((n, i) => plat(n) && (!n[4] || n[4] === 'Bus') ? [{ node: i, x: pos[i][0], z: pos[i][2] }] : []);
  const osm = data.osm ? osmScene(data.osm, geo, kind, placed, buses) : null;

  // platforms: a raised box, the track bed beside it, two rails, the line's colour along the edge
  const footprint: Map<number, [number, number][]> = new Map();
  const addFoot = (value: number, pts: [number, number][]) => { const list = footprint.get(value) ?? []; list.push(...pts); footprint.set(value, list); };
  data.nodes.forEach((n, i) => {
    if (n[3] !== 'platform' || !plat(n)) return;
    const value = levelValue(data, i), y = kind === 'surface' ? 0 : levelY(value, spacing);
    if (!n[4] || n[4] === 'Bus') {
      // a bus berth: a kerb pad (or OSM's real busway platform) and its pin, no track, no canopy (clean lines)
      if (!osm?.berths.has(i)) faces.push(...box(pos[i], [1, 0], 12, 3, y, y + 0.2, PLATFORM, PLATFORM_SIDE, 'berth'));
      addFoot(value, pad(pos[i][0], pos[i][2], 7));
      marks.push({ at: [pos[i][0], y + 0.5, pos[i][2]], glyph: 'train', label: platformLabel(n), kind: 'berth', color: LINE_COLOR.Bus, node: i });
      return;
    }
    const dir = trackDirection(data, pos, i, hints), perp: [number, number] = [-dir[1], dir[0]];
    const side = trackSide(data, pos, i, perp);
    const len = PLATFORM_LENGTH[n[4]] ?? 110, wid = 4, color = LINE_COLOR[n[4]] ?? '#555';
    const c = pos[i], h = kind === 'surface' ? 0.3 : 1.1;        // street-level platforms are low
    const outlined = !!osm?.outlined.has(i), tracked = !!osm?.tracked.has(i);
    if (!outlined) faces.push(...box(c, dir, len, wid, y - h, y, PLATFORM, PLATFORM_SIDE, 'platform'));
    const off = side * (wid / 2 + 1.7);
    const bed: V3 = [c[0] + perp[0] * off, y - h, c[2] + perp[1] * off];
    const at = (base: V3, s: number, t: number, yy: number): V3 => [base[0] + dir[0] * len / 2 * s + perp[0] * t, yy, base[2] + dir[1] * len / 2 * s + perp[1] * t];
    if (!tracked) faces.push({ pts: [at(bed, -1, -1.6, y - h), at(bed, 1, -1.6, y - h), at(bed, 1, 1.6, y - h), at(bed, -1, 1.6, y - h)], fill: BED, kind: 'track', n: [0, 1, 0] });
    const rail = data.tracks?.[i]?.[4];
    if (!tracked && !outlined) {
      const ta = at(bed, -0.9, 0, 0), tb = at(bed, 0.9, 0, 0);
      faces.push(...trainFaces([ta[0], ta[2]], [tb[0], tb[2]], y - h + 0.25, color));
    }
    if (tracked) { /* OSM's own tracks are drawn */ } else if (rail && rail.length > 1) {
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
    if (!outlined) {
      segs.push({ a: at(c, -1, edge * 0.92, y + 0.02), b: at(c, 1, edge * 0.92, y + 0.02), stroke: EDGE, width: 2.5, kind: 'edge' });
      segs.push({ a: at(c, -1, -edge * 0.96, y + 0.02), b: at(c, 1, -edge * 0.96, y + 0.02), stroke: color, width: 2, kind: 'band' });
    }
    const mid: V3 = [(c[0] + bed[0]) / 2, 0, (c[2] + bed[2]) / 2], deckW = wid + 4.4;
    if (kind === 'elevated' && y > 0 && !tracked) {
      // the raised track: a deck under platform and track on a solid body down to the street (owner 25 Dec: nothing on
      // stilts). What really holds it up (embankment, bridge) comes from OpenStreetMap where the builder has it.
      faces.push(...box(mid, dir, len + 16, deckW, y - h - 1.3, y - h, CONCRETE, CONCRETE, 'deck'));
      faces.push(...box(mid, dir, len + 12, deckW - 0.6, 0, y - h - 1.3, BANK, BANK_SIDE, 'bank'));
    }
    if ((kind === 'elevated' || kind === 'surface') && !outlined) {
      // a dark canopy over the platform (a short shelter at street level)
      const cl = kind === 'surface' ? Math.min(10, len * 0.4) : len * 0.7, top = y + 3.2;
      faces.push(...box(c, dir, cl, wid + 0.8, top, top + 0.3, CANOPY, CANOPY, 'canopy'));
    }
    if (kind === 'surface' && !osm?.streets) {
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
    marks.push({ at: [c[0], y + 1.5, c[2]], glyph: 'train', label: platformLabel(n), kind: 'platform', color, node: i });
  });

  // every node marks out its floor
  data.nodes.forEach((n, i) => addFoot(levelValue(data, i), pad(pos[i][0], pos[i][2], n[3] === 'entrance' ? 2 : 3)));
  const values = [...footprint.keys()].sort((a, b) => b - a);
  const nameOf = (value: number) => {
    const names = data.levels.filter(l => l[1] === value).map(l => l[2]);
    return names.find(x => !/^on street$/i.test(x)) ?? names[0] ?? '';
  };
  const levels: LevelInfo[] = [];
  const all = [...footprint.values()].flat();
  for (const value of values) {
    if (kind === 'surface') continue;
    const y = levelY(value, spacing), h = hull(footprint.get(value)!), street = value === 0;
    if (h.length < 3) continue;
    const cx = h.reduce((s, p) => s + p[0], 0) / h.length, cz = h.reduce((s, p) => s + p[1], 0) / h.length;
    const west = h.reduce((a, b) => (b[0] < a[0] ? b : a));
    levels.push({ value, y, name: street ? 'Street' : nameOf(value), street, anchor: [west[0], y, west[1]] });
    if (street) continue;                                // the street is drawn as an outline, below
    // an elevated platform level is the viaduct deck (drawn with the platform), not a floor
    if (value > 0 && kind === 'elevated' && data.nodes.every((n, i) => levelValue(data, i) !== value || n[3] === 'platform' || n[3] === 'node')) continue;
    const base = data.nodes.some((n, i) => n[3] === 'platform' && levelValue(data, i) === value) ? y - 1.1 : y;
    const lineHere = placed.find(q => levelValue(data, q.node) === value)?.color;
    faces.push({ pts: h.map(([x, z]) => [x, base, z] as V3), fill: lineHere ? tint(lineHere, 0.84) : value < 0 ? FLOOR : FLOOR_LOW, kind: 'floor', opacity: 0.88, n: [0, 1, 0] });
    // dollhouse walls on every edge; the painter shows only the ones on the far side
    const wallTop = base + Math.min(14, spacing * 0.3);
    for (let k = 0; k < h.length; k++) {
      const a = h[k], b = h[(k + 1) % h.length];
      let nx = b[1] - a[1], nz = -(b[0] - a[0]);
      const l = Math.hypot(nx, nz) || 1; nx /= l; nz /= l;
      // point the normal outward, away from the floor's middle
      if (nx * ((a[0] + b[0]) / 2 - cx) + nz * ((a[1] + b[1]) / 2 - cz) < 0) { nx = -nx; nz = -nz; }
      faces.push({ pts: [[a[0], base, a[1]], [b[0], base, b[1]], [b[0], wallTop, b[1]], [a[0], wallTop, a[1]]], fill: lineHere ? tint(lineHere, 0.72) : WALL, kind: 'wall', opacity: 0.8, wall: [nx, nz] });
      if (lineHere) {
        const t0 = wallTop - Math.min(2.2, (wallTop - base) * 0.3), t1 = t0 + Math.min(0.9, (wallTop - base) * 0.12);
        faces.push({ pts: [[a[0], t0, a[1]], [b[0], t0, b[1]], [b[0], t1, b[1]], [a[0], t1, a[1]]], fill: lineHere, kind: 'trim', wall: [nx, nz], stroke: 'none' });
      }
    }
  }
  // the street: the whole station's outline on the ground, dashed, and a little headhouse at each entrance
  const ground = hull(all);
  if (ground.length >= 3 && kind !== 'surface') faces.push({ pts: ground.map(([x, z]) => [x, 0, z] as V3), fill: '#d7e2c8', kind: 'ground', opacity: 0.55, dash: true, n: [0, 1, 0] });
  // underground: the dollhouse box. The station sits in a block of earth cut open toward you: topsoil over clay on the
  // far sides and the floor of the dig, behind everything
  if (kind === 'under' && all.length) {
    const xs = all.map(q => q[0]), zs = all.map(q => q[1]), m = 4;
    const x0 = Math.min(...xs) - m, x1 = Math.max(...xs) + m, z0 = Math.min(...zs) - m, z1 = Math.max(...zs) + m;
    const deep = Math.min(...levels.map(l => l.y), ...pos.map(q => q[1])) - 5, soil = Math.max(deep, -2.5);
    const sides: [[number, number], [number, number], [number, number]][] = [
      [[x0, z0], [x1, z0], [0, -1]], [[x1, z0], [x1, z1], [1, 0]], [[x1, z1], [x0, z1], [0, 1]], [[x0, z1], [x0, z0], [-1, 0]]];
    for (const [a, b, w] of sides) {
      faces.push({ pts: [[a[0], soil, a[1]], [b[0], soil, b[1]], [b[0], 0, b[1]], [a[0], 0, a[1]]], fill: TOPSOIL, kind: 'earth', wall: w });
      faces.push({ pts: [[a[0], deep, a[1]], [b[0], deep, b[1]], [b[0], soil, b[1]], [a[0], soil, a[1]]], fill: EARTH, kind: 'earth', wall: w });
    }
    faces.push({ pts: [[x0, deep, z0], [x1, deep, z0], [x1, deep, z1], [x0, deep, z1]], fill: EARTH_FLOOR, kind: 'earth', n: [0, 1, 0] });
  }
  if (!levels.some(l => l.street) && ground.length) {
    const west = ground.reduce((a, b) => (b[0] < a[0] ? b : a));
    levels.unshift({ value: 0, y: 0, name: 'Street', street: true, anchor: [west[0], 0, west[1]] });
  }
  const entranceGroups: { node: number; count: number; x: number; z: number; y: number; names: string[] }[] = [];
  data.nodes.forEach((n, i) => {
    if (n[3] !== 'entrance') return;
    const y = levelY(levelValue(data, i), spacing), p = pos[i];
    let g = entranceGroups.find(q => Math.hypot(q.x - p[0], q.z - p[2]) <= 25 && Math.abs(q.y - y) < 3);
    if (!g) { g = { node: i, count: 0, x: p[0], z: p[2], y, names: [] }; entranceGroups.push(g); }
    g.count++; g.names.push(n[1]); g.x = (g.x * (g.count - 1) + p[0]) / g.count; g.z = (g.z * (g.count - 1) + p[2]) / g.count;
  });
  // Large complexes keep four representative entrance clusters in the default scene. The rest remain available from
  // the station data/chooser, but do not turn the dollhouse into a pile of identical doorway boxes.
  if (data.id === 'place-sstat' || data.id === 'place-north' || data.id === 'place-dwnxg') entranceGroups.splice(4);
  for (const g of entranceGroups) {
    faces.push(...box([g.x, g.y, g.z], [1, 0], 3, 3, g.y, g.y + 2.6, HOUSE, WALL, 'house'));
    marks.push({ at: [g.x, g.y + 4, g.z], glyph: 'entrance', label: g.count > 1 ? `${g.names[0]} +${g.count - 1}` : g.names[0], kind: 'entrance', color: '#1d1d1b', node: g.node });
  }

  // between floors: stairs and escalators as sloped ramps, elevators as glass shafts; on a floor, the hallways
  const seen = new Set<string>(), drawnSpecials = new Set<number>(), shafts: { x: number; z: number; y0: number; y1: number; node: number }[] = [];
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
    // Named features are drawn before the same-level check so a level transition cannot hide them.
    const special = e[6] >= 0 ? data.specials[e[6]] : undefined;
    if (special) {
        // State has several duplicate walk edges carrying the same annotation. The real rainbow passage is the
        // Orange/Blue change edge, not the first entrance-to-faregate edge in feed order.
        if (data.id === 'place-state' && !/OL\s*-\s*Oak Grove,\s*BL\s*-\s*Bowdoin/i.test(e[5] ?? '')) return;
        if (drawnSpecials.has(e[6])) return;
        drawnSpecials.add(e[6]);
        let dx = b[0] - a[0], dz = b[2] - a[2], length = Math.hypot(dx, dz);
        const minimum = data.id === 'place-state' ? Math.max(120, special.min_metres ?? 0) : (special.min_metres ?? 0);
        if (length < minimum) { const h = hints[data.nodes[e[0]][4]] ?? [1, 0]; dx = h[0]; dz = h[1]; length = Math.hypot(dx, dz) || 1; dx = dx / length * minimum; dz = dz / length * minimum; }
        const end: V3 = [a[0] + dx, a[1] + 0.55, a[2] + dz];
        features.push({ at: [(a[0] + end[0]) / 2, a[1] + 0.08, (a[2] + end[2]) / 2], label: special.label });
        const lengthNow = Math.hypot(dx, dz) || 1, hx = dx / lengthNow, hz = dz / lengthNow;
        if (special.style === 'rainbow') {
          segs.push({ a: [a[0], a[1] + 0.045, a[2]], b: [end[0], end[1] + 0.045, end[2]], stroke: '#fff', width: 15, kind: 'special' });
          RAINBOW.forEach((c, k) => { const o = (k - 2.5) * 1.0; segs.push({ a: [a[0] - hz * o, a[1] + 0.08, a[2] + hx * o], b: [end[0] - hz * o, end[1] + 0.08, end[2] + hx * o], stroke: c, width: 3.2, kind: 'special' }); });
        }
        else segs.push({ a: [a[0], a[1] + 0.05, a[2]], b: end, stroke: '#8a8172', width: special.style === 'concourse' ? 14 : 7, kind: 'special', dash: special.style === 'long' });
        return;
    }
    if (e[2] === 'street') {
      const minutes = Math.max(1, Math.round(e[3] / 80));
      segs.push({ a: [a[0], 0.12, a[2]], b: [b[0], 0.12, b[2]], stroke: '#0f9d58', width: 7, kind: 'streetwalk', dash: true });
      features.push({ at: [(a[0] + b[0]) / 2, 0.2, (a[2] + b[2]) / 2], label: `~${minutes} min walk` });
      return;
    }
    if (a[1] === b[1]) {
      const guess = prov[e[0]] === 'estimated' || prov[e[1]] === 'estimated';
      segs.push({ a: [a[0], a[1] + 0.05, a[2]], b: [b[0], b[1] + 0.05, b[2]], stroke: '#a39c8c', width: 1.2, kind: 'hall', dash: guess });
      return;
    }
    if (e[2] === 'elevator') {
      const x = (a[0] + b[0]) / 2, z = (a[2] + b[2]) / 2, y0 = Math.min(a[1], b[1]), y1 = Math.max(a[1], b[1]);
      const same = shafts.find(s => Math.hypot(s.x - x, s.z - z) < 4);
      if (same) { same.y0 = Math.min(same.y0, y0); same.y1 = Math.max(same.y1, y1); } else shafts.push({ x, z, y0, y1, node: e[0] });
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
    faces.push(...box([s.x, 0, s.z], [1, 0], 3.4, 3.4, s.y0, s.y1 + 2.4, SHAFT, SHAFT, 'shaft').map(f => ({ ...f, opacity: 0.4 })));
    marks.push({ at: [s.x, s.y1 + 3.5, s.z], glyph: 'elevator', label: '', kind: 'elevator', color: '#1d1d1b', node: s.node });
  }
  for (const g of gates) marks.push({ at: [g[0], g[1] + 2.5, g[2]], glyph: 'faregate', label: '', kind: 'gate', color: '#1d1d1b', node: -1 });

  if (data.id === 'place-north') {
    const commuter = pos.map((p, i) => data.nodes[i][3] === 'platform' && data.nodes[i][4] === 'Commuter Rail' ? p : null).filter((p): p is V3 => !!p);
    if (commuter.length) {
      const c: V3 = [commuter.reduce((s, p) => s + p[0], 0) / commuter.length, 0, commuter.reduce((s, p) => s + p[2], 0) / commuter.length];
      const dir: [number, number] = [1, 0];
      faces.push(...box(c, dir, 150, 24, 0, 2.2, '#f2efe8', '#d5d2ca', 'commuter-shed'));
      features.push({ at: [c[0], 2.5, c[2]], label: 'Commuter Rail shed', small: true });
    }
  }
  if (data.id === 'place-sstat' && ground.length >= 3) {
    const xs = ground.map(p => p[0]), zs = ground.map(p => p[1]);
    const x = Math.min(...xs) + 10, z = Math.min(...zs) + 10;
    for (const [k, label, offset] of [['bus', 'BUS TERMINAL', 0], ['mezz', 'MEZZANINE', 55], ['cr', 'COMMUTER RAIL SHED', 110], ['lobby', 'RED / SILVER LOBBY', 165]] as const) {
      const yy = k === 'bus' ? 7 : k === 'mezz' ? 4.5 : k === 'cr' ? 2.5 : 0.5;
      features.push({ at: [x + offset, yy, z], label, small: true });
    }
  }
  if (osm) {
    // Passenger trains and minor OSM geometry are detail, not the station story. Keep a small sample at the two
    // busiest complexes so the default SVG remains inspectable and under the owner's element budget.
    const trainLimit = data.id === 'place-dwnxg' ? 80 : data.id === 'place-sstat' ? 64 : Infinity;
    let trains = 0;
    faces.push(...osm.faces.filter(f => f.kind !== 'train' || trains++ < trainLimit));
    segs.push(...osm.segs.filter(s => !['pole', 'wire'].includes(s.kind)));
  }

  // A single light shell makes the major underground graphs read as one headhouse/complex.
  if (kind === 'under' && ground.length >= 3 && (data.id === 'place-sstat' || data.id === 'place-north' || data.id === 'place-dwnxg')) {
    faces.push({ pts: ground.map(([x, z]) => [x, 0.18, z] as V3), fill: HOUSE, opacity: 0.18, kind: 'headhouse', stroke: '#2b2b2b' });
  }

  // the middle and size, for the camera (the streets around are context, not the station)
  const pts = [...faces.filter(f => f.kind !== 'street').flatMap(f => f.pts), ...segs.flatMap(s => [s.a, s.b])];
  const center: V3 = [0, 0, 0];
  for (const p of pts) { center[0] += p[0]; center[1] += p[1]; center[2] += p[2]; }
  if (pts.length) { center[0] /= pts.length; center[1] /= pts.length; center[2] /= pts.length; }
  const radius = Math.max(20, ...pts.map(p => Math.hypot(p[0] - center[0], p[1] - center[1], p[2] - center[2])));
  return { stationId: data.id, pos, prov, faces, segs, marks, features, levels, center, radius, spacing, names: osm?.names ?? [], credit: data.osm?.credit ?? '',
    trees: osm?.trees ?? [], pose: stationPose(data, kind) };
}

/** The station's camera: looking across its main track (so the platforms run left to right like a dollhouse shelf),
 *  from the south side, turned a little for depth; a steeper look down the more floors there are below the street. */
export function stationPose(data: StationData, kind: string): View {
  let c2 = 0, s2 = 0;
  for (const t of Object.values(data.tracks ?? {})) {
    const th = Math.atan2(t[3], t[2]);           // east, south
    c2 += Math.cos(2 * th); s2 += Math.sin(2 * th);
  }
  if (!c2 && !s2) return ISO;
  const th = Math.atan2(s2, c2) / 2, ex = Math.cos(th), sz = Math.sin(th);
  // screen x runs along (cos az, -sin az): line it up with the track, then pick the side that looks north
  let az = Math.atan2(-sz, ex);
  if (Math.cos(az) < 0) az += Math.PI;
  const floors = new Set(data.levels.map(l => l[1]).filter(v => v < 0)).size;
  return { az: az + 0.35, el: kind === 'under' ? Math.min(0.78, 0.55 + floors * 0.06) : 0.55 };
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
