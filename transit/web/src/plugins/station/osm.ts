// What OpenStreetMap knows about a station (tools/fetch-osm.py -> build-stations.py -> the station file's `osm`), drawn
// into the dollhouse (owner 25 Dec: "we gotta get the data right", "nothing on stilts", "clearly defined"):
//
// - tracks at their real height: on an embankment a solid bank under the track bed, on a bridge a deck (no piers: the
//   bridges are short spans over streets), in a tunnel open (cut away) at platform level so nothing is a closed tube;
// - platforms from their real outlines, the yellow edge on the sides that face a track, a canopy only where OSM says the
//   platform is covered;
// - busway platforms at their real size, kerb height;
// - the station building as an open shell (far walls only, like the floors);
// - the named streets around the station, so you can tell what you're looking at.
//
// Pure: no DOM. model.ts calls osmScene and leaves out its own guesses for whatever this covers.
import type { StationData } from './route';

type V3 = [number, number, number];
type XZ = [number, number];
export type OsmFace = { pts: V3[]; fill: string; kind: string; opacity?: number; n?: V3; wall?: [number, number]; stroke?: string };
export type OsmSeg = { a: V3; b: V3; stroke: string; width: number; kind: string; opacity?: number };
/** A street name laid on the ground: where, which way the street runs (x east, z south), the words. */
export type GroundName = { at: V3; dir: XZ; text: string };
/** A train platform from the MBTA's feed, already placed by model.ts (metres, y = its floor's height). */
export type Placed = { node: number; x: number; z: number; y: number; h: number; line: string; color: string };
export type OsmScene = {
  faces: OsmFace[]; segs: OsmSeg[]; names: GroundName[];
  /** platforms whose outline (and canopy) comes from OSM: model.ts draws no box for them */
  outlined: Set<number>;
  /** platforms with OSM track beside them: model.ts draws no bed, rails, deck or bank for them */
  tracked: Set<number>;
  /** bus berths sitting on an OSM busway platform: no made-up pad */
  berths: Set<number>;
  streets: boolean;
  /** street trees (illustrative: along the streets, clear of tracks, platforms and buildings), at their foot */
  trees: V3[];
};
export type Geo = { lat0: number; lon0: number; kx: number; kz: number };

const PLATFORM = '#f7f6f2', PLATFORM_SIDE = '#c9c6bd', EDGE = '#ffc72c', CANOPY = '#3d4246', BED = '#55524d', RAIL = '#2b2a28';
const CONCRETE = '#bfc3c7', BANK = '#cdbf9f', BANK_SIDE = '#b3a37f', HOUSE = '#efe3cc', HOUSE_WALL = '#dcc9a6';
const KERB = '#b7b2a6', WIRE = '#3f444a', POLE = '#5f646a';
const TRACK_KEEP_M = 170, STREET_KEEP_M = 110, TREE_EVERY_M = 19;

const dist = (a: XZ, b: XZ) => Math.hypot(a[0] - b[0], a[1] - b[1]);
function segDist(p: XZ, a: XZ, b: XZ): number {
  const dx = b[0] - a[0], dz = b[1] - a[1], l2 = dx * dx + dz * dz || 1;
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / l2));
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dz);
}
function inside(p: XZ, poly: XZ[]): boolean {
  let hit = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i], [xj, zj] = poly[j];
    if ((zi > p[1]) !== (zj > p[1]) && p[0] < (xj - xi) * (p[1] - zi) / (zj - zi) + xi) hit = !hit;
  }
  return hit;
}
const polyDist = (p: XZ, poly: XZ[]) => inside(p, poly) ? 0 : Math.min(...poly.map((a, i) => segDist(p, a, poly[(i + 1) % poly.length])));
const centroid = (poly: XZ[]): XZ => [poly.reduce((s, p) => s + p[0], 0) / poly.length, poly.reduce((s, p) => s + p[1], 0) / poly.length];
/** An outline without its closing repeat, wound one way, at least three corners. */
function ring(pts: XZ[]): XZ[] {
  const r = pts.length > 1 && dist(pts[0], pts[pts.length - 1]) < 0.01 ? pts.slice(0, -1) : pts.slice();
  let area = 0;
  for (let i = 0; i < r.length; i++) { const a = r[i], b = r[(i + 1) % r.length]; area += a[0] * b[1] - b[0] * a[1]; }
  return area < 0 ? r.reverse() : r;
}

