// The Charlie Maps "server", in the browser. It runs the API's own route files (api/src/plugins) over data files that
// sit next to the page. Two copies run: "maps" (search, stations, one line's timetable, live data) and "planner" (the
// whole timetable, 1 MB compressed, fetched when a trip is first likely).
import { files } from './node';
import { reload } from './feed';
import { answer, router, type Reply } from './router';

export type Ask = { id: number; root: string; path: string; query: string };
let root = '';
const text = async (file: string) => {
  const r = await fetch(`${root}data/${file}`);
  if (!r.ok) throw new Error(`${file}: ${r.status}`);
  return r.text();
};
const once = <T>(make: () => Promise<T>) => { let p: Promise<T> | undefined; return () => (p ??= make().catch(e => { p = undefined; throw e; })); };

const planner = once(async () => {
  const [index, schedule, fares] = await Promise.all([text('index.json'), text('schedule.json'), text('fares.json').catch(() => '')]);
  files.set('server.json', index); files.set('network.json', '{"lines":[],"stations":[]}'); files.set('schedule.json', schedule);
  if (fares) files.set('fares.json', fares);
  (await import('../../api/src/plugins/planner')).default.mount(router, null as never);
  await answer('/plan', new URLSearchParams({ from: '-', to: '-' })); // reads the timetable now, not at the first trip
  files.delete('schedule.json');
});

const maps = once(async () => {
  const [index, network] = await Promise.all([text('index.json'), text('network.json')]);
  files.set('server.json', index); files.set('network.json', network);
  const parts = await Promise.all([
    import('../../api/src/plugins/feed'), import('../../api/src/plugins/network'), import('../../api/src/plugins/lines'),
    import('../../api/src/plugins/realtime'), import('../../api/src/plugins/search'),
  ]);
  for (const p of parts) p.default.mount(router, null as never);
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

export async function handle({ id, root: at, path, query }: Ask): Promise<void> {
  root = at;
  const q = new URLSearchParams(query);
  let reply: Reply;
  try {
    if (path === '/ready') { await planner(); reply = { status: 200, body: '{}' }; }
    else if (path === '/plan') { await planner(); reply = await answer(path, q); }
    else reply = await mapsAnswer(path, q);
  } catch (error) {
    console.error(error);
    reply = { status: 503, body: '{"error":"unavailable"}' };
  }
  (self as unknown as Worker).postMessage({ id, ...reply });
}
