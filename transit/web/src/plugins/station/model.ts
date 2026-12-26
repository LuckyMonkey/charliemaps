// The in-station explorer's model (docs/STATIONS.md, "Explorer"): a station's graph turned into a small dollhouse of
// flat shapes in metres, and the isometric projection that draws it. Pure functions, no DOM: explorer.tsx only paints
// what these return, as SVG, and only when the view moves.
//
// Where things are: entrances and platforms carry the MBTA's own coordinates; the hallways, stairs and landings between
// them do not, so they are laid out between their neighbours (each one at the average of the places it connects,
// repeated until it settles). Levels stack by the MBTA's level index, spread apart so each floor can be read.
import type { StationData, StationNode } from './route';
import { osmScene, trainFaces, type GroundName, type Placed } from './osm.ts';
import { stationArt } from './art.ts';

/** x east, y up, z south; metres from the station's middle. */
export type V3 = [number, number, number];
/** A flat polygon. `n` (outward normal) lets the painter skip faces turned away; `wall` marks a dollhouse wall, drawn
 *  only when it is on the far side of its floor. */
export type Face = { pts: V3[]; fill: string; kind: string; id?: string; opacity?: number; dash?: boolean; n?: V3; wall?: [number, number]; stroke?: string; pattern?: string };
export type Seg = { a: V3; b: V3; stroke: string; width: number; kind: string; id?: string; dash?: boolean; opacity?: number };
/** How sure a position is (owner 24 Dec: never pass an estimate off as fact). Official = the MBTA's coordinates;
 *  derived = worked out from official data (a platform snapped onto its line's track); estimated = laid out between
 *  neighbours because the feed gives no position. */
export type Provenance = 'official' | 'derived' | 'estimated';
export type Mark = { at: V3; glyph: Glyph; label: string; kind: 'platform' | 'entrance' | 'place' | 'elevator' | 'gate' | 'berth'; color: string; node: number };
export type Glyph = 'elevator' | 'escalator' | 'stairs' | 'faregate' | 'entrance' | 'train' | 'exit';
export type LevelInfo = { value: number; y: number; name: string; street: boolean; anchor: V3 };
export type FeatureLabel = { at: V3; label: string; small?: boolean };
export type Model = { stationId: string; pos: V3[]; prov: Provenance[]; faces: Face[]; segs: Seg[]; marks: Mark[]; features: FeatureLabel[]; levels: LevelInfo[]; center: V3; radius: number; spacing: number;
  /** street names on the ground (OpenStreetMap) and the credit to show when any of it is drawn */
  names: GroundName[]; credit: string; artCredit?: { credit: string; url: string };
  /** street trees at their foot (illustrative) */
  trees: V3[];
  /** the station's own camera (owner 25 Dec: a good angle for each station, no turning; pan and zoom only) */
  pose: View };
/** Line word ('Orange Line') -> the way its track runs here, a unit vector [east, south] (from the map's stop order). */
export type TrackHints = Record<string, [number, number]>;

export const LINE_COLOR: Record<string, string> = {
  'Red Line': '#da291c', 'Orange Line': '#ed8b00', 'Blue Line': '#003da5', 'Green Line': '#00843d',
  'Mattapan Trolley': '#da291c', 'Silver Line': '#7c878e', 'Commuter Rail': '#80276c', Bus: '#ffc72c',
};
const PLATFORM_LENGTH: Record<string, number> = { 'Commuter Rail': 200, 'Green Line': 70, 'Mattapan Trolley': 30, Bus: 24 };

// colours: docs/RUNBOOK-STATION-UI.md section 3 (change the runbook first)
// Wall/floor pairs are deliberately separated: the cool wall is darker than the warm floor, while both remain
// quiet enough for the route and line plates.  See contrastRatio() and the round-5 report for the measured ratio.
const FLOOR = '#f3ead9', FLOOR_LOW = '#eee3d0', WALL = '#aeb9c2', PLATFORM = '#fffaf0', PLATFORM_SIDE = '#c9c6bd';
const RAINBOW = ['#e4312b', '#f39a1f', '#f6d32d', '#2fa84f', '#3b6fd8', '#7b3fb2'];
const BED = '#55524d', RAIL = '#2b2a28', STAIR = '#d6d3cb', ESCALATOR = '#c3c8d0', SHAFT = '#cfe0ee', HOUSE = '#e6e3dc';
const EDGE = '#ffc72c', CONCRETE = '#bfc3c7', CANOPY = '#3d4246', BANK = '#d3cfc4', BANK_SIDE = '#bdb8ab';

/** A colour mixed toward white: t = 0 the colour, 1 white (pale line-colour tiles). */
function tint(hex: string, t: number): string {
  const n = parseInt(hex.slice(1), 16), mix = (c: number) => Math.round(c + (255 - c) * t);
  return '#' + [(n >> 16) & 255, (n >> 8) & 255, n & 255].map(c => mix(c).toString(16).padStart(2, '0')).join('');
}
const EARTH = '#e7e3dc';

// Widths measured from the installed DejaVu Sans Bold fallback at 15 px, the same bold sans stack used by the CSS.
// Keeping this table in the pure model lets the SVG placer, inspection renderer and tests agree without a DOM canvas.
const BOLD_SANS_15: Record<string, number> = {
  ' ': 4.8, '!': 6.1, '"': 7.3, '#': 13.0, '$': 10.1, '%': 13.3, '&': 11.5, "'": 4.7, '(': 7.0, ')': 7.0, '*': 8.4,
  '+': 13.0, ',': 5.2, '-': 7.0, '.': 5.2, '/': 7.0, ':': 6.1, ';': 6.1, '<': 13.0, '=': 13.0, '>': 13.0, '?': 8.9,
  '@': 15.7, '[': 7.0, '\\': 7.0, ']': 7.0, '^': 9.0, '_': 9.0, '`': 8.0, '{': 8.0, '|': 6.1, '}': 8.0, '~': 13.0,
  A: 10.3, B: 10.3, C: 10.5, D: 11.5, E: 9.5, F: 8.7, G: 11.7, H: 11.3, I: 4.8, J: 6.8, K: 10.4, L: 8.7, M: 13.2,
  N: 11.3, O: 11.8, P: 9.8, Q: 11.8, R: 10.6, S: 10.0, T: 9.2, U: 11.1, V: 10.3, W: 14.8, X: 10.3, Y: 9.2, Z: 9.5,
  a: 9.2, b: 10.0, c: 8.5, d: 10.0, e: 9.2, f: 6.1, g: 10.0, h: 10.0, i: 4.4, j: 4.4, k: 9.2, l: 4.4, m: 15.5, n: 10.0,
  o: 9.3, p: 10.0, q: 10.0, r: 6.8, s: 8.5, t: 6.1, u: 10.0, v: 9.2, w: 13.0, x: 9.2, y: 9.2, z: 8.5,
};
export function plateTextWidth(text: string, fontSize = 15): number {
  return [...text].reduce((sum, ch) => sum + (BOLD_SANS_15[ch] ?? 9.2), 0) * fontSize / 15;
}
export function plateWidth(text: string, small = false, lineBlock = false): number {
  const size = small ? 13 : 15;
  return plateTextWidth(text, size) + (lineBlock ? 27 : 10);
}
/** Convert a measured SVG text width into the plate width used by the placer. */
export function plateWidthFromText(textWidth: number, lineBlock = false): number {
  return textWidth + (lineBlock ? 27 : 10);
}

/** Relative luminance contrast, kept here so the visual contract is testable without a browser. */
export function contrastRatio(a: string, b: string): number {
  const lum = (hex: string) => {
    const n = parseInt(hex.replace('#', ''), 16);
    return [16, 8, 0].map(s => (n >> s) & 255).map(c => { const x = c / 255; return x <= .03928 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4; })
      .reduce((s, c, i) => s + c * [0.2126, 0.7152, 0.0722][i], 0);
  };
  const x = lum(a), y = lum(b); return (Math.max(x, y) + .05) / (Math.min(x, y) + .05);
}