/** A flat outline raised into a block from y0 to y1: top, and side faces turned outward (the painter skips the far ones). */
function prism(poly: XZ[], y0: number, y1: number, top: string, side: string, kind: string, opacity?: number): OsmFace[] {
  const out: OsmFace[] = [{ pts: poly.map(([x, z]) => [x, y1, z] as V3), fill: top, kind, n: [0, 1, 0], opacity }];
  const [cx, cz] = centroid(poly);
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    let nx = b[1] - a[1], nz = -(b[0] - a[0]);
    const l = Math.hypot(nx, nz) || 1; nx /= l; nz /= l;
    if (nx * ((a[0] + b[0]) / 2 - cx) + nz * ((a[1] + b[1]) / 2 - cz) < 0) { nx = -nx; nz = -nz; }
    out.push({ pts: [[a[0], y0, a[1]], [b[0], y0, b[1]], [b[0], y1, b[1]], [a[0], y1, a[1]]], fill: side, kind, n: [nx, 0, nz], opacity });
  }
  return out;
}

/** A strip of the given width along a segment (a track bed, a street), flat at height y. */
function strip(a: XZ, b: XZ, width: number, y: number): V3[] {
  const l = dist(a, b) || 1, qx = -(b[1] - a[1]) / l * width / 2, qz = (b[0] - a[0]) / l * width / 2;
  return [[a[0] + qx, y, a[1] + qz], [b[0] + qx, y, b[1] + qz], [b[0] - qx, y, b[1] - qz], [a[0] - qx, y, a[1] - qz]];
}
/** A solid block along a segment: an embankment's body or a bridge deck. */
function slab(a: XZ, b: XZ, width: number, y0: number, y1: number, top: string, side: string, kind: string): OsmFace[] {
  const s = strip(a, b, width, 0);
  return prism(s.map(p => [p[0], p[2]] as XZ), y0, y1, top, side, kind);
}
/** A train standing at a platform (owner 25 Dec: colour, details, a dollhouse): a silver car body along a stretch of
 *  track, the line's colour as a stripe down both sides and a dark band of windows above it. */
export function trainFaces(a: XZ, b: XZ, base: number, color: string): OsmFace[] {
  const l = dist(a, b) || 1, ux = (b[0] - a[0]) / l, uz = (b[1] - a[1]) / l;
  const a2: XZ = [a[0] + ux * 1.5, a[1] + uz * 1.5], b2: XZ = [b[0] - ux * 1.5, b[1] - uz * 1.5];
  const out = slab(a2, b2, 2.9, base, base + 3.3, '#d9dce0', '#eceef0', 'train');
  // the stripe and the windows sit on the two long sides, turned the same way as those sides (so the far ones hide)
  const qx = -uz * 1.47, qz = ux * 1.47;
  for (const sgn of [1, -1]) {
    const ox = qx * sgn, oz = qz * sgn, n: V3 = [-uz * sgn, 0, ux * sgn];
    const band = (y0: number, y1: number, fill: string, kind: string): OsmFace => ({ pts: [[a2[0] + ox, y0, a2[1] + oz], [b2[0] + ox, y0, b2[1] + oz],
      [b2[0] + ox, y1, b2[1] + oz], [a2[0] + ox, y1, a2[1] + oz]], fill, kind, n, stroke: 'none' });
    out.push(band(base + 0.9, base + 1.5, color, 'train'));
  }
  return out;
}

