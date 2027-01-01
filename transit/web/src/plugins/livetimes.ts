// What a time on screen is worth: predicted by the MBTA or only in the timetable, and how old. Pure, tested without a browser.
// The rule: the best known time is the one in bold, and a time that is not live says so.
export type TimesFrom = 'live' | 'added' | 'timetable' | 'unseen';
type Ride = { kind: 'ride'; dep: number; arr: number; sched?: { dep: number; arr: number }; times?: TimesFrom; stay?: boolean };
type Walk = { kind: 'walk'; seconds: number };
type Trip = { legs: readonly (Ride | Walk)[] };
type LiveLeg = { status: string; depPredicted: number | null; arrPredicted: number | null };
type Live = { live: boolean; asOf: number | null; legs: LiveLeg[] };

/** Live times this old are still better than the timetable when the MBTA stops answering; the screen says how old. */
export const HOLD_S = 600;
/** A trip this far ahead has no useful predictions: do not ask. */
export const LIVE_AHEAD_S = 90 * 60;

export const worthAsking = (at: number, now: number) => at > now - 3600 && at < now + LIVE_AHEAD_S;

/** A new live answer, or the last good one while the MBTA cannot be reached. */
export function keepKnown<T extends Live>(old: T | null, next: T, now: number): T {
  if (!old?.live || !old.asOf || now - old.asOf > HOLD_S || next.live) return next;
  return old;
}

/** "just now", "2 min ago". */
export const age = (asOf: number, now: number) => { const m = Math.floor((now - asOf) / 60); return m < 1 ? 'just now' : `${m} min ago`; };

export type Now = { dep: number; arr: number; live: boolean; old: boolean; late: number | null };
/** A ride's best known times. `old`: it was live when the trip was planned, and the newest check had nothing. `late` in seconds against the timetable (early is negative); null when there is nothing to compare. */
export function rideNow(l: Ride, lv: LiveLeg | undefined): Now {
  const sched = l.sched ?? (l.times === 'added' ? null : { dep: l.dep, arr: l.arr });
  const planned = l.times === 'live' || l.times === 'added';
  if (lv?.status === 'predicted' && lv.depPredicted !== null) {
    const dep = lv.depPredicted, arr = lv.arrPredicted ?? l.arr + (dep - l.dep);
    return { dep, arr, live: true, old: false, late: sched ? dep - sched.dep : null };
  }
  return { dep: l.dep, arr: l.arr, live: planned && !lv, old: planned && !!lv, late: planned && sched ? l.dep - sched.dep : null };
}

/** Every ride's best known times, in order. A vehicle you stay on cannot leave before it has arrived: with no live time of its own yet,
 * the next part moves with the delay of the one before. */
export function ridesNow(it: Trip, live: Live | null): Now[] {
  const out: Now[] = [];
  for (const l of it.legs) {
    if (l.kind !== 'ride') continue;
    const t = rideNow(l, live?.legs[out.length]), wait = l.stay && !t.live && out.length ? Math.max(0, out[out.length - 1].arr - t.dep) : 0;
    out.push(wait ? { ...t, dep: t.dep + wait, arr: t.arr + wait } : t);
  }
  return out;
}

/**
 * Seconds to leave earlier than a late ride's live time asks for, because late buses catch up: the further ahead the
 * prediction, the more often the bus came before it (measured, docs/TIMING.md). Never more than the delay itself,
 * and never a moment that has passed (`leave` is when the live time alone says to go).
 */
export function catchUp(it: Trip, live: Live | null, now: number, leave: number): number {
  const first = it.legs.find((l): l is Ride => l.kind === 'ride');
  if (!first) return 0;
  const t = rideNow(first, live?.legs[0]);
  return Math.round(Math.min(Math.max(0, t.late ?? 0), Math.max(0, leave - now), Math.max(0, Math.min(MARGIN_MAX_S, (t.dep - now - MARGIN_FROM_S) * MARGIN_PER_S))));
}
const MARGIN_FROM_S = 300, MARGIN_PER_S = .25, MARGIN_MAX_S = 300;

const mins = (s: number) => `${Math.round(Math.abs(s) / 60)} min`;
/** "on time", "4 min late", "3 min early". */
export const lateText = (s: number | null) => (s === null ? 'live' : Math.abs(s) < 60 ? 'on time' : `${mins(s)} ${s > 0 ? 'late' : 'early'}`);

/** One line under a trip card: where its first ride's time comes from. */
export function cardNote(it: Trip, state: 'checking' | 'live' | 'none' | 'off', asOf: number | null, now: number): { text: string; kind: 'live' | 'late' | 'plain' | 'warn' } | null {
  const rides = it.legs.filter((l): l is Ride => l.kind === 'ride');
  if (!rides.length || state === 'off') return null;
  if (state === 'checking') return { text: 'Timetable. Checking live times…', kind: 'plain' };
  const first = rides[0];
  if (state === 'none') return { text: 'Timetable only. No live times right now.', kind: 'warn' };
  if (rides.some(l => l.times === 'unseen' && !l.stay)) return { text: 'Timetable only. The MBTA does not see this trip, so it may not come.', kind: 'warn' };
  if (first.times === 'timetable' || !first.times) return { text: 'Timetable. No live time yet.', kind: 'plain' };
  const late = first.sched ? first.dep - first.sched.dep : null;
  const old = asOf && now - asOf >= 120 ? `, ${age(asOf, now)}` : '';
  return { text: `Live: ${first.times === 'added' ? 'extra trip' : lateText(late)}${old}`, kind: late !== null && late >= 60 ? 'late' : 'live' };
}

/** The first change that no longer works with live times: the ride before gets in after the next one leaves. */
export function missedChange(it: Trip, live: Live | null): number {
  let ready: number | null = null, walk = 0, ride = -1;
  const times = ridesNow(it, live?.live ? live : null);
  for (const [i, l] of it.legs.entries()) {
    if (l.kind === 'walk') { walk += l.seconds; continue; }
    const t = times[++ride];
    if (!l.stay && ready !== null && ready + walk > t.dep) return i;
    ready = t.arr; walk = 0;
  }
  return -1;
}
