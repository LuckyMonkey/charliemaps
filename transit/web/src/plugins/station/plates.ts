// The explorer's camera, pins and plates: what part of the station fills the screen, which pins are drawn, and where
// each name goes so that none covers another. Pure (no DOM), so the station audit (tools/audit-stations.mjs) counts
// exactly what a phone shows.
import { ISO, project, type Mark, type Model, type V3 } from './model.ts';

export type ToScreen = (p: V3) => readonly [x: number, y: number, depth: number];
export type Pin = { x: number; y: number; foot: number; r: number; big: boolean; on: boolean; mark: Mark };
export type Plate = { x: number; y: number; w: number; h: number; text: string; cls: 'level' | 'street' | 'sign' | 'sign on' | 'sign small'; color?: string; lead?: [number, number] };
type Box = [x0: number, y0: number, x1: number, y1: number];
/** The explorer's drawing area on a phone 390 px wide. */
export const PHONE_STAGE: [number, number] = [362, 362];
/** The row of buttons in the corner: no name goes under it. */
const TOOLS: [number, number] = [172, 50];

/** Scale and shift that put the walk (or, with none, the whole station) in the middle of a W x H drawing. */
export function frame(model: Model, W: number, H: number, walk: V3[] = []): { scale: number; ox: number; oy: number } {
  const fit = (pts: V3[], pad: number) => {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const p of pts) { const q = project(p, ISO, model.center); x0 = Math.min(x0, q[0]); x1 = Math.max(x1, q[0]); y0 = Math.min(y0, q[1]); y1 = Math.max(y1, q[1]); }
    return { scale: Math.min((W - pad) / Math.max(1, x1 - x0), (H - pad - 55) / Math.max(1, y1 - y0)), x: (x0 + x1) / 2, y: (y0 + y1) / 2 };
  };
  const all = fit(model.faces.flatMap(f => f.pts), 50);
  const near = walk.length > 1 ? fit(walk, 130) : all, scale = Math.min(Math.max(near.scale, all.scale), all.scale * 2.6);
  return { scale, ox: -near.x * scale, oy: -near.y * scale - 10 };   // room above for pins, more below for the buttons
}

/** Every pin, then the names that fit (`hidden` = the ones left out). `all`: the whole station, every pin; otherwise
 *  the walk comes first, and the name of a place off it is drawn only where it covers neither a pin nor the `line`. */
