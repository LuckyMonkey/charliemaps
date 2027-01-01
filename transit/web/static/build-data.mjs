// The second half of `npm run build:static`: put the data files next to the page, and refuse a build that should not
// be published. CM_DATA is a feed folder made by ../tools/refresh-feed.py (network, server, schedule, fares, stations).
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { timetablePieces } from './pieces.mjs';

const web = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const feed = path.resolve(process.env.CM_DATA || path.join(web, 'public/data'));
const site = path.join(web, 'dist-static');
const out = path.join(site, 'data');
const read = file => JSON.parse(readFileSync(path.join(feed, file), 'utf8'));
const write = (file, value) => { mkdirSync(path.dirname(path.join(out, file)), { recursive: true }); writeFileSync(path.join(out, file), JSON.stringify(value)); };

/** One line's part of the timetable, in the timetable's own shape: enough for that line's day, without the 17 MB. */
export function lineSlice(raw, starts, route) {
  const T = raw.trips;
  const station = new Map(), pattern = new Map(), sign = new Map();
  const s = { stations: [], routes: { [route]: raw.routes[route] }, services: {}, patterns: [], headsigns: [],
    trips: { id: [], route: [], service: [], pattern: [], headsign: [], start: [] }, times: [], walks: [] };
  const index = (map, list, key, value) => { let i = map.get(key); if (i === undefined) { i = list.length; map.set(key, i); list.push(value()); } return i; };
  for (let t = 0; t < T.id.length; t++) {
    if (T.route[t] !== route) continue;
    const stops = raw.patterns[T.pattern[t]];
    s.trips.id.push(T.id[t]); s.trips.route.push(route); s.trips.service.push(T.service[t]); s.trips.start.push(T.start[t]);
    s.trips.pattern.push(index(pattern, s.patterns, T.pattern[t], () => stops.map(i => index(station, s.stations, i, () => raw.stations[i]))));
    s.trips.headsign.push(index(sign, s.headsigns, T.headsign[t], () => raw.headsigns[T.headsign[t]]));
    s.services[T.service[t]] ??= raw.services[T.service[t]];
    for (let k = 0; k + 1 < stops.length; k++) s.times.push(raw.times[starts[t] + k]);
  }
  return s;
}
export function tripStarts(raw) {
  let o = 0;
  return raw.trips.pattern.map(p => { const at = o; o += raw.patterns[p].length - 1; return at; });
}

function* walk(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) yield* walk(p); else yield p;
  }
}

/** The live site's worker also covers dev/, where the test version lives. It must leave that alone, whatever it keeps. */
export const LEAVE_TEST = "self.addEventListener('fetch', e => { if (e.request.url.startsWith(self.registration.scope + 'dev/')) e.stopImmediatePropagation(); });\n";

