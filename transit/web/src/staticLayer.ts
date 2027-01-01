// The static map layer: land, water and every route, drawn for one camera. Shared by the render
// worker (OffscreenCanvas, off the main thread) and the main-thread fallback. No DOM here.

export type GeoLine = { index: number; mode: string; color: string; frequent: boolean; paths: Float32Array[] };
/** Logan Airport in world metres: terminals, other buildings, its own roads (main or not) and the runways. */
export type Airport = { terminals: Float32Array[][]; buildings: Float32Array[][]; roads: { main: boolean; pts: Float32Array }[]; runways: Float32Array[] };
/** Plain land further out than the detailed map, drawn only outside `inside` (the detailed map's own box). */
export type FarLand = { land: Float32Array[]; water: Float32Array[]; borders: Float32Array[]; inside: [number, number, number, number] };
export type Geometry = { lines: GeoLine[]; land: Float32Array[]; water: Float32Array[][]; airport?: Airport | null; far?: FarLand | null };
export type PaintParams = {
  cx: number; cy: number; scale: number; w: number; h: number; dpr: number;
  layers: string[]; big: boolean; base: boolean;
};

type Chunk = { path: Path2D; x0: number; y0: number; x1: number; y1: number };
/** Simplification tolerance (m) per level of detail: street, city, region. */
const LOD_TOL = [0, 12, 60];
export const COLORS = { water: '#cfe4f1', land: '#fbfaf6', bus: '#FFC72C', busCase: '#c99700', runway: '#e4e3de', road: '#dcdad3', building: '#ded8ca', terminal: '#cfc3ab', terminalEdge: '#8f8267' };
const layerOf = (mode: string) => (mode === 'bus' ? 'bus' : mode === 'rail' ? 'rail' : mode === 'ferry' ? 'ferry' : 'subway');

export function simplify(pts: Float32Array, tol: number): Float32Array {
  const n = pts.length / 2;
  if (n < 3 || tol <= 0) return pts;
  const keep = new Uint8Array(n);
  keep[0] = keep[n - 1] = 1;
  const stack: number[] = [0, n - 1];
  const tol2 = tol * tol;
  while (stack.length) {
    const b = stack.pop() as number, a = stack.pop() as number;
    const ax = pts[a * 2], ay = pts[a * 2 + 1], dx = pts[b * 2] - ax, dy = pts[b * 2 + 1] - ay;
    const den = dx * dx + dy * dy;
    let worst = -1, idx = -1;
    for (let i = a + 1; i < b; i++) {
      const px = pts[i * 2], py = pts[i * 2 + 1];
      const t = den ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / den)) : 0;
      const d = (px - ax - t * dx) ** 2 + (py - ay - t * dy) ** 2;
      if (d > worst) { worst = d; idx = i; }
    }
    if (worst > tol2) { keep[idx] = 1; stack.push(a, idx, idx, b); }
  }
  let m = 0;
  for (let i = 0; i < n; i++) if (keep[i]) m++;
  const out = new Float32Array(m * 2);
  for (let i = 0, j = 0; i < n; i++) if (keep[i]) { out[j++] = pts[i * 2]; out[j++] = pts[i * 2 + 1]; }
  return out;
}

function chunkPath(pts: Float32Array): Chunk[] {
  const out: Chunk[] = [];
  const n = pts.length / 2;
  const STEP = 40;
  for (let start = 0; start < n - 1; start += STEP) {
    const end = Math.min(n - 1, start + STEP);
    const path = new Path2D();
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = start; i <= end; i++) {
      const x = pts[i * 2], y = pts[i * 2 + 1];
      if (i === start) path.moveTo(x, y); else path.lineTo(x, y);
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    out.push({ path, x0, y0, x1, y1 });
  }
  return out;
}

function ring(p: Path2D, pts: Float32Array) {
  if (pts.length < 6) return;
  p.moveTo(pts[0], pts[1]);
  for (let i = 2; i < pts.length; i += 2) p.lineTo(pts[i], pts[i + 1]);
  p.closePath();
}

function open(p: Path2D, pts: Float32Array) {
  p.moveTo(pts[0], pts[1]);
  for (let i = 2; i < pts.length; i += 2) p.lineTo(pts[i], pts[i + 1]);
}

