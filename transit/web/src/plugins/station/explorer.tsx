// The in-station explorer (docs/STATIONS.md, "Explorer"): a layered dollhouse of the station drawn as SVG. The street
// on top as an outline with the entrances, the floors below with their far walls standing (the near ones cut away),
// platforms with their tracks, stairs, escalators and elevator shafts between floors, and the walk you pick drawn
// through all of it. Drag to turn it, pinch or scroll to zoom, two fingers (or right-drag) to move it.
//
// Cheap on purpose: no WebGL and no animation loop. The model is built once (model.ts); a redraw is one projection and
// one sort of a few hundred flat shapes, and happens only when the view or the walk changes.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import './explorer.css';
import { loadStation } from './data';
import { buildModel, faceShown, ISO, platformLabel, pointAlong, project, walkFractions, type Glyph, type Model, type TrackHints, type V3, type View } from './model';
import { findPlatform, lineWord, shortestWalk, walkSteps, type StationData } from './route';

/** Code points in the station glyph font (tools/make-station-glyphs.py). */
const GLYPH: Record<Glyph, string> = {
  elevator: '\ue000', escalator: '\ue001', stairs: '\ue002', faregate: '\ue003', entrance: '\ue004', train: '\ue005', exit: '\ue006',
};
const EL_MIN = 0.12, EL_MAX = 1.5, ZOOM_MIN = 0.4, ZOOM_MAX = 8;
const TOOLS_W = 46;   // the round tool buttons down the right edge, in scene units: signs keep clear of them

/** The fixed scene (owner 25 Dec: "fixed aspect ratios and fixed scenes"): every station is drawn into the same square,
 * from the same isometric view, framed once around its shapes and pins, and the square is scaled as a whole to the
 * screen. A pin, a sign and a bus stop keep the same proportions on a phone and on a desk. */
const SCENE = 560;
function frame(model: Model) {
  // framed on where people go (the pins and the floors); long platform ends may run off the sides, a pan away
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  const add = (p: V3) => { const q = project(p, ISO, model.center); x0 = Math.min(x0, q[0]); x1 = Math.max(x1, q[0]); y0 = Math.min(y0, q[1]); y1 = Math.max(y1, q[1]); };
  for (const m of model.marks) add(m.at);
  for (const f of model.faces) if (f.kind === 'floor' || f.kind === 'house') for (const p of f.pts) add(p);
  if (!Number.isFinite(x0)) for (const f of model.faces) for (const p of f.pts) add(p);
  // never tighter than a 60 m square around the middle, so a two-pin stop doesn't fill the screen with one pin
  const mid = project(model.center, ISO, model.center), half = 30;
  x0 = Math.min(x0, mid[0] - half); x1 = Math.max(x1, mid[0] + half); y0 = Math.min(y0, mid[1] - half * 0.5); y1 = Math.max(y1, mid[1] + half * 0.5);
  const scale = Math.min((SCENE - 60 - TOOLS_W) / Math.max(1, x1 - x0), (SCENE - 80) / Math.max(1, y1 - y0));
  return { scale, ox: -(x0 + x1) / 2 * scale - TOOLS_W / 2, oy: -(y0 + y1) / 2 * scale + 6 };
}
type Hit = { node: number; x: number; y: number; label: string };
const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

type Props = {
  station: string; title: string; hints?: TrackHints;
  /** Optional walk to show first: from a platform (line word + toward) to another, maybe in a neighbouring station. */
  fromLine?: string; fromToward?: string; toStation?: string; toLine?: string; toToward?: string;
};

/** The walk shown when the explorer opens: the given platforms, else a change between two lines, else in from the street. */
function firstWalk(data: StationData, p: Props): [number, number] {
  if (p.fromLine && p.toLine) {
    const a = findPlatform(data, p.station, p.fromLine, p.fromToward ?? ''), b = findPlatform(data, p.toStation || p.station, p.toLine, p.toToward ?? '');
    if (a >= 0 && b >= 0) return [a, b];
  }
  const here = data.nodes.map((n, i) => [n, i] as const).filter(([n]) => n[8] === p.station);
  // trains first: a bus berth is never the default start
  const platforms = here.filter(([n]) => n[3] === 'platform' && n[4] && n[4] !== 'Bus'), lines = [...new Set(platforms.map(([n]) => n[4]))];
  if (lines.length >= 2) return [platforms.find(([n]) => n[4] === lines[0])![1], platforms.find(([n]) => n[4] === lines[1])![1]];
  const entrance = here.find(([n]) => n[3] === 'entrance') ?? data.nodes.map((n, i) => [n, i] as const).find(([n]) => n[3] === 'entrance');
  const platform = platforms[0] ?? data.nodes.map((n, i) => [n, i] as const).find(([n]) => n[3] === 'platform');
  return [entrance?.[1] ?? 0, platform?.[1] ?? 0];
}

