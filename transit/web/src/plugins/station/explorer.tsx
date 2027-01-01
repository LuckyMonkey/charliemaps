// The in-station explorer (docs/STATIONS.md, "Explorer"): a layered dollhouse of the station drawn as SVG. The street
// on top as an outline with the entrances, the floors below with their far walls standing (the near ones cut away),
// platforms with their tracks, stairs, escalators and elevator shafts between floors, and the walk you pick drawn
// through all of it. Drag to turn it, pinch or scroll to zoom, two fingers (or right-drag) to move it.
//
// Around the drawing, the answers a rider needs first: how long, which elevator, whether it is step free, what is out of
// service, and every exit with its number.
//
// Cheap on purpose: no WebGL and no animation loop. The model is built once (model.ts); a redraw is one projection and
// one sort of a few hundred flat shapes, and happens only when the view or the walk changes.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import './explorer.css';
import { loadStation } from './data';
import { buildModel, faceShown, ISO, platformLabel, pointAlong, project, walkFractions, type Glyph, type Model, type TrackHints, type V3, type View } from './model';
import { outagesFrom, type Outage } from './outages';
import { frame, layPlates } from './plates';
import { choosable, dropOffOnly, exitName, exitNote, exitText, findPlatform, isBus, lineWord, noWalk, reach, shortestWalk, walkFacts, walkSteps, type StationData } from './route';
import { getJson } from '../api';

/** Code points in the station glyph font (tools/make-station-glyphs.py). */
const GLYPH: Record<Glyph, string> = {
  elevator: '\ue000', escalator: '\ue001', stairs: '\ue002', faregate: '\ue003', entrance: '\ue004', train: '\ue005', exit: '\ue006',
};
const EL_MIN = 0.12, EL_MAX = 1.5, ZOOM_MIN = 0.4, ZOOM_MAX = 8;
/** The MBTA's alerts are asked for again this often while the map is open and on the screen. */
const ALERTS_MS = 120_000;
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
  const platforms = here.filter(([n]) => n[3] === 'platform' && !isBus(n) && !dropOffOnly(n)), lines = [...new Set(platforms.map(([n]) => n[4]))];
  if (lines.length >= 2) return [platforms.find(([n]) => n[4] === lines[0])![1], platforms.find(([n]) => n[4] === lines[1])![1]];
  const platform = platforms[0] ?? data.nodes.map((n, i) => [n, i] as const).find(([n]) => n[3] === 'platform');
  const doors = here.filter(([n]) => n[3] === 'entrance'), leads = platform ? reach(data, platform[1], true) : new Set<number>();
  const entrance = doors.find(([, i]) => leads.has(i)) ?? doors[0];
  return [entrance?.[1] ?? 0, platform?.[1] ?? 0];
}

export default function Explorer(props: Props) {
  const [data, setData] = useState<StationData | null | undefined>(undefined);
  useEffect(() => { let alive = true; setData(undefined); void loadStation(props.station).then(d => { if (alive) setData(d); }); return () => { alive = false; }; }, [props.station]);
  if (data === undefined) return <p className="muted cm-st-none">Loading the station…</p>;
  if (data === null) return <p className="muted cm-st-none">No station map for {props.title} yet.</p>;
  return <Dollhouse key={props.station} data={data} {...props} />;
}

/** What is out of service here now. Costs no request of its own to the MBTA: the same shared answer as the service alerts. */
function useOutages(stations: string[]): Map<string, Outage> {
  const [out, setOut] = useState<Map<string, Outage>>(() => new Map());
  const key = stations.join();
  useEffect(() => {
    let alive = true;
    const ask = () => {
      if (document.visibilityState !== 'visible') return;
      void Promise.all(key.split(',').map(id => getJson<{ live?: boolean; alerts: Parameters<typeof outagesFrom>[0] }>(`api/v1/alerts?station=${id}`)))
        .then(all => { if (alive) setOut(outagesFrom(all.flatMap(a => a.alerts))); }).catch(() => undefined);
    };
    ask();
    const timer = setInterval(ask, ALERTS_MS);
    return () => { alive = false; clearInterval(timer); };
  }, [key]);
  return out;
}

const minutes = (n: number) => `${n} min`;