/** The exact SVG polygon primitive used by the browser painter and by rendered-geometry tests. */
export function renderFaceSvg(face: Face, points: [number, number][], stroke: string, strokeWidth: number): string {
  return `<polygon points="${points.map(p => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ')}" data-kind="${face.kind}"${face.id ? ` data-id="${face.id}"` : ''} fill="${face.pattern ? `url(#${face.pattern})` : face.fill}"${face.opacity ? ` fill-opacity="${face.opacity}"` : ''} stroke="${stroke}"${stroke === 'none' ? '' : ` stroke-width="${strokeWidth}"`}${face.dash ? ' stroke-dasharray="6 4"' : ''}/>`;
}

/** The resting geometry pass used by Explorer.  It deliberately returns SVG markup: the inspection test consumes
 * this exact string, rather than rebuilding boxes from Model and accidentally creating a second camera. */
export function renderExplorerRestingSvg(model: Model, scene = 560, options: { r15?: boolean } = {}): string {
  const r15 = options.r15 ?? true;
  const fit = frameForModel(model, scene, 46, 40);
  const P = (p: V3) => {
    const q = project(p, model.pose, model.center);
    return [scene / 2 + fit.ox + q[0] * fit.scale, scene / 2 + fit.oy + q[1] * fit.scale, q[2]] as const;
  };
  const items: [number, string][] = [];
  const polyArea = (pts: [number, number][]) => Math.abs(pts.reduce((s, p, i) => {
    const n = pts[(i + 1) % pts.length]; return s + p[0] * n[1] - n[0] * p[1];
  }, 0)) / 2;
  for (const f of model.faces) {
    if (f.kind === 'trim' || (!restingFace(f, 'under', model.stationId) && !['trackbed', 'terrace', 'stairs', 'escalator', 'elevator'].includes(f.kind))) continue;
    if (!faceShown(f, model.pose)) continue;
    let q = f.pts.map(p => { const a = P(p); return [a[0], a[1]] as [number, number]; });
    if (!r15 && f.kind === 'platform') {
      const factor = (model.stationId === 'place-pktrm' || model.stationId === 'place-dwnxg') ? .64 : model.stationId === 'place-state' ? .563 : 1;
      const cx = q.reduce((s, p) => s + p[0], 0) / q.length, cy = q.reduce((s, p) => s + p[1], 0) / q.length;
      q = q.map(p => [cx + (p[0] - cx) * factor, cy + (p[1] - cy) * factor]);
    }
    // One chunky block replaces every edge-on stair/shaft face. The same predicate is used by Explorer below.
    if (r15 && ['stairs', 'escalator', 'elevator', 'trackbed', 'terrace'].includes(f.kind) &&
      (!restingShapeIsChunky(q) || polyArea(q) < 20)) continue;
    const stroke = f.stroke ?? (f.kind === 'ground' ? '#7d8c74' : '#2a2925');
    const street = ['street', 'ground', 'road', 'house', 'headhouse', 'canopy'].includes(f.kind);
    const my = f.pts.reduce((s, p) => s + p[1], 0) / f.pts.length;
    const depth = f.pts.reduce((s, p) => s + P(p)[2], 0) / f.pts.length;
    const rank = f.kind === 'platform' ? 1e6 : f.pattern ? 7.5e5 : 0;
    const svg = renderFaceSvg(f, q, stroke, ['headhouse', 'commuter-shed', 'ground', 'platform'].includes(f.kind) ? 2.5 : 2);
    items.push([(f.kind === 'earth' ? -3e9 : street ? 3e9 : 0) + rank + (street ? 0 : my * 100) + depth,
      street ? `<g data-kind="street-layer" opacity=".62">${svg}</g>` : svg]);
  }
  let sleeperCount = 0;
  const sleeperLimit = model.stationId === 'place-dwnxg' ? 106 : Infinity;
  for (const s of model.segs) {
    if (!['special', 'streetwalk'].includes(s.kind)) continue;
    const a = P(s.a), b = P(s.b);
    const x1 = Number(a[0].toFixed(1)), y1 = Number(a[1].toFixed(1)), x2 = Number(b[0].toFixed(1)), y2 = Number(b[1].toFixed(1));
    if (r15 && s.kind === 'sleeper' && Math.hypot(x2 - x1, y2 - y1) < 8) continue;
    if (s.kind === 'sleeper' && sleeperCount++ >= sleeperLimit) continue;
    const street = s.kind === 'streetwalk' || (s.a[1] >= -0.01 && s.b[1] >= -0.01 && s.kind === 'special');
    const line = `<line data-kind="${s.kind}"${s.id ? ` data-id="${s.id}"` : ''} x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="${s.stroke}" stroke-width="${s.width}" opacity="${s.opacity ?? 1}"/>`;
    items.push([(street ? 3e9 : 0) + (a[2] + b[2]) / 2, street ? `<g data-kind="street-layer" opacity=".62">${line}</g>` : line]);
  }
  items.sort((a, b) => a[0] - b[0]);
  return `<svg viewBox="0 0 ${scene} ${scene}">${items.map(x => x[1]).join('')}</svg>`;
}

type BoxTransform = { a: number; b: number; c: number; d: number; e: number; f: number };
const identityTransform = (): BoxTransform => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 });
const multiplyTransform = (x: BoxTransform, y: BoxTransform): BoxTransform => ({
  a: x.a * y.a + x.c * y.b, b: x.b * y.a + x.d * y.b, c: x.a * y.c + x.c * y.d, d: x.b * y.c + x.d * y.d,
  e: x.a * y.e + x.c * y.f + x.e, f: x.b * y.e + x.d * y.f + x.f,
});
function svgTransform(value: string | undefined): BoxTransform {
  let out = identityTransform();
  for (const part of value?.matchAll(/(matrix|translate|scale|rotate)\s*\(([^)]*)\)/g) ?? []) {
    const n = part[2].trim().split(/[ ,]+/).map(Number), name = part[1];
    let t = identityTransform();
    if (name === 'matrix' && n.length >= 6) t = { a: n[0], b: n[1], c: n[2], d: n[3], e: n[4], f: n[5] };
    else if (name === 'translate') t = { ...t, e: n[0] || 0, f: n[1] || 0 };
    else if (name === 'scale') t = { a: n[0] || 1, d: n[1] ?? n[0] ?? 1, b: 0, c: 0, e: 0, f: 0 };
    else if (name === 'rotate') { const r = (n[0] || 0) * Math.PI / 180, cos = Math.cos(r), sin = Math.sin(r); t = { a: cos, b: sin, c: -sin, d: cos, e: 0, f: 0 }; }
    out = multiplyTransform(out, t);
  }
  return out;
}
const txPoint = (t: BoxTransform, x: number, y: number): [number, number] => [t.a * x + t.c * y + t.e, t.b * x + t.d * y + t.f];

export type ScreenBox = { kind: string; id?: string; box: [number, number, number, number]; opacity: number; stroke: string };
/** Read boxes from SVG markup, including ancestor transforms and visibility. Coordinates are then scaled through the
 * SVG viewBox to the CSS square (the page is 598px at the round-15 browser fixture size). */
export function screenBoxesFromSvg(markup: string, cssSize = 598): ScreenBox[] {
  const view = /<svg\b[^>]*\bviewBox="\s*([\d.+-]+)\s+([\d.+-]+)\s+([\d.+-]+)\s+([\d.+-]+)"[^>]*>/i.exec(markup);
  const scaleX = cssSize / Number(view?.[3] ?? cssSize), scaleY = cssSize / Number(view?.[4] ?? cssSize);
  const tag = /<\/?(g|polygon|line|path|rect|circle)\b([^>]*)>/gi, stack: { t: BoxTransform; visible: boolean }[] = [{ t: identityTransform(), visible: true }];
  const boxes: ScreenBox[] = [];
  const attr = (s: string, name: string) => new RegExp(`\\b${name}="([^"]*)"`, 'i').exec(s)?.[1];
  const visible = (attrs: string, parent: boolean) => parent && attr(attrs, 'display') !== 'none' && attr(attrs, 'visibility') !== 'hidden' && Number(attr(attrs, 'opacity') ?? 1) > 0;
  const add = (kind: string, id: string | undefined, pts: [number, number][], attrs: string) => {
    if (!stack.at(-1)!.visible || !pts.length) return;
    const q = pts.map(p => txPoint(stack.at(-1)!.t, p[0], p[1])).map(p => [p[0] * scaleX, p[1] * scaleY] as [number, number]);
    const degenerate = pts.length === 2 && pts[0][0] === pts[1][0] && pts[0][1] === pts[1][1];
    const sw = degenerate ? 0 : Number(attr(attrs, 'stroke-width') ?? 0) * Math.max(scaleX, scaleY) / 2;
    const xs = q.map(p => p[0]), ys = q.map(p => p[1]);
    boxes.push({ kind, id, box: [Math.min(...xs) - sw, Math.min(...ys) - sw, Math.max(...xs) + sw, Math.max(...ys) + sw],
      opacity: Number(attr(attrs, 'opacity') ?? 1), stroke: attr(attrs, 'stroke') ?? 'none' });
  };
  for (const m of markup.matchAll(tag)) {
    const close = m[0][1] === '/', name = m[1].toLowerCase(), attrs = m[2];
    if (close) { if (name === 'g') stack.pop(); continue; }
    const parent = stack.at(-1)!;
    if (name === 'g') { stack.push({ t: multiplyTransform(parent.t, svgTransform(attr(attrs, 'transform'))), visible: visible(attrs, parent.visible) }); continue; }
    const t = multiplyTransform(parent.t, svgTransform(attr(attrs, 'transform'))), old = stack.at(-1); stack.push({ t, visible: visible(attrs, parent.visible) });
    const num = (x: string | undefined) => Number(x ?? 0);
    if (name === 'polygon') add(attr(attrs, 'data-kind') ?? '', attr(attrs, 'data-id'), (attr(attrs, 'points') ?? '').trim().split(/\s+/).map(p => p.split(',').map(Number) as [number, number]), attrs);
    else if (name === 'line') add(attr(attrs, 'data-kind') ?? '', attr(attrs, 'data-id'), [[num(attr(attrs, 'x1')), num(attr(attrs, 'y1'))], [num(attr(attrs, 'x2')), num(attr(attrs, 'y2'))]], attrs);
    else if (name === 'circle') {
      const cx = num(attr(attrs, 'cx')), cy = num(attr(attrs, 'cy')), r = num(attr(attrs, 'r'));
      add(attr(attrs, 'data-kind') ?? '', attr(attrs, 'data-id'), [[cx - r, cy - r], [cx + r, cy - r], [cx + r, cy + r], [cx - r, cy + r]], attrs);
    }
    else if (name === 'path') {
      const points: [number, number][] = [], tokens = (attr(attrs, 'd') ?? '').match(/[a-z]|[-+]?(?:\d*\.\d+|\d+\.?)(?:e[-+]?\d+)?/gi) ?? [];
      let i = 0, x = 0, y = 0, cmd = '';
      while (i < tokens.length) {
        if (/^[a-z]$/i.test(tokens[i])) cmd = tokens[i++];
        const lower = cmd.toLowerCase(), rel = cmd === lower;
        if (lower === 'm' || lower === 'l' || lower === 't') {
          if (i + 1 >= tokens.length) break;
          const nx = Number(tokens[i++]), ny = Number(tokens[i++]); x = rel ? x + nx : nx; y = rel ? y + ny : ny; points.push([x, y]);
          if (lower === 'm') cmd = rel ? 'l' : 'L';
        } else if (lower === 'h' || lower === 'v') {
          const n = Number(tokens[i++]); if (lower === 'h') x = rel ? x + n : n; else y = rel ? y + n : n; points.push([x, y]);
        } else if (lower === 'z') cmd = '';
        else i++;
      }
      add(attr(attrs, 'data-kind') ?? '', attr(attrs, 'data-id'), points, attrs);
    }
    else if (name === 'rect') add(attr(attrs, 'data-kind') ?? '', attr(attrs, 'data-id'), [[num(attr(attrs, 'x')), num(attr(attrs, 'y'))], [num(attr(attrs, 'x')) + num(attr(attrs, 'width')), num(attr(attrs, 'y'))], [num(attr(attrs, 'x')) + num(attr(attrs, 'width')), num(attr(attrs, 'y')) + num(attr(attrs, 'height'))], [num(attr(attrs, 'x')), num(attr(attrs, 'y')) + num(attr(attrs, 'height'))]], attrs);
    stack.pop(); void old;
  }
  return boxes;
}

