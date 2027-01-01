import { linesNear } from './mapCandidates';
import { overlay, watchOverlay, type OverlayHit } from './mapOverlay';
// Rendering layers and caching are described in docs/MAP_RENDERING.md.
import type { Basemap, Layer, Line, Network, Station } from './data';
import { layerOf, project } from './data';
import { ICONS, LANDMARKS, LOGAN, type Landmark } from './landmarks';
import { COLORS, StaticPainter, simplify, subwayWidth, type Airport, type Geometry, type PaintParams } from './staticLayer';

export type View = { cx: number; cy: number; scale: number }; // world centre (m), px per metre
export type Vehicle = {
  id: string; label: string; route: string; dir: number | null; lat: number; lon: number;
  bearing: number | null; status: string; station: string | null; ts: number; x: number; y: number;
  source?: 'scheduled' | 'predicted' | 'gps'; delay?: number | null; added?: boolean;
};
export type Hit = { kind: 'station'; station: Station } | { kind: 'line'; line: Line } | { kind: 'vehicle'; vehicle: Vehicle } | { kind: 'landmark'; mark: Landmark } | OverlayHit | null;
/** A ride or walk drawn on the map: points in world metres. */
export type Trace = { color: string; walk: boolean; pts: Float32Array };
export type Pin = { label: 'A' | 'B'; x: number; y: number };
export type PersonMarker = { id: string; name: string; x: number; y: number; ts: number };

type Callbacks = {
  onPick: (hits: NonNullable<Hit>[], x: number, y: number) => void;
  onHover: (hit: Hit, x: number, y: number) => void;
  onView: (view: View) => void;
  /** The person started moving the map (true) or it came to rest (false). Flights and following a train do not count. */
  onMotion?: (moving: boolean) => void;
};

const INK = '#1d1d1f';
/** Landmarks: one quiet brown, so they never read as a line or a station. 8.6 to 1 on the land. */
const MARK_INK = '#5a4632';
const HALO = 'rgba(251,250,246,0.94)';
const FONT = '"Helvetica Neue", Helvetica, Arial, sans-serif';
/** The map rests this long after the last movement. */
const REST_MS = 450;
/** Where landmarks appear: z = log2(scale / 0.01), by rank; the names need a little more room than the icons. */
const MARK_Z = [0, 1.7, 2.9, 3.9];
const MIN_SCALE = 0.0025;
const MAX_SCALE = 6;
const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

type Cache = { image: CanvasImageSource; box: [number, number, number, number]; scale: number; key: string };

export class MapView {
  readonly canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private net: Network;
  private cb: Callbacks;
  private dpr = 1;
  private w = 0;
  private h = 0;
  view: View;
  private dirty = true;
  private raf = 0;
  layers = new Set<Layer>(['subway', 'rail', 'ferry', 'bus', 'live']);
  selectedLine: Line | null = null;
  selectedStation: Station | null = null;
  labelStops: Set<number> | null = null;
  traces: Trace[] = [];
  pins: Pin[] = [];
  people: PersonMarker[] = [];
  hover: Hit = null;
  big = false;
  /** Ends of the rapid transit lines (station index → the line's colour), drawn ringed like the station signs. */
  private termini = new Map<number, string>();
  /** Stations drawn as transfers: two rapid transit lines, or rapid transit and the train (two commuter rail services
   *  sharing a track are one purple square, as on the station maps). */
  private changes = new Set<number>();
  vehicles: Vehicle[] = [];
  vehiclesLive = false;
  selectedVehicle: string | null = null;
  /** Each vehicle glides from its last reported position to the new one (1.2 s), never beyond it. */
  private glideFrom = new Map<string, { x: number; y: number }>();
  private glideStart = 0;
  private lastPos = new Map<string, { x: number; y: number }>();
  hasBase = false;
  private linePaths = new Map<number, Path2D[]>();
  private grid = new Map<string, number[]>();
  private readonly cell = 400;
  private worker: Worker | null = null;
  private workerReady = false;
  private painter: StaticPainter | null = null;
  private geometry: Geometry;
  private cache: Cache | null = null;
  private inFlight: { id: number; key: string } | null = null;
  private wanted = false;
  private paintId = 0;
  private staticKey = 0;
  private lastMove = 0;
  private settleTimer = 0;
  private textWidth = new Map<string, number>();
  private lastLabels: { st: Station; dx: number; dy: number; align: CanvasTextAlign; font: string }[] = [];
  private lastLabelScale = 0;
  private pointers = new Map<number, { x: number; y: number }>();
  private dragStart: { x: number; y: number; moved: boolean } | null = null;
  private pinch: { d: number; scale: number; mx: number; my: number } | null = null;
  private velocity = { vx: 0, vy: 0, t: 0 };
  private flight = 0;
  private resizeObs: ResizeObserver;
  private viewTimer = 0;
  private moved = false;
  private restTimer = 0;
  showLandmarks = true;
  selectedLandmark: string | null = null;
  private marks: { m: Landmark; x: number; y: number }[] = [];
  private markPaths = new Map<string, Path2D>();
  /** Landmarks on screen now: screen offsets never change while panning, so a pan only redraws them. */
  private lastMarks: { m: Landmark; x: number; y: number; ox: number; oy: number; label: { dx: number; dy: number; align: CanvasTextAlign } | null }[] = [];
  /** The Silver Line's stops at the terminals show from further out than other street stops. */
  private airportStops = new Set(LOGAN.terminals.flatMap(t => t.stops));
  /** Boxes taken by the last labels, for the overlay's own. */
  private placed: number[][] = [];
  private unwatch: () => void;

