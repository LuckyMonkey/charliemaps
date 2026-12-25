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
export type OsmSeg = { a: V3; b: V3; stroke: string; width: number; kind: string };
/** A street name laid on the ground: where, which way the street runs (x east, z south), the words. */
export type GroundName = { at: V3; dir: XZ; text: string };
/** A train platform from the MBTA's feed, already placed by model.ts (metres, y = its floor's height). */
export type Placed = { node: number; x: number; z: number; y: number; h: number; line: string };
export type OsmScene = {
  faces: OsmFace[]; segs: OsmSeg[]; names: GroundName[];
  /** platforms whose outline (and canopy) comes from OSM: model.ts draws no box for them */
  outlined: Set<number>;
  /** platforms with OSM track beside them: model.ts draws no bed, rails, deck or bank for them */
  tracked: Set<number>;
  /** bus berths sitting on an OSM busway platform: no made-up pad */
  berths: Set<number>;
  streets: boolean;
};
export type Geo = { lat0: number; lon0: number; kx: number; kz: number };

const PLATFORM = '#f7f6f2', PLATFORM_SIDE = '#c9c6bd', EDGE = '#ffc72c', CANOPY = '#3d4246', BED = '#55524d', RAIL = '#2b2a28';
const CONCRETE = '#bfc3c7', BANK = '#d3cfc4', BANK_SIDE = '#bdb8ab', HOUSE = '#e6e3dc', HOUSE_WALL = '#d5d2ca', STREET = '#e2e4e6';
const TRACK_KEEP_M = 170, STREET_KEEP_M = 150;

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
  for (const [form, , pts] of osm.tracks) {
    for (const run of clip(pts.map(M), TRACK_KEEP_M)) {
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
    faces.push(...prism(poly, y - h, y, PLATFORM, PLATFORM_SIDE, 'platform'));
    for (const p of mine) outlined.add(p.node);
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length], m: XZ = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      if (dist(a, b) < 4 || !beds.some(t => Math.abs(t.y - (y - h)) < 2.5 && segDist(m, t.a, t.b) < 4.5)) continue;
      const toward = [c[0] - m[0], c[1] - m[1]], l = Math.hypot(toward[0], toward[1]) || 1, ix = toward[0] / l * 0.45, iz = toward[1] / l * 0.45;
      segs.push({ a: [a[0] + ix, y + 0.02, a[1] + iz], b: [b[0] + ix, y + 0.02, b[1] + iz], stroke: EDGE, width: 2.5, kind: 'edge' });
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

  // the streets around it, flat on the ground, one name each where it passes closest
  const best = new Map<string, { d: number; at: XZ; dir: XZ }>();
  for (const [name, pts] of osm.streets) {
    for (const run of clip(pts.map(M), STREET_KEEP_M)) {
      for (let k = 0; k + 1 < run.length; k++) {
        const a = run[k], b = run[k + 1], l = dist(a, b);
        if (l < 0.5) continue;
        faces.push({ pts: strip(a, b, 8, -0.06), fill: STREET, kind: 'street', stroke: 'none', n: [0, 1, 0] });
        const m: XZ = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], d = Math.hypot(m[0], m[1]);
        if (l > 18 && d > 15 && (!best.has(name) || d < best.get(name)!.d)) best.set(name, { d, at: m, dir: [(b[0] - a[0]) / l, (b[1] - a[1]) / l] });
      }
    }
  }
  for (const [text, b] of best) names.push({ at: [b.at[0], 0, b.at[1]], dir: b.dir, text });
  return { faces, segs, names, outlined, tracked, berths, streets: osm.streets.length > 0 };
}
