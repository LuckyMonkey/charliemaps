// The static build's src/backend.ts: the same requests, answered in this browser (server.ts, in a worker), by this browser's own
// storage (trips.ts), or by the MBTA's public API (live.ts). Nothing is ever sent to a Charlie Maps server.
import type { Reply } from './router';
import { savedTrips } from './trips';
import type { Overlay } from '../../api/src/overlay';

export const LOCAL_ONLY: boolean = true;
export const NOTE_ICON = './icons/icon-192.png';

const root = new URL('.', document.baseURI).href;
const waiting = new Map<number, (r: Reply) => void>();
const workers = new Map<string, Worker>();
let last = 0;
function ask(name: 'maps' | 'planner', path: string, query: string, overlay?: Overlay): Promise<Reply> {
  let w = workers.get(name);
  if (!w) {
    w = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module', name });
    w.onmessage = e => { waiting.get(e.data.id)?.(e.data); waiting.delete(e.data.id); };
    workers.set(name, w);
  }
  return new Promise(done => { const id = ++last; waiting.set(id, done); w!.postMessage({ id, root, path, query, overlay }); });
}

/** Trips or departures with live times: one MBTA request for exactly what is asked, then the planner works it in. */
async function withLive(path: '/plan' | '/departures', url: URL): Promise<Reply> {
  let want: URLSearchParams;
  if (path === '/departures') want = new URLSearchParams({ stations: url.searchParams.get('station') ?? '' });
  else {
    const r = await ask('planner', '/rides', url.search);
    const rides = r.status === 200 ? JSON.parse(r.body) as { route: string; from: string; to: string }[] : [];
    if (!rides.length) return ask('planner', path, url.search);
    const all = (x: string[]) => [...new Set(x)].sort().join();
    want = new URLSearchParams({ routes: all(rides.map(l => l.route)), stations: all(rides.flatMap(l => [l.from, l.to])) });
  }
  const live = await ask('maps', '/overlay', `?${want}`);
  return ask('planner', path, url.search, live.status === 200 ? JSON.parse(live.body) : { asOf: null, live: false, trips: [] });
}

/** A page nobody is looking at asks the MBTA for nothing: the request waits here until the page is seen again. */
const parked = new Map<string, Promise<void>>();
const LIVE = /^\/(lines(\/[^/]+(\/live)?)?|stations\/.+|vehicles.*|alerts|plan\/live|search)$/;
function seen(key: string): Promise<void> {
  if (document.visibilityState === 'visible') return Promise.resolve();
  let p = parked.get(key);
  if (!p) {
    p = new Promise(done => {
      const on = () => { if (document.visibilityState !== 'visible') return; document.removeEventListener('visibilitychange', on); parked.delete(key); done(); };
      document.addEventListener('visibilitychange', on);
    });
    parked.set(key, p);
  }
  return p;
}

let warm = false;
async function reply(path: string, url: URL, init?: RequestInit): Promise<Reply> {
  if (path === '/me') return { status: 200, body: '{"signedIn":true}' }; // "signed in" to this browser: trips can be saved here
  if (path === '/trips' || path.startsWith('/trips/')) {
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    return savedTrips(init?.method ?? 'GET', path.split('/')[2], body, localStorage);
  }
  if (path.startsWith('/push/') || path.startsWith('/shares')) return { status: 404, body: '{"error":"needs_a_server"}' };
  if (LIVE.test(path)) await seen(url.href);
  // Someone is choosing a place: fetch the timetable now so the first trip is quick.
  if (!warm && /^\/(search|stations\/)/.test(path)) { warm = true; void ask('planner', '/ready', ''); }
  if (path === '/plan' || path === '/departures') {
    if (url.searchParams.get('live') !== '1') return ask('planner', path, url.search);
    await seen(url.href);
    return withLive(path, url);
  }
  return ask('maps', path, url.search);
}

export async function request(address: string, init?: RequestInit): Promise<Response> {
  const url = new URL(address, document.baseURI);
  const path = url.href.startsWith(`${root}api/`) ? url.pathname.slice(new URL(root).pathname.length + 3).replace(/^\/v1(?=\/)/, '') : null;
  if (!path) return fetch(address, init);
  const r = await reply(path, url, init);
  if (init?.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  return new Response(r.status === 204 ? null : r.body, { status: r.status, headers: { 'content-type': 'application/json' } });
}

// Keep the page's own files for when there is no connection (public/sw.js).
if ('serviceWorker' in navigator && window.parent === window) window.addEventListener('load', () => {
  navigator.serviceWorker.register('./sw.js').then(() => navigator.serviceWorker.ready).then(r => {
    if (navigator.serviceWorker.controller) return; // it was there already and kept everything as it loaded
    r.active?.postMessage({ keep: [root, ...new Set(performance.getEntriesByType('resource').map(x => x.name).filter(x => x.startsWith(root)))] });
  }).catch(() => undefined); // no offline copy: the app works the same with a connection
});
