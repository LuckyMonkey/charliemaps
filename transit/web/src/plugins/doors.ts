// Which side the doors open at a station, for the ride screen. The lookup (doors-data.json, built by
// tools/build-doors-web.py from data/doors.json) is keyed by the station the train comes from, because a trip knows
// its stations in order but not the timetable's direction. Only sides found with high or medium confidence are in
// it; anywhere else the screen says nothing (docs/DOORS.md).
import data from './doors-data.json' with { type: 'json' };

export type DoorSide = 'L' | 'R' | 'B';
const sides = data.sides as Record<string, DoorSide>;

/** The door side arriving at `here` from `prev` on `route`, or null when it isn't known well enough. */
export function doorSide(route: string, prev: string | undefined, here: string): DoorSide | null {
  if (!prev || prev === here) return null;
  return sides[`${route}|${prev}|${here}`] ?? null;
}

export const doorWords: Record<DoorSide, { band: string; said: string }> = {
  L: { band: 'DOORS LEFT', said: 'Doors open on the left.' },
  R: { band: 'DOORS RIGHT', said: 'Doors open on the right.' },
  B: { band: 'DOORS BOTH SIDES', said: 'Doors open on both sides.' },
};
