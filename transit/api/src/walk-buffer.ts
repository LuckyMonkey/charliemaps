/** Leave early enough for a slower access walk and two minutes at the stop. */
export function bufferedLeaveAt(legs: { kind: string; dep: number; seconds?: number }[], fallback: number): number {
  const firstRide = legs.findIndex(l => l.kind === 'ride');
  if (firstRide < 0) return fallback;
  const access = legs.slice(0, firstRide).reduce((sum, leg) => sum + (leg.kind === 'walk' ? leg.seconds ?? 0 : 0), 0);
  return legs[firstRide].dep - Math.ceil(access * 1.2) - 120;
}
