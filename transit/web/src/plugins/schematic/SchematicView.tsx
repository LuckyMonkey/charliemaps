// The T map view: the schematic from layout.ts drawn as one SVG. Pan by dragging, zoom with the wheel, a pinch or
// the buttons. Geometry is laid out in "scaled" units (grid × zoom) so lines and text stay crisp at every zoom;
// panning only moves one group. Labels are placed greedily (ends and interchanges first) so none overlap: zoom in
// and more appear. Lines that share a stretch run side by side.
import { useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import type { Network } from '../../data';
import type { RunningVehicle } from '../../timetable';
import { buildSchematic, type Pt } from './layout';
import { placeLabels } from './labels';

export type SchematicProps = {
  net: Network;
  alerted: Record<string, number>;
  focus: { line: string | null; station: string | null; a: string | null; b: string | null };
  /** the focused line's vehicles, from the timetable (timetable.ts) */
  vehicles?: RunningVehicle[];
  /** stretches with no trains (suspension alerts): drawn grey with the shuttle beside them */
  disrupted?: { route: string; stations: string[] }[];
  onStation(id: string): void;
  onLine(id: string): void;
};

type View = { s: number; tx: number; ty: number };
const LINE_W = 6;
const MIN_S = 8;
const MAX_S = 160;

export default function SchematicView({ net, alerted, focus, vehicles = [], disrupted = [], onStation, onLine }: SchematicProps) {
  const map = useMemo(() => buildSchematic(net), [net]);
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 800, h: 600 });
  const [view, setView] = useState<View | null>(null);
  const [large, setLarge] = useState(false);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const moved = useRef(false);

  const bounds = useMemo(() => {
    const xs = map.stations.map(s => s.at[0]);
    const ys = map.stations.map(s => s.at[1]);
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] as const;
  }, [map]);

  const fit = () => {
    const [x0, y0, x1, y1] = bounds;
    const pad = 48;
    const s = Math.max(MIN_S, Math.min(MAX_S, Math.min((size.w - pad * 2) / (x1 - x0 || 1), (size.h - pad * 2) / (y1 - y0 || 1))));
    setView({ s, tx: size.w / 2 - ((x0 + x1) / 2) * s, ty: size.h / 2 - ((y0 + y1) / 2) * s });
  };

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth || 800, h: el.clientHeight || 600 }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // refit whenever the box changes size (the sheet moved, the phone turned) until the person pans or zooms
  const touched = useRef(false);
  useEffect(() => { if (!view || !touched.current) fit(); }, [size]); // eslint-disable-line react-hooks/exhaustive-deps

  const s = view?.s ?? 20;
  const sc = (p: Pt): Pt => [p[0] * s, p[1] * s];

  // Segments grouped by station pair: each distinct colour gets its own offset lane.
  const lanes = useMemo(() => {
    const byPair = new Map<string, { a: Pt; b: Pt; colors: { color: string; route: string }[] }>();
    for (const g of map.segs) {
      const key = [g.a.join(','), g.b.join(',')].sort().join('|');
      const e = byPair.get(key) ?? byPair.set(key, { a: g.a, b: g.b, colors: [] }).get(key)!;
      if (!e.colors.some(c => c.color === g.color)) e.colors.push({ color: g.color, route: g.route });
    }
    return [...byPair.values()];
  }, [map]);

  const down = new Map<string, boolean>(); // "route|from|to" suspended
  for (const d of disrupted) {
    const set = new Set(d.stations);
    for (const g of map.segs) if (g.route === d.route && set.has(g.from) && set.has(g.to)) down.set(`${g.color}|${g.a.join(',')}|${g.b.join(',')}`, true);
  }

  const labels = useMemo(() => placeLabels(map, s, large), [map, s, large]);

  // ---- pan and zoom -------------------------------------------------------------------------------------------
  const zoomAt = (factor: number, cx: number, cy: number) => { touched.current = true; return setView(v => {
    if (!v) return v;
    const ns = Math.max(MIN_S, Math.min(MAX_S, v.s * factor));
    const k = ns / v.s;
    return { s: ns, tx: cx - (cx - v.tx) * k, ty: cy - (cy - v.ty) * k };
  }); };
  const local = (e: { clientX: number; clientY: number }) => {
    const r = box.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const onDown = (e: RPointerEvent) => {
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, local(e));
    moved.current = false;
  };
  const onMove = (e: RPointerEvent) => {
    const prev = pointers.current.get(e.pointerId);
    if (!prev) return;
    const p = local(e);
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.entries()];
      const other = a[0] === e.pointerId ? b[1] : a[1];
      const before = Math.hypot(prev.x - other.x, prev.y - other.y);
      const after = Math.hypot(p.x - other.x, p.y - other.y);
      if (before > 0) zoomAt(after / before, (p.x + other.x) / 2, (p.y + other.y) / 2);
    } else {
      const dx = p.x - prev.x, dy = p.y - prev.y;
      if (Math.abs(dx) + Math.abs(dy) > 2) { moved.current = true; touched.current = true; }
      setView(v => (v ? { ...v, tx: v.tx + dx, ty: v.ty + dy } : v));
    }
    pointers.current.set(e.pointerId, p);
  };
  const onUp = (e: RPointerEvent) => { pointers.current.delete(e.pointerId); };
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => { e.preventDefault(); const p = local(e); zoomAt(Math.exp(-e.deltaY * 0.0015), p.x, p.y); };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, []);
  const tap = (fn: () => void) => () => { if (!moved.current) fn(); };

  const dim = (route: string) => (focus.line && focus.line !== route && !(focus.line.startsWith('Green') && route.startsWith('Green')) ? 0.22 : 1);
  const focusColor = focus.line ? (net.lineById.get(focus.line)?.color ?? "#888") : '';

  return (
    <div className="schematic" ref={box} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>
      <svg width={size.w} height={size.h} role="img" aria-label="T map: rapid transit diagram">
        <g transform={`translate(${view?.tx ?? 0} ${view?.ty ?? 0})`}>
          {lanes.map((lane, i) => {
            const [ax, ay] = sc(lane.a), [bx, by] = sc(lane.b);
            const L = Math.hypot(bx - ax, by - ay) || 1;
            const nx = -(by - ay) / L, ny = (bx - ax) / L;
            return lane.colors.map((c, k) => {
              const o = (k - (lane.colors.length - 1) / 2) * LINE_W;
              const off = down.get(`${c.color}|${lane.a.join(',')}|${lane.b.join(',')}`) || down.get(`${c.color}|${lane.b.join(',')}|${lane.a.join(',')}`);
              const p = `M${ax + nx * o} ${ay + ny * o}L${bx + nx * o} ${by + ny * o}`;
              const q = `M${ax + nx * (o + LINE_W * 1.8)} ${ay + ny * (o + LINE_W * 1.8)}L${bx + nx * (o + LINE_W * 1.8)} ${by + ny * (o + LINE_W * 1.8)}`;
              return (
                <g key={`${i}-${k}`} opacity={dim(c.route)} onClick={tap(() => onLine(c.route))} className="sch-line">
                  <path d={p} stroke="transparent" strokeWidth={22} />
                  <path d={p} stroke={off ? '#9aa3ad' : c.color} strokeWidth={LINE_W} strokeLinecap="round" strokeDasharray={off ? '2 8' : undefined} />
                  {off && <path d={q} stroke={c.color} strokeWidth={3} strokeDasharray="7 5" strokeLinecap="round" />}
                </g>
              );
            });
          })}
          {disrupted.map(d => {
            const st = map.stations.filter(x => x.routes.includes(d.route) && d.stations.includes(x.id));
            if (st.length < 2) return null;
            const [x, y] = sc(st[Math.floor(st.length / 2)].at);
            return <text key={`sh-${d.route}`} x={x + 14} y={y + 26} className="sch-shuttle">🚌 Shuttle bus</text>;
          })}
          {map.stations.map(st => {
            const [x, y] = sc(st.at);
            const op = Math.max(...st.routes.map(dim));
            return (
              <g key={st.id} opacity={op} onClick={tap(() => onStation(st.id))} className="sch-station">
                <circle cx={x} cy={y} r={22} fill="transparent" />
                {st.interchange
                  ? <circle cx={x} cy={y} r={7.5} fill="#fff" stroke="#1d1d1f" strokeWidth={3} />
                  : <circle cx={x} cy={y} r={4} fill="#fff" stroke={net.lineById.get(st.routes[0])?.color ?? "#888"} strokeWidth={2.5} />}
                {(alerted[st.routes[0]] ?? 0) >= 7 && st.terminus && <circle cx={x + 9} cy={y - 9} r={4} fill="#d97706" />}
              </g>
            );
          })}
          {labels.map(l => (
            <text key={l.id} x={sc(l.at)[0] + l.dx} y={sc(l.at)[1] + l.dy} textAnchor={l.anchor} dominantBaseline="middle"
              className={`sch-label${l.bold ? ' bold' : ''}`} style={{ fontSize: l.fs }} onClick={tap(() => onStation(l.id))}>
              {l.text}
            </text>
          ))}
          {vehicles.map(v => {
            const a = map.pos.get(v.from), b = map.pos.get(v.to);
            if (!a || !b) return null;
            const [x, y] = sc([a[0] + (b[0] - a[0]) * v.frac, a[1] + (b[1] - a[1]) * v.frac]);
            const live = v.source !== 'scheduled';
            const late = v.delay !== null && v.delay >= 60 ? `+${Math.round(v.delay / 60)}` : '';
            return (
              <g key={v.trip} className="sch-vehicle">
                <circle cx={x} cy={y} r={7} fill={live ? focusColor : '#fff'} stroke={focusColor || '#333'} strokeWidth={3} />
                {late && <text x={x} y={y - 12} textAnchor="middle" className="sch-late">{late}</text>}
                <title>{`${v.headsign}${late ? ` · ${late} min late` : live ? ' · on time' : ' · scheduled'}`}</title>
              </g>
            );
          })}
          {(['a', 'b'] as const).map(k => {
            const id = focus[k];
            const at = id ? map.pos.get(id) : undefined;
            if (!at) return null;
            const [x, y] = sc(at);
            return (
              <g key={k} className={`sch-pin sch-pin-${k}`}>
                <circle cx={x} cy={y - 22} r={13} />
                <text x={x} y={y - 21} textAnchor="middle" dominantBaseline="middle">{k.toUpperCase()}</text>
              </g>
            );
          })}
        </g>
      </svg>
      <div className="sch-tools">
        <button className="btn small" aria-label="Zoom in" onClick={() => zoomAt(1.4, size.w / 2, size.h / 2)}>+</button>
        <button className="btn small" aria-label="Zoom out" onClick={() => zoomAt(1 / 1.4, size.w / 2, size.h / 2)}>−</button>
        <button className="btn small" aria-label="Fit the whole map" onClick={() => { touched.current = false; fit(); }}>⤢</button>
        <button className={`btn small${large ? ' primary' : ''}`} aria-pressed={large} aria-label="Large labels" onClick={() => setLarge(x => !x)}>Aa</button>
      </div>
    </div>
  );
}