export class StaticPainter {
  private lines: (GeoLine & { chunks: Chunk[][] })[];
  private bus: Chunk[][] = [[], [], []];
  private busFrequent: Chunk[][] = [[], [], []];
  private land: [Path2D, Path2D] | null = null;
  private water: Path2D | null = null;
  private airport: { terminals: Path2D; buildings: Path2D; main: Path2D; minor: Path2D; runways: Path2D } | null = null;
  private far: { land: Path2D; water: Path2D; borders: Path2D; outside: Path2D } | null = null;
  private vp: [number, number, number, number] = [0, 0, 0, 0];
  private ctx!: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D;
  private scale = 1;
  private big = false;

  constructor(g: Geometry) {
    this.lines = g.lines.map(l => {
      const chunks = LOD_TOL.map(tol => l.paths.flatMap(p => chunkPath(simplify(p, tol))));
      if (l.mode === 'bus') chunks.forEach((c, i) => (l.frequent ? this.busFrequent : this.bus)[i].push(...c));
      return { ...l, chunks };
    });
    if (g.land.length) {
      const fine = new Path2D(), coarse = new Path2D();
      for (const r of g.land) { ring(fine, r); ring(coarse, simplify(r, 90)); }
      this.land = [fine, coarse];
      this.water = new Path2D();
      for (const body of g.water) for (const r of body) ring(this.water, r);
    }
    if (g.far) {
      const land = new Path2D(), water = new Path2D(), borders = new Path2D(), outside = new Path2D();
      for (const r of g.far.land) ring(land, r);
      for (const r of g.far.water) ring(water, r);
      for (const b of g.far.borders) { borders.moveTo(b[0], b[1]); for (let i = 2; i < b.length; i += 2) borders.lineTo(b[i], b[i + 1]); }
      const [x0, y0, x1, y1] = g.far.inside;
      outside.rect(-3e6, -3e6, 6e6, 6e6); outside.rect(x0, y0, x1 - x0, y1 - y0);
      this.far = { land, water, borders, outside };
    }
    if (g.airport) {
      const [terminals, buildings, main, minor, runways] = [new Path2D(), new Path2D(), new Path2D(), new Path2D(), new Path2D()];
      for (const t of g.airport.terminals) for (const r of t) ring(terminals, r);
      for (const b of g.airport.buildings) for (const r of b) ring(buildings, r);
      for (const r of g.airport.roads) open(r.main ? main : minor, r.pts);
      for (const r of g.airport.runways) open(runways, r);
      this.airport = { terminals, buildings, main, minor, runways };
    }
  }

  /** The airport sits under every line: quiet shapes, the terminals a little stronger. Runways first, buildings when they have a size. */
  private paintAirport(ctx: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D, s: number) {
    const a = this.airport;
    if (!a || s < 0.012) return;
    ctx.strokeStyle = COLORS.runway; ctx.lineWidth = Math.max(46, 1.5 / s); ctx.lineCap = 'butt'; ctx.stroke(a.runways); ctx.lineCap = 'round';
    if (s < 0.03) return;
    ctx.strokeStyle = COLORS.road;
    ctx.lineWidth = Math.max(8, 1 / s); ctx.stroke(a.minor);
    ctx.lineWidth = Math.max(12, 1.4 / s); ctx.stroke(a.main);
    ctx.fillStyle = COLORS.building; ctx.fill(a.buildings, 'evenodd');
    ctx.fillStyle = COLORS.terminal; ctx.fill(a.terminals, 'evenodd');
    ctx.strokeStyle = COLORS.terminalEdge; ctx.lineWidth = 1 / s; ctx.stroke(a.terminals);
  }

  private width(px: number) { return (this.big ? px * 1.35 : px) / this.scale; }

  private stroke(list: Chunk[]) {
    const [x0, y0, x1, y1] = this.vp;
    for (const c of list) {
      if (c.x1 < x0 || c.x0 > x1 || c.y1 < y0 || c.y0 > y1) continue;
      this.ctx.stroke(c.path);
    }
  }

