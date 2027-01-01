// A bus plugin is data only: one folder, public/regional/<id>/, with a manifest, a map file and one timetable file for
// each route (docs/REGIONAL.md). Everything read from a file is checked here before anything else sees it. Nothing in
// a plugin is ever run or put on the page as markup.

export type Kind = 'local' | 'intercity';
export type Manifest = {
  id: string; name: string; short: string; kind: Kind; color: string; covers: string; site: string; note?: string;
  source: { name: string; url: string; checked: string };
  licence: { name: string; url: string; credit: string; stated: boolean };
  data: {
    version: string; built: string; times: boolean; from: string | null; to: string | null; shapes: 'feed' | 'simplified';
    routes: number; stops: number; mapBytes: number; bytes: number; box: [number, number, number, number];
  };
};
export type Stop = { name: string; lat: number; lon: number; approx: boolean };
export type Route = { short: string; name: string; color: string; stops: number[]; paths: [number, number][][] };
export type PluginMap = { from: string | null; stops: Stop[]; routes: Route[]; services: string[] };
export type Times = { patterns: { to: string; stops: number[]; quiet: Set<number> }[]; profiles: number[][]; trips: number[] };

export class BadPlugin extends Error {}
const LIMIT = { stops: 8000, routes: 400, points: 400_000, trips: 60_000, services: 4000 };

function need(ok: unknown, what: string): asserts ok { if (!ok) throw new BadPlugin(what); }
const obj = (v: unknown, what: string): Record<string, unknown> => { need(v && typeof v === 'object' && !Array.isArray(v), `${what} is not an object`); return v as Record<string, unknown>; };
const text = (v: unknown, what: string, max = 200, min = 1): string => { need(typeof v === 'string' && v.length >= min && v.length <= max, `${what} is not a text`); return v as string; };
const list = (v: unknown, what: string, max: number): unknown[] => { need(Array.isArray(v) && v.length <= max, `${what} is not a list, or is too long`); return v as unknown[]; };
const whole = (v: unknown, what: string, min = 0, max = 1e9): number => { need(Number.isInteger(v) && (v as number) >= min && (v as number) <= max, `${what} is not a number in range`); return v as number; };
const color = (v: unknown, what: string): string => { need(typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v), `${what} is not a colour`); return v as string; };
const link = (v: unknown, what: string): string => { need(typeof v === 'string' && v.length < 400 && /^https?:\/\/[\w.-]+(\/|$)/.test(v), `${what} is not a web address`); return v as string; };
const date = (v: unknown, what: string): string => { need(typeof v === 'string' && /^20\d\d(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])$/.test(v), `${what} is not a date`); return v as string; };

export const PLUGIN_ID = /^[a-z][a-z0-9]{1,23}$/;

export function readManifest(raw: unknown, id?: string): Manifest {
  const m = obj(raw, 'manifest');
  need(m.format === 1, 'this version of the app cannot read the manifest');
  need(typeof m.id === 'string' && PLUGIN_ID.test(m.id) && (!id || m.id === id), 'the id is wrong');
  need(m.kind === 'local' || m.kind === 'intercity', 'the kind is wrong');
  const s = obj(m.source, 'source'), l = obj(m.licence, 'licence'), d = obj(m.data, 'data');
  need(typeof d.times === 'boolean' && typeof l.stated === 'boolean', 'a yes or no is missing');
  need(d.shapes === 'feed' || d.shapes === 'simplified', 'shapes is wrong');
  const box = list(d.box, 'box', 4) as number[];
  need(box.length === 4 && box.every(Number.isFinite) && box[0] <= box[2] && box[1] <= box[3] && box[0] >= 35 && box[2] <= 52 && box[1] >= -85 && box[3] <= -60, 'the area is wrong');
  // times are shown only from a source that allows it, and never without the day they end
  need(!d.times || l.stated, 'times need a stated licence');
  return {
    id: m.id as string, name: text(m.name, 'name', 80), short: text(m.short, 'short', 24), kind: m.kind, color: color(m.color, 'color'),
    covers: text(m.covers, 'covers', 200), site: link(m.site, 'site'), ...(m.note !== undefined ? { note: text(m.note, 'note', 240) } : {}),
    source: { name: text(s.name, 'source name', 120), url: link(s.url, 'source'), checked: date(s.checked, 'checked') },
    licence: { name: text(l.name, 'licence name', 120), url: l.url === '' ? '' : link(l.url, 'licence'), credit: text(l.credit, 'credit', 160), stated: l.stated },
    data: {
      version: text(d.version, 'version', 40), built: date(d.built, 'built'), times: d.times, shapes: d.shapes,
      from: d.times ? date(d.from, 'from') : null, to: d.times ? date(d.to, 'to') : null,
      routes: whole(d.routes, 'routes', 1, LIMIT.routes), stops: whole(d.stops, 'stops', 1, LIMIT.stops),
      mapBytes: whole(d.mapBytes, 'mapBytes'), bytes: whole(d.bytes, 'bytes'), box: box as [number, number, number, number],
    },
  };
}