export default function Explorer(props: Props) {
  const [data, setData] = useState<StationData | null | undefined>(undefined);
  useEffect(() => { let alive = true; setData(undefined); void loadStation(props.station).then(d => { if (alive) setData(d); }); return () => { alive = false; }; }, [props.station]);
  if (data === undefined) return <p className="muted cm-st-none">Loading the station…</p>;
  if (data === null) return <p className="muted cm-st-none">No station map for {props.title} yet.</p>;
  return <Dollhouse key={props.station} data={data} {...props} />;
}

function Dollhouse({ data, ...props }: Props & { data: StationData }) {
  const [[from, to], setWalk] = useState<[number, number]>(() => firstWalk(data, props));
  const [stepFree, setStepFree] = useState(false);
  const [spread, setSpread] = useState(false);
  const [lit, setLit] = useState(-1);
  const [walkways, setWalkways] = useState(false);          // the estimated hallway web: off unless asked (clean lines)
  const indoors = data.edges.length > 0;
  const model = useMemo<Model>(() => buildModel(data, props.hints ?? {}, spread ? 1.8 : 1), [data, props.hints, spread]);
  const path = useMemo(() => shortestWalk(data, from, to, stepFree), [data, from, to, stepFree]);
  const steps = useMemo(() => path ? walkSteps(data, from, path, walkFractions(data, model.pos, path)) : [], [data, from, path, model]);
  const stepAt = useMemo(() => steps.map(s => pointAlong(data, model.pos, path ?? [], from, s.at)), [steps, data, model, path, from]);

  const svgRef = useRef<SVGSVGElement>(null);
  const view = useRef<View & { zoom: number; px: number; py: number }>({ ...ISO, zoom: 1, px: 0, py: 0 });
  const queued = useRef(0);
  // the starting fit: the drawing's box at the isometric view, worked out once per model (so turning doesn't jump)
  const fit = useRef<{ model: Model; scale: number; ox: number; oy: number } | null>(null);
  const hits = useRef<Hit[]>([]);                    // the pins as last drawn, for a tap to choose one
  const [pick, setPick] = useState<Hit | null>(null);
  const picking = useRef(false);

  const draw = useCallback(() => {
    queued.current = 0;
    const svg = svgRef.current;
    if (!svg) return;
    const W = SCENE, H = SCENE, v = view.current;
    if (!fit.current || fit.current.model !== model) fit.current = { model, ...frame(model) };
    hits.current = [];
    const scale = fit.current.scale * v.zoom, ox = fit.current.ox * v.zoom, oy = fit.current.oy * v.zoom;
    const P = (p: V3) => { const q = project(p, v, model.center); return [W / 2 + v.px + ox + q[0] * scale, H / 2 + v.py + oy + q[1] * scale, q[2]] as const; };
    const xy = (p: V3) => { const q = P(p); return `${q[0].toFixed(1)},${q[1].toFixed(1)}`; };
    const items: [number, string][] = [];
    for (const f of model.faces) {
      if (!faceShown(f, v)) continue;
      let depth = 0;
      const pts = f.pts.map(p => { const q = P(p); depth += q[2]; return `${q[0].toFixed(1)},${q[1].toFixed(1)}`; });
      const stroke = f.stroke ?? (f.kind === 'ground' ? '#7d8c74' : '#2a2925');
      // the streets lie under everything (they are the ground the station stands on)
      const under = f.kind === 'street' ? -1e9 : 0;
      items.push([under + depth / f.pts.length, `<polygon points="${pts.join(' ')}" fill="${f.fill}"${f.opacity ? ` fill-opacity="${f.opacity}"` : ''} stroke="${stroke}"${stroke === 'none' ? '' : ` stroke-width="${f.kind === 'ground' ? 1.2 : 1}"`}${f.dash ? ' stroke-dasharray="6 4"' : ''}/>`]);
    }
    for (const s of model.segs) {
      if (s.kind === 'hall' && !walkways) continue;
      const a = P(s.a), b = P(s.b);
      items.push([(a[2] + b[2]) / 2 + 0.01, `<line x1="${a[0].toFixed(1)}" y1="${a[1].toFixed(1)}" x2="${b[0].toFixed(1)}" y2="${b[1].toFixed(1)}" stroke="${s.stroke}" stroke-width="${s.width}"${s.dash ? ' stroke-dasharray="3 3"' : ''}/>`]);
    }
    items.sort((a, b) => a[0] - b[0]);
    const out = items.map(i => i[1]);

    // the walk, on top of everything (an x-ray line), with arrows along it
    if (path && path.length) {
      const pts = [xy(model.pos[from]), ...path.map(ei => xy(model.pos[data.edges[ei][1]]))].join(' ');
      out.push(`<polyline points="${pts}" class="cm-ex-halo"/><polyline points="${pts}" class="cm-ex-walk" marker-mid="url(#cm-ex-arrow)"/>`);
    }
    // pins (owner 25 Dec: small circles, nothing on stilts): a white disc with a dark ring (the T's proportions) and the
    // glyph inside, sitting on its spot; pins that share a spot step sideways. Off screen: no pin, no sign.
    type Sign = { x: number; y: number; text: string; cls: string; w: number; color?: string; pin: number; rank: number };
    const signs: Sign[] = [], pinBoxes: [number, number, number, number][] = [];
    const r = Math.max(7, Math.min(12, 9 * Math.sqrt(v.zoom)));
    for (const m of model.marks) {
      const berth = m.kind === 'berth', big = m.kind === 'platform' || m.kind === 'entrance', onWalk = m.node === from || m.node === to;
      const rr = big ? r : berth ? r * 0.75 : r * 0.6;
      let [x] = P(m.at);
      const y = P(m.at)[1];
      if (x < -rr || x > W + rr || y < -rr || y > H + rr) continue;
      if (big || berth) {
        for (let k = 1; k < 12 && pinBoxes.some(q => Math.abs((q[0] + q[2]) / 2 - x) < rr * 2 && Math.abs((q[1] + q[3]) / 2 - y) < rr * 2); k++) x += (k % 2 ? k : -k) * rr * 2.1;
        hits.current.push({ node: m.node, x, y, label: m.label });
      }
      pinBoxes.push([x - rr, y - rr, x + rr, y + rr]);
      const ring = m.kind === 'platform' || berth ? m.color : '#1d1d1b';
      out.push(`<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${rr.toFixed(1)}" fill="#fff" stroke="${ring}" stroke-width="${(rr * 0.26).toFixed(1)}"/>`
        + `<text x="${x.toFixed(1)}" y="${(y + rr * 0.42).toFixed(1)}" class="cm-ex-glyph" font-size="${(rr * 1.15).toFixed(1)}" fill="${ring}">${GLYPH[m.glyph]}</text>`);
      // signs only for what matters: the walk's two ends, then train platforms (they say which way), then entrances;
      // bus berths once zoomed in; elevators and gates never (their pin says it)
      if (!m.label || !(big || berth) || (berth && !onWalk && v.zoom < 1.6)) continue;
      const plat = m.kind === 'platform' || berth, fs = plat ? 15 : 13;
      signs.push({ x: x + rr + 4, y, text: m.label, cls: plat ? (onWalk ? 'cm-ex-sign on' : 'cm-ex-sign') : (onWalk ? 'cm-ex-sign small on' : 'cm-ex-sign small'),
        w: m.label.length * fs * 0.58 + 10 + (plat ? 16 : 0), color: plat ? m.color : undefined, pin: rr + 4,
        rank: onWalk ? 0 : m.kind === 'platform' ? 1 : m.kind === 'entrance' ? 2 : 3 });
    }
    // start and end of the walk, then the numbered steps
    if (path) {
      const a = P(model.pos[from]), b = P(model.pos[to]);
      out.push(`<circle cx="${a[0].toFixed(1)}" cy="${a[1].toFixed(1)}" r="5" class="cm-ex-start"/><circle cx="${b[0].toFixed(1)}" cy="${b[1].toFixed(1)}" r="5" class="cm-ex-end"/>`);
      stepAt.forEach((p, k) => {
        if (k === 0 || k === stepAt.length - 1) return;
        const [x, y] = P(p);
        out.push(`<g class="cm-ex-step${k === lit ? ' on' : ''}"><circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${k === lit ? 11 : 8.5}"/><text x="${x.toFixed(1)}" y="${(y + 4).toFixed(1)}">${k + 1}</text></g>`);
      });
    }
    // placing words: never over a pin, another word, the tools or the edge
    const placed: [number, number, number, number][] = [...pinBoxes];
    const free = (q: [number, number, number, number]) => q[0] >= 2 && q[1] >= 2 && q[2] <= W - 2 && q[3] <= H - 2
      && !(q[2] > W - TOOLS_W && q[1] < 200) && !placed.some(o => q[0] < o[2] && q[2] > o[0] && q[1] < o[3] && q[3] > o[1]);
    // floor names first, at each floor's west corner
    for (const l of model.levels) {
      const [x, y] = P(l.anchor), w = l.name.length * 8.4, q: [number, number, number, number] = [x - 6 - w, y - 13, x - 6, y + 4];
      if (!free(q)) continue;
      placed.push(q);
      out.push(`<text x="${(x - 6).toFixed(1)}" y="${y.toFixed(1)}" class="${l.street ? 'cm-ex-l level street' : 'cm-ex-l level'}" text-anchor="end">${esc(l.name)}</text>`);
    }
    // street names (OpenStreetMap) along their street, kept upright, only where they fit: they say what you're looking at
    for (const nm of model.names) {
      const a = P(nm.at), b = P([nm.at[0] + nm.dir[0] * 10, 0, nm.at[2] + nm.dir[1] * 10]);
      if (a[0] < 0 || a[0] > W || a[1] < 0 || a[1] > H) continue;
      let deg = Math.atan2(b[1] - a[1], b[0] - a[0]) * 180 / Math.PI;
      if (deg > 90) deg -= 180; else if (deg < -90) deg += 180;
      const w = nm.text.length * 7.2, rad = deg * Math.PI / 180, hw = Math.abs(Math.cos(rad)) * w / 2 + 6, hh = Math.abs(Math.sin(rad)) * w / 2 + 7;
      const q: [number, number, number, number] = [a[0] - hw, a[1] - hh, a[0] + hw, a[1] + hh];
      if (!free(q)) continue;
      placed.push(q);
      out.push(`<text x="${a[0].toFixed(1)}" y="${a[1].toFixed(1)}" class="cm-ex-street" transform="rotate(${deg.toFixed(1)} ${a[0].toFixed(1)} ${a[1].toFixed(1)})">${esc(nm.text)}</text>`);
    }
    // then the signs by rank: right of the pin, else left of it, else left out (the pin still shows)
    signs.sort((p1, p2) => p1.rank - p2.rank);
    for (const l of signs) {
      const small = l.cls.includes('small'), hgt = small ? 19 : 22, top = l.y - hgt / 2;
      let x0 = l.x, q: [number, number, number, number] = [x0, top, x0 + l.w, top + hgt];
      if (!free(q)) { x0 = l.x - 2 * l.pin - l.w; q = [x0, top, x0 + l.w, top + hgt]; if (!free(q)) continue; }
      placed.push(q);
      out.push(`<g class="${l.cls}"><rect x="${x0.toFixed(1)}" y="${top.toFixed(1)}" width="${l.w.toFixed(1)}" height="${hgt}" rx="2.5" class="plate"/>`
        + (l.color ? `<rect x="${(x0 + 4).toFixed(1)}" y="${(top + 4).toFixed(1)}" width="12" height="${hgt - 8}" fill="${l.color}" class="block"/>` : '')
        + `<text x="${(x0 + (l.color ? 21 : 5)).toFixed(1)}" y="${(top + hgt / 2 + (small ? 4.5 : 5.2)).toFixed(1)}">${esc(l.text)}</text></g>`);
    }
    // a compass in the corner, turning with the view: which way is north
    {
      const o = P(model.center), nn = P([model.center[0], model.center[1], model.center[2] - 10]);
      let dx = nn[0] - o[0], dy = nn[1] - o[1];
      const l = Math.hypot(dx, dy) || 1; dx /= l; dy /= l;
      const cx = 26, cy = H - 26, len = 13, px = -dy * 4.5, py = dx * 4.5;
      out.push(`<g class="cm-ex-compass"><circle cx="${cx}" cy="${cy}" r="17"/>`
        + `<path d="M${(cx + dx * len).toFixed(1)},${(cy + dy * len).toFixed(1)} L${(cx + px).toFixed(1)},${(cy + py).toFixed(1)} L${(cx - px).toFixed(1)},${(cy - py).toFixed(1)} Z" class="n"/>`
        + `<path d="M${(cx - dx * len).toFixed(1)},${(cy - dy * len).toFixed(1)} L${(cx + px).toFixed(1)},${(cy + py).toFixed(1)} L${(cx - px).toFixed(1)},${(cy - py).toFixed(1)} Z" class="s"/>`
        + `<text x="${(cx + dx * (len + 11)).toFixed(1)}" y="${(cy + dy * (len + 11) + 4).toFixed(1)}">N</text></g>`);
    }
    svg.innerHTML = `<defs><marker id="cm-ex-arrow" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="5" markerHeight="5" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#fff"/></marker></defs>${out.join('')}`;
  }, [model, path, from, to, data, stepAt, lit, walkways]);

  const redraw = useCallback(() => { if (!queued.current) queued.current = requestAnimationFrame(draw); }, [draw]);
  useEffect(() => { draw(); }, [draw]);

  // turning, zooming and moving: pointer events, wheel, keys; a redraw at most once a frame
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const down = new Map<number, { x: number; y: number }>();
    let pan = false, tapFrom: { id: number; x: number; y: number } | null = null, moved = 0;
    const k = () => SCENE / (svg.clientWidth || SCENE);   // screen pixels to scene units
    const unpick = () => { if (picking.current) { picking.current = false; setPick(null); } };
    const tap = (e: PointerEvent) => {
      const rect = svg.getBoundingClientRect(), kk = SCENE / (rect.width || SCENE);
      const sx = (e.clientX - rect.left) * kk, sy = (e.clientY - rect.top) * kk;
      let best: Hit | null = null, bestD = 44;
      for (const h of hits.current) { const d = Math.hypot(h.x - sx, h.y - sy); if (d < bestD) { bestD = d; best = h; } }
      picking.current = !!best && indoors;
      setPick(picking.current ? best : null);
    };
    const spot = () => [...down.values()];
    const onDown = (e: PointerEvent) => {
      try { svg.setPointerCapture(e.pointerId); } catch { /* a synthetic pointer */ } down.set(e.pointerId, { x: e.clientX, y: e.clientY }); pan = e.button === 2 || e.shiftKey;
      if (down.size === 1 && e.button === 0) { tapFrom = { id: e.pointerId, x: e.clientX, y: e.clientY }; moved = 0; } else tapFrom = null;
    };
    const onMove = (e: PointerEvent) => {
      const was = down.get(e.pointerId);
      if (!was) return;
      if (tapFrom && tapFrom.id === e.pointerId) moved = Math.max(moved, Math.hypot(e.clientX - tapFrom.x, e.clientY - tapFrom.y));
      if (moved > 8 || down.size > 1) unpick();
      const v = view.current;
      if (down.size === 1) {
        const dx = e.clientX - was.x, dy = e.clientY - was.y;
        if (pan) { v.px += dx * k(); v.py += dy * k(); } else { v.az -= dx * 0.008; v.el = Math.min(EL_MAX, Math.max(EL_MIN, v.el + dy * 0.006)); }
      } else if (down.size === 2) {
        const [a, b] = spot(), before = Math.hypot(a.x - b.x, a.y - b.y);
        const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
        down.set(e.pointerId, { x: e.clientX, y: e.clientY });
        const [c, d] = spot(), after = Math.hypot(c.x - d.x, c.y - d.y);
        if (before > 0) v.zoom = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, v.zoom * after / before));
        v.px += ((c.x + d.x) / 2 - mx) * k(); v.py += ((c.y + d.y) / 2 - my) * k();
        redraw();
        return;
      }
      down.set(e.pointerId, { x: e.clientX, y: e.clientY });
      redraw();
    };
    const onUp = (e: PointerEvent) => {
      if (e.type === 'pointerup' && tapFrom && tapFrom.id === e.pointerId && moved <= 8 && down.size === 1) tap(e);
      if (tapFrom?.id === e.pointerId) tapFrom = null;
      down.delete(e.pointerId);
    };
    const onWheel = (e: WheelEvent) => { e.preventDefault(); const v = view.current; v.zoom = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, v.zoom * Math.exp(-e.deltaY * 0.0015))); redraw(); };
    const onKey = (e: KeyboardEvent) => {
      const v = view.current;
      if (e.key === 'ArrowLeft') v.az += 0.12; else if (e.key === 'ArrowRight') v.az -= 0.12;
      else if (e.key === 'ArrowUp') v.el = Math.min(EL_MAX, v.el + 0.08); else if (e.key === 'ArrowDown') v.el = Math.max(EL_MIN, v.el - 0.08);
      else if (e.key === '+' || e.key === '=') v.zoom = Math.min(ZOOM_MAX, v.zoom * 1.2); else if (e.key === '-') v.zoom = Math.max(ZOOM_MIN, v.zoom / 1.2);
      else return;
      e.preventDefault(); redraw();
    };
    const noMenu = (e: Event) => e.preventDefault();
    svg.addEventListener('pointerdown', onDown); svg.addEventListener('pointermove', onMove);
    svg.addEventListener('pointerup', onUp); svg.addEventListener('pointercancel', onUp);
    svg.addEventListener('wheel', onWheel, { passive: false }); svg.addEventListener('keydown', onKey); svg.addEventListener('contextmenu', noMenu);
    return () => {
      svg.removeEventListener('pointerdown', onDown); svg.removeEventListener('pointermove', onMove);
      svg.removeEventListener('pointerup', onUp); svg.removeEventListener('pointercancel', onUp);
      svg.removeEventListener('wheel', onWheel); svg.removeEventListener('keydown', onKey); svg.removeEventListener('contextmenu', noMenu);
      if (queued.current) cancelAnimationFrame(queued.current);
      queued.current = 0;
    };
  }, [redraw, indoors]);

  const reset = (top = false) => { setPick(null); picking.current = false; view.current = { ...ISO, el: top ? EL_MAX : ISO.el, zoom: 1, px: 0, py: 0 }; redraw(); };
  const choose = (end: 'from' | 'to') => {
    if (!pick) return;
    setLit(-1); setWalk(end === 'from' ? [pick.node, to] : [from, pick.node]);
    setPick(null); picking.current = false;
  };
  const choices = useMemo(() => {
    const many = data.stations.length > 1;
    const where = (i: number) => many ? ` · ${data.names[data.stations.indexOf(data.nodes[i][8])] ?? ''}` : '';
    return data.nodes.map((n, i) => [n, i] as const).filter(([n]) => n[3] === 'platform' || n[3] === 'entrance')
      .map(([n, i]) => ({ i, text: n[3] === 'platform' ? `🚆 ${platformLabel(n)}${where(i)}` : `🚪 ${n[1]}${where(i)}` }))
      .sort((a, b) => a.text.localeCompare(b.text));
  }, [data]);

  return (
    <figure className="cm-ex" aria-label={`Inside ${props.title}`}>
      {indoors && <div className="cm-ex-pick">
        <label>From <select value={from} onChange={e => { setLit(-1); setWalk([Number(e.target.value), to]); }}>{choices.map(c => <option key={c.i} value={c.i}>{c.text}</option>)}</select></label>
        <label>To <select value={to} onChange={e => { setLit(-1); setWalk([from, Number(e.target.value)]); }}>{choices.map(c => <option key={c.i} value={c.i}>{c.text}</option>)}</select></label>
      </div>}
      <div className="cm-ex-stage">
        <svg ref={svgRef} className="cm-ex-svg" viewBox={`0 0 ${SCENE} ${SCENE}`} preserveAspectRatio="xMidYMid meet" tabIndex={0} role="img"
          aria-label={`3D map of ${props.title}: drag to turn, scroll or pinch to zoom${indoors ? ', tap a place to start or end the walk there' : ''}`} />
        {pick && <div className={`cm-ex-choose${pick.y < SCENE * 0.3 ? ' below' : ''}`} role="dialog" aria-label={pick.label}
          style={{ left: `${Math.min(76, Math.max(24, pick.x / SCENE * 100))}%`, top: `${pick.y / SCENE * 100}%` }}>
          <b>{pick.label}</b>
          <div><button type="button" onClick={() => choose('from')}>Start here</button><button type="button" onClick={() => choose('to')}>Go here</button>
            <button type="button" className="x" aria-label="Close" onClick={() => { setPick(null); picking.current = false; }}>✕</button></div>
        </div>}
        {model.credit && <a className="cm-ex-credit" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap contributors</a>}
        <div className="cm-ex-tools">
          <button type="button" onClick={() => reset()} title="Back to the starting view">↺</button>
          <button type="button" onClick={() => reset(true)} title="Look straight down">⬇</button>
          <button type="button" className={spread ? 'on' : ''} onClick={() => setSpread(s => !s)} title="Spread the floors apart">☰</button>
          {indoors && <button type="button" className={walkways ? 'on' : ''} onClick={() => setWalkways(w => !w)} title="Show every walkway (positions estimated)">⋯</button>}
        </div>
      </div>
      {!indoors ? <p className="muted cm-st-none">A street-level stop: you board from the platform in the street. The MBTA maps nothing indoors here, so there is no walk to draw.</p> : <>
      <label className="cm-st-free"><input type="checkbox" checked={stepFree} onChange={e => setStepFree(e.target.checked)} /> Step-free (no stairs or escalators)</label>
      {!path ? <p className="muted cm-st-none">No walk between these in the MBTA's station map{stepFree ? ' without stairs or escalators' : ''}.</p>
        : <ol className="cm-ex-steps">{steps.map((s, k) => <li key={k} className={k === lit ? 'on' : ''}><button type="button" onClick={() => setLit(k === lit ? -1 : k)}><b>{k + 1}</b><span>{s.text}</span></button></li>)}</ol>}
      </>}
      <figcaption className="muted">{indoors
        ? (model.credit ? "Streets, what holds the tracks up, platform outlines and station buildings: OpenStreetMap. " : '') + "From the MBTA's station data. Entrances: the MBTA's positions. Platforms and tracks: placed on the MBTA's track lines (derived). Walkways between them: laid out from the MBTA's walking graph (estimated, not to scale; ⋯ shows them all). Heights stretched to read."
        : model.credit ? "From the MBTA's station data: platforms placed on the MBTA's track lines (derived). Streets, track structure and platform outlines: OpenStreetMap."
          : "From the MBTA's station data: platforms placed on the MBTA's track lines (derived). The street around them is illustrative."}</figcaption>
    </figure>
  );
}

