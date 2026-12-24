// The in-station view (docs/STATIONS.md): a fixed three.js presentation of the walk through a station, like the
// owner's concept (reference/stations/state/concept-layers-transfer.jpg). One light slab per stretch of the walk on a
// level, the platforms in their line's colour, stairs / escalators / elevators between levels, the route in green and
// a walker that follows it on a loop while the numbered steps beside it light up. Nothing to drag, orbit or pan.
// Loaded on demand (planner.tsx lazy import), so three.js never ships with the map.
import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { findPlatform, layoutWalk, lineWord, shortestWalk, specialsOnWalk, towardOf, walkSteps, type Layout, type StationData, type Step } from './route';
import { loadStation } from './data';

export const LINE_COLORS: Record<string, string> = {
  'Red Line': '#da291c', 'Orange Line': '#ed8b00', 'Blue Line': '#003da5', 'Green Line': '#00843d',
  'Mattapan Trolley': '#da291c', 'Commuter Rail': '#80276c', Bus: '#ffc72c',
};
const ROUTE = '#12a150';
const RAINBOW = ['#e40303', '#ff8c00', '#ffed00', '#008026', '#004dff', '#750787'];

type Built = { scene: THREE.Scene; route: THREE.Vector3[]; walker: THREE.Object3D; labels: { text: string; at: THREE.Vector3; kind: string; color?: string }[] };