/** The list for the switches. One bad entry is left out; the others stay. */
export function readIndex(raw: unknown): Manifest[] {
  const o = obj(raw, 'index');
  need(o.format === 1, 'this version of the app cannot read the list');
  const out: Manifest[] = [];
  for (const p of list(o.plugins, 'plugins', 200)) {
    try { const m = readManifest(p); if (!out.some(x => x.id === m.id)) out.push(m); } catch { /* left out */ }
  }
  return out;
}

const near = (lat: number, lon: number) => lat >= 35 && lat <= 52 && lon >= -85 && lon <= -60;

export function readMap(raw: unknown, m: Manifest): PluginMap {
  const o = obj(raw, 'map');
  need(o.format === 1 && o.id === m.id, 'the map file belongs to something else');
  const stops = list(o.stops, 'stops', LIMIT.stops).map((v, i): Stop => {
    const s = list(v, `stop ${i}`, 4);
    const lat = whole(s[1], `stop ${i}`, -9e6, 9e6) / 1e5, lon = whole(s[2], `stop ${i}`, -18e6, 18e6) / 1e5;
    need(near(lat, lon), `stop ${i} is not in this part of the world`);
    return { name: text(s[0], `stop ${i}`, 120), lat, lon, approx: s[3] === 1 };
  });
  let points = 0;
  const routes = list(o.routes, 'routes', LIMIT.routes).map((v, i): Route => {
    const r = obj(v, `route ${i}`);
    const at = list(r.stops, `route ${i} stops`, LIMIT.stops).map(x => whole(x, `route ${i} stop`, 0, stops.length - 1));
    const paths = list(r.paths, `route ${i} paths`, 40).map(p => {
      const d = list(p, `route ${i} path`, 200_000);
      need(d.length >= 4 && d.length % 2 === 0, `route ${i} path is cut short`);
      points += d.length / 2;
      let la = 0, lo = 0;
      const pts: [number, number][] = [];
      for (let k = 0; k < d.length; k += 2) {
        la += whole(d[k], 'a path', -18e6, 18e6); lo += whole(d[k + 1], 'a path', -18e6, 18e6);
        need(near(la / 1e5, lo / 1e5), `route ${i} leaves this part of the world`);
        pts.push([la / 1e5, lo / 1e5]);
      }
      return pts;
    });
    const short = text(r.short, `route ${i} number`, 20, 0), name = text(r.name, `route ${i} name`, 120, 0);
    need(short || name, `route ${i} has no name`);
    return { short, name, color: color(r.color, `route ${i} colour`), stops: at, paths };
  });
  need(stops.length && routes.length && points <= LIMIT.points, 'the map is empty or too large');
  const services = list(o.services, 'services', LIMIT.services).map(v => { need(typeof v === 'string' && v.length <= 400 && /^[01]+$/.test(v), 'the days are wrong'); return v as string; });
  need(!m.data.times || services.length, 'the days are missing');
  return { from: m.data.times ? date(o.from, 'from') : null, stops, routes, services };
}

export function readTimes(raw: unknown, m: Manifest, map: PluginMap, route: number): Times {
  const o = obj(raw, 'times');
  need(o.format === 1 && o.id === m.id && o.route === route, 'the timetable belongs to something else');
  const patterns = list(o.patterns, 'patterns', 2000).map(v => {
    const p = obj(v, 'pattern');
    const stops = list(p.stops, 'pattern stops', 600).map(x => whole(x, 'pattern stop', 0, map.stops.length - 1));
    need(stops.length > 1, 'a pattern has one stop');
    return { to: text(p.to, 'pattern', 80), stops, quiet: new Set(list(p.quiet ?? [], 'quiet', 600).map(x => whole(x, 'quiet', 0, stops.length - 1))) };
  });
  const profiles = list(o.profiles, 'profiles', 30_000).map(v => list(v, 'profile', 600).map(x => whole(x, 'profile', -5, 1440)));
  const trips = list(o.trips, 'trips', LIMIT.trips * 4) as number[];
  need(trips.length % 4 === 0, 'the trips are cut short');
  for (let i = 0; i < trips.length; i += 4) {
    const p = patterns[whole(trips[i], 'trip', 0, patterns.length - 1)];
    whole(trips[i + 1], 'trip day', 0, map.services.length - 1);
    whole(trips[i + 2], 'trip start', 0, 2880);
    need(profiles[whole(trips[i + 3], 'trip times', 0, profiles.length - 1)].length === p.stops.length, 'a trip does not fit its stops');
  }
  return { patterns, profiles, trips };
}
