/** Which alerts a trip gets, and when (pure, so it is tested without a browser). Times are unix seconds. */
export type TripAlert = { at: number; title: string; body: string; tag: string };
type Place = { name: string };
type Ride = { kind: 'ride'; mode: string; short: string; routeName: string; from: Place; to: Place; dep: number; arr: number; stay?: boolean };
type Walk = { kind: 'walk'; from: Place; to: Place; seconds: number };
export type AlertLeg = Ride | Walk | { kind: string; from: Place; to: Place };

const isRide = (l: AlertLeg): l is Ride => l.kind === 'ride';
/** "the 5:34 Orange Line", "the 5:34 bus 111". */
function ride(l: Ride, clock: (t: number) => string) {
  const name = l.mode === 'bus' ? `bus ${l.short || l.routeName}` : l.routeName || l.short;
  return `the ${clock(l.dep)} ${name}`;
}
export function tripAlerts(legs: AlertLeg[], leaveAt: number, now: number, clock: (t: number) => string): TripAlert[] {
  const out: TripAlert[] = [];
  const first = legs[0], firstRide = legs.find(isRide);
  const walkMin = first && first.kind === 'walk' ? Math.max(1, Math.round((first as Walk).seconds / 60)) : 0;
  const goTo = walkMin ? `Walk ${walkMin} min to ${first.to.name}` : firstRide ? `Head to ${firstRide.from.name}` : 'Head out';
  const catchIt = firstRide ? ` for ${ride(firstRide, clock)}` : '';
  if (leaveAt - 5 * 60 > now + 60) out.push({ at: leaveAt - 5 * 60, title: 'Leave in 5 minutes', body: `${goTo}${catchIt}.`, tag: 'leave' });
  if (leaveAt > now - 30) out.push({ at: Math.max(leaveAt, now + 5), title: 'Ding ding! Time to go', body: `${goTo}${catchIt}.`, tag: 'leave' });
  const rides = legs.filter(isRide);
  rides.forEach((l, i) => {
    if (rides[i + 1]?.stay) return; // the bus goes on with you: nothing to do at this stop
    const at = l.arr - 120;
    if (at <= now + 30) return;
    const after = rides[i + 1];
    out.push(after
      ? { at, title: `Get off soon: ${l.to.name}`, body: `Then change to ${ride(after, clock)}.`, tag: `off-${i}` }
      : { at, title: `Your stop is next: ${l.to.name}`, body: 'Get ready to get off.', tag: `off-${i}` });
  });
  return out.slice(0, 8);
}