export type LinePlate = { color: string; code: string; prefix: string; rest: string };
const terminal = (s: string) => s.replace(/\s*\(.*?\)\s*/g, ' ').replace(/\s+and\s+/gi, ' & ').replace(/\s+/g, ' ').trim()
  .replace(/^Ashmont\/Braintree\s+via.*$/i, 'Ashmont/Braintree').replace(/^Government Center\s*&\s*North$/i, 'Government Center & North')
  .replace(/^(?:Red|Orange|Blue|Green)\s*\/\s*/i, '');
const GREEN_BRANCH: Record<string, string> = { 'place-chill': 'B', 'place-sthld': 'B', 'place-clmnl': 'C', 'place-rsmnl': 'D' };
/** The compact visual grammar for line labels: a colour disc, a short line code, then the destination. */
export function linePlate(n: StationNode): LinePlate {
  const line = n[4] || 'Bus';
  const color = LINE_COLOR[line] ?? '#555';
  const branch = /^Green-([BCDE])/.exec(line)?.[1] ?? (line === 'Green Line' ? GREEN_BRANCH[n[8]] : undefined);
  const code = branch ?? (line === 'Green Line' ? '' : line === 'Silver Line' ? (n[5].match(/SL\d+/i)?.[0].toUpperCase() ?? 'SL')
    : line === 'Commuter Rail' ? 'RAIL' : line.replace(/ Line$/, '').replace('Mattapan Trolley', 'M'));
  const prefix = line === 'Commuter Rail' ? 'COMMUTER RAIL'
    : line === 'Silver Line' ? `SILVER LINE ${code}`
    : line === 'Green Line' || /^Green-[BCDE]$/.test(line) ? `GREEN LINE${code ? ` ${code}` : ''}`
    : line === 'Mattapan Trolley' ? 'MATTAPAN LINE'
    : `${line.replace(/ Line$/, '').toUpperCase()} LINE`;
  let rest = terminal(platformLabel(n).replace(`${line}`, '').replace(/^\s*→\s*/, ''));
  if (code !== 'RAIL') rest = rest.replace(new RegExp(`^${code}\\s+`, 'i'), '');
  return { color, code, prefix, rest };
}

/** The one text source for every platform plate, including the fitted route pair. */
export function plateText(n: StationNode): string {
  const p = linePlate(n);
  return `${p.prefix}  ${p.rest}`.replace(/\s{2,}/g, ' ').trim();
}

/** Names for level buttons and route prose, from one station-aware rule. */
export function levelName(data: StationData, value: number): string {
  const lines = [...new Set(data.nodes.filter((n, i) => n[3] === 'platform' && levelValue(data, i) === value).map(n => n[4]).filter(Boolean))];
  if (lines.length) {
    const words = lines.map(l => l.replace(/ Line$/, ' Line'));
    if (words.length === 1) return `${words[0]} platform`;
    return `${words.join(' & ')} platforms`;
  }
  if (value === 0) {
    const hasFareGates = data.nodes.some((n, i) => levelValue(data, i) === value && (n[3] === 'node' || n[3] === 'area'))
      && data.edges.some(e => (e[2] === 'faregate' || e[2] === 'exitgate') && (levelValue(data, e[0]) === value || levelValue(data, e[1]) === value));
    return hasFareGates ? 'Headhouse' : 'Street';
  }
  const names = data.levels.filter(l => l[1] === value).map(l => l[2]);
  return names.find(x => !/^on street$/i.test(x)) ?? names[0] ?? 'Mezzanine';
}

/** A map pin has its tip exactly at the projected place; the SVG path is built from this geometry. */
export function pinPath(x: number, y: number, r: number): string {
  const tip = y + r * 1.55;
  return `M ${x} ${y - r} A ${r} ${r} 0 1 1 ${x - .01} ${y - r} L ${x} ${tip} Z`;
}
export function pinTip(y: number, r: number): number { return y + r * 1.55; }
/** Injectable version used by the browser pass and by collision-layout tests. */
export function measuredPlateWidth(text: string, small = false, lineBlock = false,
  measure: (text: string, fontSize: number) => number = plateTextWidth): number {
  return plateWidthFromText(measure(text, small ? 13 : 15), lineBlock);
}
export function wrapPlateText(text: string, maxWidth = 150, small = false): string[] {
  const size = small ? 13 : 15, words = text.trim().split(/\s+/).filter(Boolean), lines: string[] = [];
  let line = '';
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (line && plateTextWidth(next, size) > maxWidth - 10) { lines.push(line); line = word; } else line = next;
  }
  if (line) lines.push(line);
  return lines.length ? lines : [''];
}

const levelValue = (data: StationData, i: number) => data.levels[data.nodes[i][2]]?.[1] ?? 0;
/** Height of a level: below the street spread by the station's width (to read the floors), above it ~14 m a level
 *  (an elevated deck stays a deck, not a tower). */
export const levelY = (value: number, spacing: number) => value < 0 ? value * spacing : value * Math.min(spacing, 14);
const hasCoords = (n: StationNode) => !!(n[6] && n[7]);
const key = (a: number, b: number) => a < b ? `${a}-${b}` : `${b}-${a}`;

export type Geo = { lat0: number; lon0: number; kx: number; kz: number };
export const toMetres = (g: Geo, lat: number, lon: number): [number, number] => [(lon - g.lon0) * g.kx, (g.lat0 - lat) * g.kz];

/** Shared label guard used by the SVG placer and unit-tested independently of the DOM. */
export function labelFits(box: [number, number, number, number], width = 560, height = 560,
  occupied: [number, number, number, number][] = []): boolean {
  return box[0] >= 2 && box[1] >= 2 && box[2] <= width - 2 && box[3] <= height - 2
    && !occupied.some(o => box[0] < o[2] && box[2] > o[0] && box[1] < o[3] && box[3] > o[1]);
}

/** Visual contract for the calm scene, expressed in the same fixed 560-unit viewBox as the explorer. */
export const STATION_VIEW_CONTRACT = { maxRestingLabels: 5, pinDiameter: 28, stepDiameter: 24, walkWidth: 10, platformThickness: 2.4 } as const;

/** Only the chunky station story is visible in a resting peek; detail geometry remains available to route views. */
export function restingFace(f: Face, kind: 'under' | 'elevated' | 'surface' = 'under', station = ''): boolean {
  // Park Street's feed contains a dense stair/escalator web whose projected faces read as thin posts and long
  // diagonals in the resting peek. Those are route detail, not part of the calm station story.
  if ((station === 'place-pktrm' || station === 'place-dwnxg') && (f.kind === 'stairs' || f.kind === 'escalator')) return false;
  // The contour itself is enough for the resting cutaway. Earth and wall faces were the black needle shards at
  // North Station; keep those vertical details for a selected floor or route view only.
  return new Set(['floor', 'platform', 'stairs', 'escalator', 'rainbow-floor', 'ground']).has(f.kind)
    || (kind === 'surface' && f.kind === 'street');
}

/** A resting primitive must have real screen presence at both the desktop and phone scale. */
export function restingShapeIsChunky(points: [number, number][], min = 4, maxAspect = 12): boolean {
  if (points.length < 2) return false;
  const xs = points.map(p => p[0]), ys = points.map(p => p[1]);
  const w = Math.max(...xs) - Math.min(...xs), h = Math.max(...ys) - Math.min(...ys);
  const short = Math.min(w, h), long = Math.max(w, h);
  return short >= min && long <= maxAspect * Math.max(short, 1);
}

