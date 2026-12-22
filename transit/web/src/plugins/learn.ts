/** Small, phone-only travel memory. Nothing in this module sends data anywhere. */
export type SegmentLearning = { rides: number; running: number[]; dwell: number[]; gpsGood: number; gpsTotal: number };
export type Learning = { version: 1; stations: Record<string, number>; segments: Record<string, SegmentLearning>; signal?: Record<string, [number, number]> };
export const LEARNING_KEY = 'charliemaps.learning.v1';
const empty = (): Learning => ({ version: 1, stations: {}, segments: {} });
const cap = (xs: number[], n = 20) => xs.slice(-n);
export function loadLearning(storage: Pick<Storage, 'getItem'> = localStorage): Learning {
  try { const x = JSON.parse(storage.getItem(LEARNING_KEY) ?? 'null') as Learning; return x?.version === 1 && x.stations && x.segments ? x : empty(); } catch { return empty(); }
}
export function saveLearning(value: Learning, storage: Pick<Storage, 'setItem'> = localStorage): void { try { storage.setItem(LEARNING_KEY, JSON.stringify(value)); } catch { /* private mode / storage full */ } }
export function forgetLearning(storage: Pick<Storage, 'removeItem'> = localStorage): void { try { storage.removeItem(LEARNING_KEY); } catch { /* private mode */ } }
export function recordStation(value: Learning, station: string): Learning {
  return { ...value, stations: { ...value.stations, [station]: (value.stations[station] ?? 0) + 1 } };
}
export function recordSegment(value: Learning, from: string, to: string, runningSeconds?: number, dwellSeconds?: number, gpsGood?: boolean): Learning {
  const key = `${from}|${to}`, old = value.segments[key] ?? { rides: 0, running: [], dwell: [], gpsGood: 0, gpsTotal: 0 };
  const next = { ...old, rides: old.rides + 1, running: runningSeconds === undefined ? old.running : cap([...old.running, runningSeconds]), dwell: dwellSeconds === undefined ? old.dwell : cap([...old.dwell, dwellSeconds]), gpsGood: old.gpsGood + (gpsGood ? 1 : 0), gpsTotal: old.gpsTotal + (gpsGood === undefined ? 0 : 1) };
  return { ...value, segments: { ...value.segments, [key]: next } };
}
export function learnedStations(value: Learning): string[] { return Object.entries(value.stations).sort((a, b) => b[1] - a[1]).map(([id]) => id); }
export function gpsUsuallyGood(value: Learning, from: string, to: string): boolean {
  const s = value.segments[`${from}|${to}`]; return !!s && s.gpsTotal >= 2 && s.gpsGood / s.gpsTotal >= .6;
}
/** Whether a good GPS fix was had at a station ([good, total], last 20 visits weighed equally). */
export function recordSignal(value: Learning, station: string, good: boolean): Learning {
  const [g, n] = value.signal?.[station] ?? [0, 0];
  const total = Math.min(n + 1, 20), kept = n + 1 > 20 ? g * 19 / 20 : g;
  return { ...value, signal: { ...(value.signal ?? {}), [station]: [kept + (good ? 1 : 0), total] } };
}
/** A station where the phone usually has no usable GPS (underground): losing the fix there right after the train
 *  leaves is a sure sign you are on it. Needs 3 visits. */
export function signalUsuallyLost(value: Learning, station: string): boolean {
  const s = value.signal?.[station]; return !!s && s[1] >= 3 && s[0] / s[1] <= .25;
}