/** The parts of a line within `keep` metres of the station's middle (a line can run on for kilometres). */
function clip(line: XZ[], keep: number): XZ[][] {
  const runs: XZ[][] = [];
  let run: XZ[] = [];
  line.forEach((p, i) => {
    const near = Math.hypot(p[0], p[1]) <= keep, prevNear = i > 0 && Math.hypot(line[i - 1][0], line[i - 1][1]) <= keep;
    if (near) { if (!run.length && i > 0) run.push(line[i - 1]); run.push(p); }
    else if (prevNear) { run.push(p); runs.push(run); run = []; }
  });
  if (run.length > 1) runs.push(run);
  return runs.filter(r => r.length > 1);
}

export function osmScene(osm: NonNullable<StationData['osm']>, geo: Geo, kind: 'under' | 'elevated' | 'surface', platforms: Placed[],
  busNodes: { node: number; x: number; z: number }[]): OsmScene {
  const M = ([lat, lon]: [number, number]): XZ => [(lon - geo.lon0) * geo.kx, (geo.lat0 - lat) * geo.kz];
  const faces: OsmFace[] = [], segs: OsmSeg[] = [], names: GroundName[] = [];
  const outlined = new Set<number>(), tracked = new Set<number>(), berths = new Set<number>();
  const raised = platforms.filter(p => p.y > 0.5);
  const deckY = raised.length ? Math.max(...raised.map(p => p.y - p.h)) : 0;

  // tracks first (platform edges look for them)
  const beds: { a: XZ; b: XZ; y: number }[] = [];
  // overhead wire: the Green Line and the Mattapan trolley everywhere above ground, and the Blue Line's surface run from
  // Airport out to Wonderland (owner 25 Dec); the Blue Line's tunnels are left out with every tunnel below
  const trolley = (name: string, a: XZ) => /green|mattapan|blue/i.test(name)
    || platforms.some(p => /^(Green Line|Mattapan Trolley|Blue Line)$/.test(p.line) && segDist([p.x, p.z], a, a) < 40);
  for (const [form, name, pts] of osm.tracks) {
    for (const run of clip(pts.map(M), TRACK_KEEP_M)) {
      let along = 0;
      for (let k = 0; k + 1 < run.length; k++) {
        const a = run[k], b = run[k + 1], mid: XZ = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
        const nearest = platforms.reduce<{ p: Placed | null; d: number }>((best, p) => {
          const d = segDist([p.x, p.z], a, b); return d < best.d ? { p, d } : best;
        }, { p: null, d: Infinity });
        let y: number;
        if (kind === 'under') {
          // only the tunnels at the platforms, open (the near wall cut away like everything else), at platform level
          if (form !== 'tunnel' || !nearest.p || nearest.d > 25 || dist(mid, [nearest.p.x, nearest.p.z]) > 140) continue;
          y = nearest.p.y - nearest.p.h;
        } else if (form === 'tunnel') continue;
        else if (kind === 'elevated' && (form === 'bridge' || form === 'embankment' || (nearest.p && nearest.p.y > 0.5 && nearest.d < 30))) y = deckY;
        else y = form === 'cutting' ? -4 : 0;
        if (y > 0.5) {
          if (form === 'bridge') faces.push(...slab(a, b, 5.2, y - 1.2, y - 0.02, CONCRETE, CONCRETE, 'deck'));
          else faces.push(...slab(a, b, 6.4, 0, y - 0.02, BANK, BANK_SIDE, 'bank'));
        }
        faces.push({ pts: strip(a, b, 3, y), fill: BED, kind: 'track', n: [0, 1, 0] });
        for (const t of [-0.72, 0.72]) {
          const l = dist(a, b) || 1, qx = -(b[1] - a[1]) / l * t, qz = (b[0] - a[0]) / l * t;
          segs.push({ a: [a[0] + qx, y + 0.12, a[1] + qz], b: [b[0] + qx, y + 0.12, b[1] + qz], stroke: RAIL, width: 1, kind: 'rail' });
        }
        beds.push({ a, b, y });
        // the overhead wire the trolleys draw power from, on poles with arms every ~30 m (above ground only)
        if (form !== 'tunnel' && y > -1 && trolley(name, a)) {
          segs.push({ a: [a[0], y + 5.6, a[1]], b: [b[0], y + 5.6, b[1]], stroke: WIRE, width: 0.9, kind: 'wire' });
          const l = dist(a, b) || 1, px = -(b[1] - a[1]) / l, pz = (b[0] - a[0]) / l;
          for (let t = (30 - along % 30) % 30; t < l; t += 30) {
            const x = a[0] + (b[0] - a[0]) * t / l, z = a[1] + (b[1] - a[1]) * t / l, fx = x + px * 2.6, fz = z + pz * 2.6;
            segs.push({ a: [fx, y, fz], b: [fx, y + 6.1, fz], stroke: POLE, width: 1.6, kind: 'pole' });
            segs.push({ a: [fx, y + 5.9, fz], b: [x, y + 5.9, z], stroke: POLE, width: 1.2, kind: 'pole' });
          }
          along += l;
        }
        for (const p of platforms) if (segDist([p.x, p.z], a, b) < 12 && Math.abs(p.y - p.h - y) < 2) tracked.add(p.node);
      }
    }
  }

  // platforms: the real outline, raised to its floor; yellow along the edges a track runs beside; a canopy if covered
  for (const [covered, bus, , pts] of osm.platforms) {
    const poly = ring(pts.map(M));
    if (poly.length < 3) continue;
    if (bus) {
      faces.push(...prism(poly, 0, 0.2, PLATFORM, PLATFORM_SIDE, 'berth'));
      for (const b of busNodes) if (polyDist([b.x, b.z], poly) < 12) berths.add(b.node);
      continue;
    }
    const mine = platforms.filter(p => polyDist([p.x, p.z], poly) < 8);
    const c = centroid(poly);
    const near = mine.length ? mine : platforms.filter(p => dist([p.x, p.z], c) < 60);
    if (!near.length) continue;                                  // a platform we can't put on a floor: left out
    const y = Math.max(...near.map(p => p.y)), h = near[0].h;
    // Keep the surveyed polygon distinct from the model's readable route-colour slab.
    faces.push(...prism(poly, y - h, y, PLATFORM, PLATFORM_SIDE, 'osm-platform'));
    for (const p of mine) outlined.add(p.node);
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length], m: XZ = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      if (dist(a, b) < 4 || !beds.some(t => Math.abs(t.y - (y - h)) < 2.5 && segDist(m, t.a, t.b) < 4.5)) continue;
      const toward = [c[0] - m[0], c[1] - m[1]], l = Math.hypot(toward[0], toward[1]) || 1, ix = toward[0] / l * 0.45, iz = toward[1] / l * 0.45;
      // chonky: a dark outline under the yellow tactile strip (a double stroke you can tell apart)
      segs.push({ a: [a[0] + ix, y + 0.02, a[1] + iz], b: [b[0] + ix, y + 0.02, b[1] + iz], stroke: '#2b2a28', width: 5, kind: 'edge' });
      segs.push({ a: [a[0] + ix, y + 0.03, a[1] + iz], b: [b[0] + ix, y + 0.03, b[1] + iz], stroke: EDGE, width: 3, kind: 'edge' });
      if (dist(a, b) >= 10) {
        const ox = -toward[0] / l * 2.15, oz = -toward[1] / l * 2.15;
        const color = (mine[0] ?? near[0]).color;
        faces.push(...trainFaces([a[0] + ox, a[1] + oz], [b[0] + ox, b[1] + oz], y - h + 0.25, color));
      }
    }
    if (covered && kind !== 'under') faces.push(...prism(poly, y + 3.2, y + 3.45, CANOPY, CANOPY, 'canopy'));   // no canopies in a tunnel
  }

  // the station building: an open shell at street level (the floor and its far walls)
  for (const [, levels, pts] of osm.buildings) {
    const poly = ring(pts.map(M));
    if (poly.length < 3) continue;
    const top = Math.max(1, levels || 2) * 3.5, [cx, cz] = centroid(poly);
    faces.push({ pts: poly.map(([x, z]) => [x, 0.05, z] as V3), fill: HOUSE, kind: 'house', opacity: 0.5, n: [0, 1, 0] });
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length];
      let nx = b[1] - a[1], nz = -(b[0] - a[0]);
      const l = Math.hypot(nx, nz) || 1; nx /= l; nz /= l;
      if (nx * ((a[0] + b[0]) / 2 - cx) + nz * ((a[1] + b[1]) / 2 - cz) < 0) { nx = -nx; nz = -nz; }
      faces.push({ pts: [[a[0], 0, a[1]], [b[0], 0, b[1]], [b[0], top, b[1]], [a[0], top, a[1]]], fill: HOUSE_WALL, kind: 'house', opacity: 0.45, wall: [nx, nz] });
    }
  }

  // the streets around it, flat on the ground (a sidewalk with a kerb, the road inside), one name each where it passes closest
  const streetSegs: [XZ, XZ][] = [];
  let streetFaceSegments = 0;
  const best = new Map<string, { d: number; at: XZ; dir: XZ }>();
  for (const [name, pts] of osm.streets) {
    for (const run of clip(pts.map(M), STREET_KEEP_M)) {
      for (let k = 0; k + 1 < run.length; k++) {
        const a = run[k], b = run[k + 1], l = dist(a, b);
        if (l < 0.5) continue;
        if (streetFaceSegments++ < 8) {
          faces.push({ pts: strip(a, b, 12, -0.08), fill: 'none', kind: 'street', stroke: KERB, n: [0, 1, 0] });
          faces.push({ pts: strip(a, b, 7.5, -0.06), fill: 'none', kind: 'street', stroke: '#aeb8bd', n: [0, 1, 0] });
        }
        streetSegs.push([a, b]);
        // Keep the street's centerline as a light, explicitly fading stretch. The face is the road surface;
        // this line makes the last quarter readable when the street leaves the dollhouse.
        segs.push({ a: [a[0], -0.01, a[1]], b: [b[0], -0.01, b[1]], stroke: '#7d8588', width: 1.4, kind: 'street', opacity: 0.38 });
        const m: XZ = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], d = Math.hypot(m[0], m[1]);
        if (l > 18 && d > 15 && (!best.has(name) || d < best.get(name)!.d)) best.set(name, { d, at: m, dir: [(b[0] - a[0]) / l, (b[1] - a[1]) / l] });
      }
    }
  }
  for (const [text, b] of best) names.push({ at: [b.at[0], 0, b.at[1]], dir: b.dir, text });

  // street trees on both sidewalks, every ~15 m, kept clear of tracks, platforms, buildings and crossings
  const trees: V3[] = [];
  const outlines = [...osm.platforms, ...osm.buildings.map(b => [0, 0, '', b[2]] as const)].map(p => ring((p[3] as [number, number][]).map(M)));
  for (const [a, b] of streetSegs) {
    if (trees.length >= 15) break;
    const l = dist(a, b);
    if (l < TREE_EVERY_M) continue;
    const ux = (b[0] - a[0]) / l, uz = (b[1] - a[1]) / l;
    for (let t = TREE_EVERY_M / 2; t < l; t += TREE_EVERY_M) for (const sgn of [1, -1]) {
      const q: XZ = [a[0] + ux * t - uz * 5 * sgn, a[1] + uz * t + ux * 5 * sgn];
      if (Math.hypot(q[0], q[1]) > STREET_KEEP_M - 10) continue;
      if (beds.some(r => segDist(q, r.a, r.b) < 13)) continue;
      if (outlines.some(o => o.length > 2 && polyDist(q, o) < 7)) continue;
      if (streetSegs.some(([c, d]) => (c !== a || d !== b) && segDist(q, c, d) < 5.5)) continue;
      if (trees.some(o => Math.hypot(o[0] - q[0], o[2] - q[1]) < 9)) continue;
      trees.push([q[0], 0, q[1]]);
      if (trees.length >= 15) break;
    }
  }
  return { faces, segs, names, outlined, tracked, berths, streets: osm.streets.length > 0, trees: trees.slice(0, 15) };
}