/** Spread coincident step markers without losing their exact route point. The returned moved flags require leaders. */
export function separateStepPoints(points: [number, number][], width = 560, height = 560, minimum = 22): { points: [number, number][]; moved: boolean[] } {
  const out: [number, number][] = [], moved: boolean[] = [];
  for (const [exactX, exactY] of points) {
    let x = exactX, y = exactY, didMove = false;
    const clear = (cx: number, cy: number) => out.every(q => Math.hypot(q[0] - cx, q[1] - cy) >= minimum);
    if (!clear(x, y)) {
      didMove = true;
      outer: for (let radius = minimum + 2; radius <= 120; radius += 12) {
        for (let angle = 0; angle < Math.PI * 2; angle += Math.PI / 8) {
          const cx = exactX + Math.cos(angle) * radius, cy = exactY + Math.sin(angle) * radius;
          if (cx >= minimum / 2 && cx <= width - minimum / 2 && cy >= minimum / 2 && cy <= height - minimum / 2 && clear(cx, cy)) {
            x = cx; y = cy; break outer;
          }
        }
      }
    }
    out.push([x, y]); moved.push(didMove);
  }
  return { points: out, moved };
}

export type RoutePlate = { x: number; y: number; w: number; h: number; pin: [number, number, number, number] };
export type PlacedRoutePlate = RoutePlate & { box: [number, number, number, number]; moved: boolean };

/** Place the two required route signs in screen space, after the camera fit. */
export function placeRoutePlates(plates: RoutePlate[], obstacles: [number, number, number, number][], width = 560, height = 560, margin = 8): PlacedRoutePlate[] {
  const overlap = (a: [number, number, number, number], b: [number, number, number, number]) =>
    a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];
  const fits = (q: [number, number, number, number], used: [number, number, number, number][]) =>
    q[0] >= margin && q[1] >= margin && q[2] <= width - margin && q[3] <= height - margin
      && !obstacles.some(o => overlap(q, o)) && !used.some(o => overlap(q, o));
  const out: PlacedRoutePlate[] = [];
  for (const p of plates) {
    const desired: [number, number, number, number] = [p.x, p.y - p.h / 2, p.x + p.w, p.y + p.h / 2];
    const candidates: [number, number, number, number][] = [
      desired,
      [p.pin[0] - 4 - p.w, p.y - p.h / 2, p.pin[0] - 4, p.y + p.h / 2],
      [(p.pin[0] + p.pin[2] - p.w) / 2, p.pin[1] - 4 - p.h, (p.pin[0] + p.pin[2] + p.w) / 2, p.pin[1] - 4],
      [(p.pin[0] + p.pin[2] - p.w) / 2, p.pin[3] + 4, (p.pin[0] + p.pin[2] + p.w) / 2, p.pin[3] + 4 + p.h],
    ];
    const used = out.map(x => x.box);
    let box = candidates.find(q => fits(q, used));
    if (!box) {
      const scored: { q: [number, number, number, number]; d: number }[] = [];
      for (let y = margin; y <= height - margin - p.h; y += 4) for (let x = margin; x <= width - margin - p.w; x += 4) {
        const q: [number, number, number, number] = [x, y, x + p.w, y + p.h];
        if (fits(q, used)) scored.push({ q, d: Math.hypot(x - desired[0], y - desired[1]) });
      }
      box = scored.sort((a, b) => a.d - b.d)[0]?.q;
    }
    if (!box) throw new Error('route plates cannot fit in the screen-space viewport');
    out.push({ ...p, box, moved: Math.abs(box[0] - desired[0]) > 0.01 || Math.abs(box[1] - desired[1]) > 0.01 });
  }
  return out;
}

/** Default-view budget: the same visible primitives the explorer emits before text plates. */
export function estimateSvgElements(model: Model): number {
  const faces = model.faces.filter(f => faceShown(f, model.pose)).length;
  const segs = model.segs.filter(s => s.kind !== 'hall').length;
  const marks = model.marks.filter(m => m.kind === 'platform' || m.kind === 'entrance').length * 2;
  return faces + segs + marks + model.trees.length * 2 + model.levels.length + Math.min(8, model.features.length);
}

/** Lay every node out in metres (x east, z south), y from its level. Platforms snapped onto their track use that spot. */
export function placeNodes(data: StationData, spacing: number): { pos: V3[]; anchored: boolean[]; prov: Provenance[]; geo: Geo } {
  const latlon = data.nodes.map((n, i): [number, number] | null => { const t = data.tracks?.[i]; return t ? [t[0], t[1]] : hasCoords(n) ? [n[6], n[7]] : null; });
  const anchors = latlon.map(Boolean);
  const prov: Provenance[] = data.nodes.map((_, i) => data.tracks?.[i] ? 'derived' : anchors[i] ? 'official' : 'estimated');
  const fixed = latlon.filter((p): p is [number, number] => !!p);
  const lat0 = fixed.length ? fixed.reduce((s, p) => s + p[0], 0) / fixed.length : 0;
  const lon0 = fixed.length ? fixed.reduce((s, p) => s + p[1], 0) / fixed.length : 0;
  const geo: Geo = { lat0, lon0, kx: 111320 * Math.cos(lat0 * Math.PI / 180), kz: 110540 };
  const xz: [number, number][] = latlon.map((p, i) => p ? toMetres(geo, p[0], p[1])
    : [Math.cos(i * 2.4) * 3, Math.sin(i * 2.4) * 3]);   // a small spiral, so unconnected nodes don't all coincide
  const near: number[][] = data.nodes.map(() => []);
  for (const e of data.edges) { near[e[0]].push(e[1]); near[e[1]].push(e[0]); }
  // each free node moves to the average of its neighbours; anchors stay put (converges: a harmonic layout)
  for (let round = 0; round < 160; round++) {
    for (let i = 0; i < xz.length; i++) {
      if (anchors[i] || !near[i].length) continue;
      let x = 0, z = 0;
      for (const j of near[i]) { x += xz[j][0]; z += xz[j][1]; }
      xz[i] = [x / near[i].length, z / near[i].length];
    }
  }
  return { pos: data.nodes.map((_, i) => [xz[i][0], levelY(levelValue(data, i), spacing), xz[i][1]] as V3), anchored: anchors, prov, geo };
}

/** Convex hull (monotone chain) of points in the xz plane. */
export function hull(points: [number, number][]): [number, number][] {
  const p = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const cross = (o: [number, number], a: [number, number], b: [number, number]) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: [number, number][] = [], upper: [number, number][] = [];
  for (const q of p) { while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop(); lower.push(q); }
  for (const q of p.reverse()) { while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop(); upper.push(q); }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}

const pad = (x: number, z: number, r: number): [number, number][] => [[x - r, z - r], [x + r, z - r], [x + r, z + r], [x - r, z + r]];

/** A softly filleted contour: no terrace corner is left as a square miter in the quarry cut. */
export function roundedContour(points: [number, number][], amount = 0.22): [number, number][] {
  if (points.length < 3) return points;
  const out: [number, number][] = [];
  for (let i = 0; i < points.length; i++) {
    const p = points[(i + points.length - 1) % points.length], q = points[i], n = points[(i + 1) % points.length];
    const a = Math.min(0.32, amount) * Math.min(Math.hypot(q[0] - p[0], q[1] - p[1]), Math.hypot(n[0] - q[0], n[1] - q[1]));
    const l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1, r = Math.hypot(n[0] - q[0], n[1] - q[1]) || 1;
    const s: [number, number] = [q[0] - (q[0] - p[0]) * a / l, q[1] - (q[1] - p[1]) * a / l];
    const e: [number, number] = [q[0] + (n[0] - q[0]) * a / r, q[1] + (n[1] - q[1]) * a / r];
    out.push(s, [q[0] * .25 + s[0] * .375 + e[0] * .375, q[1] * .25 + s[1] * .375 + e[1] * .375], e);
  }
  return out;
}

/** A box as faces with outward normals (the painter skips the ones turned away). */
function box(c: V3, along: [number, number], len: number, wid: number, y0: number, y1: number, top: string, side: string, kind: string): Face[] {
  const [dx, dz] = along, px = -dz, pz = dx;
  const corner = (s: number, t: number, y: number): V3 => [c[0] + dx * len / 2 * s + px * wid / 2 * t, y, c[2] + dz * len / 2 * s + pz * wid / 2 * t];
  const ring0 = [corner(-1, -1, y0), corner(1, -1, y0), corner(1, 1, y0), corner(-1, 1, y0)];
  const ring1 = [corner(-1, -1, y1), corner(1, -1, y1), corner(1, 1, y1), corner(-1, 1, y1)];
  const faces: Face[] = [{ pts: ring1, fill: top, kind, n: [0, 1, 0] }];
  const normals: V3[] = [[-px, 0, -pz], [dx, 0, dz], [px, 0, pz], [-dx, 0, -dz]];
  for (let k = 0; k < 4; k++) faces.push({ pts: [ring0[k], ring0[(k + 1) % 4], ring1[(k + 1) % 4], ring1[k]], fill: side, kind, n: normals[k] });
  return faces;
}

/** One way round for a direction (east-ish first), so a line's two platforms on one spot lay out symmetrically. */
const canonical = (d: [number, number]): [number, number] => d[0] < -1e-6 || (Math.abs(d[0]) <= 1e-6 && d[1] < 0) ? [-d[0], -d[1]] : d;