/** The 3D pieces for a walk. Pure apart from three.js objects; no DOM. */
export function buildScene(data: StationData, layout: Layout, path: number[]): Built {
  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xffffff, 0xb9c2cf, 2.2));
  const sun = new THREE.DirectionalLight(0xffffff, 1.4); sun.position.set(-4, 10, 6); scene.add(sun);
  const pts = layout.points.map(p => new THREE.Vector3(p.x, p.y, 0));
  const labels: Built['labels'] = [];
  const slabMat = new THREE.MeshLambertMaterial({ color: 0xf1f3f6 });
  const edgeMat = new THREE.LineBasicMaterial({ color: 0xa9b2bf });
  const slab = (x0: number, x1: number, y: number, depth = 3.2, color?: THREE.ColorRepresentation) => {
    const g = new THREE.BoxGeometry(Math.max(0.6, x1 - x0), 0.22, depth);
    const m = new THREE.Mesh(g, color ? new THREE.MeshLambertMaterial({ color }) : slabMat);
    m.position.set((x0 + x1) / 2, y - 0.11, 0);
    scene.add(m);
    const e = new THREE.LineSegments(new THREE.EdgesGeometry(g), edgeMat); e.position.copy(m.position); scene.add(e);
  };
  // one slab per stretch of the walk on one level (a level visited twice gets two slabs)
  const seen = new Set<number>();
  for (let i = 0; i < pts.length;) {
    let j = i;
    while (j + 1 < pts.length && layout.points[j + 1].level === layout.points[i].level) j++;
    const x0 = pts[i].x - 1.4, x1 = pts[j].x + 1.4;
    slab(x0, x1, pts[i].y);
    const lv = layout.points[i].level;
    if (!seen.has(lv)) { seen.add(lv); labels.push({ text: data.levels[lv][2], at: new THREE.Vector3(x0 + 0.2, pts[i].y, 1.6), kind: 'level' }); }
    i = j + 1;
  }
  // platforms on the walk, in their line's colour, along the slab's back edge with a track bed behind
  layout.points.forEach((p, k) => {
    const n = data.nodes[p.node];
    if (n[3] !== 'platform') return;
    const word = n[4] || 'Bus', color = LINE_COLORS[word] ?? '#7c878e';
    const strip = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.06, 0.7), new THREE.MeshLambertMaterial({ color }));
    strip.position.set(p.x, p.y + 0.03, -1.05); scene.add(strip);
    const bed = new THREE.Mesh(new THREE.BoxGeometry(4.6, 0.12, 0.9), new THREE.MeshLambertMaterial({ color: 0x8b929b }));
    bed.position.set(p.x, p.y - 0.3, -2.05); scene.add(bed);
    const end = k === 0 || k === layout.points.length - 1;
    if (end) labels.push({ text: `${word}${towardOf(n) ? ` · ${towardOf(n)}` : ''}`, at: new THREE.Vector3(p.x, p.y + 0.1, -1.1), kind: 'platform', color });
  });
  // level changes and specials along the edges (a special is drawn on every edge it covers, labelled once)
  const named = specialsOnWalk(data, path), labelled = new Set<number>();
  path.forEach((ei, k) => {
    const e = data.edges[ei], a = pts[k], b = pts[k + 1];
    if (a.y !== b.y) {
      if (e[2] === 'walk') {   // a ramp: one sloped walkway
        const len = Math.hypot(b.x - a.x, b.y - a.y), ramp = new THREE.Mesh(new THREE.BoxGeometry(len, 0.14, 1.3), new THREE.MeshLambertMaterial({ color: 0xe6e9ee }));
        ramp.position.set((a.x + b.x) / 2, (a.y + b.y) / 2 - 0.08, 0); ramp.rotation.z = Math.atan2(b.y - a.y, b.x - a.x); scene.add(ramp);
      } else if (e[2] === 'elevator') {
        const shaft = new THREE.Mesh(new THREE.BoxGeometry(0.9, Math.abs(b.y - a.y) + 0.6, 0.9), new THREE.MeshLambertMaterial({ color: 0x9fb6c9, transparent: true, opacity: 0.55 }));
        shaft.position.set((a.x + b.x) / 2, (a.y + b.y) / 2 + 0.3, 0.9); scene.add(shaft);
      } else {
        const n = 9, mat = new THREE.MeshLambertMaterial({ color: e[2] === 'escalator' ? 0xc9ced6 : 0xdfe3e8 });
        for (let s = 0; s < n; s++) {
          const t = (s + 0.5) / n, step = new THREE.Mesh(new THREE.BoxGeometry((b.x - a.x) / n + 0.02, 0.12, 1.1), mat);
          step.position.set(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t - 0.06, 0); scene.add(step);
        }
      }
    }
    const spi = named.get(k) ?? -1;
    if (spi >= 0 && a.y === b.y) {
      const sp = data.specials[spi], len = Math.max(0.6, b.x - a.x);
      let mat: THREE.Material;
      if (sp.style === 'rainbow') {
        const c = document.createElement('canvas'); c.width = 6; c.height = 1;
        const g = c.getContext('2d');
        if (g) RAINBOW.forEach((col, i) => { g.fillStyle = col; g.fillRect(i, 0, 1, 1); });
        const tex = new THREE.CanvasTexture(c); tex.magFilter = THREE.NearestFilter; tex.colorSpace = THREE.SRGBColorSpace;
        mat = new THREE.MeshBasicMaterial({ map: tex });
      } else {
        mat = new THREE.MeshLambertMaterial({ color: sp.style === 'buslevel' ? 0xffe39a : sp.style === 'long' ? 0xd9d2f0 : 0xdce6f2 });
      }
      const plane = new THREE.Mesh(new THREE.PlaneGeometry(1.5, len), mat);
      plane.rotation.set(-Math.PI / 2, 0, Math.PI / 2);   // stripes run along the hallway
      plane.position.set((a.x + b.x) / 2, a.y + 0.012, 0); scene.add(plane);
      if (!labelled.has(spi)) { labelled.add(spi); labels.push({ text: sp.label, at: new THREE.Vector3((a.x + b.x) / 2, a.y + 0.05, 0.9), kind: 'special' }); }
    }
  });
  // the route: a green tube lifted off the floor, with arrowheads along it
  const lift = (v: THREE.Vector3) => v.clone().add(new THREE.Vector3(0, 0.16, 0));
  const curve = new THREE.CurvePath<THREE.Vector3>();
  for (let k = 1; k < pts.length; k++) if (pts[k].distanceTo(pts[k - 1]) > 1e-3) curve.add(new THREE.LineCurve3(lift(pts[k - 1]), lift(pts[k])));
  const routeMat = new THREE.MeshBasicMaterial({ color: ROUTE });
  if (curve.curves.length) {
    scene.add(new THREE.Mesh(new THREE.TubeGeometry(curve, Math.max(16, curve.curves.length * 12), 0.11, 6, false), routeMat));
    const total = curve.getLength(), cone = new THREE.ConeGeometry(0.24, 0.5, 10);
    for (let d = 1.6; d < total - 0.6; d += 3.2) {
      const t = d / total, at = curve.getPointAt(t), dir = curve.getTangentAt(t);
      const m = new THREE.Mesh(cone, routeMat); m.position.copy(at);
      m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir); scene.add(m);
    }
  }
  // start and end dots
  const dot = (v: THREE.Vector3, color: number) => { const m = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.34, 0.08, 20), new THREE.MeshBasicMaterial({ color })); m.position.copy(v).add(new THREE.Vector3(0, 0.05, 0)); scene.add(m); };
  dot(pts[0], 0x0b3d24); dot(pts[pts.length - 1], 0x0b3d24);
  // the walker: a small figure-ish capsule with a white ring so it reads on the green line
  const walker = new THREE.Group();
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.2, 0.34, 4, 12), new THREE.MeshLambertMaterial({ color: 0x0b6b39 }));
  body.position.y = 0.42; walker.add(body);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.3, 0.05, 6, 24), new THREE.MeshBasicMaterial({ color: 0xffffff }));
  ring.rotation.x = Math.PI / 2; ring.position.y = 0.04; walker.add(ring);
  walker.position.copy(pts[0]); scene.add(walker);
  return { scene, route: pts, walker, labels };
}

