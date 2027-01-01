// The bus plugins' layer on the map (mapOverlay.ts): routes in their own colours, stops, names, and what a tap finds.
import type { Box, MapOverlay, OverlayHit } from '../mapOverlay';
import type { FarLand } from '../staticLayer';
import { simplify } from '../staticLayer';
import type { Kind } from './format';
import type { Loaded } from './store';

type Project = (lat: number, lon: number) => [number, number];
type DrawnRoute = { box: Box; lod: Path2D[]; pts: Float32Array[]; color: string; index: number };
type DrawnStop = { x: number; y: number; name: string; index: number };
type Drawn = { from: Loaded; kind: Kind; dashed: boolean; routes: DrawnRoute[]; stops: DrawnStop[]; box: Box };
export type Opener = { stop: (id: string, stop: number) => void; route: (id: string, route: number) => void };

const INK = '#1d1d1f';
const FONT = '"Helvetica Neue", Helvetica, Arial, sans-serif';
const EMPTY: Box = [Infinity, Infinity, -Infinity, -Infinity];
const grow = (b: Box, x: number, y: number): Box => [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], x), Math.max(b[3], y)];
const join = (a: Box, b: Box): Box => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];
const apart = (a: Box, b: Box) => a[2] < b[0] || a[0] > b[2] || a[3] < b[1] || a[1] > b[3];
/** Intercity stops are towns: always there. A local stop appears with its street. */
const stopFrom = (k: Kind) => (k === 'intercity' ? 0 : 0.05);
const nameFrom = (k: Kind) => (k === 'intercity' ? 0.0022 : 0.5);

export const routeLabel = (r: { short: string; name: string }) => (r.short && r.name && r.name !== r.short ? `${r.short} ${r.name}` : r.short || r.name);

/** Black or white, whichever reads better on the route's own colour. */
export function ink(hex: string): string {
  const [r, g, b] = [1, 3, 5].map(i => { const v = parseInt(hex.slice(i, i + 2), 16) / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.179 ? '#000' : '#fff';
}

function prepare(from: Loaded, project: Project): Drawn {
  let all = EMPTY;
  const routes = from.map.routes.map((r, index): DrawnRoute => {
    let box = EMPTY;
    const pts = r.paths.map(path => {
      const out = new Float32Array(path.length * 2);
      path.forEach(([lat, lon], i) => { const [x, y] = project(lat, lon); out[i * 2] = x; out[i * 2 + 1] = y; box = grow(box, x, y); });
      return out;
    });
    const lod = [0, 15, 80].map(tol => {
      const p = new Path2D();
      for (const a of pts) { const s = simplify(a, tol); p.moveTo(s[0], s[1]); for (let i = 2; i < s.length; i += 2) p.lineTo(s[i], s[i + 1]); }
      return p;
    });
    all = join(all, box);
    return { box, lod, pts, color: r.color, index };
  });
  const stops = from.map.stops.map((s, index) => { const [x, y] = project(s.lat, s.lon); all = grow(all, x, y); return { x, y, name: s.name, index }; });
  return { from, kind: from.manifest.kind, dashed: from.manifest.data.shapes === 'simplified', routes, stops, box: all };
}

function distance(path: Float32Array, px: number, py: number): number {
  let best = Infinity;
  for (let i = 0; i + 3 < path.length; i += 2) {
    const ax = path[i], ay = path[i + 1], dx = path[i + 2] - ax, dy = path[i + 3] - ay, den = dx * dx + dy * dy;
    const t = den ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / den)) : 0;
    best = Math.min(best, (ax + t * dx - px) ** 2 + (ay + t * dy - py) ** 2);
  }
  return Math.sqrt(best);
}

const ready = new WeakMap<Loaded, Drawn>();
export type Focus = { id: string; route: number | null; stop: number | null } | null;