  constructor(canvas: HTMLCanvasElement, net: Network, cb: Callbacks, initial?: View) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('This browser cannot draw the map (no canvas).');
    this.ctx = ctx;
    this.net = net;
    this.cb = cb;
    for (const st of net.stations) {
      const ls = st.lines.map(li => net.lines[li]).filter(l => l.mode !== 'bus' && l.mode !== 'ferry');
      const rapid = new Set(ls.filter(l => l.mode !== 'rail').map(l => l.group || l.id));
      if (rapid.size > 1 || (rapid.size === 1 && ls.some(l => l.mode === 'rail'))) this.changes.add(st.index);
    }
    for (const l of net.lines) {
      if (l.mode !== 'subway' && l.mode !== 'mattapan') continue;
      const longest = Math.max(0, ...l.patterns.map(p => p.stops.length));
      for (const p of l.patterns) if (p.stops.length >= longest * 0.8 && p.stops.length) for (const i of [p.stops[0], p.stops[p.stops.length - 1]]) this.termini.set(i, l.color);
    }
    for (const l of net.lines) {
      this.linePaths.set(l.index, [0, 12, 60].map(tol => {
        const p = new Path2D();
        for (const path of l.paths) addPolyline(p, simplify(path, tol));
        return p;
      }));
    }
    for (const s of net.stations) {
      const key = this.key(s.sx, s.sy);
      const list = this.grid.get(key);
      if (list) list.push(s.index); else this.grid.set(key, [s.index]);
    }
    this.geometry = { lines: net.lines.map(l => ({ index: l.index, mode: l.mode, color: l.color, frequent: l.frequent, paths: l.paths })), land: [], water: [], airport: airportShapes(net) };
    this.marks = LANDMARKS.map(m => { const [x, y] = project(net, m.lat, m.lon); return { m, x, y }; });
    this.geometry.far = overlay()?.far ?? null;
    this.unwatch = watchOverlay(() => this.overlayChanged());
    this.startWorker();
    this.view = initial ?? { cx: 0, cy: 0, scale: 0.04 };
    this.resizeObs = new ResizeObserver(() => this.resize());
    this.resizeObs.observe(canvas);
    this.resize();
    if (!initial) this.fitCore(false);
    this.bind();
  }

  destroy() {
    cancelAnimationFrame(this.raf);
    cancelAnimationFrame(this.flight);
    clearTimeout(this.restTimer);
    this.cb.onMotion?.(false);
    this.resizeObs.disconnect();
    this.unwatch();
    this.worker?.terminate();
  }

  private startWorker() {
    try {
      if (typeof OffscreenCanvas === 'undefined' || !('transferToImageBitmap' in OffscreenCanvas.prototype)) throw new Error('no OffscreenCanvas');
      const w = new Worker(new URL('./staticWorker.ts', import.meta.url), { type: 'module' });
      w.onmessage = (e: MessageEvent) => this.onWorker(e.data);
      w.onerror = () => this.fallback();
      w.postMessage({ type: 'init', geometry: this.geometry });
      this.worker = w;
    } catch {
      this.fallback();
    }
  }

  private fallback() {
    this.worker?.terminate();
    this.worker = null;
    this.workerReady = false;
    this.inFlight = null;
    this.painter = new StaticPainter(this.geometry);
    this.invalidate();
  }

  private onWorker(msg: { type: string; params?: PaintParams; bitmap?: ImageBitmap }) {
    if (msg.type === 'ready') { this.workerReady = true; this.invalidate(); return; }
    if (msg.type === 'error') { this.fallback(); return; }
    if (msg.type !== 'painted' || !msg.bitmap || !msg.params) return;
    const key = this.inFlight?.key ?? '';
    this.inFlight = null;
    const p = msg.params;
    const old = this.cache?.image;
    this.cache = { image: msg.bitmap, scale: p.scale, key, box: [p.cx - p.w / 2 / p.scale, p.cy - p.h / 2 / p.scale, p.cx + p.w / 2 / p.scale, p.cy + p.h / 2 / p.scale] };
    if (old && typeof ImageBitmap !== 'undefined' && old instanceof ImageBitmap) old.close();
    this.invalidate();
  }

  /** Another layer came, went or changed (mapOverlay.ts): a repaint, and the land further out only when that changed. */
  private overlayChanged() {
    const far = overlay()?.far ?? null;
    if (far !== (this.geometry.far ?? null)) { this.geometry = { ...this.geometry, far }; this.sendGeometry(); }
    this.invalidate();
  }

  setBasemap(base: Basemap | null) {
    this.hasBase = !!base;
    this.geometry = { ...this.geometry, land: base?.land ?? [], water: base?.water ?? [] };
    this.sendGeometry();
  }
  private sendGeometry() {
    if (this.worker) { this.workerReady = false; this.inFlight = null; this.worker.postMessage({ type: 'init', geometry: this.geometry }); }
    else this.painter = new StaticPainter(this.geometry);
    this.invalidateStatic();
  }

  invalidate() {
    this.dirty = true;
    if (!this.raf) this.raf = requestAnimationFrame(() => { this.raf = 0; if (this.dirty) this.draw(); });
  }
  /** Layers or type size changed: the static bitmap must be repainted. */
  invalidateStatic() { this.staticKey++; this.invalidate(); }

  // ---- camera ---------------------------------------------------------------------------------
  private key(x: number, y: number) { return `${Math.floor(x / this.cell)},${Math.floor(y / this.cell)}`; }

  private get minScale() { return overlay() ? 0.0008 : MIN_SCALE; }
  private clamp(v: View): View {
    const o = overlay()?.box, b = this.net.bounds;
    const [x0, y0, x1, y1] = o ? [Math.min(o[0], b[0]), Math.min(o[1], b[1]), Math.max(o[2], b[2]), Math.max(o[3], b[3])] : b;
    const scale = Math.max(this.minScale, Math.min(MAX_SCALE, v.scale));
    const pad = 4000;
    return { scale, cx: Math.max(x0 - pad, Math.min(x1 + pad, v.cx)), cy: Math.max(y0 - pad, Math.min(y1 + pad, v.cy)) };
  }

  setView(v: View) {
    this.view = this.clamp(v);
    this.lastMove = performance.now();
    this.invalidate();
    clearTimeout(this.viewTimer);
    this.viewTimer = window.setTimeout(() => this.cb.onView(this.view), 250);
  }

  /** Called for every movement made by hand. */
  private motion() {
    if (!this.moved) { this.moved = true; this.cb.onMotion?.(true); }
    clearTimeout(this.restTimer);
    this.restTimer = window.setTimeout(() => { if (this.pointers.size) this.motion(); else this.rest(); }, REST_MS);
  }
  /** At rest now: the controls come back at full size. */
  rest() {
    clearTimeout(this.restTimer);
    if (this.moved) { this.moved = false; this.cb.onMotion?.(false); }
  }

  toWorld(px: number, py: number): [number, number] {
    return [this.view.cx + (px - this.w / 2) / this.view.scale, this.view.cy + (py - this.h / 2) / this.view.scale];
  }
  toScreen(x: number, y: number): [number, number] {
    return [(x - this.view.cx) * this.view.scale + this.w / 2, (y - this.view.cy) * this.view.scale + this.h / 2];
  }

  zoomAt(factor: number, px = this.w / 2, py = this.h / 2) {
    const [wx, wy] = this.toWorld(px, py);
    const scale = Math.max(this.minScale, Math.min(MAX_SCALE, this.view.scale * factor));
    this.setView({ scale, cx: wx - (px - this.w / 2) / scale, cy: wy - (py - this.h / 2) / scale });
  }

  panBy(dx: number, dy: number) {
    this.setView({ ...this.view, cx: this.view.cx - dx / this.view.scale, cy: this.view.cy - dy / this.view.scale });
  }

  fit(box: [number, number, number, number], animate = true, maxScale = 0.6) {
    const [x0, y0, x1, y1] = box;
    const panel = this.panelInset();
    const availW = Math.max(120, this.w - panel.left - panel.right - 48);
    const availH = Math.max(120, this.h - panel.top - panel.bottom - 48);
    const scale = Math.min(maxScale, availW / Math.max(1, x1 - x0), availH / Math.max(1, y1 - y0));
    const offX = (panel.left - panel.right) / 2 / scale;
    const offY = (panel.top - panel.bottom) / 2 / scale;
    this.flyTo({ cx: (x0 + x1) / 2 - offX, cy: (y0 + y1) / 2 - offY, scale }, animate);
  }

  /** The map's size on screen and what the panel covers of it. */
  room() { return { w: this.w, h: this.h, ...this.panelInset() }; }

  fitCore(animate = true) {
    const rapid = this.net.lines.filter(l => l.mode === 'subway' || l.mode === 'mattapan');
    const box: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const l of rapid) {
      box[0] = Math.min(box[0], l.bbox[0]); box[1] = Math.min(box[1], l.bbox[1]);
      box[2] = Math.max(box[2], l.bbox[2]); box[3] = Math.max(box[3], l.bbox[3]);
    }
    this.fit(box, animate);
  }

  fitAll(animate = true) { this.fit(this.net.bounds as [number, number, number, number], animate); }

  flyTo(target: View, animate = true, ms = 220) {
    cancelAnimationFrame(this.flight);
    const to = this.clamp(target);
    if (!animate || reducedMotion()) { this.setView(to); return; }
    const from = { ...this.view };
    const t0 = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, (now - t0) / ms);
      const e = 1 - (1 - t) ** 3;
      const ls = Math.log(from.scale) + (Math.log(to.scale) - Math.log(from.scale)) * e;
      this.setView({ cx: from.cx + (to.cx - from.cx) * e, cy: from.cy + (to.cy - from.cy) * e, scale: Math.exp(ls) });
      if (t < 1) this.flight = requestAnimationFrame(step);
    };
    this.flight = requestAnimationFrame(step);
  }

  private panelInset() {
    const panel = document.querySelector<HTMLElement>('.cm-panel');
    const out = { left: 0, right: 0, top: 0, bottom: 0 };
    if (!panel || panel.offsetParent === null) return out;
    const c = this.canvas.getBoundingClientRect();
    const r = panel.getBoundingClientRect();
    if (r.width < c.width * 0.6) out.left = Math.max(0, r.right - c.left);
    else out.bottom = Math.min(c.height * 0.6, Math.max(0, c.bottom - r.top));   // a sheet still being laid out can be taller than the map
    return out;
  }

  private resize() {
    const r = this.canvas.getBoundingClientRect();
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.w = Math.max(1, r.width);
    this.h = Math.max(1, r.height);
    this.canvas.width = Math.round(this.w * this.dpr);
    this.canvas.height = Math.round(this.h * this.dpr);
    this.invalidate();
  }

  // ---- input ----------------------------------------------------------------------------------
  private bind() {
    const c = this.canvas;
    c.addEventListener('pointerdown', e => {
      c.setPointerCapture(e.pointerId);
      cancelAnimationFrame(this.flight);
      this.pointers.set(e.pointerId, { x: e.offsetX, y: e.offsetY });
      if (this.pointers.size === 1) {
        this.dragStart = { x: e.offsetX, y: e.offsetY, moved: false };
        this.velocity = { vx: 0, vy: 0, t: performance.now() };
      } else if (this.pointers.size === 2) {
        const [a, b] = [...this.pointers.values()];
        this.pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), scale: this.view.scale, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 };
        if (this.dragStart) this.dragStart.moved = true;
      }
    });
    c.addEventListener('pointermove', e => {
      const prev = this.pointers.get(e.pointerId);
      if (!prev) {
        if (e.pointerType === 'mouse') this.hoverAt(e.offsetX, e.offsetY);
        return;
      }
      const cur = { x: e.offsetX, y: e.offsetY };
      this.pointers.set(e.pointerId, cur);
      if (this.pinch && this.pointers.size >= 2) {
        const [a, b] = [...this.pointers.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
        this.motion();
        this.panBy(mx - this.pinch.mx, my - this.pinch.my);
        this.zoomAt((this.pinch.scale * d / this.pinch.d) / this.view.scale, mx, my);
        this.pinch.mx = mx; this.pinch.my = my;
        return;
      }
      if (!this.dragStart) return;
      const dx = cur.x - prev.x, dy = cur.y - prev.y;
      if (!this.dragStart.moved && Math.hypot(cur.x - this.dragStart.x, cur.y - this.dragStart.y) > 4) {
        this.dragStart.moved = true;
        c.classList.add('dragging');
        this.setHover(null, 0, 0);
      }
      if (this.dragStart.moved) {
        this.motion();
        this.panBy(dx, dy);
        const now = performance.now();
        const dt = Math.max(1, now - this.velocity.t);
        this.velocity = { vx: 0.8 * (dx / dt) + 0.2 * this.velocity.vx, vy: 0.8 * (dy / dt) + 0.2 * this.velocity.vy, t: now };
      }
    });
    const end = (e: PointerEvent) => {
      if (!this.pointers.has(e.pointerId)) return;
      this.pointers.delete(e.pointerId);
      if (this.pointers.size < 2) this.pinch = null;
      if (this.pointers.size > 0) return;
      c.classList.remove('dragging');
      const start = this.dragStart;
      this.dragStart = null;
      if (start && !start.moved && e.type === 'pointerup') {
        this.rest();
        const near = e.pointerType === 'touch' ? 18 : 10;
        this.cb.onPick([...this.hitTestAll(e.offsetX, e.offsetY, near), ...(overlay()?.hits(...this.toWorld(e.offsetX, e.offsetY), near, this.view.scale) ?? [])], e.offsetX, e.offsetY);
      } else if (start?.moved && performance.now() - this.velocity.t < 60) {
        this.glide();
      }
    };
    c.addEventListener('pointerup', end);
    c.addEventListener('pointercancel', end);
    c.addEventListener('pointerleave', e => { if (e.pointerType === 'mouse' && !this.pointers.size) this.setHover(null, 0, 0); });
    c.addEventListener('wheel', e => {
      e.preventDefault();
      cancelAnimationFrame(this.flight);
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? this.h : 1;
      const dy = Math.max(-240, Math.min(240, e.deltaY * unit));
      this.motion();
      this.zoomAt(Math.exp(-dy * (e.ctrlKey ? 0.01 : 0.0022)), e.offsetX, e.offsetY);
    }, { passive: false });
    c.addEventListener('dblclick', e => { e.preventDefault(); this.zoomAt(2, e.offsetX, e.offsetY); });
    c.addEventListener('keydown', e => {
      const step = e.shiftKey ? 240 : 80;
      const k = e.key;
      if (k === 'ArrowLeft') this.panBy(step, 0);
      else if (k === 'ArrowRight') this.panBy(-step, 0);
      else if (k === 'ArrowUp') this.panBy(0, step);
      else if (k === 'ArrowDown') this.panBy(0, -step);
      else if (k === '+' || k === '=') this.zoomAt(1.5);
      else if (k === '-' || k === '_') this.zoomAt(1 / 1.5);
      else if (k === '0') this.fitCore();
      else return;
      this.motion();
      e.preventDefault();
    });
  }

  private glide() {
    if (reducedMotion()) return;
    let { vx, vy } = this.velocity;
    let last = performance.now();
    const step = (now: number) => {
      const dt = now - last; last = now;
      this.motion();
      this.panBy(vx * dt, vy * dt);
      const k = Math.pow(0.992, dt);
      vx *= k; vy *= k;
      if (Math.hypot(vx, vy) > 0.02) this.flight = requestAnimationFrame(step);
    };
    if (Math.hypot(vx, vy) > 0.15) this.flight = requestAnimationFrame(step);
  }

  private hoverPending = false;
  private hoverAt(x: number, y: number) {
    if (this.hoverPending) return;
    this.hoverPending = true;
    requestAnimationFrame(() => {
      this.hoverPending = false;
      if (performance.now() - this.lastMove < 120) return; // no hit tests while the map moves
      this.setHover(this.hitTestAll(x, y, 8)[0] ?? null, x, y);
    });
  }

  private setHover(hit: Hit, x: number, y: number) {
    const same = hitKey(hit) === hitKey(this.hover);
    this.hover = hit;
    this.canvas.style.cursor = hit ? 'pointer' : '';
    this.cb.onHover(hit, x, y);
    if (!same) this.invalidate();
  }

  /** Where a station is on screen right now (for the map -> line diagram morph). */
  screenOf(st: Station): [number, number] { return this.toScreen(st.sx, st.sy); }

  // ---- level of detail ---------------------------------------------------------------------------
  private lineVisible(l: Line) { return this.layers.has(layerOf(l.mode)); }
  private stationMinScale(s: Station): number {
    if (s.rank === 0) return 0;
    if (s.rank === 1) return 0.03;
    if (s.rank === 2) return 0.006;
    if (s.rank === 3) return 0.012;
    if (this.airportStops.has(s.id)) return 0.1;
    return 0.22;
  }
  private stationVisible(s: Station) {
    if (s.rank === 4 && !this.layers.has('bus')) return false;
    if (!s.lines.some(li => this.lineVisible(this.net.lines[li]))) return false;
    if (this.selectedLine?.stationSet.has(s.index)) return true;
    return this.view.scale >= this.stationMinScale(s);
  }

  hitTestAll(px: number, py: number, radius: number): NonNullable<Hit>[] {
    const hits: NonNullable<Hit>[] = [];
    // a finger on a landmark's own icon means the landmark: the icons never sit on a station
    const mark = this.lastMarks.map(l => { const [x, y] = this.toScreen(l.x, l.y); return { l, d: Math.hypot(x + l.ox - px, y + l.oy - py) }; }).filter(h => h.d <= Math.max(13, radius)).sort((a, b) => a.d - b.d)[0];
    if (mark && mark.d <= 13) return [{ kind: 'landmark', mark: mark.l.m }];
    if (this.layers.has('live')) {
      for (const v of this.vehicles) {
        if (!this.vehicleVisible(v)) continue;
        const [vx, vy] = this.vehicleXY(v);
        const [sx, sy] = this.toScreen(vx, vy);
        const d = (sx - px) ** 2 + (sy - py) ** 2;
        if (d <= radius * radius) hits.push({ kind: 'vehicle', vehicle: v });
      }
    }
    const [wx, wy] = this.toWorld(px, py);
    const r = (radius + 4) / this.view.scale;
    for (let gx = Math.floor((wx - r) / this.cell); gx <= Math.floor((wx + r) / this.cell); gx++) {
      for (let gy = Math.floor((wy - r) / this.cell); gy <= Math.floor((wy + r) / this.cell); gy++) {
        for (const i of this.grid.get(`${gx},${gy}`) ?? []) {
          const s = this.net.stations[i];
          if (!this.stationVisible(s) || this.culled.has(s.index)) continue;
          const d = Math.hypot(s.sx - wx, s.sy - wy) * this.view.scale - (s.rank <= 2 ? 3 : 0);
          if (d <= radius + 2) hits.push({ kind: 'station', station: s });
        }
      }
    }
    const lines = linesNear(this.net.lines.filter(l => this.lineVisible(l)), wx, wy, radius / this.view.scale);
    for (const line of lines) hits.push({ kind: 'line', line });
    if (!hits.length && mark) hits.push({ kind: 'landmark', mark: mark.l.m });
    return hits;
  }

  private vehicleVisible(v: Vehicle) {
    const line = this.net.lineById.get(v.route);
    if (!line) return false;
    if (this.selectedLine) return this.selectedLine === line;
    if (!this.lineVisible(line)) return false;
    return line.mode !== 'bus' || this.view.scale >= 0.03;
  }

  // ---- drawing -----------------------------------------------------------------------------------
  private staticParams(): PaintParams {
    const margin = Math.round(Math.max(this.w, this.h) * 0.35);
    return {
      cx: this.view.cx, cy: this.view.cy, scale: this.view.scale, w: this.w + margin * 2, h: this.h + margin * 2,
      // the static bitmap is at most 1.5x: retina screens get a lighter layer, the overlay stays crisp
      dpr: Math.min(this.dpr, 1.5), layers: [...this.layers], big: this.big, base: this.hasBase,
    };
  }

  private requestStatic(key: string) {
    if (this.worker) {
      if (!this.workerReady) return;
      if (this.inFlight) { this.wanted = true; return; }
      this.inFlight = { id: ++this.paintId, key };
      this.worker.postMessage({ type: 'paint', id: this.paintId, params: this.staticParams() });
      return;
    }
    if (!this.painter) return;
    const p = this.staticParams();
    const canvas = this.cache?.image instanceof HTMLCanvasElement ? this.cache.image : document.createElement('canvas');
    canvas.width = Math.round(p.w * p.dpr); canvas.height = Math.round(p.h * p.dpr);
    this.painter.paint(canvas.getContext('2d', { alpha: false }) as CanvasRenderingContext2D, p);
    this.cache = { image: canvas, key, scale: p.scale, box: [p.cx - p.w / 2 / p.scale, p.cy - p.h / 2 / p.scale, p.cx + p.w / 2 / p.scale, p.cy + p.h / 2 / p.scale] };
  }

  draw() {
    this.dirty = false;
    const { ctx, dpr, view } = this;
    const key = `${this.staticKey}|${this.w}x${this.h}|${dpr}`;
    const c = this.cache;
    const vb = this.viewportBox(0);
    const covered = !!c && vb[0] >= c.box[0] && vb[1] >= c.box[1] && vb[2] <= c.box[2] && vb[3] <= c.box[3];
    const ratio = c ? view.scale / c.scale : 1;
    const sharp = !!c && c.key === key && covered && Math.abs(Math.log(ratio)) < 0.01;
    const moving = performance.now() - this.lastMove < 160;
    if (!sharp) {
      const usable = !!c && c.key === key && ratio > 0.3 && ratio < 3.5;
      if (!moving || !usable || !covered) this.requestStatic(key);
      else this.wanted = true;
      clearTimeout(this.settleTimer);
      this.settleTimer = window.setTimeout(() => this.invalidate(), 180);
    }

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = this.hasBase ? COLORS.water : COLORS.land;
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    if (c) {
      const [sx, sy] = this.toScreen(c.box[0], c.box[1]);
      ctx.drawImage(c.image, sx * dpr, sy * dpr, (c.box[2] - c.box[0]) * view.scale * dpr, (c.box[3] - c.box[1]) * view.scale * dpr);
    }

    const s = view.scale;
    const other = overlay();
    if (other) {
      ctx.setTransform(dpr * s, 0, 0, dpr * s, dpr * (this.w / 2 - view.cx * s), dpr * (this.h / 2 - view.cy * s));
      other.draw(ctx, this.viewportBox(20), s);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
    }
    const z = Math.log2(s / 0.01);
    const lod = s < 0.012 ? 2 : s < 0.06 ? 1 : 0;
    const lerp = (a: number, b: number, from: number, to: number) => a + (b - a) * Math.max(0, Math.min(1, (z - from) / (to - from)));
    if (this.selectedLine || this.traces.length) {
      ctx.fillStyle = 'rgba(251,250,246,0.74)'; // the veil: everything else steps back
      ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    }
    ctx.setTransform(dpr * s, 0, 0, dpr * s, dpr * (this.w / 2 - view.cx * s), dpr * (this.h / 2 - view.cy * s));
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    const wpx = (px: number) => (this.big ? px * 1.35 : px) / s;
    for (const l of [this.selectedLine, this.hover?.kind === 'line' ? this.hover.line : null]) {
      if (!l) continue;
      const wl = l.mode === 'bus' ? lerp(2.2, 5, 0, 6) : subwayWidth(l.mode, lerp(3.6, 9, 0, 5));
      const path = (this.linePaths.get(l.index) as Path2D[])[lod];
      ctx.strokeStyle = '#ffffff'; ctx.lineWidth = wpx(wl + 4); ctx.stroke(path);
      ctx.strokeStyle = l.color; ctx.lineWidth = wpx(wl); ctx.stroke(path);
    }
    for (const t of this.traces) {
      const p = new Path2D();
      addPolyline(p, t.pts);
      ctx.setLineDash(t.walk ? [wpx(2), wpx(7)] : []);
      ctx.strokeStyle = '#ffffff'; ctx.lineWidth = wpx(t.walk ? 6 : 12); ctx.stroke(p);
      ctx.strokeStyle = t.walk ? INK : t.color; ctx.lineWidth = wpx(t.walk ? 3.5 : 8); ctx.stroke(p);
    }
    ctx.setLineDash([]);

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.drawStations(z, moving);
    if (other && !this.selectedLine && !this.traces.length) other.labels(ctx, (x, y) => this.toScreen(x, y), this.viewportBox(0), s, moving ? null : this.placed);
    if (this.layers.has('live')) this.drawVehicles(z);
    this.drawPins();
    this.drawPeople();
    if (this.wanted && !this.inFlight && !moving) { this.wanted = false; this.requestStatic(key); }
  }

  private viewportBox(marginPx: number): [number, number, number, number] {
    const [a, b] = this.toWorld(-marginPx, -marginPx);
    const [c, d] = this.toWorld(this.w + marginPx, this.h + marginPx);
    return [a, b, c, d];
  }

  private drawStations(z: number, moving: boolean) {
    const ctx = this.ctx;
    const big = this.big ? 1.3 : 1;
    const sel = this.selectedLine;
    const [wx0, wy0, wx1, wy1] = this.viewportBox(40);
    const visible: Station[] = [];
    if (this.view.scale >= 0.05) {
      for (let gx = Math.floor(wx0 / this.cell); gx <= Math.floor(wx1 / this.cell); gx++) {
        for (let gy = Math.floor(wy0 / this.cell); gy <= Math.floor(wy1 / this.cell); gy++) {
          for (const i of this.grid.get(`${gx},${gy}`) ?? []) {
            const st = this.net.stations[i];
            if (this.stationVisible(st)) visible.push(st);
          }
        }
      }
    } else {
      for (const st of this.net.stations) {
        if (st.rank === 4) continue;
        if (st.sx < wx0 || st.sx > wx1 || st.sy < wy0 || st.sy > wy1) continue;
        if (this.stationVisible(st)) visible.push(st);
      }
    }
    const shown = this.cullStations(visible);
    visible.length = 0; visible.push(...shown);
    visible.sort((a, b) => b.rank - a.rank || Number(a.transfer) - Number(b.transfer));
    const dim = (st: Station) => (!!sel && !sel.stationSet.has(st.index)) || (!sel && this.traces.length > 0);
    // Every mark is sized from the line it sits on at this zoom (the widths staticLayer draws), the way the station
    // signs do it: a stop is a white dot inside the line, a transfer a white circle with an ink ring a little wider than
    // the line, an end of a line a ring in the line's colour, commuter rail a small purple square. Zoomed out the
    // lines are thin, so the marks are too (they were two to three times the line, 2026-12-19).
    const lerp = (a: number, b: number, from: number, to: number) => a + (b - a) * Math.max(0, Math.min(1, (z - from) / (to - from)));
    const wSub = lerp(3.2, 8.5, 0, 5) * big, wRail = lerp(2, 5.5, 0, 5) * big;
    const markR = (st: Station) => this.airportStops.has(st.id) ? 4.5 * big : st.rank === 4 ? Math.max(1.2, Math.min(3.6, 1.4 + (z - 4.5) * 0.8)) * big
      : this.changes.has(st.index) || this.termini.has(st.index) ? wSub * 0.66 + 0.6 : st.rank === 2 ? Math.max(1.4, wRail * 0.7) : st.rank === 3 ? Math.max(1.6, wRail * 0.6) : Math.max(0.9, wSub * 0.27);
    for (const st of visible) {
      const [x, y] = this.toScreen(st.sx, st.sy);
      ctx.globalAlpha = dim(st) ? 0.3 : 1;
      const r = markR(st);
      if (st.rank === 4) {
        ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fillStyle = '#ffffff'; ctx.fill();
        ctx.lineWidth = Math.max(0.8, r * 0.4); ctx.strokeStyle = this.airportStops.has(st.id) ? '#5f686e' : COLORS.busCase; ctx.stroke();
        continue;
      }
      const change = this.changes.has(st.index);
      if (change || this.termini.has(st.index)) {
        const ring = Math.max(1, wSub * 0.2);
        ctx.beginPath(); ctx.arc(x, y, r - ring / 2, 0, Math.PI * 2);
        ctx.fillStyle = '#ffffff'; ctx.fill();
        ctx.lineWidth = ring; ctx.strokeStyle = change ? INK : this.termini.get(st.index) as string; ctx.stroke();
        if (change && this.termini.has(st.index)) { ctx.beginPath(); ctx.arc(x, y, Math.max(0.8, r * 0.34), 0, Math.PI * 2); ctx.fillStyle = INK; ctx.fill(); }
        continue;
      }
      if (st.rank === 2) { ctx.fillStyle = '#80276C'; ctx.fillRect(x - r, y - r, r * 2, r * 2); continue; }
      ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff'; ctx.fill();
      if (st.rank === 3) { ctx.lineWidth = Math.max(1, r * 0.45); ctx.strokeStyle = '#008EAA'; ctx.stroke(); }
    }
    ctx.globalAlpha = 1;
    for (const [st, color] of [[this.selectedStation, INK], [this.hover?.kind === 'station' ? this.hover.station : null, '#2bb59c']] as const) {
      if (!st) continue;
      const [x, y] = this.toScreen(st.sx, st.sy);
      ctx.beginPath(); ctx.arc(x, y, Math.max(7, markR(st) + 4), 0, Math.PI * 2);
      ctx.lineWidth = 3; ctx.strokeStyle = color; ctx.stroke();
    }
    // While the camera pans at the same zoom, reuse the last label placement (no collision work).
    if (moving && this.lastLabelScale === this.view.scale && (this.lastLabels.length || this.lastMarks.length)) { this.redrawLabels(); this.paintMarks(); }
    else this.placeLabels(visible, z);
  }

  /** Stations hidden by the last cull: not drawn, labelled or clickable until zooming in spreads them out. */
  private culled = new Set<number>();
  /** Thin out stops that would crowd each other on screen (owner 2026-12-24: "yes, cull them"). Changes, line ends
   *  and the selected or hovered station always stay; then the selected line's stops, subway, commuter rail, ferry,
   *  Silver Line, bus. A stop is left out when it would sit within CULL_PX of a mark already kept. */
  private cullStations(list: Station[]): Station[] {
    const CULL_PX = 10;
    const sel = this.selectedLine;
    const always = (st: Station) => this.changes.has(st.index) || this.termini.has(st.index)
      || st === this.selectedStation || (this.hover?.kind === 'station' && this.hover.station === st);
    const order = (st: Station) => always(st) ? 0 : sel?.stationSet.has(st.index) ? 1 : [2, 6, 3, 4, 7][st.rank] ?? 7;
    const ranked = list.map((st, i) => ({ st, i, o: order(st) })).sort((a, b) => a.o - b.o || a.i - b.i);
    const cells = new Map<string, [number, number][]>();
    const key = (x: number, y: number) => `${Math.floor(x / CULL_PX)},${Math.floor(y / CULL_PX)}`;
    const kept: Station[] = [];
    this.culled.clear();
    for (const { st, o } of ranked) {
      const [x, y] = this.toScreen(st.sx, st.sy);
      if (o > 0) {
        let near = false;
        const cx = Math.floor(x / CULL_PX), cy = Math.floor(y / CULL_PX);
        for (let gx = cx - 1; gx <= cx + 1 && !near; gx++) for (let gy = cy - 1; gy <= cy + 1 && !near; gy++)
          for (const [px, py] of cells.get(`${gx},${gy}`) ?? []) if ((px - x) ** 2 + (py - y) ** 2 < CULL_PX * CULL_PX) { near = true; break; }
        if (near) { this.culled.add(st.index); continue; }
      }
      kept.push(st);
      const k = key(x, y); const c = cells.get(k); if (c) c.push([x, y]); else cells.set(k, [[x, y]]);
    }
    return kept;
  }

  private measure(font: string, text: string) {
    const k = font + '|' + text;
    let w = this.textWidth.get(k);
    if (w === undefined) {
      this.ctx.font = font;
      w = this.ctx.measureText(text).width;
      if (this.textWidth.size > 20000) this.textWidth.clear();
      this.textWidth.set(k, w);
    }
    return w;
  }

  private paintLabel(st: Station, lx: number, ly: number, align: CanvasTextAlign, font: string) {
    const ctx = this.ctx;
    const sel = this.selectedLine;
    ctx.font = font;
    ctx.textAlign = align;
    ctx.globalAlpha = (sel && !sel.stationSet.has(st.index)) || (!sel && this.traces.length) ? 0.45 : 1;
    ctx.lineWidth = 3.4;
    ctx.strokeStyle = HALO;
    ctx.strokeText(st.name, lx, ly);
    ctx.fillStyle = st.rank === 4 ? '#4a4a4f' : INK;
    ctx.fillText(st.name, lx, ly);
  }

  /** Landmarks take the room the stations leave: an icon that would touch a station, a stop's name or another icon is not drawn,
   *  a name only shows where it fits. So the map never gets crowded and no station name is ever covered. */
  private placeMarks(placed: number[][], z: number) {
    this.lastMarks = [];
    if (!this.showLandmarks || this.selectedLine) return;
    const free = (b: number[]) => placed.every(p => b[0] >= p[2] || b[2] <= p[0] || b[1] >= p[3] || b[3] <= p[1]);
    const font = `600 14px ${FONT}`;
    const near = [...this.marks].sort((a, b) => Number(b.m.id === this.selectedLandmark) - Number(a.m.id === this.selectedLandmark) || a.m.rank - b.m.rank);
    for (const { m, x, y } of near) {
      const chosen = m.id === this.selectedLandmark;
      const from = m.terminal ? 3.1 : MARK_Z[m.rank];
      if (!chosen && (z < from || this.traces.length || (m.id === 'logan' && z >= 3.1))) continue;
      const [cx, cy] = this.toScreen(x, y);
      if (cx < -20 || cy < -20 || cx > this.w + 20 || cy > this.h + 20) continue;
      // a terminal is a large building: its letter may stand beside the bus stop at its door
      const at = (m.terminal ? [[0, 0], [0, -22], [0, 22], [-22, 0], [22, 0]] : [[0, 0]]).find(([dx, dy]) => free([cx + dx - 13, cy + dy - 13, cx + dx + 13, cy + dy + 13])) ?? (chosen ? [0, 0] : null);
      if (!at) continue;
      const [ox, oy] = at, px = cx + ox, py = cy + oy;
      placed.push([px - 13, py - 13, px + 13, py + 13]);
      let label: MapView['lastMarks'][number]['label'] = null;
      const name = m.terminal ? '' : m.name;
      if (name && (chosen || z >= from + 0.5)) {
        const tw = this.measure(font, name);
        for (const [dx, dy, align] of [[16, 0, 'left'], [-16, 0, 'right'], [0, 23, 'center'], [0, -23, 'center']] as [number, number, CanvasTextAlign][]) {
          const left = align === 'left' ? px + dx : align === 'right' ? px + dx - tw : px - tw / 2;
          const b = [left - 2, py + dy - 9, left + tw + 2, py + dy + 9];
          if (!free(b)) continue;
          placed.push(b); label = { dx, dy, align };
          break;
        }
      }
      this.lastMarks.push({ m, x, y, ox, oy, label });
    }
    this.paintMarks();
  }

  private paintMarks() {
    const ctx = this.ctx;
    ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
    for (const { m, x, y, ox, oy, label } of this.lastMarks) {
      const [sx, sy] = this.toScreen(x, y), px = sx + ox, py = sy + oy;
      const chosen = m.id === this.selectedLandmark;
      ctx.beginPath();
      if (m.terminal) ctx.roundRect(px - 11, py - 11, 22, 22, 6); else ctx.arc(px, py, 11, 0, Math.PI * 2);
      ctx.fillStyle = chosen || m.terminal ? MARK_INK : '#ffffff'; ctx.fill();
      ctx.lineWidth = 1.5; ctx.strokeStyle = m.terminal ? '#ffffff' : MARK_INK; ctx.stroke();
      ctx.fillStyle = chosen || m.terminal ? '#ffffff' : MARK_INK;
      if (m.terminal) { ctx.font = `800 15px ${FONT}`; ctx.textAlign = 'center'; ctx.fillText(m.terminal, px, py + 0.5); continue; }
      let icon = this.markPaths.get(m.icon);
      if (!icon) { icon = new Path2D(ICONS[m.icon] ?? ICONS.star); this.markPaths.set(m.icon, icon); }
      ctx.save(); ctx.translate(px - 7, py - 7); ctx.scale(14 / 24, 14 / 24); ctx.fill(icon, 'evenodd'); ctx.restore();
      if (!label) continue;
      ctx.font = `600 14px ${FONT}`; ctx.textAlign = label.align;
      ctx.lineWidth = 3.4; ctx.strokeStyle = HALO; ctx.strokeText(m.name, px + label.dx, py + label.dy);
      ctx.fillStyle = MARK_INK; ctx.fillText(m.name, px + label.dx, py + label.dy);
    }
  }

  private redrawLabels() {
    const ctx = this.ctx;
    ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
    for (const l of this.lastLabels) {
      const [x, y] = this.toScreen(l.st.sx, l.st.sy);
      this.paintLabel(l.st, x + l.dx, y + l.dy, l.align, l.font);
    }
    ctx.globalAlpha = 1;
  }

  private placeLabels(visible: Station[], z: number) {
    const ctx = this.ctx;
    const big = this.big ? 1.3 : 1;
    const sel = this.selectedLine;
    const placed: number[][] = [];
    const collides = (b: number[]) => {
      for (const p of placed) if (b[0] < p[2] && b[2] > p[0] && b[1] < p[3] && b[3] > p[1]) return true;
      return false;
    };
    for (const st of visible) {
      if (st.rank === 4 && z < 6 && !this.airportStops.has(st.id)) continue;
      const [x, y] = this.toScreen(st.sx, st.sy);
      placed.push([x - 3, y - 3, x + 3, y + 3]);
    }
    const onBranch = (st: Station) => !!sel && sel.stationSet.has(st.index) && (!this.labelStops || this.labelStops.has(st.index));
    const labelMin = (st: Station) => {
      if (onBranch(st)) return -9;
      if (st.rank === 0) return st.transfer ? 0.6 : 1.2;
      if (st.rank === 1) return 2.4;
      if (st.rank === 2) return st.transfer ? 0.6 : 1.6;
      if (st.rank === 3) return 2.6;
      return 6.4;
    };
    const ordered = visible.filter(st => z >= labelMin(st)).sort((a, b) =>
      Number(onBranch(b)) - Number(onBranch(a)) || Number(b.transfer) - Number(a.transfer) || a.rank - b.rank);
    if (this.selectedStation && !ordered.includes(this.selectedStation)) ordered.unshift(this.selectedStation);
    ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
    const out: MapView['lastLabels'] = [];
    for (const st of ordered) {
      if (out.length > 420) break;
      const [x, y] = this.toScreen(st.sx, st.sy);
      if (x < -100 || y < -30 || x > this.w + 100 || y > this.h + 30) continue;
      const strong = st.transfer || st === this.selectedStation;
      const size = (strong ? 15 : 14) * big;   // the app's smallest text is 14 px, on the map too
      const font = `${strong ? 700 : st.rank === 4 ? 500 : 600} ${size}px ${FONT}`;
      const tw = this.measure(font, st.name);
      const gap = (st.transfer ? 10 : 7) * big;
      const cands: [number, number, CanvasTextAlign][] = [
        [gap, 0, 'left'], [-gap, 0, 'right'], [0, -gap - size * 0.55, 'center'], [0, gap + size * 0.55, 'center'],
      ];
      for (const [dx, dy, align] of cands) {
        const lx = x + dx, ly = y + dy;
        const left = align === 'left' ? lx : align === 'right' ? lx - tw : lx - tw / 2;
        const box = [left - 2, ly - size * 0.62, left + tw + 2, ly + size * 0.62];
        if (collides(box)) continue;
        placed.push(box);
        this.paintLabel(st, lx, ly, align, font);
        out.push({ st, dx, dy, align, font });
        break;
      }
    }
    ctx.globalAlpha = 1;
    this.placeMarks(placed, z);
    this.placed = placed;
    this.lastLabels = out;
    this.lastLabelScale = this.view.scale;
  }

  private drawVehicles(z: number) {
    const ctx = this.ctx;
    const big = this.big ? 1.25 : 1;
    const stale = !this.vehiclesLive;
    for (const v of this.vehicles) {
      if (!this.vehicleVisible(v)) continue;
      const line = this.net.lineById.get(v.route) as Line;
      const [wx, wy] = this.vehicleXY(v);
      const [x, y] = this.toScreen(wx, wy);
      if (x < -20 || y < -20 || x > this.w + 20 || y > this.h + 20) continue;
      const bus = line.mode === 'bus';
      // a train is a little wider than its line, a bus than its thin line: both shrink zoomed out like the stations
      const r = (bus ? Math.max(2.6, Math.min(5, 2.2 + Math.max(0, z - 3) * 0.6)) : Math.max(3.4, Math.min(7.5, (3.2 + (8.5 - 3.2) * Math.max(0, Math.min(1, z / 5))) * 0.8))) * big;
      ctx.globalAlpha = stale ? 0.35 : 1;
      if (v.bearing !== null) {
        const a = (v.bearing - 90) * Math.PI / 180;
        ctx.beginPath();
        ctx.moveTo(x + Math.cos(a) * (r + 5), y + Math.sin(a) * (r + 5));
        ctx.lineTo(x + Math.cos(a + 2.2) * r, y + Math.sin(a + 2.2) * r);
        ctx.lineTo(x + Math.cos(a - 2.2) * r, y + Math.sin(a - 2.2) * r);
        ctx.closePath();
        ctx.fillStyle = INK; ctx.fill();
      }
      ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fillStyle = bus ? COLORS.bus : line.color;
      if (v.source === 'scheduled') { ctx.fillStyle = '#fff'; ctx.fill(); } else ctx.fill();
      ctx.lineWidth = Math.max(1.1, r * 0.3); ctx.strokeStyle = bus ? INK : '#ffffff'; ctx.stroke();
      if (v.added) { ctx.setLineDash([3, 2]); ctx.strokeStyle = INK; ctx.stroke(); ctx.setLineDash([]); }
      if (v.delay !== null && v.delay !== undefined && v.delay >= 60) {
        ctx.font = `700 ${14 * big}px ${FONT}`; ctx.fillStyle = INK; ctx.fillText(`+${Math.round(v.delay / 60)}`, x + r + 4, y - r - 2);
      }
      if (this.selectedVehicle === v.id) {
        ctx.beginPath(); ctx.arc(x, y, r + 7, 0, Math.PI * 2);
        ctx.lineWidth = 3; ctx.strokeStyle = INK; ctx.stroke();
        ctx.beginPath(); ctx.arc(x, y, r + 11, 0, Math.PI * 2);
        ctx.lineWidth = 2; ctx.strokeStyle = 'rgba(43,181,156,.8)'; ctx.stroke();
      }
      if (this.hover?.kind === 'vehicle' && this.hover.vehicle.id === v.id) {
        ctx.beginPath(); ctx.arc(x, y, r + 4, 0, Math.PI * 2);
        ctx.lineWidth = 2.5; ctx.strokeStyle = '#2bb59c'; ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;
  }

  /** Where a vehicle is drawn right now (mid-glide between two reports). */
  vehicleXY(v: Vehicle): [number, number] {
    const from = this.glideFrom.get(v.id);
    if (!from) return [v.x, v.y];
    const t = Math.min(1, (performance.now() - this.glideStart) / 1200);
    const e = 1 - (1 - t) ** 2;
    return [from.x + (v.x - from.x) * e, from.y + (v.y - from.y) * e];
  }

  setVehicles(list: Vehicle[], live: boolean) {
    this.glideFrom.clear();
    if (!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      for (const v of list) {
        const prev = this.lastPos.get(v.id);
        if (prev && Math.hypot(prev.x - v.x, prev.y - v.y) < 3000) this.glideFrom.set(v.id, prev);
      }
    }
    this.lastPos = new Map(list.map(v => [v.id, { x: v.x, y: v.y }]));
    this.glideStart = performance.now();
    this.vehicles = list;
    this.vehiclesLive = live;
    const tick = () => { this.invalidate(); if (performance.now() - this.glideStart < 1250) requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
  }

  setPeople(list: PersonMarker[]) { this.people = list; this.invalidate(); }

  /** True while the person is dragging or pinching (following pauses). */
  get interacting() { return this.pointers.size > 0; }

  private drawPins() {
    const ctx = this.ctx;
    for (const p of this.pins) {
      const [x, y] = this.toScreen(p.x, p.y);
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.bezierCurveTo(x - 14, y - 16, x - 14, y - 34, x, y - 34);
      ctx.bezierCurveTo(x + 14, y - 34, x + 14, y - 16, x, y);
      ctx.fillStyle = p.label === 'A' ? '#1e8f7a' : INK;
      ctx.fill();
      ctx.lineWidth = 2; ctx.strokeStyle = '#ffffff'; ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.font = `800 14px ${FONT}`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(p.label, x, y - 23);
    }
  }

  private drawPeople() {
    const ctx = this.ctx;
    for (const person of this.people) {
      const [x, y] = this.toScreen(person.x, person.y);
      if (x < -40 || y < -40 || x > this.w + 40 || y > this.h + 40) continue;
      ctx.beginPath(); ctx.arc(x, y, 7, 0, Math.PI * 2); ctx.fillStyle = '#2b7a6b'; ctx.fill();
      ctx.lineWidth = 2; ctx.strokeStyle = '#fff'; ctx.stroke();
      ctx.font = `700 14px ${FONT}`; ctx.textAlign = 'left'; ctx.textBaseline = 'bottom';
      ctx.fillStyle = INK; ctx.fillText(`${person.name} · ${Math.max(0, Math.round((Date.now() - person.ts) / 60000))} min ago`, x + 10, y - 4);
    }
  }
}

function airportShapes(net: Network): Airport {
  const line = (a: number[]) => { const out = new Float32Array(a.length); for (let i = 0; i < a.length; i += 2) { const [x, y] = project(net, a[i], a[i + 1]); out[i] = x; out[i + 1] = y; } return out; };
  return {
    terminals: LOGAN.terminals.map(t => t.shape.map(line)), buildings: LOGAN.buildings.map(b => b.map(line)),
    roads: LOGAN.roads.map(r => ({ main: !!r[0], pts: line(r.slice(1)) })), runways: LOGAN.runways.map(line),
  };
}

function addPolyline(p: Path2D, pts: Float32Array) {
  if (pts.length < 4) return;
  p.moveTo(pts[0], pts[1]);
  for (let i = 2; i < pts.length; i += 2) p.lineTo(pts[i], pts[i + 1]);
}

function hitKey(h: Hit) {
  if (!h) return '';
  return h.kind === 'station' ? `s${h.station.index}` : h.kind === 'line' ? `l${h.line.index}` : h.kind === 'other' ? `o${h.id}` : h.kind === 'landmark' ? `m${h.mark.id}` : `v${h.vehicle.id}`;
}

/** The piece of a line's track between two points (for drawing an itinerary leg on its real shape). */
export function sliceTrack(line: Line, ax: number, ay: number, bx: number, by: number): Float32Array | null {
  let best: { d: number; path: Float32Array; i: number; j: number } | null = null;
  for (const p of line.paths) {
    let ia = 0, ib = 0, da = Infinity, db = Infinity;
    for (let k = 0; k < p.length; k += 2) {
      const d1 = (p[k] - ax) ** 2 + (p[k + 1] - ay) ** 2;
      const d2 = (p[k] - bx) ** 2 + (p[k + 1] - by) ** 2;
      if (d1 < da) { da = d1; ia = k; }
      if (d2 < db) { db = d2; ib = k; }
    }
    const d = Math.sqrt(da) + Math.sqrt(db);
    if (!best || d < best.d) best = { d, path: p, i: ia, j: ib };
  }
  if (!best || best.d > 1200) return null;
  const { path, i, j } = best;
  if (i <= j) return path.slice(i, j + 2);
  const out = new Float32Array(i - j + 2);
  for (let k = i, o = 0; k >= j; k -= 2, o += 2) { out[o] = path[k]; out[o + 1] = path[k + 1]; }
  return out;
}
