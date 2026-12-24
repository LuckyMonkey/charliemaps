import express, { type Request, type Response } from 'express';
import compression from 'compression';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { driver, graphReady } from './graph.js';
import { builtInDir, feedDir, onFeedChange, watchFeed } from './feed.js';
import { bus, realtimeState, startRealtimeCollector, stopRealtimeCollector } from './realtime.js';
import { scheduleNetwork } from './schedule.js';
import { identity } from './plugins/auth.js';
import type { Context, Plugin } from './plugins/types.js';
import feed from './plugins/feed.js';
import network from './plugins/network.js';
import realtime from './plugins/realtime.js';
import search from './plugins/search.js';
import planner from './plugins/planner.js';
import geo from './plugins/geo.js';
import me from './plugins/me.js';
import trips from './plugins/trips.js';
import share from './plugins/share.js';
import push from './plugins/push.js';
import lines from './plugins/lines.js';
import { searchNode } from './search.js';
import { mountStationData } from './station-data.js';

export const app = express();
app.disable('x-powered-by');
app.set('etag', 'strong');
app.use((req, _res, next) => {
  if (req.url.startsWith('/transit/')) req.url = req.url.slice(8) || '/';
  next();
});
app.use(compression({ filter: (req, res) => req.path !== '/api/events' && compression.filter(req, res) }));
app.use(express.json({ limit: '32kb' }));
app.use(['/api', '/api/v1'], (_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
});
const ctx: Context = { identity, bus, feedDir, onFeedChange };
const plugins: Plugin[] = [feed, network, lines, realtime, search, planner, geo, me, trips, share, push];
function mount(prefix: string) {
  for (const p of plugins) {
    const r = express.Router();
    p.mount(r, ctx);
    app.use(prefix, r);
  }
}
mount('/api/v1');
mount('/api');
app.get('/__search', (req, res) => {
  const n = Number(req.query.limit);
  const out = searchNode(
    String(req.query.s || req.query.q || ''),
    Number.isFinite(n) && n > 0 ? Math.min(30, Math.floor(n)) : 30,
    String(req.query.cursor || ''),
  );
  if ('error' in out) return res.status(400).json(out);
  res.json(out);
});
app.get('/api/health', async (_req, res) => {
  const ready = await graphReady();
  const n = scheduleNetwork();
  res
    .status(ready ? 200 : 503)
    .json({
      service: 'charlie-maps',
      status: ready ? 'ready' : 'graph_unavailable',
      graph: 'neo4j',
      mode: 'schedule-first',
      schedule: n
        ? { feed: n.feed, generatedAt: n.generatedAt, lines: n.lines.length, stations: n.stations.length }
        : null,
      realtime: realtimeState(),
      now: new Date().toISOString(),
    });
});
const webRoot =
  process.env.TRANSIT_WEB_ROOT || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../web/dist');
let template = '';
try {
  template = readFileSync(path.join(webRoot, 'index.html'), 'utf8');
} catch {
  template = '<!doctype html><title>Charlie Maps</title>';
}
const esc = (v: unknown) =>
  String(v ?? '').replace(
    /[&<>"']/g,
    c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string,
  );
function page(req: Request, res: Response) {
  const user = req.get('x-fridge-user') || '';
  const name = req.get('x-fridge-name') || user;
  const bar = `<header class="appbar"><b>Charlie Maps</b>${user ? ` <span class="chip">${esc(name)}</span>` : ''}</header>`;
  res.setHeader('Cache-Control', 'no-store');
  res.type('html').send(template.replace('<!--fridge-bar-->', bar));
}
app.get(['/', '/index.html'], page);
app.use('/data', (req, res, next) => {
  if (/^\/(schedule|server)\.json/.test(req.path)) return res.status(404).end();
  next();
});
app.get('/data/network.json', (_req, res) => {
  res.setHeader('Cache-Control', 'public, max-age=600');
  res.sendFile(path.join(feedDir(), 'network.json'));
});
mountStationData(app, feedDir);
app.use('/data', express.static(builtInDir(), { maxAge: '10m' }));
app.use('/assets', express.static(path.join(webRoot, 'assets'), { immutable: true, maxAge: '365d' }));
app.use(express.static(webRoot, { index: false, maxAge: '1h' }));
app.get('*', page);
app.use((err: Error, _req: Request, res: Response, _next: express.NextFunction) => {
  console.error(err);
  res.status(500).json({ error: 'internal' });
});
const port = Number(process.env.PORT || 4100);
export const server = app.listen(port, '0.0.0.0', () => console.log('Charlie Maps API on :' + port));
for (const p of plugins) p.start?.(ctx);
startRealtimeCollector();
watchFeed();
async function close() {
  for (const p of plugins) p.stop?.();
  stopRealtimeCollector();
  await new Promise<void>(resolve => server.close(() => resolve()));
  await driver.close();
}
process.once('SIGTERM', () => {
  void close();
});
process.once('SIGINT', () => {
  void close();
});