export function layPlates(model: Model, P: ToScreen, zoom: number, from: number, to: number, W: number, H: number, onWalk: ReadonlySet<number> = new Set(), all = true, line: V3[] = []): { pins: Pin[]; shown: Plate[]; hidden: Plate[] } {
  const r = Math.max(9, Math.min(13, 10 * Math.sqrt(zoom)));
  const pins: Pin[] = [], wishes: { pin?: Pin; texts: string[]; cls: Plate['cls']; color?: string; at: [number, number] }[] = [];
  const ends = (m: Mark) => m.node === from || m.node === to;
  // tracks and berths that are not an end of the walk share one pin, in their middle
  const groups = new Map<string, Mark[]>();
  for (const m of model.marks) if (m.group && !ends(m)) { const g = groups.get(m.group); if (g) g.push(m); else groups.set(m.group, [m]); }
  const marks = model.marks.filter(m => m.quiet ? ends(m) : !m.group || ends(m) || groups.get(m.group)!.length < 3);
  for (const g of groups.values()) if (g.length >= 3) {
    const at = [0, 1, 2].map(k => g.reduce((s, m) => s + m.at[k], 0) / g.length) as V3;
    marks.push({ ...g[0], at, node: -1, label: g[0].groupLabel! });
  }
  marks.sort((a, b) => Number(ends(b)) - Number(ends(a)));       // the two ends first: their pins and names always show
  for (const m of marks) {
    // platforms and entrances get a pin on a stem; gates and elevators a small one sitting on the spot
    const big = m.kind === 'platform' || m.kind === 'entrance', on = ends(m) || onWalk.has(m.node);
    if (!big && !on && !all) continue;
    const [x, y] = P(m.at), size = ends(m) ? r * 1.15 : m.kind === 'platform' ? r * (all ? 1 : 0.8) : big ? r * 0.8 : r * 0.62;
    if (x < -r || x > W + r || y < -r || y > H + 3 * r) continue;
    // pins on the same spot (platforms the MBTA puts at one point) stack upward on a longer stem
    let lift = big ? size * 1.5 : 0;
    if (big) while (lift < 130 && pins.some(q => q.big && Math.hypot(q.x - x, q.y - (y - lift)) < q.r + size)) lift += r * 0.7;
    const pin: Pin = { x, y: y - lift, foot: y, r: size, big, on, mark: m };
    pins.push(pin);
    if (m.label) wishes.push({ pin, texts: [...new Set([m.label, m.short ?? m.label.split(', ')[0]])], cls: ends(m) ? 'sign on' : m.kind === 'platform' ? 'sign' : 'sign small', color: m.kind === 'platform' ? m.color : undefined, at: [x, y - lift] });
  }
  // floor names at each floor's west corner, kept on the screen
  const floors = model.levels.map(l => ({ texts: [l.name], cls: l.street ? 'street' as const : 'level' as const, at: P(l.anchor).slice(0, 2) as [number, number] }))
    .filter(l => l.at[1] > 6 && l.at[1] < H - 4);
  const two = wishes.findIndex(w => w.cls !== 'sign on');
  wishes.splice(two < 0 ? wishes.length : two, 0, ...floors);

  const placed: Box[] = [[W - TOOLS[0], H - TOOLS[1], W, H]], shown: Plate[] = [], hidden: Plate[] = [];
  const way: Box[] = [];
  for (let k = 0; !all && k + 1 < line.length; k++) {
    const a = P(line[k]), b = P(line[k + 1]), n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 10) || 1;
    for (let t = 0; t <= n; t++) { const x = a[0] + (b[0] - a[0]) * t / n, y = a[1] + (b[1] - a[1]) * t / n; way.push([x - 5, y - 5, x + 5, y + 5]); }
  }
  const over = (a: Box, b: Box) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];
  const pinBox = pins.map((p): Box => [p.x - p.r, p.y - p.r, p.x + p.r, p.y + p.r]);
  for (const w of wishes) {
    const level = w.cls === 'level' || w.cls === 'street', plat = !!w.color, h = level ? 15 : plat ? 18 : 17, rr = (w.pin?.r ?? 0) + 4, [x, y] = w.at;
    let best = null as Plate | null;
    // the full name on any side of its pin, then the short one; a name may cover a far pin but never another name
    const off = !all && !level && w.cls !== 'sign on';
    for (const pass of off ? [0] : w.cls === 'sign on' ? [0, 1, 2] : [0, 1]) for (const text of w.texts) {
      const clear = pass === 0;
      const wide = text.length * (level ? 7.6 : plat ? 7.7 : 7.2) + 8 + (plat ? 13 : 0);
      const spots: [number, number][] = level ? [[x - 6 - wide, y - h / 2], [x - 6 - wide, y - h * 1.4], [x - 6 - wide, y + h * 0.4], [x + 4, y + 2]]
        : [[x + rr, y - h / 2], [x - rr - wide, y - h / 2], [x - wide / 2, y - rr - h], [x - wide / 2, y + rr], [x + rr - 4, y - h - 5], [x + rr - 4, y + 5], [x - rr + 4 - wide, y - h - 5], [x - rr + 4 - wide, y + 5]];
      // the two ends are never left out: when nothing near is free, further up or down with a line to the pin
      const far = pass === 2;
      if (far) { spots.length = 0; for (let d = 20; d <= 140; d += 10) spots.push([x + rr, y - d - h / 2], [x - rr - wide, y - d - h / 2], [x + rr, y + d - h / 2], [x - rr - wide, y + d - h / 2]); }
      for (const [sx, sy] of spots) {
        const bx = Math.max(3, Math.min(W - wide - 3, sx)), box: Box = [bx, sy, bx + wide, sy + h];
        if (Math.abs(bx - sx) > (level || far ? 400 : 60) || sy < 2 || sy + h > H - 2 || best) continue;
        if (placed.some(q => over(box, q)) || (clear && way.some(q => over(box, q))) || pinBox.some((q, k) => over(box, q) && (clear || pins[k] === w.pin || pins[k].on))) continue;
        best = { x: bx, y: sy, w: wide, h, text, cls: w.cls, color: w.color, ...(far ? { lead: [x, y] as [number, number] } : {}) };
      }
      if (best) break;
    }
    if (best) { placed.push([best.x - 1, best.y - 1, best.x + best.w + 1, best.y + best.h + 1]); shown.push(best); }
    else if (!shown.some(q => q.text === w.texts[0])) hidden.push({ x, y, w: 0, h, text: w.texts[0], cls: w.cls });   // one name can speak for two doors
  }
  return { pins, shown, hidden };
}