function main() {
  for (const f of ['network.json', 'server.json', 'schedule.json', 'fares.json', 'stations/index.json'])
    if (!existsSync(path.join(feed, f))) throw new Error(`${f} is missing from ${feed}`);
  const server = read('server.json');
  const end = server.feed.end ?? server.feed.feed_end_date;
  const today = new Date().toISOString().slice(0, 10).replaceAll('-', '');
  if (!(end >= today)) throw new Error(`the timetable ended on ${end}`);
  delete server.stopName; // the page never asks for it
  mkdirSync(out, { recursive: true });
  write('index.json', server);
  for (const f of ['network.json', 'fares.json', 'stations']) cpSync(path.join(feed, f), path.join(out, f), { recursive: true, filter: from => path.basename(from) !== '.builder' });  // .builder: refresh-feed.py's own note
  cpSync(path.resolve(web, '../data/basemap.json'), path.join(out, 'basemap.json'));
  const raw = read('schedule.json');
  const starts = tripStarts(raw);
  const season = { version: server.feed.version, start: server.feed.start ?? server.feed.feed_start_date, end };
  const { version, files } = timetablePieces(raw, starts, season, server.generatedAt);
  for (const [file, body] of files) { mkdirSync(path.join(out, 'timetable'), { recursive: true }); writeFileSync(path.join(out, 'timetable', file), body); }
  write('timetable/version.json', version);
  const routes = read('network.json').lines.map(l => l.id); // the lines the page can open
  for (const r of routes) {
    if (!/^[\w-]+$/.test(r)) throw new Error(`route id ${r} cannot be a file name`);
    write(`lines/${r}.json`, lineSlice(raw, starts, r));
  }

  writeFileSync(path.join(site, 'sw.js'), LEAVE_TEST + readFileSync(path.join(site, 'sw.js'), 'utf8'));
  cpSync(path.join(web, 'public/regional'), path.join(site, 'regional'), { recursive: true }); // the bus plugins (docs/REGIONAL.md)
  if (process.env.CM_TEST) { // the test version: its own storage and its own name when put on a home screen
    cpSync(path.join(web, 'static/testing.js'), path.join(site, 'testing.js'));
    const apart = readFileSync(path.join(web, 'static/testing.js'), 'utf8'), workers = [...walk(site)].filter(f => /^(worker-.*|sw)\.js$/.test(path.basename(f)));
    if (workers.length < 2) throw new Error('the workers were not found');
    for (const f of workers) writeFileSync(f, `${apart}${readFileSync(f, 'utf8')}`);
    const file = path.join(site, 'manifest.webmanifest'), app = JSON.parse(readFileSync(file, 'utf8'));
    writeFileSync(file, JSON.stringify({ ...app, name: 'Charlie Maps Test', short_name: 'Charlie Test' }));
  }

  // Refuse what must not be public, or what GitHub Pages will not take.
  let total = 0, packed = 0;
  const wrong = [];
  for (const file of walk(site)) {
    const size = statSync(file).size, name = path.relative(site, file);
    total += size;
    if (size > 90e6) wrong.push(`${name} is ${size} bytes`);
    if (!/\.(html|js|css|json|webmanifest|png|woff2)$|^\.nojekyll$/.test(name)) wrong.push(`${name} is not a kind of file this site has`);
    const bytes = readFileSync(file);
    packed += /\.(png|woff2)$/.test(name) ? size : gzipSync(bytes).length;
    if (/\.png$/.test(name)) continue;
    const text = bytes.toString('latin1');
    for (const [what, re] of [['a fridge address', /https?:\/\/[\w.-]*fridge\.run/i], ['a private address', /\b(?:192\.168|10\.\d+|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7]))\.\d+\.\d+\b|\.ts\.net\b/],
      ['a key', /-----BEGIN|\bgh[pousr]_\w{20}|\bAKIA[A-Z0-9]{16}\b|api_key=\w|x-api-key['"]?\s*:/i], ['a home folder', /\/(?:home|srv)\/\w+\//]])
      if (re.test(text)) wrong.push(`${name} contains ${what}: ${re.exec(text)[0]}`);
    if (/(?:from|import)\s*\(?["']\.\/worker-/.test(text)) wrong.push(`${name} imports the worker's entry file (see worker.ts)`);
  }
  for (const [, file] of readFileSync(path.join(site, 'index.html'), 'utf8').matchAll(/(?:href|src)="\.\/([^"]+)"/g))
    if (!existsSync(path.join(site, file))) wrong.push(`index.html needs ${file}, which is missing`);
  if (total > 500e6) wrong.push(`the site is ${total} bytes`);
  if (wrong.length) throw new Error(`not fit to publish:\n  ${wrong.join('\n  ')}`);
  console.log(`${process.env.CM_TEST ? 'TEST VERSION, ' : ''}static site: ${(total / 1e6).toFixed(1)} MB (${(packed / 1e6).toFixed(1)} MB compressed), ${routes.length} lines, timetable to ${end}`);
}
if (process.argv[1] === fileURLToPath(import.meta.url)) main();