/** The way a platform's track runs: the snapped track, else the map's stop order, else across to its partner. */
function trackDirection(data: StationData, pos: V3[], i: number, hints: TrackHints): [number, number] {
  return canonical(rawDirection(data, pos, i, hints));
}
function rawDirection(data: StationData, pos: V3[], i: number, hints: TrackHints): [number, number] {
  const n = data.nodes[i], hint = hints[n[4]];
  const t = data.tracks?.[i];
  if (t && (t[2] || t[3])) { const l = Math.hypot(t[2], t[3]); return [t[2] / l, t[3] / l]; }
  if (hint && (hint[0] || hint[1])) { const l = Math.hypot(hint[0], hint[1]); return [hint[0] / l, hint[1] / l]; }
  for (let j = 0; j < data.nodes.length; j++) {
    const m = data.nodes[j];
    if (j === i || m[3] !== 'platform' || m[4] !== n[4] || m[2] !== n[2]) continue;
    const gx = pos[j][0] - pos[i][0], gz = pos[j][2] - pos[i][2], d = Math.hypot(gx, gz);
    if (d > 2) return [-gz / d, gx / d];              // side platforms face each other across the tracks
  }
  // no clue: lines cross at right angles (the usual change: Orange under Washington St, Blue under State St)
  const lines = [...new Set(data.nodes.filter(m => m[3] === 'platform').map(m => m[4]))];
  const k = Math.max(0, lines.indexOf(n[4]));
  return k % 4 === 0 ? [1, 0] : k % 4 === 1 ? [0, 1] : k % 4 === 2 ? [Math.SQRT1_2, Math.SQRT1_2] : [Math.SQRT1_2, -Math.SQRT1_2];
}

/** Which side of a platform its track is on: toward its partner, or alternate for platforms that share a spot. */
function trackSide(data: StationData, pos: V3[], i: number, perp: [number, number]): number {
  const n = data.nodes[i];
  let shared = 0;
  for (let j = 0; j < data.nodes.length; j++) {
    const m = data.nodes[j];
    if (j === i || m[3] !== 'platform' || m[4] !== n[4] || m[2] !== n[2]) continue;
    const gx = pos[j][0] - pos[i][0], gz = pos[j][2] - pos[i][2];
    if (Math.hypot(gx, gz) > 2) return Math.sign(gx * perp[0] + gz * perp[1]) || 1;
    if (j < i) shared++;
  }
  return shared % 2 ? -1 : 1;
}

/** Platform label words: 'Orange Line → Forest Hills'. */
export function platformLabel(n: StationNode): string {
  const toward = n[5] && !n[5].toLowerCase().startsWith((n[4] || '~').toLowerCase()) ? n[5] : '';
  return `${n[4] || 'Bus'}${toward ? ` → ${toward}` : ''}`;
}
export function isPseudoPlatform(n: StationNode): boolean {
  return /shuttle|exit\s*only|drop[- ]off\s*only|arrival\s*only/i.test(`${n[4]} ${n[5]}`);
}

