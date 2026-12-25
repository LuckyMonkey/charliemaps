// Station files (tools/build-stations.py, served by the API from the current feed at /data/stations/), fetched only
// when a station view opens and kept for the session. A failed fetch is not kept, so the next open tries again.
import type { StationData } from './route';

const BASE = import.meta.env?.BASE_URL ?? '/transit/';
const STATION_ID = /^place-[A-Za-z0-9-]+$/;   // commuter rail ids have capitals (place-NBM-0374)
const stations = new Map<string, Promise<StationData | null>>();
let index: Promise<Set<string>> | undefined;

/** One station's graph; null when there is none (404, a bad id) or it can't be fetched right now. */
export function loadStation(id: string): Promise<StationData | null> {
  if (!STATION_ID.test(id)) return Promise.resolve(null);
  const cached = stations.get(id);
  if (cached) return cached;
  const loaded = fetch(`${BASE}data/stations/${id}.json`).then(async response => {
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`Station data is unavailable (${response.status}).`);
    return response.json() as Promise<StationData>;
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
