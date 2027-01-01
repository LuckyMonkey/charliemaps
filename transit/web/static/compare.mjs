// Is the browser's Charlie Maps the server's Charlie Maps? Asks both the same questions and compares whole answers.
//   node static/compare.mjs <server address> [report.json]      EXPECT=<file>: also keep the server's answers, for a browser to check
// The server is the API on the same feed folder (docs/STATIC-PAGES.md). The other side is the built worker from
// dist-static/, run here in Node with dist-static/ served to it.
import { createServer } from 'node:http';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { cases, planPath, WORDS } from './cases.mjs';

const site = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../dist-static');
const [server, report] = process.argv.slice(2);
const files = createServer((q, r) => { try { r.end(readFileSync(path.join(site, new URL(q.url, 'http://x').pathname))); } catch { r.statusCode = 404; r.end(); } });
await new Promise(go => files.listen(0, '127.0.0.1', go));
const root = `http://127.0.0.1:${files.address().port}/`;

const waiting = new Map();
globalThis.self = globalThis;
globalThis.postMessage = m => { waiting.get(m.id)(m); waiting.delete(m.id); };
await import(pathToFileURL(path.join(site, 'assets', readdirSync(path.join(site, 'assets')).find(f => /^worker-.*\.js$/.test(f)))).href);
let n = 0;
const browser = url => new Promise(done => {
  const u = new URL(url, 'http://x');
  waiting.set(++n, r => done({ status: r.status, body: JSON.parse(r.body || 'null') }));
  globalThis.onmessage({ data: { id: n, root, path: u.pathname, query: u.search } });
});
const api = async url => { const r = await fetch(`${server}/api/v1${url}`); return { status: r.status, body: await r.json() }; };

const read = f => JSON.parse(readFileSync(path.join(site, 'data', f), 'utf8'));
const network = read('network.json');
const midnight = Number(process.env.FROM) || Math.floor(Date.now() / 86_400_000) * 86400 + 5 * 3600;
const results = [], expected = [];
async function same(kind, url, change = x => x) {
  const t0 = performance.now(), b = await browser(url), t1 = performance.now(), s = await api(url), t2 = performance.now();
  const ok = b.status === s.status && JSON.stringify(change(b.body)) === JSON.stringify(change(s.body));
  // Two ways that leave and arrive at the same minute: the pieces of the timetable hold trips in another order, so either may win.
  const times = x => JSON.stringify(x?.itineraries?.map(i => [i.dep, i.arr]));
  const tie = !ok && !!s.body?.itineraries && times(b.body) === times(s.body);
  if (/^plan/.test(kind)) expected.push([url, s.status, s.body]);
  results.push({ kind, url, ok, tie, browserMs: Math.round(t1 - t0), serverMs: Math.round(t2 - t1), status: s.status, trips: s.body?.itineraries?.length, ...(ok ? {} : { browser: b, server: s }) });
}
const list = cases(network, read('index.json'), midnight);
for (const c of list) await same(`plan: ${c.kind}`, planPath(c));
for (const l of network.lines) for (const d of [0, 2, 4]) await same('a line’s day', `/lines/${encodeURIComponent(l.id)}/day?at=${midnight + d * 86400 + 43200}`);
// live parts are empty on both sides here: static/live.ts has its own tests
for (const w of WORDS) await same('search', `/search?q=${encodeURIComponent(w)}&next=0&limit=10`);
await same('feed', '/feed', f => ({ ...f, ageS: 0 }));

const kinds = {};
for (const r of results) { const k = (kinds[r.kind] ??= { asked: 0, same: 0, withTrips: 0, browserMs: [] }); k.asked++; if (r.ok) k.same++; if (r.trips) k.withTrips++; k.browserMs.push(r.browserMs); }
for (const [k, v] of Object.entries(kinds)) { v.browserMs.sort((a, b) => a - b); console.log(`${k}: ${v.same} of ${v.asked} the same${/^plan/.test(k) ? `, ${v.withTrips} with a trip` : ''}; median ${v.browserMs[v.browserMs.length >> 1]} ms, longest ${v.browserMs.at(-1)} ms`); }
if (process.env.EXPECT) writeFileSync(process.env.EXPECT, JSON.stringify(expected));
if (report) writeFileSync(report, JSON.stringify(results.filter(r => !r.ok), null, 1));
const bad = results.filter(r => !r.ok && !r.tie).length, ties = results.filter(r => r.tie).length;
if (ties) console.log(`${ties} leave and arrive at the same times another way`);
console.log(bad ? `${bad} DIFFERENT` : `all ${results.length - ties} the same`);
process.exit(bad ? 1 : 0);