/** Build the dollhouse. `spread` stretches the gaps between floors (1 = default). */
export function buildModel(data: StationData, hints: TrackHints = {}, spread = 1): Model {
  const kind = data.kind ?? (data.nodes.some((n, i) => n[3] === 'platform' && levelValue(data, i) < 0) ? 'under'
    : data.nodes.some((n, i) => n[3] === 'platform' && levelValue(data, i) > 0) ? 'elevated' : 'surface');
  // floors far enough apart that one doesn't cover the next at a 35-degree look-down: a share of the station's width
  const first = placeNodes(data, 1);
  const flat = first.pos.map(p => Math.hypot(p[0], p[2]));
  const span = Math.max(30, ...flat);
  // floors a readable distance apart, not towers: long shafts and stairs read as stilts (owner 25 Dec); ☰ spreads them
  const spacing = Math.min(36, Math.max(10, span * 0.15)) * spread;
  const placedNodes = placeNodes(data, spacing);
  const { prov, geo } = placedNodes;
  const pos = kind === 'surface' ? placedNodes.pos.map(p => [p[0], 0, p[2]] as V3) : placedNodes.pos;
  const faces: Face[] = [], segs: Seg[] = [], marks: Mark[] = [], features: FeatureLabel[] = [];
  const art = stationArt[data.id];
  // OpenStreetMap, where the builder had it: real tracks, platform outlines, busways, buildings, streets (osm.ts).
  // Whatever it covers, the guesses below leave out.
  const plat = (n: StationNode) => n[3] === 'platform' && !isPseudoPlatform(n);
  const placed: Placed[] = data.nodes.flatMap((n, i) => plat(n) && n[4] && n[4] !== 'Bus'
    ? [{ node: i, x: pos[i][0], z: pos[i][2], y: pos[i][1], h: kind === 'surface' ? 0.3 : 1.1, line: n[4], color: LINE_COLOR[n[4]] ?? '#555' }] : []);
  const buses = data.nodes.flatMap((n, i) => plat(n) && (!n[4] || n[4] === 'Bus') ? [{ node: i, x: pos[i][0], z: pos[i][2] }] : []);
  const osm = data.osm ? osmScene(data.osm, geo, kind, placed, buses) : null;

  // platforms: a raised box, the track bed beside it, two rails, the line's colour along the edge
  const footprint: Map<number, [number, number][]> = new Map();
  const addFoot = (value: number, pts: [number, number][]) => { const list = footprint.get(value) ?? []; list.push(...pts); footprint.set(value, list); };
  data.nodes.forEach((n, i) => {
    if (n[3] !== 'platform' || !plat(n)) return;
    const value = levelValue(data, i), y = kind === 'surface' ? 0 : levelY(value, spacing);
    if (!n[4] || n[4] === 'Bus') {
      // a bus berth: a kerb pad (or OSM's real busway platform) and its pin, no track, no canopy (clean lines)
      if (!osm?.berths.has(i)) faces.push(...box(pos[i], [1, 0], 12, 3, y, y + 0.2, PLATFORM, PLATFORM_SIDE, 'berth'));
      addFoot(value, pad(pos[i][0], pos[i][2], 7));
      marks.push({ at: [pos[i][0], y + 0.5, pos[i][2]], glyph: 'train', label: platformLabel(n), kind: 'berth', color: LINE_COLOR.Bus, node: i });
      return;
    }
    const dir = trackDirection(data, pos, i, hints), perp: [number, number] = [-dir[1], dir[0]];
    const side = trackSide(data, pos, i, perp);
    // The resting camera sees the whole station, so the platforms need enough physical length to read as the main
    // horizontal story at 598px. Park's dense complex gets the extra length explicitly; the other rail platforms use
    // a common chunky treatment.
    const len = data.stations.includes('place-pktrm') ? Math.max(325, PLATFORM_LENGTH[n[4]] ?? 110)
      : Math.max(200, PLATFORM_LENGTH[n[4]] ?? 110), wid = 10, color = LINE_COLOR[n[4]] ?? '#555';
    const c = pos[i], h = kind === 'surface' ? 0.6 : 2.4;        // chunky slabs read at the default camera
    const outlined = !!osm?.outlined.has(i), tracked = !!osm?.tracked.has(i);
    // OSM outlines inform placement, but never replace the readable solid route-colour slab.
    faces.push(...box(c, dir, len, wid, y - h, y, color, tint(color, .55), 'platform'));
    const off = side * (wid / 2 + 1.7);
    const bed: V3 = [c[0] + perp[0] * off, y - h, c[2] + perp[1] * off];
    const at = (base: V3, s: number, t: number, yy: number): V3 => [base[0] + dir[0] * len / 2 * s + perp[0] * t, yy, base[2] + dir[1] * len / 2 * s + perp[1] * t];
    if (!tracked) {
      faces.push({ pts: [at(bed, -1, -1.6, y - h), at(bed, 1, -1.6, y - h), at(bed, 1, 1.6, y - h), at(bed, -1, 1.6, y - h)], fill: BED, kind: 'trackbed', n: [0, 1, 0] });
      // A semantic track container is deliberately unfilled: the visible track is always its two rails and sleepers.
      faces.push({ pts: [at(bed, -1, -1.6, y - h + .02), at(bed, 1, -1.6, y - h + .02), at(bed, 1, 1.6, y - h + .02), at(bed, -1, 1.6, y - h + .02)], fill: 'none', stroke: 'none', kind: 'track', n: [0, 1, 0] });
    }
    const rail = data.tracks?.[i]?.[4];
    if (!tracked && !outlined) {
      const ta = at(bed, -0.9, 0, 0), tb = at(bed, 0.9, 0, 0);
      faces.push(...trainFaces([ta[0], ta[2]], [tb[0], tb[2]], y - h + 0.25, color));
    }
    if (!tracked && !(rail && rail.length > 1)) for (const t of [-0.72, 0.72])
      segs.push({ a: at(bed, -1, t, y - 1.0), b: at(bed, 1, t, y - 1.0), stroke: RAIL, width: 2.2, kind: 'rail', id: `track-${i}-rail` });
    // Rails may contain many tiny, nearly coincident OSM vertices. They made ties edge-on (and sometimes
    // zero-sized after SVG's one-decimal serialization), so every visible track gets one regular eleven-tie set.
    for (let u = -.82; u < .83; u += .16)
      segs.push({ a: at(bed, u, -7, y - .94), b: at(bed, u, 7, y - .94), stroke: '#8d877e', width: 2, kind: 'sleeper', id: `track-${i}-sleeper` });
    const edge = side * wid / 2;
    // the yellow tactile strip on the track side; the line's colour along the back
    if (!outlined) {
      segs.push({ a: at(c, -1, edge * 0.92, y + 0.03), b: at(c, 1, edge * 0.92, y + 0.03), stroke: EDGE, width: 3.8, kind: 'platform-edge', id: `platform-edge-${i}` });
      // Island platforms get a tactile strip on both train sides; side platforms get the one adjacent to the bed.
      if (side !== 0) segs.push({ a: at(c, -1, -edge * 0.92, y + 0.03), b: at(c, 1, -edge * 0.92, y + 0.03), stroke: EDGE, width: 3.8, kind: 'platform-edge', id: `platform-edge-${i}-far` });
      segs.push({ a: at(c, -1, -edge * 0.96, y + 0.02), b: at(c, 1, -edge * 0.96, y + 0.02), stroke: color, width: 2, kind: 'band' });
    }
    const mid: V3 = [(c[0] + bed[0]) / 2, 0, (c[2] + bed[2]) / 2], deckW = wid + 4.4;
    if (kind === 'elevated' && y > 0 && !tracked) {
      // the raised track: a deck under platform and track on a solid body down to the street (owner 25 Dec: nothing on
      // stilts). What really holds it up (embankment, bridge) comes from OpenStreetMap where the builder has it.
      faces.push(...box(mid, dir, len + 16, deckW, y - h - 1.3, y - h, CONCRETE, CONCRETE, 'deck'));
      faces.push(...box(mid, dir, len + 12, deckW - 0.6, 0, y - h - 1.3, BANK, BANK_SIDE, 'bank'));
    }
    if ((kind === 'elevated' || kind === 'surface') && !outlined) {
      // a dark canopy over the platform (a short shelter at street level)
      const cl = kind === 'surface' ? Math.min(10, len * 0.4) : len * 0.7, top = y + 3.2;
      faces.push(...box(c, dir, cl, wid + 0.8, top, top + 0.3, CANOPY, CANOPY, 'canopy'));
    }
    if (kind === 'surface' && !osm?.streets) {
      // the street either side: asphalt with a dashed white lane line
      for (const sgn of [-1, 1]) {
        const o = sgn * (deckW / 2 + 4) + off / 2;
        const road = (s0: number, t: number): V3 => [c[0] + dir[0] * (len + 30) / 2 * s0 + perp[0] * t, y - h - 0.02, c[2] + dir[1] * (len + 30) / 2 * s0 + perp[1] * t];
        faces.push({ pts: [road(-1, o - 3.5), road(1, o - 3.5), road(1, o + 3.5), road(-1, o + 3.5)], fill: 'none', stroke: '#aeb8bd', kind: 'road', n: [0, 1, 0] });
        for (let k = 0; k < 6; k++) { const t0 = -1 + k / 3; segs.push({ a: road(t0, o), b: road(t0 + 0.16, o), stroke: '#ffffff', width: 1.5, kind: 'lane' }); }
      }
    }
    for (const s of [-1, 1]) for (const t of [-wid / 2 - 0.5, wid / 2 + 0.5]) { const q = at(c, s, t, y); addFoot(value, [[q[0], q[2]]]); }
    for (const s of [-1, 1]) for (const t of [-1.6, 1.6]) { const q = at(bed, s, t, y); addFoot(value, [[q[0], q[2]]]); }
    marks.push({ at: [c[0], y + 1.5, c[2]], glyph: 'train', label: platformLabel(n), kind: 'platform', color, node: i });
  });

  // every node marks out its floor
  data.nodes.forEach((n, i) => addFoot(levelValue(data, i), pad(pos[i][0], pos[i][2], n[3] === 'entrance' ? 2 : 3)));
  // The four-stop Green Line area gets one calm street pin per stop. These are real graph nodes, so tapping a pin can
  // choose the nearest entrance without inventing a second map-specific data source.
  const seenPlaces = new Set<string>();
  data.nodes.forEach((n, i) => {
    if (n[3] === 'node' && data.stations.length > 1 && /^place-(clmnl|rsmnl|chill|sthld)$/.test(n[8]) && !seenPlaces.has(n[8])) {
      seenPlaces.add(n[8]);
      const label = data.names[data.stations.indexOf(n[8])] ?? n[1];
      marks.push({ at: [pos[i][0], 0.8, pos[i][2]], glyph: 'entrance', label, kind: 'place', color: '#1d1d1b', node: i });
    }
  });
  const values = [...footprint.keys()].sort((a, b) => b - a);
  const nameOf = (value: number) => {
    return levelName(data, value);
  };
  const levels: LevelInfo[] = [];
  const all = [...footprint.values()].flat();
  for (const value of values) {
    const y = levelY(value, spacing), h = hull(footprint.get(value)!), contour = roundedContour(h), street = value === 0;
    if (h.length < 3) continue;
    const cx = contour.reduce((s, p) => s + p[0], 0) / contour.length, cz = contour.reduce((s, p) => s + p[1], 0) / contour.length;
    const west = contour.reduce((a, b) => (b[0] < a[0] ? b : a));
    const hasPlatform = data.nodes.some((n, i) => n[3] === 'platform' && levelValue(data, i) === value);
    levels.push({ value, y, name: street && !hasPlatform ? 'Street' : nameOf(value), street, anchor: [west[0], y, west[1]] });
    if (kind === 'surface' || street) continue;          // surface stops have a chip but no below-street slab
    // an elevated platform level is the viaduct deck (drawn with the platform), not a floor
    if (value > 0 && kind === 'elevated' && data.nodes.every((n, i) => levelValue(data, i) !== value || n[3] === 'platform' || n[3] === 'node')) continue;
    const base = data.nodes.some((n, i) => n[3] === 'platform' && levelValue(data, i) === value) ? y - 1.1 : y;
    const lineHere = placed.find(q => levelValue(data, q.node) === value)?.color;
    const floorFill = lineHere ? tint(lineHere, 0.84) : value < 0 ? tint(FLOOR, Math.min(.35, Math.abs(value) * .08)) : FLOOR_LOW;
    faces.push({ pts: contour.map(([x, z]) => [x, base, z] as V3), fill: floorFill, kind: 'floor', opacity: 0.92, n: [0, 1, 0] });
    faces.push({ pts: contour.map(([x, z]) => [x, base + .015, z] as V3), fill: floorFill, kind: 'terrace', stroke: 'none', n: [0, 1, 0], id: `terrace-${value}` });
    // dollhouse walls on every edge; the painter shows only the ones on the far side
    const wallTop = base + Math.min(14, spacing * 0.3);
    for (let k = 0; k < contour.length; k++) {
      const a = contour[k], b = contour[(k + 1) % contour.length];
      let nx = b[1] - a[1], nz = -(b[0] - a[0]);
      const l = Math.hypot(nx, nz) || 1; nx /= l; nz /= l;
      // point the normal outward, away from the floor's middle
      if (nx * ((a[0] + b[0]) / 2 - cx) + nz * ((a[1] + b[1]) / 2 - cz) < 0) { nx = -nx; nz = -nz; }
      faces.push({ pts: [[a[0], base, a[1]], [b[0], base, b[1]], [b[0], wallTop, b[1]], [a[0], wallTop, a[1]]], fill: EARTH, kind: 'earth', opacity: 0.72, wall: [nx, nz], stroke: 'none' });
      faces.push({ pts: [[a[0], base, a[1]], [b[0], base, b[1]], [b[0], wallTop, b[1]], [a[0], wallTop, a[1]]], fill: lineHere ? tint(lineHere, 0.72) : WALL, kind: 'wall', opacity: 1, wall: [nx, nz], stroke: 'none', pattern: art?.pattern ? `cm-art-${data.id}` : undefined });
      if (lineHere) {
        const t0 = wallTop - Math.min(2.2, (wallTop - base) * 0.3), t1 = t0 + Math.min(0.9, (wallTop - base) * 0.12);
        faces.push({ pts: [[a[0], t0, a[1]], [b[0], t0, b[1]], [b[0], t1, b[1]], [a[0], t1, a[1]]], fill: lineHere, kind: 'trim', wall: [nx, nz], stroke: 'none' });
      }
    }
  }
  // the street: the whole station's outline on the ground, dashed, and a little headhouse at each entrance
  const ground = hull(all);
  if (ground.length >= 3 && kind !== 'surface') faces.push({ pts: ground.map(([x, z]) => [x, 0, z] as V3), fill: 'none', stroke: '#aebda5', kind: 'ground', opacity: 0.72, dash: true, n: [0, 1, 0] });
  if (ground.length >= 3 && kind === 'surface') {
    // Keep a street plane under a surface complex even when the OSM extract has no road polygon.
    faces.push({ pts: ground.map(([x, z]) => [x, -0.08, z] as V3), fill: 'none', kind: 'street', stroke: '#aeb8bd', n: [0, 1, 0] });
  }
  if (!levels.some(l => l.street) && ground.length) {
    const west = ground.reduce((a, b) => (b[0] < a[0] ? b : a));
    levels.unshift({ value: 0, y: 0, name: 'Street', street: true, anchor: [west[0], 0, west[1]] });
  }
  const entranceGroups: { node: number; count: number; x: number; z: number; y: number; names: string[] }[] = [];
  data.nodes.forEach((n, i) => {
    if (n[3] !== 'entrance') return;
    const y = levelY(levelValue(data, i), spacing), p = pos[i];
    let g = entranceGroups.find(q => Math.hypot(q.x - p[0], q.z - p[2]) <= 25 && Math.abs(q.y - y) < 3);
    if (!g) { g = { node: i, count: 0, x: p[0], z: p[2], y, names: [] }; entranceGroups.push(g); }
    g.count++; g.names.push(n[1]); g.x = (g.x * (g.count - 1) + p[0]) / g.count; g.z = (g.z * (g.count - 1) + p[2]) / g.count;
  });
  // Large complexes keep four representative entrance clusters in the default scene. The rest remain available from
  // the station data/chooser, but do not turn the dollhouse into a pile of identical doorway boxes.
  if (data.id === 'place-sstat' || data.id === 'place-north' || data.id === 'place-dwnxg') entranceGroups.splice(4);
  for (const g of entranceGroups) {
    faces.push(...box([g.x, g.y, g.z], [1, 0], 3, 3, g.y, g.y + 2.6, HOUSE, WALL, 'house'));
    marks.push({ at: [g.x, g.y + 4, g.z], glyph: 'entrance', label: g.count > 1 ? `${g.names[0]} +${g.count - 1}` : g.names[0], kind: 'entrance', color: '#1d1d1b', node: g.node });
  }

  // between floors: stairs and escalators as sloped ramps, elevators as glass shafts; on a floor, the hallways
  const seen = new Set<string>(), drawnSpecials = new Set<number>(), shafts: { x: number; z: number; y0: number; y1: number; node: number }[] = [];
  const gates: V3[] = [];
  data.edges.forEach(e => {
    const k = key(e[0], e[1]);
    if (seen.has(k)) return;
    seen.add(k);
    const a = pos[e[0]], b = pos[e[1]];
    if (e[2] === 'faregate' || e[2] === 'exitgate') {
      const m: V3 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
      if (!gates.some(g => Math.hypot(g[0] - m[0], g[2] - m[2]) < 10 && Math.abs(g[1] - m[1]) < 1)) gates.push(m);
    }
    // Named features are drawn before the same-level check so a level transition cannot hide them.
    const special = e[6] >= 0 ? data.specials[e[6]] : undefined;
    if (special) {
        // State has several duplicate walk edges carrying the same annotation. The real rainbow passage is the
        // Orange/Blue change edge, not the first entrance-to-faregate edge in feed order.
        if (data.id === 'place-state' && !/OL\s*-\s*Oak Grove,\s*BL\s*-\s*Bowdoin/i.test(e[5] ?? '')) return;
        if (drawnSpecials.has(e[6])) return;
        drawnSpecials.add(e[6]);
        let start = a, finish = b;
        if (special.style === 'rainbow' && data.id === 'place-state') {
          const orange = data.nodes.findIndex(n => n[3] === 'platform' && n[4] === 'Orange Line' && n[5] === 'Oak Grove');
          const blue = data.nodes.findIndex(n => n[3] === 'platform' && n[4] === 'Blue Line');
          if (orange >= 0 && blue >= 0) { start = pos[orange]; finish = pos[blue]; }
        }
        let dx = finish[0] - start[0], dz = finish[2] - start[2], length = Math.hypot(dx, dz);
        const minimum = special.style === 'rainbow' && data.id === 'place-state' ? 0 : (special.min_metres ?? 0);
        if (length < minimum) { const h = hints[data.nodes[e[0]][4]] ?? [1, 0]; dx = h[0]; dz = h[1]; length = Math.hypot(dx, dz) || 1; dx = dx / length * minimum; dz = dz / length * minimum; }
        const end: V3 = [start[0] + dx, start[1] + 0.55, start[2] + dz];
        features.push({ at: [(start[0] + end[0]) / 2, start[1] + 0.08, (start[2] + end[2]) / 2], label: special.label });
        const lengthNow = Math.hypot(dx, dz) || 1, hx = dx / lengthNow, hz = dz / lengthNow;
        if (special.style === 'rainbow') {
          const width = data.id === 'place-state' ? 24 : 18;
          RAINBOW.forEach((c, k) => {
            const t0 = -width / 2 + k * width / 6, t1 = -width / 2 + (k + 1) * width / 6;
            // It is a floor band, not a vertical ribbon: all six stripes sit on the Orange platform level and
            // therefore retain area at the resting tilt even though the connected platforms are on two levels.
            const floorY = start[1] + 0.08;
            faces.push({ pts: [[start[0] - hz * t0, floorY, start[2] + hx * t0], [end[0] - hz * t0, floorY, end[2] + hx * t0],
              [end[0] - hz * t1, floorY, end[2] + hx * t1], [start[0] - hz * t1, floorY, start[2] + hx * t1]], fill: c, kind: 'rainbow-floor', stroke: 'none', n: [0, 1, 0] });
          });
        }
        else segs.push({ a: [a[0], a[1] + 0.05, a[2]], b: end, stroke: '#8a8172', width: special.style === 'concourse' ? 14 : 7, kind: 'special', id: `special-${e[6]}`, dash: special.style === 'long' });
        return;
    }
    if (e[2] === 'street') {
      const minutes = Math.max(1, Math.round(e[3] / 80));
      segs.push({ a: [a[0], 0.12, a[2]], b: [b[0], 0.12, b[2]], stroke: '#004f2d', width: 7, kind: 'streetwalk', id: `edge-${data.edges.indexOf(e)}`, dash: true });
      features.push({ at: [(a[0] + b[0]) / 2, 0.2, (a[2] + b[2]) / 2], label: `~${minutes} min walk` });
      return;
    }
    if (a[1] === b[1]) {
      const guess = prov[e[0]] === 'estimated' || prov[e[1]] === 'estimated';
      segs.push({ a: [a[0], a[1] + 0.05, a[2]], b: [b[0], b[1] + 0.05, b[2]], stroke: '#a39c8c', width: 1.2, kind: 'hall', dash: guess });
      return;
    }
    if (e[2] === 'elevator') {
      const x = (a[0] + b[0]) / 2, z = (a[2] + b[2]) / 2, y0 = Math.min(a[1], b[1]), y1 = Math.max(a[1], b[1]);
      const same = shafts.find(s => Math.hypot(s.x - x, s.z - z) < 4);
      if (same) { same.y0 = Math.min(same.y0, y0); same.y1 = Math.max(same.y1, y1); } else shafts.push({ x, z, y0, y1, node: e[0] });
      return;
    }
    // a ramp from a to b, 1.8 m wide, across the direction of travel
    let hx = b[0] - a[0], hz = b[2] - a[2];
    const hl = Math.hypot(hx, hz);
    if (hl < 0.5) { hx = 1; hz = 0; } else { hx /= hl; hz /= hl; }
    // One solid 2 m block is the resting stair/escalator symbol. The old 40 m cross-width plus six slabs made
    // edge-on flights look like needles or a stack of paper; route detail can still describe the actual edge.
    const w = e[2] === 'stairs' ? 2.4 : 2.0, px = -hz * w, pz = hx * w;
    const pts: V3[] = [[a[0] - px, a[1], a[2] - pz], [a[0] + px, a[1], a[2] + pz], [b[0] + px, b[1], b[2] + pz], [b[0] - px, b[1], b[2] - pz]];
    const stair = e[2] === 'stairs';
    const flightId = `flight-${data.edges.indexOf(e)}`;
    faces.push({ pts, fill: stair ? STAIR : ESCALATOR, kind: stair ? 'stairs' : 'escalator', id: flightId });
  });
  for (const s of shafts) {
    faces.push(...box([s.x, 0, s.z], [1, 0], 22, 22, s.y0, s.y1 + 2.4, SHAFT, SHAFT, 'elevator').map(f => ({ ...f, opacity: 0.4, id: `elevator-${s.node}` })));
    marks.push({ at: [s.x, s.y1 + 3.5, s.z], glyph: 'elevator', label: '', kind: 'elevator', color: '#1d1d1b', node: s.node });
  }
  for (const g of gates) marks.push({ at: [g[0], g[1] + 2.5, g[2]], glyph: 'faregate', label: '', kind: 'gate', color: '#1d1d1b', node: -1 });

  if (data.id === 'place-north') {
    const commuter = pos.map((p, i) => data.nodes[i][3] === 'platform' && data.nodes[i][4] === 'Commuter Rail' ? p : null).filter((p): p is V3 => !!p);
    if (commuter.length) {
      const c: V3 = [commuter.reduce((s, p) => s + p[0], 0) / commuter.length, 0, commuter.reduce((s, p) => s + p[2], 0) / commuter.length];
      const dir: [number, number] = [1, 0];
      faces.push(...box(c, dir, 150, 24, 0, 2.2, '#f2efe8', '#d5d2ca', 'commuter-shed'));
      features.push({ at: [c[0], 2.5, c[2]], label: 'Commuter Rail shed', small: true });
    }
  }
  if (data.id === 'place-sstat' && ground.length >= 3) {
    const xs = ground.map(p => p[0]), zs = ground.map(p => p[1]);
    const x = Math.min(...xs) + 10, z = Math.min(...zs) + 10;
    for (const [k, label, offset] of [['bus', 'BUS TERMINAL', 0], ['mezz', 'MEZZANINE', 55], ['cr', 'COMMUTER RAIL SHED', 110], ['lobby', 'RED / SILVER LOBBY', 165]] as const) {
      const yy = k === 'bus' ? 7 : k === 'mezz' ? 4.5 : k === 'cr' ? 2.5 : 0.5;
      features.push({ at: [x + offset, yy, z], label, small: true });
    }
  }
  if (osm) {
    // Passenger trains and minor OSM geometry are detail, not the station story. Keep a small sample at the two
    // busiest complexes so the default SVG remains inspectable and under the owner's element budget.
    const trainLimit = data.id === 'place-dwnxg' ? 80 : data.id === 'place-sstat' ? 64 : Infinity;
    let trains = 0;
    faces.push(...osm.faces.filter(f => f.kind !== 'train' || trains++ < trainLimit));
    segs.push(...osm.segs.filter(s => !['pole', 'wire'].includes(s.kind)));
  }

  // A single light shell makes the major underground graphs read as one headhouse/complex.
  if (kind === 'under' && ground.length >= 3 && (data.id === 'place-sstat' || data.id === 'place-north' || data.id === 'place-dwnxg')) {
    faces.push({ pts: ground.map(([x, z]) => [x, 0.18, z] as V3), fill: HOUSE, opacity: 0.18, kind: 'headhouse', stroke: '#2b2b2b' });
  }

  // the middle and size, for the camera (the streets around are context, not the station)
  const pts = [...faces.filter(f => f.kind !== 'street').flatMap(f => f.pts), ...segs.flatMap(s => [s.a, s.b])];
  const center: V3 = [0, 0, 0];
  for (const p of pts) { center[0] += p[0]; center[1] += p[1]; center[2] += p[2]; }
  if (pts.length) { center[0] /= pts.length; center[1] /= pts.length; center[2] /= pts.length; }
  // The resting camera is a train-level glance.  Keep its target on the platform band rather than averaging it
  // toward the opaque earth body or the street context.
  const platformYs = data.nodes.map((n, i) => plat(n) ? pos[i][1] : null).filter((y): y is number => y !== null);
  if (platformYs.length) center[1] = platformYs.reduce((s, y) => s + y, 0) / platformYs.length;
  const radius = Math.max(20, ...pts.map(p => Math.hypot(p[0] - center[0], p[1] - center[1], p[2] - center[2])));
  return { stationId: data.id, pos, prov, faces, segs, marks, features, levels, center, radius, spacing, names: osm?.names ?? [], credit: data.osm?.credit ?? '', artCredit: art ? { credit: art.credit, url: art.url } : undefined,
    trees: osm?.trees ?? [], pose: stationPose(data, kind) };
}