function Dollhouse({ data, ...props }: Props & { data: StationData }) {
  const [[from, to], setWalk] = useState<[number, number]>(() => firstWalk(data, props));
  const [stepFree, setStepFree] = useState(false);
  const [spread, setSpread] = useState(false);
  const [lit, setLit] = useState(-1);
  const [whole, setWhole] = useState(false);                // the whole station with every pin and walkway: off unless asked
  const outages = useOutages(data.stations);
  const shut = useMemo(() => new Set(outages.keys()), [outages]);
  const indoors = data.edges.length > 0;
  const model = useMemo<Model>(() => buildModel(data, props.hints ?? {}, spread ? 1.8 : 1), [data, props.hints, spread]);
  // the walk that works now; when an outage leaves none, the one on the map, with the broken part marked
  const { path, around, stuck } = useMemo(() => {
    const now = shortestWalk(data, from, to, stepFree, shut), map = shut.size ? shortestWalk(data, from, to, stepFree) : now;
    const broken = (map ?? []).map(i => String(data.edges[i][7])).filter(id => shut.has(id));
    return { path: now ?? map, around: now ? [...new Set(broken)] : [], stuck: now ? [] : [...new Set(broken)] };
  }, [data, from, to, stepFree, shut]);
  const facts = useMemo(() => path && walkFacts(data, path), [data, path]);
  const free = useMemo(() => { const p = shortestWalk(data, from, to, true, shut); return p && walkFacts(data, p); }, [data, from, to, shut]);
  const onWalk = useMemo(() => new Set((path ?? []).flatMap(i => [data.edges[i][0], data.edges[i][1]])), [data, path]);
  const steps = useMemo(() => path ? walkSteps(data, from, path, walkFractions(data, model.pos, path)) : [], [data, from, path, model]);
  const stepAt = useMemo(() => steps.map(s => pointAlong(data, model.pos, path ?? [], from, s.at)), [steps, data, model, path, from]);

  const svgRef = useRef<SVGSVGElement>(null);
  const view = useRef<View & { zoom: number; px: number; py: number }>({ ...ISO, zoom: 1, px: 0, py: 0 });
  const queued = useRef(0);
  // the starting fit: the walk at the isometric view, worked out once per walk (so turning doesn't jump)
  const fit = useRef<{ model: Model; path: number[] | null; whole: boolean; W: number; H: number; scale: number; ox: number; oy: number } | null>(null);

  const draw = useCallback(() => {
    queued.current = 0;
    const svg = svgRef.current;
    if (!svg) return;
    const W = svg.clientWidth || 600, H = svg.clientHeight || 400, v = view.current;
    const f0 = fit.current;
    if (!f0 || f0.model !== model || f0.path !== path || f0.whole !== whole || f0.W !== W || f0.H !== H) {
      if (f0 && (f0.path !== path || f0.whole !== whole)) { v.zoom = 1; v.px = v.py = 0; }
      const walk = whole || !path?.length ? [] : [model.pos[from], ...path.map(ei => model.pos[data.edges[ei][1]])];
      fit.current = { model, path, whole, W, H, ...frame(model, W, H, walk) };
    }
    const scale = fit.current!.scale * v.zoom, ox = fit.current!.ox * v.zoom, oy = fit.current!.oy * v.zoom;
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
      if (s.kind === 'hall' && !whole) continue;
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
    const plates = layPlates(model, P, v.zoom, from, to, W, H, onWalk, whole || !path || v.zoom > 1.8, path ? [model.pos[from], ...path.map(ei => model.pos[data.edges[ei][1]])] : []);
    for (const { x, y, foot, r, big, mark: m } of plates.pins) {
      const out1 = !!m.lift && shut.has(m.lift), ring = out1 ? '#c5221f' : m.kind === 'platform' ? m.color : '#1d1d1b';
      out.push((big ? `<line x1="${x.toFixed(1)}" y1="${foot.toFixed(1)}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}" class="cm-ex-stem"/>` : '')
        + `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${r.toFixed(1)}" fill="#fff" stroke="${ring}" stroke-width="${(r * 0.28).toFixed(1)}"/>`
        + `<text x="${x.toFixed(1)}" y="${(y + r * 0.42).toFixed(1)}" class="${m.no ? 'cm-ex-no' : 'cm-ex-glyph'}" font-size="${(r * 1.15).toFixed(1)}" fill="${ring}">${m.no || GLYPH[m.glyph]}</text>`
        + (out1 ? `<path d="M${(x - r).toFixed(1)},${(y + r).toFixed(1)}l${(2 * r).toFixed(1)},${(-2 * r).toFixed(1)}" stroke="${ring}" stroke-width="2.5"/>` : ''));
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
    for (const l of plates.shown) {
      const x = l.x.toFixed(1), y = l.y.toFixed(1);
      if (l.cls === 'level' || l.cls === 'street') { out.push(`<text x="${x}" y="${(l.y + 11).toFixed(1)}" class="cm-ex-l level ${l.cls}">${esc(l.text)}</text>`); continue; }
      if (l.lead) out.push(`<line x1="${l.lead[0].toFixed(1)}" y1="${l.lead[1].toFixed(1)}" x2="${Math.max(l.x + 6, Math.min(l.x + l.w - 6, l.lead[0])).toFixed(1)}" y2="${(l.y + (l.y > l.lead[1] ? 0 : l.h)).toFixed(1)}" stroke="#0b5d35" stroke-width="2"/>`);
      out.push(`<g class="cm-ex-${l.cls}"><rect x="${x}" y="${y}" width="${l.w.toFixed(1)}" height="${l.h}" rx="2" class="plate"/>`
        + (l.color ? `<rect x="${(l.x + 3).toFixed(1)}" y="${(l.y + 3).toFixed(1)}" width="9" height="${l.h - 6}" fill="${l.color}" class="block"/>` : '')
        + `<text x="${(l.x + (l.color ? 16 : 4)).toFixed(1)}" y="${(l.y + l.h - 4.5).toFixed(1)}" textLength="${(l.w - (l.color ? 21 : 8)).toFixed(1)}" lengthAdjust="spacingAndGlyphs">${esc(l.text)}</text></g>`);
    }
    svg.innerHTML = `<defs><marker id="cm-ex-arrow" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="5" markerHeight="5" orient="auto"><path d="M1,1 L9,5 L1,9 z" fill="#fff"/></marker></defs>${out.join('')}`;
  }, [model, path, from, to, data, stepAt, lit, whole, onWalk, shut]);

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

  const reset = (top = false) => { view.current = { ...ISO, el: top ? EL_MAX : ISO.el, zoom: 1, px: 0, py: 0 }; redraw(); };
  const many = data.stations.length > 1;
  const choices = useMemo(() => {
    const where = (i: number) => many ? ` · ${data.names[data.stations.indexOf(data.nodes[i][8])] ?? ''}` : '';
    const all = choosable(data).map(i => { const n = data.nodes[i]; return { i, group: n[3] === 'entrance' ? 'Exits' : isBus(n) ? 'Buses' : 'Trains', text: `${n[3] === 'entrance' ? exitText(n) : platformLabel(n)}${where(i)}` }; })
      .sort((a, b) => a.text.localeCompare(b.text, 'en', { numeric: true }));
    return ['Trains', 'Exits', 'Buses'].map(g => <optgroup key={g} label={g}>{all.filter(c => c.group === g).map(c => <option key={c.i} value={c.i}>{c.text}</option>)}</optgroup>);
  }, [data, many]);
  // every door of this station, for the platform in hand: which exit, how far, and whether it is step free right now
  const anchor = data.nodes[from][3] === 'platform' ? from : to, leaving = anchor === from;
  const doors = useMemo(() => {
    if (data.nodes[anchor][3] !== 'platform') return [];
    return data.nodes.flatMap((n, i) => {
      if (n[3] !== 'entrance' || n[8] !== data.nodes[anchor][8]) return [];
      const p = leaving ? shortestWalk(data, anchor, i, false, shut) : shortestWalk(data, i, anchor, false, shut);
      const q = leaving ? shortestWalk(data, anchor, i, true, shut) : shortestWalk(data, i, anchor, true, shut);
      // step free by this door, not by going round to another one
      const free = !!q && q.slice(1).every(k => data.nodes[data.edges[k][0]][3] !== 'entrance');
      return p ? [{ i, name: exitName(n), min: walkFacts(data, p).minutes, free, note: exitNote(data, i) }] : [];
    }).sort((a, b) => a.name.no.localeCompare(b.name.no, 'en', { numeric: true }) || a.min - b.min);
  }, [data, anchor, leaving, shut]);
  const go = (a: number, b: number) => { setLit(-1); setWalk([a, b]); };
  const kindOf = (id: string) => data.edges.find(e => e[7] === id)?.[2] ?? 'elevator';
  const names = (ids: string[]) => ids.map((id, k) => `${k ? kindOf(id) : kindOf(id).replace(/^e/, 'E')} ${id}`).join(' and ');

  return (
    <figure className="cm-ex" aria-label={`Inside ${props.title}`}>
      {indoors && <div className="cm-ex-pick">
        <label><span>From</span> <select value={from} onChange={e => go(Number(e.target.value), to)}>{choices}</select></label>
        <label><span>To</span> <select value={to} onChange={e => go(from, Number(e.target.value))}>{choices}</select></label>
        <button type="button" className="cm-ex-swap" onClick={() => go(to, from)} title="The other way round" aria-label="The other way round">⇅</button>
      </div>}
      <div className="cm-ex-stage">
        <svg ref={svgRef} className="cm-ex-svg" tabIndex={0} role="img" aria-label={`3D map of ${props.title}: drag to turn, scroll or pinch to zoom`} />
        <div className="cm-ex-tools">
          <button type="button" onClick={() => reset()} title="Back to the starting view">↺</button>
          <button type="button" onClick={() => reset(true)} title="Look straight down">⬇</button>
          <button type="button" className={spread ? 'on' : ''} onClick={() => setSpread(s => !s)} title="Spread the floors apart">☰</button>
          {indoors && <button type="button" className={whole ? 'on' : ''} onClick={() => setWhole(w => !w)} title="The whole station, with every walkway (positions estimated)">⋯</button>}
        </div>
      </div>
      {!indoors ? <p className="muted cm-st-none">A street-level stop: you board from the platform in the street. The MBTA maps nothing indoors here, so there is no walk to draw.</p> : <>
      <div className="cm-ex-facts">
        {facts && !stuck.length && <span>About <b>{minutes(facts.minutes)}</b>{facts.stepFree ? <b className="free">Step free</b> : <b>Stairs or escalator</b>}</span>}
        <label className="cm-st-free"><input type="checkbox" checked={stepFree} onChange={e => { setLit(-1); setStepFree(e.target.checked); }} /> Step free only</label>
        {facts && !facts.stepFree && <span className="muted">{free ? `Step free way: about ${minutes(free.minutes)}${free.elevators.some(Boolean) ? `, elevator ${free.elevators.filter(Boolean).join(', ')}` : ''}.` : shut.size && shortestWalk(data, from, to, true) ? 'No step free way right now: an elevator is out of service.' : 'No step free way on the MBTA\'s map.'}</span>}
      </div>
      {around.length > 0 && <p className="notice warn cm-ex-out">{names(around)} {around.length > 1 ? 'are' : 'is'} out of service. This way goes around.</p>}
      {stuck.map(id => <p key={id} className="notice warn cm-ex-out"><b>{names([id])} is out of service</b>, and the map has no other {stepFree ? 'step free ' : ''}way.{outages.get(id)?.advice ? ` The MBTA says: ${outages.get(id)!.advice}` : ''}</p>)}
      {!path ? <p className="muted cm-st-none">{noWalk(data, from, to, stepFree)}</p>
        : <ol className="cm-ex-steps">{steps.map((s, k) => <li key={k} className={k === lit ? 'on' : ''}><button type="button" onClick={() => setLit(k === lit ? -1 : k)}><b>{k + 1}</b><span>{s.text}{s.lift && shut.has(s.lift) ? <em> Out of service now.</em> : null}</span></button></li>)}</ol>}
      {doors.length > 0 && <div className="cm-ex-doors"><h3>{leaving ? 'Exits' : 'Ways in'} for {platformLabel(data.nodes[anchor])}</h3>
        {doors.map(d => <button key={d.i} type="button" className={d.i === from || d.i === to ? 'on' : ''} onClick={() => leaving ? go(anchor, d.i) : go(d.i, anchor)}>
          <b>{d.name.no || '↗'}</b><span>{d.name.text}{d.name.lift ? ' (elevator)' : ''}<small>{minutes(d.min)}{d.free ? ', step free' : ''}{d.note ? `. ${d.note}` : ''}</small></span></button>)}</div>}
      </>}
      <figcaption className="muted">{indoors
        ? "From the MBTA's station data. Entrances: the MBTA's positions. Platforms and tracks: placed on the MBTA's track lines (derived). Walkways between them: laid out from the MBTA's walking graph (estimated, not to scale; ⋯ shows the whole station). Heights stretched to read."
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
