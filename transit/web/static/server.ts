// The Charlie Maps "server", in the browser. It runs the API's own route files (api/src/plugins) over data files that
// sit next to the page. Two copies run: "maps" (search, stations, one line's timetable, live data) and "planner" (trips and
// departures, from the pieces of the timetable that cover the days asked about: timetable.ts).
import { files } from './node';
import { reload } from './feed';
import { answer, router, type Reply } from './router';
import { timetable } from './timetable';
import type { Overlay } from '../../api/src/overlay';

/** `overlay`: what the "maps" copy got from the MBTA, for a plan or a board with live times. */
export type Ask = { id: number; root: string; path: string; query: string; overlay?: Overlay };
let root = '';
const text = async (file: string) => {
  const r = await fetch(`${root}data/${file}`);
  if (!r.ok) throw new Error(`${file}: ${r.status}`);
  return r.text();
};
const once = <T>(make: () => Promise<T>) => { let p: Promise<T> | undefined; return () => (p ??= make().catch(e => { p = undefined; throw e; })); };

const planner = once(async () => {
  const [index, fares] = await Promise.all([text('index.json'), text('fares.json').catch(() => '')]);
  files.set('server.json', index); files.set('network.json', '{"lines":[],"stations":[]}');
  if (fares) files.set('fares.json', fares);
  (await import('../../api/src/plugins/planner')).default.mount(router, null as never);
  const code = await import('../../api/src/planner'), pieces = timetable(root);
  let using: unknown = null;
  /** The timetable for a trip at this time: that day, and the night before or the morning after when they can matter. */
  return async (at: number) => {
    const day = (shift: number) => code.localDay(at, shift), today = day(0), into = at - today.midnight;
    const raw = await pieces.days([today.date, ...(into < 12 * 3600 ? [day(-1).date] : []), ...(into > 10 * 3600 ? [day(1).date] : [])]);
    if (raw !== using) { code.useTimetable(raw); using = raw; }
    return code;
  };
});

/** The rides a live plan depends on: those of the timetable's answer now, and of half an hour ago, which may be running late. */
function rides(code: typeof import('../../api/src/planner'), q: URLSearchParams, at: number) {
  const stopParent = JSON.parse(files.get('server.json')!).stopParent, out = new Map<string, { route: string; from: string; to: string }>();
  const ask = (t: number, mode: 'arrive' | 'depart') => {
    const p = code.planRequest({ from: q.get('from') ?? '', to: q.get('to') ?? '', at: t, arriveAt: t, mode, count: 5, stopParent });
    for (const i of 'error' in p ? [] : p.itineraries) for (const l of i.legs) if (l.kind === 'ride') out.set(`${l.route}|${l.from.id}|${l.to.id}`, { route: l.route, from: l.from.id, to: l.to.id });
  };
  ask(at, q.get('mode') === 'arrive' ? 'arrive' : 'depart');
  if (q.get('mode') !== 'arrive') ask(at - 1800, 'depart');
  return [...out.values()].slice(0, 16);
}

async function plannerAnswer(path: string, q: URLSearchParams, overlay?: Overlay): Promise<Reply> {
  const at = Number(q.get('at')) || Math.floor(Date.now() / 1000), ready = await planner(), code = await ready(at);
  if (path === '/ready') return { status: 200, body: '{}' };
  if (path === '/rides') return { status: 200, body: JSON.stringify(rides(code, q, at)) };
  return answer(path, q, overlay ? { overlay } : undefined);
}

const maps = once(async () => {
  const [index, network] = await Promise.all([text('index.json'), text('network.json')]);
  files.set('server.json', index); files.set('network.json', network);
  const parts = await Promise.all([
    import('../../api/src/plugins/feed'), import('../../api/src/plugins/network'), import('../../api/src/plugins/lines'),
    import('../../api/src/plugins/realtime'), import('../../api/src/plugins/search'),
  ]);
  for (const p of parts) p.default.mount(router, null as never);
  const { overlay } = await import('../../api/src/realtime');
  const list = (v: unknown) => (typeof v === 'string' && v ? v.split(',') : undefined);
  router.get('/overlay', (req: any, res: any) => res.json(overlay(list(req.query.routes), list(req.query.stations))));
  return import('./live');
});

let line = '';
let turn: Promise<unknown> = Promise.resolve();
async function mapsAnswer(path: string, query: URLSearchParams): Promise<Reply> {
  const live = await maps();
  const route = /^\/lines\/([^/]+)\/(day|live)$/.exec(path)?.[1];
  const [slice, ready] = await Promise.all([
    route && route !== line ? text(`lines/${route}.json`).catch(() => null) : null, live.prepare(path, query),
  ]);
  // One at a time: the server's code keeps its state in the module.
  const mine = turn.then(() => {
    if (slice && route) { line = route; files.set('schedule.json', slice); reload(); }
    if (route && route !== line) return { status: 404, body: '{"error":"unknown_line"}' };
    ready();
    return answer(path, query);
  });
  turn = mine.catch(() => undefined);
  return mine;
}

export async function handle({ id, root: at, path, query, overlay }: Ask): Promise<void> {
  root = at;
  const q = new URLSearchParams(query);
  let reply: Reply;
  try {
    if (['/ready', '/rides', '/plan', '/departures'].includes(path)) reply = await plannerAnswer(path, q, overlay);
    else reply = await mapsAnswer(path, q);
  } catch (error) {
    console.error(error);
    reply = { status: 503, body: '{"error":"unavailable"}' };
  }
  (self as unknown as Worker).postMessage({ id, ...reply });
}
