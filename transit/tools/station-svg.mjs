#!/usr/bin/env node
// Default-view inspection renderer. It uses the production model and projection, but has no browser dependency.
// Usage: node tools/station-svg.mjs place-state /tmp/cm-st /tmp/state.svg [--png /tmp/state.png]
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

// Node versions that do not strip TypeScript on an ordinary `node tool.mjs` invocation get one transparent retry.
if (!process.execArgv.includes('--experimental-strip-types')) {
  const r = spawnSync(process.execPath, ['--experimental-strip-types', ...process.argv.slice(1)], { stdio: 'inherit' });
  process.exit(r.status ?? 1);
}

const { buildModel, faceShown, isPseudoPlatform, plateWidth, project } = await import('../web/src/plugins/station/model.ts');
const args = process.argv.slice(2);
const [station, dataDir = '/tmp/cm-st', output = `/tmp/${station}.svg`] = args;
const pngAt = args.indexOf('--png') >= 0 ? args[args.indexOf('--png') + 1] : null;
if (!station) throw new Error('usage: node tools/station-svg.mjs place-state /tmp/cm-st /tmp/state.svg');
const data = JSON.parse(readFileSync(resolve(dataDir, `${station}.json`), 'utf8'));
const model = buildModel(data);
const W = 560, H = 560, v = model.pose;
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));
const raw = model.marks.map(m => m.at)
  .concat(model.faces.filter(f => f.kind === 'floor' || f.kind === 'house').flatMap(f => f.pts))
  .concat(model.segs.filter(s => s.kind === 'special' || s.kind === 'streetwalk').flatMap(s => [s.a, s.b]))
  .concat(model.features.map(f => f.at));
const framed = raw.length ? raw : model.faces.flatMap(f => f.pts);
const qs = framed.map(p => project(p, v, model.center));
const x0 = Math.min(...qs.map(q => q[0])), x1 = Math.max(...qs.map(q => q[0]));
const y0 = Math.min(...qs.map(q => q[1])), y1 = Math.max(...qs.map(q => q[1]));
const mid = project(model.center, v, model.center), half = 30;
const fx0 = Math.min(x0, mid[0] - half), fx1 = Math.max(x1, mid[0] + half), fy0 = Math.min(y0, mid[1] - half * 0.5), fy1 = Math.max(y1, mid[1] + half * 0.5);
const scale = Math.min((W - 106) / Math.max(1, fx1 - fx0), (H - 80) / Math.max(1, fy1 - fy0));
const P = p => { const q = project(p, v, model.center); return [W / 2 + (q[0] - (fx0 + fx1) / 2) * scale, H / 2 + (q[1] - (fy0 + fy1) / 2) * scale, q[2]]; };
const out = [];
for (const f of model.faces) {
  if (!faceShown(f, v)) continue;
  const pts = f.pts.map(P).map(q => `${q[0].toFixed(1)},${q[1].toFixed(1)}`).join(' ');
  out.push(`<polygon points="${pts}" fill="${f.fill}"${f.opacity ? ` fill-opacity="${f.opacity}"` : ''} stroke="${f.stroke ?? '#2b2b2b'}" stroke-width="${['headhouse', 'commuter-shed'].includes(f.kind) ? 2.5 : 2.5}"${f.dash ? ' stroke-dasharray="6 4"' : ''}/>`,);
}
for (const s of model.segs) {
  if (s.kind === 'hall') continue;
  const a = P(s.a), b = P(s.b);
  const fading = ['rail', 'street', 'lane', 'edge'].includes(s.kind);
  const line = (u, v, opacity) => `<line x1="${(a[0] + (b[0] - a[0]) * u).toFixed(1)}" y1="${(a[1] + (b[1] - a[1]) * u).toFixed(1)}" x2="${(a[0] + (b[0] - a[0]) * v).toFixed(1)}" y2="${(a[1] + (b[1] - a[1]) * v).toFixed(1)}" stroke="${s.stroke}" stroke-width="${s.width}" opacity="${(opacity * (s.opacity ?? 1)).toFixed(2)}"${s.dash ? ' stroke-dasharray="8 6"' : ''} stroke-linecap="round"/>`;
  out.push(fading ? line(0, .12, .18) + line(.12, .25, .48) + line(.25, .75, 1) + line(.75, .88, .48) + line(.88, 1, .18) : line(0, 1, 1));
}
const commuter = model.marks.filter(m => m.kind === 'platform' && m.color.toLowerCase() === '#80276c');
const grouped = commuter.length > 4 ? [{ ...commuter[0], at: commuter.reduce((a, m) => a.map((v, i) => v + m.at[i] / commuter.length), [0, 0, 0]), label: `Commuter Rail · tracks 1–${commuter.length}` }] : [];
const marks = model.marks.filter(m => !isPseudoPlatform(['', '', 0, m.kind, m.label, '', 0, 0, model.stationId]) && (!grouped.length || !commuter.includes(m))).concat(grouped);
const occupied = [];
const featureOut = [];
// Feature plates are part of the acceptance picture, so reserve them before the lower-priority pin labels.
for (const f of model.features) {
  const [x, y] = P(f.at), w = Math.min(520, plateWidth(f.label, !!f.small)), h = f.small ? 18 : 22, box = [Math.max(2, x - w / 2), Math.max(2, y - h / 2), Math.min(W - w - 2, x - w / 2) + w, Math.min(H - h - 2, y - h / 2) + h];
  occupied.push(box);
  featureOut.push(`<rect x="${box[0]}" y="${box[1]}" width="${w}" height="${h}" rx="3" fill="#0b5e36"/><text x="${box[0] + 6}" y="${box[1] + h - 6}" class="label">${esc(f.label)}</text>`);
}
for (const m of marks) {
  const [x, y] = P(m.at), r = m.kind === 'platform' || m.kind === 'entrance' ? 12 : 7;
  if (x < -r || x > W + r || y < -r || y > H + r) continue;
  occupied.push([x - r, y - r, x + r, y + r]);
  out.push(`<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${r}" fill="#fff" stroke="${m.color}" stroke-width="3"/>`);
  if (m.label) {
    const w = Math.min(520, plateWidth(m.label, false, true)), sx = Math.max(2, Math.min(W - w - 2, x + r + 5)), sy = Math.max(2, Math.min(H - 22, y - 11));
    const box = [sx, sy, sx + w, sy + 22];
    if (!occupied.some(q => box[0] < q[2] && box[2] > q[0] && box[1] < q[3] && box[3] > q[1])) {
      occupied.push(box);
      out.push(`<rect x="${sx}" y="${sy}" width="${w}" height="22" rx="3" fill="#1c1c1c"/><text x="${sx + 6}" y="${sy + 15}" class="label">${esc(m.label)}</text>`);
    }
  }
}
out.push(...featureOut);
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}"><defs><linearGradient id="sky" y2="1"><stop stop-color="#b9d3ea"/><stop offset="1" stop-color="#e6e0d0"/></linearGradient></defs><rect width="560" height="560" fill="url(#sky)"/><style>.label{font:700 15px Helvetica,Arial,sans-serif;fill:white}</style>${out.join('')}</svg>`;
writeFileSync(output, svg);
if (pngAt) {
  const { Resvg } = await import('/tmp/cm-resvg/node_modules/@resvg/resvg-js/index.js');
  const png = new Resvg(svg, { fitTo: { mode: 'width', value: W } }).render().asPng();
  writeFileSync(pngAt, png);
}
console.log(`${station}: ${out.length} SVG elements -> ${output}${pngAt ? ` and ${pngAt}` : ''}`);