/** Where the walker is at presentation progress t (0..1, by layout x, the same measure as the steps' `at`). */
export function walkerAt(route: THREE.Vector3[], width: number, t: number): THREE.Vector3 {
  const x = Math.max(0, Math.min(1, t)) * width;
  for (let k = 1; k < route.length; k++) {
    const a = route[k - 1], b = route[k];
    if (x <= b.x || k === route.length - 1) {
      const span = b.x - a.x, f = span > 1e-6 ? Math.max(0, Math.min(1, (x - a.x) / span)) : 1;
      return a.clone().lerp(b, f);
    }
  }
  return route[route.length - 1].clone();
}

/** The step lit at progress t: the last one that has begun. */
export function activeStep(steps: Step[], t: number): number {
  let k = 0;
  steps.forEach((s, i) => { if (s.at <= t + 1e-9) k = i; });
  return t >= 1 ? steps.length - 1 : k;
}

function fitCamera(cam: THREE.OrthographicCamera, scene: THREE.Scene, aspect: number) {
  const box = new THREE.Box3().setFromObject(scene);
  const corners: THREE.Vector3[] = [];
  for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) corners.push(new THREE.Vector3(x, y, z));
  const center = box.getCenter(new THREE.Vector3());
  cam.position.copy(center).add(new THREE.Vector3(-6, 13, 18));   // in front, above, a little from the left: the concept's view
  cam.lookAt(center); cam.updateMatrixWorld();
  const inv = cam.matrixWorldInverse;
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const c of corners) { const p = c.applyMatrix4(inv); x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y); }
  let w = (x1 - x0) * 1.08, h = (y1 - y0) * 1.16;
  if (w / h > aspect) h = w / aspect; else w = h * aspect;
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  cam.left = cx - w / 2; cam.right = cx + w / 2; cam.top = cy + h / 2; cam.bottom = cy - h / 2;
  cam.near = -200; cam.far = 200; cam.updateProjectionMatrix();
}

