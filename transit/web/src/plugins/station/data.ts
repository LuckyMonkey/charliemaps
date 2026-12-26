// Station files (tools/build-stations.py, served by the API from the current feed at /data/stations/), fetched only
// when a station view opens and kept for the session. A failed fetch is not kept, so the next open tries again.
import type { StationData } from './route';

const BASE = import.meta.env?.BASE_URL ?? '/transit/';
const STATION_ID = /^place-[A-Za-z0-9-]+$/;   // commuter rail ids have capitals (place-NBM-0374)
const stations = new Map<string, Promise<StationData | null>>();
let index: Promise<Set<string>> | undefined;

const GREEN_CIRCLE = ['place-clmnl', 'place-rsmnl', 'place-chill', 'place-sthld'];
async function mergeGreenCircle(data: StationData): Promise<StationData> {
  if (!GREEN_CIRCLE.includes(data.id) || GREEN_CIRCLE.every(id => data.stations.includes(id))) return data;
  const raw = async (id: string) => fetch(`${BASE}data/stations/${id}.json`).then(r => r.ok ? r.json() as Promise<StationData> : null).catch(() => null);
  const extras = (await Promise.all(GREEN_CIRCLE.filter(id => id !== data.id).map(raw))).filter((x): x is StationData => !!x);
  // Prefer a regenerated graph if any member already serves the complete complex. This is the normal current-feed
  // case; the merge below is only for an older dev feed whose four files were still separate.
  const complete = extras.find(x => GREEN_CIRCLE.every(id => x.stations.includes(id)));
  if (complete) return complete;
  const nodes = [...data.nodes], edges = [...data.edges], levels = [...data.levels];
  const tracks = { ...(data.tracks ?? {}) };
  const levelMap = new Map(levels.map((l, i) => [l[0], i]));
  const stations = new Set(data.stations), names = new Set(data.names), known = new Set(nodes.map(n => n[0]));
  for (const extra of extras) {
    for (const level of extra.levels) if (!levelMap.has(level[0])) { levelMap.set(level[0], levels.length); levels.push(level); }
    const selected = extra.nodes.filter(n => GREEN_CIRCLE.includes(n[8]) && !known.has(n[0]));
    const remap = new Map<number, number>();
    for (const n of selected) { remap.set(extra.nodes.indexOf(n), nodes.length); known.add(n[0]); nodes.push([...n.slice(0, 2), levelMap.get(extra.levels[n[2]][0]) ?? n[2], ...n.slice(3)] as typeof n); }
    for (const e of extra.edges) if (remap.has(e[0]) && remap.has(e[1])) edges.push([remap.get(e[0])!, remap.get(e[1])!, ...e.slice(2)] as typeof e);
    // `tracks` is keyed by the node number in the source file too.  Keep the platform's snapped position and
    // heading attached to the remapped node; otherwise a merged graph silently falls back to the station stop's
    // often-identical lat/lon and the page draws coincident platforms (and their derived detail) at one spot.
    for (const [old, track] of Object.entries(extra.tracks ?? {})) {
      const next = remap.get(Number(old));
      if (next !== undefined) tracks[String(next)] = track;
    }
    extra.stations.forEach(x => stations.add(x)); extra.names.forEach(x => names.add(x));
  }
  GREEN_CIRCLE.forEach(x => stations.add(x));
  return { ...data, stations: [...stations].sort(), names: [...names], levels, nodes, edges, tracks };
}

/** One station's graph; null when there is none (404, a bad id) or it can't be fetched right now. */
export function loadStation(id: string): Promise<StationData | null> {
  if (!STATION_ID.test(id)) return Promise.resolve(null);
  const cached = stations.get(id);
  if (cached) return cached;
  const loaded = fetch(`${BASE}data/stations/${id}.json`).then(async response => {
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`Station data is unavailable (${response.status}).`);
    return mergeGreenCircle(await response.json() as StationData);
  }).catch(() => { stations.delete(id); return null; });
  stations.set(id, loaded);
  return loaded;
}

/** The stations that have a graph (empty when the index can't be fetched; tried again next time). */
export function stationIndex(): Promise<Set<string>> {
  if (!index) {
    index = fetch(`${BASE}data/stations/index.json`).then(async response => {
      if (!response.ok) throw new Error(`Station index is unavailable (${response.status}).`);
      return new Set(await response.json() as string[]);
    }).catch(() => { index = undefined; return new Set<string>(); });
  }
  return index;
}

/** One row of catalog.json (tools/build-stations.py): the station browser's list, one row per station graph. */
export type CatalogRow = [id: string, name: string, kind: 'under' | 'elevated' | 'surface', lines: string[], indoors: boolean, floors: number, members: string[]];
let catalog: Promise<CatalogRow[]> | undefined;

/** Every mapped station with its name, kind and lines (empty when it can't be fetched; tried again next time). */
export function stationCatalog(): Promise<CatalogRow[]> {
  if (!catalog) {
    catalog = fetch(`${BASE}data/stations/catalog.json`).then(async response => {
      if (!response.ok) throw new Error(`Station catalog is unavailable (${response.status}).`);
      return await response.json() as CatalogRow[];
    }).catch(() => { catalog = undefined; return []; });
  }
  return catalog;
}
