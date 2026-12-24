// A trip as a link (not live-location sharing: that is share.tsx): ?a=<from>&b=<to>&trip=<ride trip ids>&dep=<departure, unix seconds>.
// Opening the link plans the same A -> B for that departure and opens the itinerary whose rides match.
// A "Your location" end is never put in a link: it becomes the stop where the trip boards (or leaves the last ride).
import type { Itinerary, RideLeg } from './planner';
import type { PlaceRef } from './registry';
import { dateFor } from './when.ts';

export type SharedTrip = { trips: string[]; dep: number };

const rides = (it: Itinerary) => it.legs.filter((l): l is RideLeg => l.kind === 'ride');
const param = (p: PlaceRef) => (p.kind === 'point' ? p.id : `${p.kind === 'stop' ? 's' : 'p'}:${p.id}`);
const stopRef = (p: { id: string; name: string }): PlaceRef => ({ id: p.id, name: p.name, kind: p.id.startsWith('place-') ? 'station' : 'stop' });

/** The query for a shareable link to this itinerary. Never contains a position. */
export function shareQuery(it: Itinerary, from: PlaceRef | null, to: PlaceRef | null): URLSearchParams {
  const r = rides(it);
  const a = from?.kind === 'point' ? (r[0] ? stopRef(r[0].from) : null) : from;
  const b = to?.kind === 'point' ? (r.length ? stopRef(r[r.length - 1].to) : null) : to;
  const q = new URLSearchParams();
  if (a) q.set('a', param(a));
  if (b) q.set('b', param(b));
  // the rides only match if the places are the ones they were planned for
  if (a && b && r.length && (a === from || r[0].from.id === a.id) && (b === to || r[r.length - 1].to.id === b.id)) {
    q.set('trip', r.map(l => l.trip).join('~'));
    q.set('dep', String(it.dep));
    q.set('date', dateFor(it.dep));
  }
  return q;
}

export function shareUrl(it: Itinerary, from: PlaceRef | null, to: PlaceRef | null, base: string): string {
  const q = shareQuery(it, from, to);
  return `${base}${q.toString() ? `?${q}` : ''}`;
}

/** The trip part of a link, if it has a sane one. */
export function readShared(search: string): SharedTrip | null {
  const q = new URLSearchParams(search);
  const trips = (q.get('trip') ?? '').split('~').filter(Boolean);
  const dep = Number(q.get('dep'));
  if (!q.has('a') || !q.has('b') || !trips.length || trips.length > 8 || trips.some(t => t.length > 120) || !Number.isInteger(dep) || dep <= 0) return null;
  return { trips, dep };
}

/** The planned itinerary that rides exactly the shared trips, if the timetable still has it. */
export function matchShared(its: Itinerary[], s: SharedTrip): Itinerary | null {
  return its.find(it => { const r = rides(it); return r.length === s.trips.length && r.every((l, i) => l.trip === s.trips[i]); }) ?? null;
}

/** "HH:MM" ten minutes before the shared train, for planning "depart at": the planner counts from when you
 * leave (the walk and the 2 minutes to spare come first), so planning from the train itself would miss it. */
export function departTime(dep: number): string {
  const d = new Date((dep - 600) * 1000);
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d);
}

/** Share sheet where there is one (phones), else the clipboard. */
export async function sendLink(url: string, title: string): Promise<'shared' | 'copied' | 'cancelled' | 'failed'> {
  const nav = typeof navigator !== 'undefined' ? navigator : null;
  if (nav?.share) {
    try { await nav.share({ title, url }); return 'shared'; }
    catch (e) { if ((e as Error)?.name === 'AbortError') return 'cancelled'; }
  }
  try { await nav!.clipboard.writeText(url); return 'copied'; } catch { return 'failed'; }
}

/** Captured when the page loads, before the app rewrites the address. */
export const sharedAtLoad: SharedTrip | null = typeof location !== 'undefined' ? readShared(location.search) : null;