  paint(ctx: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D, p: PaintParams) {
    this.ctx = ctx;
    this.scale = p.scale;
    this.big = p.big;
    const s = p.scale, dpr = p.dpr;
    const layers = new Set(p.layers);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = p.base && this.land ? COLORS.water : COLORS.land;
    ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    ctx.setTransform(dpr * s, 0, 0, dpr * s, dpr * (p.w / 2 - p.cx * s), dpr * (p.h / 2 - p.cy * s));
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const pad = 12 / s;
    this.vp = [p.cx - p.w / 2 / s - pad, p.cy - p.h / 2 / s - pad, p.cx + p.w / 2 / s + pad, p.cy + p.h / 2 / s + pad];
    const lod = s < 0.012 ? 2 : s < 0.06 ? 1 : 0;
    if (p.base && this.land && this.far) {
      ctx.save();
      ctx.clip(this.far.outside, 'evenodd');
      ctx.fillStyle = COLORS.land; ctx.fill(this.far.land, 'evenodd');
      ctx.fillStyle = COLORS.water; ctx.fill(this.far.water, 'nonzero');
      ctx.restore();
      ctx.strokeStyle = '#b9b4a6'; ctx.lineWidth = this.width(1); ctx.setLineDash([this.width(5), this.width(4)]);
      ctx.stroke(this.far.borders); ctx.setLineDash([]);
    }
    if (p.base && this.land) {
      ctx.fillStyle = COLORS.land;
      ctx.fill(lod === 2 ? this.land[1] : this.land[0], 'evenodd');
      ctx.fillStyle = COLORS.water;
      if (this.water) ctx.fill(this.water, 'nonzero');
      this.paintAirport(ctx, s);
    }
    const z = Math.log2(s / 0.01);
    const lerp = (a: number, b: number, from: number, to: number) => a + (b - a) * Math.max(0, Math.min(1, (z - from) / (to - from)));

    if (layers.has('bus')) {
      const wBus = lerp(0.7, 2.6, 0, 6);
      if (z > 2.5) {
        ctx.strokeStyle = COLORS.busCase;
        ctx.lineWidth = this.width(wBus + 1.2); this.stroke(this.bus[lod]);
        ctx.lineWidth = this.width(wBus * 1.5 + 1.2); this.stroke(this.busFrequent[lod]);
      }
      ctx.strokeStyle = COLORS.bus;
      ctx.lineWidth = this.width(wBus); this.stroke(this.bus[lod]);
      ctx.lineWidth = this.width(wBus * 1.5); this.stroke(this.busFrequent[lod]);
    }
    if (layers.has('ferry')) {
      ctx.setLineDash([this.width(6), this.width(5)]);
      for (const l of this.lines) if (l.mode === 'ferry') this.line(l, lerp(1.4, 3, 0, 5), lod);
      ctx.setLineDash([]);
    }
    if (layers.has('rail')) {
      const wr = lerp(2, 5.5, 0, 5);
      for (const l of this.lines) if (l.mode === 'rail') this.line(l, wr, lod);
    }
    if (layers.has('subway')) {
      const wSub = lerp(3.2, 8.5, 0, 5);
      const casing = Math.max(1.2, wSub * 0.28);
      ctx.strokeStyle = COLORS.land;
      for (const l of this.lines) {
        if (layerOf(l.mode) !== 'subway') continue;
        ctx.lineWidth = this.width(subwayWidth(l.mode, wSub) + casing * 2);
        this.stroke(l.chunks[lod]);
      }
      for (const l of this.lines) if (l.mode === 'silver') this.line(l, subwayWidth(l.mode, wSub), lod);
      for (const l of this.lines) if (l.mode === 'mattapan' || l.mode === 'subway') this.line(l, subwayWidth(l.mode, wSub), lod);
    }
  }

  private line(l: GeoLine & { chunks: Chunk[][] }, px: number, lod: number) {
    this.ctx.strokeStyle = l.color;
    this.ctx.lineWidth = this.width(px);
    this.stroke(l.chunks[lod]);
  }
}

export function subwayWidth(mode: string, w: number) {
  if (mode === 'mattapan') return w * 0.62;
  if (mode === 'silver') return w * 0.72;
  return w;
}
