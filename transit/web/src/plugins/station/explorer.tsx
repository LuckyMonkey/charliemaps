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
const TOOLS_W = 54;   // the round tool buttons down the right edge: labels keep clear of them

/** The starting view for this screen: of a few turns around the isometric one, the one that draws the station
 * biggest (a tall phone wants the long side running up the screen, a wide desk across it). */
function frame(model: Model, W: number, H: number) {
  let best = { az: ISO.az, scale: 0, ox: 0, oy: 0 };
  for (let k = 0; k < 8; k++) {
    const view = { ...ISO, az: ISO.az + k * Math.PI / 8 };
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const f of model.faces) for (const p of f.pts) { const q = project(p, view, model.center); x0 = Math.min(x0, q[0]); x1 = Math.max(x1, q[0]); y0 = Math.min(y0, q[1]); y1 = Math.max(y1, q[1]); }
    const scale = Math.min((W - 40 - TOOLS_W) / Math.max(1, x1 - x0), (H - 70) / Math.max(1, y1 - y0));
    // the isometric view wins ties (within 8%): it is the one people expect
    if (scale > best.scale * (k ? 1.08 : 1)) best = { az: view.az, scale, ox: -(x0 + x1) / 2 * scale - TOOLS_W / 2, oy: -(y0 + y1) / 2 * scale + 14 };
  }
  return best;
}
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
  const fit = useRef<{ model: Model; W: number; H: number; az: number; scale: number; ox: number; oy: number } | null>(null);

  const draw = useCallback(() => {
    queued.current = 0;
    const svg = svgRef.current;
    if (!svg) return;
    const W = svg.clientWidth || 600, H = svg.clientHeight || 400, v = view.current;
    if (!fit.current || fit.current.model !== model || fit.current.W !== W || fit.current.H !== H) {
      // a new station (or the floors spread) turns to the best view; a resize keeps the turn the person chose
      const turnTo = !fit.current || fit.current.model !== model;
      fit.current = { model, W, H, ...frame(model, W, H) };
      if (turnTo) v.az = fit.current.az;
    }
    const scale = fit.current.scale * v.zoom, ox = fit.current.ox * v.zoom, oy = fit.current.oy * v.zoom;
    const P = (p: V3) => { const q = project(p, v, model.center); return [W / 2 + v.px + ox + q[0] * scale, H / 2 + v.py + oy + q[1] * scale, q[2]] as const; };
    const xy = (p: V3) => { const q = P(p); return `${q[0].toFixed(1)},${q[1].toFixed(1)}`; };
    const items: [number, string][] = [];
    for (const f of model.faces) {
      if (!faceShown(f, v)) continue;
      let depth = 0;
      const pts = f.pts.map(p => { const q = P(p); depth += q[2]; return `${q[0].toFixed(1)},${q[1].toFixed(1)}`; });
      const stroke = f.kind === 'ground' ? '#7d8c74' : '#2a2925';
      items.push([depth / f.pts.length, `<polygon points="${pts.join(' ')}" fill="${f.fill}"${f.opacity ? ` fill-opacity="${f.opacity}"` : ''} stroke="${stroke}" stroke-width="${f.kind === 'ground' ? 1.2 : 1}"${f.dash ? ' stroke-dasharray="6 4"' : ''}/>`]);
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
    // pins: a white disc with a dark ring (the T's proportions) on a short stem, the glyph inside
    // labels: sign plates (white bold Helvetica on a dark plate; platforms lead with a block of the line colour)
    const labels: { x: number; y: number; text: string; cls: string; w: number; color?: string; pin?: number }[] = [];
    const r = Math.max(8, Math.min(13, 10 * Math.sqrt(v.zoom)));
    const pinsAt: [number, number][] = [];
    for (const m of model.marks) {
      // bus berths crowd the trains out: their names show once zoomed in, or when the walk uses them
      const line = data.nodes[m.node]?.[4], berth = m.kind === 'platform' && (line === 'Bus' || !line) && m.node !== from && m.node !== to && v.zoom < 1.6;
      // platforms and entrances get a full pin on a stem; gates and elevators a small one sitting on the spot
      const big = m.kind === 'platform' || m.kind === 'entrance', rr = big ? r : r * 0.62;
      const [x, y] = P(m.at);
      let lift = big ? r * 1.6 : 0;
      // pins on the same spot (platforms the MBTA puts at one point) stack upward on a longer stem
      if (big) { while (pinsAt.some(([px, py]) => Math.abs(px - x) < r * 1.6 && Math.abs(py - (y - lift)) < r * 1.9)) lift += r * 2.2; pinsAt.push([x, y - lift]); }
      const onWalk = m.node === from || m.node === to;
      const ring = m.kind === 'platform' ? m.color : '#1d1d1b';
      out.push((big ? `<line x1="${x.toFixed(1)}" y1="${y.toFixed(1)}" x2="${x.toFixed(1)}" y2="${(y - lift).toFixed(1)}" class="cm-ex-stem"/>` : '')
        + `<circle cx="${x.toFixed(1)}" cy="${(y - lift).toFixed(1)}" r="${rr.toFixed(1)}" fill="#fff" stroke="${ring}" stroke-width="${(rr * 0.28).toFixed(1)}"/>`
        + `<text x="${x.toFixed(1)}" y="${(y - lift + rr * 0.42).toFixed(1)}" class="cm-ex-glyph" font-size="${(rr * 1.15).toFixed(1)}" fill="${ring}">${GLYPH[m.glyph]}</text>`);
      if (m.label && !berth) {
        const plat = m.kind === 'platform', fs = plat ? 12 : 10.5;
        labels.push({ x: x + r + 5, y: y - lift + 4, text: m.label, cls: plat ? (onWalk ? 'cm-ex-sign on' : 'cm-ex-sign') : 'cm-ex-sign small',
          w: m.label.length * fs * 0.58 + 8 + (plat ? 12 : 0), color: plat ? m.color : undefined, pin: r + 5 });
      }
    }
    // start and end of the walk, then the numbered steps
    if (path) {
      const a = P(model.pos[from]), b = P(model.pos[to]);
      out.push(`<circle cx="${a[0].toFixed(1)}" cy="${a[1].toFixed(1)}" r="6" class="cm-ex-start"/><circle cx="${b[0].toFixed(1)}" cy="${b[1].toFixed(1)}" r="6" class="cm-ex-end"/>`);
      stepAt.forEach((p, k) => {
        if (k === 0 || k === stepAt.length - 1) return;
        const [x, y] = P(p);
        out.push(`<g class="cm-ex-step${k === lit ? ' on' : ''}"><circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${k === lit ? 11 : 8}"/><text x="${x.toFixed(1)}" y="${(y + 3.5).toFixed(1)}">${k + 1}</text></g>`);
      });
    }
    // floor names at each floor's west corner
    for (const l of model.levels) { const [x, y] = P(l.anchor); labels.unshift({ x: x - 6, y, text: l.name, cls: l.street ? 'cm-ex-l level street' : 'cm-ex-l level', w: l.name.length * 6.4 }); }
    // labels that would overlap one already placed are left out (the pin still shows)
    const placed: [number, number, number, number][] = [];
    const level_ = (l: { cls: string }) => l.cls.includes('level');
    for (const l of labels) {
      // a sign that would run off the right (or under the tools) goes on the pin's left instead
      const flip = !level_(l) && l.pin !== undefined && l.x + l.w > W - TOOLS_W && l.x - 2 * l.pin - l.w > 4;
      const level = level_(l), x0 = level ? l.x - l.w : flip ? l.x - 2 * l.pin! - l.w : l.x, box: [number, number, number, number] = [x0, l.y - 12, x0 + l.w, l.y + 4];
      if (placed.some(q => box[0] < q[2] && box[2] > q[0] && box[1] < q[3] && box[3] > q[1])) continue;
      placed.push(box);
      if (level) { out.push(`<text x="${l.x.toFixed(1)}" y="${l.y.toFixed(1)}" class="${l.cls}" text-anchor="end">${esc(l.text)}</text>`); continue; }
      const small = l.cls.includes('small'), hgt = small ? 15 : 17, top = l.y - hgt + 5;
      out.push(`<g class="${l.cls}"><rect x="${x0.toFixed(1)}" y="${top.toFixed(1)}" width="${l.w.toFixed(1)}" height="${hgt}" rx="2" class="plate"/>`
        + (l.color ? `<rect x="${(x0 + 3).toFixed(1)}" y="${(top + 3).toFixed(1)}" width="9" height="${hgt - 6}" fill="${l.color}" class="block"/>` : '')
        + `<text x="${(x0 + (l.color ? 16 : 4)).toFixed(1)}" y="${(top + hgt - 4.5).toFixed(1)}">${esc(l.text)}</text></g>`);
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
    let pan = false;
    const spot = () => [...down.values()];
    const onDown = (e: PointerEvent) => { svg.setPointerCapture(e.pointerId); down.set(e.pointerId, { x: e.clientX, y: e.clientY }); pan = e.button === 2 || e.shiftKey; };
    const onMove = (e: PointerEvent) => {
      const was = down.get(e.pointerId);
      if (!was) return;
      const v = view.current;
      if (down.size === 1) {
        const dx = e.clientX - was.x, dy = e.clientY - was.y;
        if (pan) { v.px += dx; v.py += dy; } else { v.az -= dx * 0.008; v.el = Math.min(EL_MAX, Math.max(EL_MIN, v.el + dy * 0.006)); }
      } else if (down.size === 2) {
        const [a, b] = spot(), before = Math.hypot(a.x - b.x, a.y - b.y);
        const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
        down.set(e.pointerId, { x: e.clientX, y: e.clientY });
        const [c, d] = spot(), after = Math.hypot(c.x - d.x, c.y - d.y);
        if (before > 0) v.zoom = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, v.zoom * after / before));
        v.px += (c.x + d.x) / 2 - mx; v.py += (c.y + d.y) / 2 - my;
        redraw();
        return;
      }
      down.set(e.pointerId, { x: e.clientX, y: e.clientY });
      redraw();
    };
    const onUp = (e: PointerEvent) => { down.delete(e.pointerId); };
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
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(redraw) : null;
    ro?.observe(svg);
    svg.addEventListener('pointerdown', onDown); svg.addEventListener('pointermove', onMove);
    svg.addEventListener('pointerup', onUp); svg.addEventListener('pointercancel', onUp);
    svg.addEventListener('wheel', onWheel, { passive: false }); svg.addEventListener('keydown', onKey); svg.addEventListener('contextmenu', noMenu);
    return () => {
      ro?.disconnect();
      svg.removeEventListener('pointerdown', onDown); svg.removeEventListener('pointermove', onMove);
      svg.removeEventListener('pointerup', onUp); svg.removeEventListener('pointercancel', onUp);
      svg.removeEventListener('wheel', onWheel); svg.removeEventListener('keydown', onKey); svg.removeEventListener('contextmenu', noMenu);
      if (queued.current) cancelAnimationFrame(queued.current);
      queued.current = 0;
    };
  }, [redraw]);

  const reset = (top = false) => { view.current = { ...ISO, az: fit.current?.az ?? ISO.az, el: top ? EL_MAX : ISO.el, zoom: 1, px: 0, py: 0 }; redraw(); };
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
        <svg ref={svgRef} className="cm-ex-svg" tabIndex={0} role="img" aria-label={`3D map of ${props.title}: drag to turn, scroll or pinch to zoom`} />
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
        ? "From the MBTA's station data. Entrances: the MBTA's positions. Platforms and tracks: placed on the MBTA's track lines (derived). Walkways between them: laid out from the MBTA's walking graph (estimated, not to scale; ⋯ shows them all). Heights stretched to read."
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
