// Trip history (owner 2026-12-23): every trip you start is kept, finished or cancelled, until you remove it.
// From it come your usual trips: the same From -> To at about the same time on 3 or more days in the last 8 weeks.
// Kept on this device only (localStorage); it is a record of where you go, so it never leaves the phone.
import type { Itinerary, RideLeg } from './planner';
import type { PlaceRef } from './registry';
import { wholeRides } from './stay.ts';

export type HistoryRide = { short: string; routeName: string; mode: string; color: string; text: string };
export type HistoryEntry = {
  id: string; from: PlaceRef; to: PlaceRef; board: PlaceRef | null; alight: PlaceRef | null;
  dep: number; arr: number; startedAt: number; ended?: 'arrived' | 'cancelled'; rides: HistoryRide[];
};
export type Usual = { key: string; from: PlaceRef; to: PlaceRef; minutes: number; days: number; weekdays: boolean; rides: HistoryRide[]; ids: string[] };
type Store = Pick<Storage, 'getItem' | 'setItem'>;

export const HISTORY_KEY = 'charliemaps.trip-history';
const MAX = 300;
const WINDOW_S = 56 * 86400;
const SAME_TIME_MIN = 30;

const rides = (it: Itinerary) => it.legs.filter((l): l is RideLeg => l.kind === 'ride');
const stop = (p: { id: string; name: string }): PlaceRef => ({ id: p.id, name: p.name, kind: p.id.startsWith('place-') ? 'station' : 'stop' });
/** One itinerary, one entry: the same trip started twice is the same history line. */
export const historyId = (it: Itinerary) => `${it.dep}:${it.legs.map(l => (l.kind === 'ride' ? l.trip : 'walk')).join('|')}`;

export function loadHistory(store: Store = localStorage): HistoryEntry[] {
  try {
    const v = JSON.parse(store.getItem(HISTORY_KEY) ?? '[]');
    return Array.isArray(v) ? v.filter(e => e && typeof e.id === 'string' && Number.isFinite(e.dep) && e.from?.id && e.to?.id) : [];
  } catch { return []; }
}
function save(list: HistoryEntry[], store: Store) {
  try { store.setItem(HISTORY_KEY, JSON.stringify(list.slice(0, MAX))); } catch { /* full or private mode */ }
  if (typeof window !== 'undefined') window.dispatchEvent(new Event('cm-history'));
}

export function recordStart(it: Itinerary, from: PlaceRef, to: PlaceRef, now: number, store: Store = localStorage): HistoryEntry {
  const r = rides(it);
  const e: HistoryEntry = {
    id: historyId(it), from, to, board: r[0] ? stop(r[0].from) : null, alight: r.length ? stop(r[r.length - 1].to) : null,
    dep: it.dep, arr: it.arr, startedAt: now,
    rides: wholeRides(r).map(l => ({ short: l.short, routeName: l.routeName, mode: l.mode, color: l.color, text: l.text })),
  };
  save([e, ...loadHistory(store).filter(x => x.id !== e.id)], store);
  return e;
}
export function recordEnd(it: Itinerary, how: 'arrived' | 'cancelled', store: Store = localStorage): void {
  const id = historyId(it);
  const list = loadHistory(store);
  if (list.some(e => e.id === id)) save(list.map(e => (e.id === id ? { ...e, ended: how } : e)), store);
}
export function removeTrip(id: string, store: Store = localStorage): void { save(loadHistory(store).filter(e => e.id !== id), store); }

/** Where a trip really starts and ends: a "Your location" end counts as the stop where you boarded or got off. */
const endKey = (p: PlaceRef, s: PlaceRef | null) => (p.kind === 'point' ? s : p);
const localMinutes = (t: number) => { const d = new Date(t * 1000); return d.getHours() * 60 + d.getMinutes(); };
const localDay = (t: number) => { const d = new Date(t * 1000); return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`; };
const isWeekday = (t: number) => { const w = new Date(t * 1000).getDay(); return w >= 1 && w <= 5; };

export function usualTrips(list: HistoryEntry[], now: number): Usual[] {
  const groups = new Map<string, { from: PlaceRef; to: PlaceRef; es: HistoryEntry[] }>();
  for (const e of list) {
    if (now - e.dep > WINDOW_S || e.dep > now + 86400) continue;
    const a = endKey(e.from, e.board), b = endKey(e.to, e.alight);
    if (!a || !b || a.id === b.id) continue;
    const k = `${a.id}>${b.id}`;
    const g = groups.get(k) ?? { from: a, to: b, es: [] };
    g.es.push(e); groups.set(k, g);
  }
  const out: Usual[] = [];
  for (const [k, g] of groups) {
    const es = [...g.es].sort((x, y) => localMinutes(x.dep) - localMinutes(y.dep));
    let i = 0;
    while (i < es.length) {
      const start = localMinutes(es[i].dep);
      let j = i;
      while (j < es.length && localMinutes(es[j].dep) - start <= SAME_TIME_MIN) j++;
      const cl = es.slice(i, j);
      const days = new Set(cl.map(e => localDay(e.dep))).size;
      if (days >= 3) {
        const mins = cl.map(e => localMinutes(e.dep)).sort((x, y) => x - y);
        const latest = cl.reduce((m, e) => (e.dep > m.dep ? e : m), cl[0]);
        out.push({ key: `${k}@${start}`, from: g.from, to: g.to, minutes: mins[Math.floor(mins.length / 2)], days, weekdays: cl.every(e => isWeekday(e.dep)), rides: latest.rides, ids: cl.map(e => e.id) });
      }
      i = j;
    }
  }
  return out.sort((x, y) => y.days - x.days || x.minutes - y.minutes);
}

/** "HH:MM" for planning "depart at", ten minutes before a time of day (the planner counts from when you leave). */
export const planTime = (minutes: number) => { const m = (minutes - 10 + 1440) % 1440; return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; };
export const timeText = (minutes: number) => new Date(2000, 0, 1, Math.floor(minutes / 60), minutes % 60).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
export const minutesOf = localMinutes;
/** "Today", "Yesterday", "Mon 4 Jan". */
export function dayText(t: number, now: number): string {
  const d = localDay(t);
  if (d === localDay(now)) return 'Today';
  if (d === localDay(now - 86400)) return 'Yesterday';
  return new Date(t * 1000).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' });
}
/** Plan a past trip again from where it really started: a stale "Your location" becomes the stop you boarded at. */
export const againFrom = (e: HistoryEntry) => (e.from.kind === 'point' ? e.board ?? e.from : e.from);
export const againTo = (e: HistoryEntry) => (e.to.kind === 'point' ? e.alight ?? e.to : e.to);