/** The station's camera: looking across its main track (so the platforms run left to right like a dollhouse shelf),
 *  from the south side, turned a little for depth; a steeper look down the more floors there are below the street. */
export function stationPose(data: StationData, kind: string): View {
  let c2 = 0, s2 = 0;
  for (const t of Object.values(data.tracks ?? {})) {
    const th = Math.atan2(t[3], t[2]);           // east, south
    c2 += Math.cos(2 * th); s2 += Math.sin(2 * th);
  }
  if (!c2 && !s2) return ISO;
  const th = Math.atan2(s2, c2) / 2, ex = Math.cos(th), sz = Math.sin(th);
  // screen x runs along (cos az, -sin az): line it up with the track, then pick the side that looks north
  let az = Math.atan2(-sz, ex);
  if (Math.cos(az) < 0) az += Math.PI;
  const floors = new Set(data.levels.map(l => l[1]).filter(v => v < 0)).size;
  return { az: az + 0.35, el: clampPitch(kind === 'under' ? Math.min(MAX_PITCH, 0.55 + floors * 0.06) : 0.55) };
}

// ---- the projection ------------------------------------------------------------------------------------
/** az turns around the vertical (0 = looking north), el looks down (radians). */
export type View = { az: number; el: number };
export const ISO: View = { az: Math.PI / 4, el: Math.atan(1 / Math.SQRT2) };   // the classic isometric angle
export const MIN_PITCH = 20 * Math.PI / 180;
export const MAX_PITCH = 75 * Math.PI / 180;
export function clampPitch(el: number): number { return Math.min(MAX_PITCH, Math.max(MIN_PITCH, el)); }
/** Classify the first movement of a two-pointer gesture. Parallel motion tilts; separation changes zoom. */
export function classifyGesture(before: { a: [number, number]; b: [number, number] }, after: { a: [number, number]; b: [number, number] }): 'tilt' | 'zoom' | 'pan' {
  const bdx = before.b[0] - before.a[0], bdy = before.b[1] - before.a[1];
  const adx = after.b[0] - after.a[0], ady = after.b[1] - after.a[1];
  const oldD = Math.hypot(bdx, bdy), newD = Math.hypot(adx, ady);
  const parallel = Math.hypot((after.a[0] + after.b[0] - before.a[0] - before.b[0]) / 2,
    (after.a[1] + after.b[1] - before.a[1] - before.b[1]) / 2);
  const separation = Math.abs(newD - oldD);
  if (separation > 12 && separation > parallel * 0.55) return 'zoom';
  if (parallel > 12) return 'tilt';
  return separation > parallel ? 'zoom' : 'pan';
}
export const classifyTiltGesture = classifyGesture;