/** The trip card's change between two rides ("See the way through"), with the planner's ride words. */
export function ChangeExplorer({ station, toStation, fromRoute, fromMode, fromToward, toRoute, toMode, toToward, title }: {
  station: string; toStation: string; fromRoute: string; fromMode: string; fromToward: string; toRoute: string; toMode: string; toToward: string; title: string;
}) {
  return <Explorer station={station} title={title} toStation={toStation} fromLine={lineWord(fromRoute, fromMode)} fromToward={fromToward}
    toLine={lineWord(toRoute, toMode)} toToward={toToward} />;
}

/** The station card's "Inside" sheet: full screen on a phone, a large card elsewhere. Esc, the ✕ or Back closes it. */
export function InsideSheet({ station, title, hints, onClose }: { station: string; title: string; hints?: TrackHints; onClose: () => void }) {
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    close.current?.focus();
    // Back on a phone closes the sheet rather than leaving the app
    history.pushState({ cmInside: station }, '');
    const onPop = () => onClose();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); history.back(); } };
    addEventListener('popstate', onPop); addEventListener('keydown', onKey);
    return () => { removeEventListener('popstate', onPop); removeEventListener('keydown', onKey); before?.focus?.(); };
  }, [station, onClose]);
  return (
    <div className="cm-inside" role="dialog" aria-modal="true" aria-label={`Inside ${title}`} onClick={e => { if (e.target === e.currentTarget) history.back(); }}>
      <div className="cm-inside-sheet">
        <div className="cm-inside-head">
          <h2>Inside {title}</h2>
          <button ref={close} type="button" className="btn small" onClick={() => history.back()}>✕ Close</button>
        </div>
        <Explorer station={station} title={title} hints={hints} />
      </div>
    </div>
  );
}
