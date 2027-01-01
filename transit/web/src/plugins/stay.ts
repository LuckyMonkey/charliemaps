// Staying on: some vehicles reach the end of their trip and carry on as the next one with everybody on board (docs/TIMING.md).
// The plan keeps the two rides apart, because each has its own live times, and marks the second with `stay`. For the rider it is one ride.
import { vehicleWord } from './ridehelpers.ts';

type Leg = { kind: string; stay?: boolean };
type Named = { kind: 'ride'; stay?: boolean; short: string; routeName: string; mode?: string; shuttle?: boolean; headsign?: string; from: { name: string } };

/** The last leg of the ride that leg i belongs to: i itself, or the last one reached by staying on. */
export function rideEnd(legs: readonly Leg[], i: number): number {
  while (legs[i + 1]?.kind === 'ride' && legs[i + 1].stay) i++;
  return i;
}
/** Each ride as the rider knows it: its first leg, under every name it has on the way ("712 → 713" when the number on the bus changes). */
export function wholeRides<T extends Leg>(legs: readonly T[]): (T & { short?: string })[] {
  const out: T[] = [];
  let names: string[] = [];
  for (const l of legs) {
    const name = l.kind === 'ride' ? nameOf(l as unknown as Named) : '';
    if (!(l.kind === 'ride' && l.stay && out.length)) { out.push(l); names = [name]; continue; }
    if (name === names[names.length - 1]) continue;
    names.push(name);
    out[out.length - 1] = { ...out[out.length - 1], short: names.join(' → ') };
  }
  return out;
}
const nameOf = (l: Named) => l.short || l.routeName;
/** "Stay on the bus at Logan Airport Terminal A. It continues as SL1 to South Station." */
export const stayText = (l: Named) => `Stay on the ${vehicleWord(l)} at ${l.from.name}. It continues as ${nameOf(l)}${l.headsign ? ` to ${l.headsign}` : ''}.`;