/** Screen x, screen y (down) and depth (bigger = nearer the viewer), before scale and pan. */
export function project(p: V3, v: View, c: V3): [number, number, number] {
  const dx = p[0] - c[0], dy = p[1] - c[1], dz = p[2] - c[2];
  const ca = Math.cos(v.az), sa = Math.sin(v.az), ce = Math.cos(v.el), se = Math.sin(v.el);
  const x1 = dx * ca - dz * sa, z1 = dx * sa + dz * ca;
  return [x1, -dy * ce + z1 * se, z1 * ce + dy * se];
}

export type Frame = { scale: number; ox: number; oy: number };
/** Fit the same model used by the browser, reserving a 40-unit screen margin around its pins. */
export function frameForModel(model: Model, scene = 560, tools = 46, margin = 40, focus: V3[] = []): Frame {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  const add = (p: V3) => { const q = project(p, model.pose, model.center); x0 = Math.min(x0, q[0]); x1 = Math.max(x1, q[0]); y0 = Math.min(y0, q[1]); y1 = Math.max(y1, q[1]); };
  if (focus.length) focus.forEach(add);
  else {
    for (const m of model.marks) add(m.at);
    for (const f of model.faces) if (['floor', 'terrace', 'platform', 'trackbed', 'stairs', 'escalator', 'elevator', 'house'].includes(f.kind))
      for (const p of f.pts) add(p);
    for (const s of model.segs) if (s.kind === 'special' || s.kind === 'streetwalk') { add(s.a); add(s.b); }
    for (const f of model.features) add(f.at);
  }
  if (!Number.isFinite(x0)) for (const f of model.faces) for (const p of f.pts) add(p);
  if (!focus.length) {
    const mid = project(model.center, model.pose, model.center), half = 30;
    x0 = Math.min(x0, mid[0] - half); x1 = Math.max(x1, mid[0] + half); y0 = Math.min(y0, mid[1] - half * 0.5); y1 = Math.max(y1, mid[1] + half * 0.5);
  }
  // Leave a sub-pixel epsilon so the exact edge point survives strict screen-space collision tests after rounding.
  const scale = Math.min((scene - 2 * margin - tools) / Math.max(1, x1 - x0), (scene - 2 * margin) / Math.max(1, y1 - y0)) * (1 - 1e-9);
  return { scale, ox: -(x0 + x1) / 2 * scale - tools / 2, oy: -(y0 + y1) / 2 * scale };
}

/** The direction toward the viewer, in world terms. */
export function toViewer(v: View): V3 {
  return [Math.sin(v.az) * Math.cos(v.el), Math.sin(v.el), Math.cos(v.az) * Math.cos(v.el)];
}

/** Is this face drawn from this view? Walls only on the far side (the dollhouse cut), boxes only their front faces. */
export function faceShown(f: Face, v: View): boolean {
  const t = toViewer(v);
  if (f.wall) return f.wall[0] * t[0] + f.wall[1] * t[2] < 0;
  if (f.n) return f.n[0] * t[0] + f.n[1] * t[1] + f.n[2] * t[2] > -1e-6;
  return true;
}

/** Fractions along a walk (by real distance) where each edge starts: what walkSteps() wants as `layoutAt`. */
export function walkFractions(data: StationData, pos: V3[], path: number[]): number[] {
  const lens = path.map(ei => { const e = data.edges[ei], a = pos[e[0]], b = pos[e[1]]; return Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) || 1; });
  const total = lens.reduce((s, x) => s + x, 0) || 1;
  let run = 0;
  return lens.map(l => { const at = run / total; run += l; return at; });
}

/** A point a fraction of the way along a walk. */
export function pointAlong(data: StationData, pos: V3[], path: number[], from: number, t: number): V3 {
  if (!path.length) return pos[from];
  const at = walkFractions(data, pos, path);
  let k = at.length - 1;
  while (k > 0 && at[k] > t) k--;
  const e = data.edges[path[k]], a = pos[e[0]], b = pos[e[1]];
  const end = k + 1 < at.length ? at[k + 1] : 1, f = end > at[k] ? Math.min(1, Math.max(0, (t - at[k]) / (end - at[k]))) : 0;
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
}