export function busLayer(shown: Loaded[], project: Project, far: FarLand | null, open: Opener, focus: Focus): MapOverlay | null {
  if (!shown.length) return null;
  const list = shown.map(p => { let d = ready.get(p); if (!d) { d = prepare(p, project); ready.set(p, d); } return d; });
  const width = (scale: number, kind: Kind) => { const z = Math.log2(scale / 0.01); return (kind === 'intercity' ? 1.8 : 1.3) + 2 * Math.max(0, Math.min(1, z / 5)); };
  const lit = (d: Drawn, route: number) => focus?.id === d.from.manifest.id && focus.route === route;
  let kept: { s: DrawnStop; dx: number; dy: number; align: CanvasTextAlign; font: string }[] = [];

  return {
    box: list.reduce((b, d) => join(b, d.box), EMPTY),
    far,
    draw(ctx, view, scale) {
      const lod = scale < 0.006 ? 2 : scale < 0.06 ? 1 : 0;
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      for (const top of [false, true]) for (const d of list) {
        if (apart(d.box, view)) continue;
        const w = width(scale, d.kind);
        for (const r of d.routes) {
          if (lit(d, r.index) !== top || apart(r.box, view)) continue;
          ctx.setLineDash([]);
          ctx.strokeStyle = '#fff'; ctx.lineWidth = (w + (top ? 6 : 1.6)) / scale; ctx.stroke(r.lod[lod]);
          if (d.dashed) ctx.setLineDash([7 / scale, 5 / scale]);
          ctx.strokeStyle = r.color; ctx.lineWidth = (w + (top ? 2.5 : 0)) / scale; ctx.stroke(r.lod[lod]);
        }
      }
      ctx.setLineDash([]);
      for (const d of list) {
        if (apart(d.box, view) || scale < stopFrom(d.kind)) continue;
        const r = (d.kind === 'intercity' ? 3.4 : Math.min(3.8, 1.6 + Math.log2(scale / 0.05) * 0.7)) / scale;
        ctx.fillStyle = '#fff'; ctx.strokeStyle = d.from.manifest.color; ctx.lineWidth = r * 0.5;
        const taken = new Set<string>(), cell = 7 / scale;
        for (const s of d.stops) {
          const on = focus?.id === d.from.manifest.id && focus.stop === s.index;
          if (s.x < view[0] || s.x > view[2] || s.y < view[1] || s.y > view[3]) continue;
          const key = `${Math.floor(s.x / cell)},${Math.floor(s.y / cell)}`;
          if (taken.has(key) && !on) continue;
          taken.add(key);
          ctx.beginPath(); ctx.arc(s.x, s.y, on ? 7 / scale : r, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        }
      }
    },
    labels(ctx, toScreen, view, scale, taken) {
      ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
      const paint = (s: DrawnStop, x: number, y: number, align: CanvasTextAlign, font: string) => {
        ctx.font = font; ctx.textAlign = align; ctx.lineWidth = 3.4; ctx.strokeStyle = 'rgba(251,250,246,0.94)'; ctx.strokeText(s.name, x, y);
        ctx.fillStyle = INK; ctx.fillText(s.name, x, y);
      };
      if (!taken) { for (const k of kept) { const [x, y] = toScreen(k.s.x, k.s.y); paint(k.s, x + k.dx, y + k.dy, k.align, k.font); } return; }
      kept = [];
      const used = [...taken], names = new Set<string>();
      const free = (b: number[]) => !used.some(p => b[0] < p[2] && b[2] > p[0] && b[1] < p[3] && b[3] > p[1]);
      for (const d of list) {
        if (scale < nameFrom(d.kind) || apart(d.box, view)) continue;
        const size = d.kind === 'intercity' ? 12 : 11, font = `600 ${size}px ${FONT}`;
        ctx.font = font;
        for (const s of d.stops) {
          if (kept.length > 260) return;
          if (s.x < view[0] || s.x > view[2] || s.y < view[1] || s.y > view[3]) continue;
          const [x, y] = toScreen(s.x, s.y), key = `${s.name}|${Math.round(x / 40)}|${Math.round(y / 40)}`;
          if (names.has(key)) continue; // two companies at one station: one name
          const w = ctx.measureText(s.name).width;
          for (const [dx, dy, align] of [[8, 0, 'left'], [-8, 0, 'right'], [0, -13, 'center'], [0, 13, 'center']] as [number, number, CanvasTextAlign][]) {
            const left = align === 'left' ? x + dx : align === 'right' ? x + dx - w : x - w / 2, b = [left - 2, y + dy - size * 0.62, left + w + 2, y + dy + size * 0.62];
            if (!free(b)) continue;
            used.push(b); names.add(key); kept.push({ s, dx, dy, align, font }); paint(s, x + dx, y + dy, align, font);
            break;
          }
        }
      }
    },
    hits(x, y, radius, scale) {
      const stops: (OverlayHit & { d: number })[] = [], routes: (OverlayHit & { d: number })[] = [], reach = (radius + 3) / scale;
      for (const d of list) {
        const m = d.from.manifest;
        if (apart(d.box, [x - reach, y - reach, x + reach, y + reach])) continue;
        if (scale >= stopFrom(d.kind)) for (const s of d.stops) {
          const far2 = Math.hypot(s.x - x, s.y - y);
          if (far2 <= reach) stops.push({ kind: 'other', id: `${m.id}/s${s.index}`, name: s.name, detail: m.name, pill: m.short, color: m.color, text: ink(m.color), open: () => open.stop(m.id, s.index), d: far2 });
        }
        for (const r of d.routes) {
          if (apart(r.box, [x - reach, y - reach, x + reach, y + reach])) continue;
          const near = Math.min(...r.pts.map(p => distance(p, x, y)));
          if (near <= radius / scale) routes.push({ kind: 'other', id: `${m.id}/r${r.index}`, name: routeLabel(d.from.map.routes[r.index]), detail: m.name, pill: m.short, color: r.color, text: ink(r.color), open: () => open.route(m.id, r.index), d: near });
        }
      }
      return (stops.length ? stops : routes).sort((a, b) => a.d - b.d).slice(0, 8);
    },
  };
}