/** The walk between two points in a station, drawn and animated. */
export function StationWalk({ data, from, to, title, stepFree = false }: { data: StationData; from: number; to: number; title: string; stepFree?: boolean }) {
  const path = useMemo(() => shortestWalk(data, from, to, stepFree), [data, from, to, stepFree]);
  const layout = useMemo(() => path ? layoutWalk(data, from, path) : null, [data, from, path]);
  const steps = useMemo(() => path && layout ? walkSteps(data, from, path, layout.at) : [], [data, from, path, layout]);
  const host = useRef<HTMLDivElement>(null), labelsRef = useRef<HTMLDivElement>(null);
  const reduced = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const [lit, setLit] = useState(reduced ? -1 : 0);
  const [noGl, setNoGl] = useState(false);

  useEffect(() => {
    const el = host.current, lab = labelsRef.current;
    if (!el || !lab || !path || !layout) return;
    let renderer: THREE.WebGLRenderer;
    try { renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true }); } catch { setNoGl(true); return; }
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    el.appendChild(renderer.domElement);
    const built = buildScene(data, layout, path);
    const cam = new THREE.OrthographicCamera();
    const place = () => {
      const w = Math.max(1, el.clientWidth), h = Math.max(1, el.clientHeight);
      renderer.setSize(w, h, false); renderer.domElement.style.width = '100%'; renderer.domElement.style.height = '100%';
      fitCamera(cam, built.scene, w / h);
      lab.replaceChildren(...built.labels.map(l => {
        const p = l.at.clone().project(cam), d = document.createElement('span');
        d.className = `cm-st-label ${l.kind}`; d.textContent = l.text;
        if (l.color) d.style.setProperty('--c', l.color);
        d.style.left = `${((p.x + 1) / 2) * 100}%`; d.style.top = `${((1 - p.y) / 2) * 100}%`;
        return d;
      }));
      // labels never sit on each other: each one that overlaps an earlier one moves down until it is clear
      const placed: DOMRect[] = [], box = el.getBoundingClientRect();
      for (const d of Array.from(lab.children) as HTMLElement[]) {
        // keep it inside the picture
        const r0 = d.getBoundingClientRect();
        if (r0.left < box.left + 4) d.style.left = `calc(${d.style.left} + ${Math.ceil(box.left + 4 - r0.left)}px)`;
        else if (r0.right > box.right - 4) d.style.left = `calc(${d.style.left} - ${Math.ceil(r0.right - box.right + 4)}px)`;
        for (let tries = 0; tries < 12; tries++) {
          const r = d.getBoundingClientRect();
          const hit = placed.find(q => r.left < q.right + 2 && r.right > q.left - 2 && r.top < q.bottom + 2 && r.bottom > q.top - 2);
          if (!hit) break;
          d.style.top = `calc(${d.style.top} + ${Math.ceil(hit.bottom - r.top + 3)}px)`;
        }
        placed.push(d.getBoundingClientRect());
      }
    };
    place();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(place) : null; ro?.observe(el);
    let visible = true, raf = 0, t0 = performance.now(), last = -2;
    const io = typeof IntersectionObserver !== 'undefined' ? new IntersectionObserver(e => { visible = !!e[0]?.isIntersecting; if (visible) loop(); }) : null;
    io?.observe(el);
    const walkS = Math.max(5, Math.min(14, 2.5 + layout.width * 0.45)), holdS = 1.4;
    const frame = (now: number) => {
      let t = 1;
      if (!reduced) { const s = ((now - t0) / 1000) % (walkS + holdS); t = Math.min(1, s / walkS); }
      built.walker.position.copy(walkerAt(built.route, layout.width, t));
      renderer.render(built.scene, cam);
      const k = reduced ? -1 : activeStep(steps, t);
      if (k !== last) { last = k; setLit(k); }
    };
    function loop() {
      cancelAnimationFrame(raf);
      const tick = (now: number) => { if (!visible || document.hidden) return; frame(now); if (!reduced) raf = requestAnimationFrame(tick); };
      raf = requestAnimationFrame(tick);
    }
    const onVis = () => { if (!document.hidden) loop(); };
    document.addEventListener('visibilitychange', onVis);
    loop();
    return () => {
      cancelAnimationFrame(raf); ro?.disconnect(); io?.disconnect(); document.removeEventListener('visibilitychange', onVis);
      built.scene.traverse(o => {
        const m = o as THREE.Mesh;
        m.geometry?.dispose?.();
        const mats = Array.isArray(m.material) ? m.material : m.material ? [m.material] : [];
        mats.forEach(x => { (x as THREE.MeshBasicMaterial).map?.dispose(); x.dispose(); });
      });
      renderer.dispose(); renderer.domElement.remove(); lab.replaceChildren();
    };
  }, [data, path, layout, steps, reduced]);

  if (!path || !layout) return <p className="muted cm-st-none">No walk through {title} found in the MBTA's station map.</p>;
  return (
    <figure className="cm-st" aria-label={`The way through ${title}`}>
      {!noGl && <div className="cm-st-stage" ref={host}><div className="cm-st-labels" ref={labelsRef} aria-hidden="true" /></div>}
      <ol className="cm-st-steps">
        {steps.map((s, i) => <li key={i} className={i === lit ? 'on' : i < lit ? 'done' : ''}><b>{i + 1}</b><span>{s.text}</span></li>)}
      </ol>
      <figcaption className="muted">From the MBTA's station map; not to scale.</figcaption>
    </figure>
  );
}

/** A change between two rides at a station (the trip card's "See the way through"): loads the station, finds both
 *  platforms from the lines and directions, and shows the walk. */
export default function ChangeView({ station, toStation, fromRoute, fromMode, fromToward, toRoute, toMode, toToward, title }: {
  station: string; toStation: string; fromRoute: string; fromMode: string; fromToward: string; toRoute: string; toMode: string; toToward: string; title: string;
}) {
  const [data, setData] = useState<StationData | null | undefined>(undefined);
  const [stepFree, setStepFree] = useState(false);
  useEffect(() => { let alive = true; void loadStation(station).then(d => { if (alive) setData(d); }); return () => { alive = false; }; }, [station]);
  if (data === undefined) return <p className="muted cm-st-none">Loading the station…</p>;
  if (data === null) return <p className="muted cm-st-none">No station map for {title} yet.</p>;
  const from = findPlatform(data, station, lineWord(fromRoute, fromMode), fromToward);
  const to = findPlatform(data, toStation, lineWord(toRoute, toMode), toToward);
  if (from < 0 || to < 0) return <p className="muted cm-st-none">The station map for {title} doesn't show these platforms.</p>;
  return (
    <div className="cm-st-change">
      <label className="cm-st-free"><input type="checkbox" checked={stepFree} onChange={e => setStepFree(e.target.checked)} /> Step-free (no stairs or escalators)</label>
      <StationWalk data={data} from={from} to={to} title={title} stepFree={stepFree} />
    </div>
  );
}
