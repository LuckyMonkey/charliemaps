// Which kind of station scene (scene.tsx): pure, so tests can run it without JSX.
import { findPlatform, lineWord, type StationData } from './route.ts';

export type SceneKind = 'under' | 'elev' | 'street';

/** Underground below the street, elevated above it, street level at it. Stations with no map are surface stops. */
export function sceneKind(data: StationData | null, station: string, route: string, mode: string, toward: string): SceneKind {
  if (!data) return 'street';
  const p = findPlatform(data, station, lineWord(route, mode), toward);
  if (p < 0) return 'street';
  const level = data.levels[data.nodes[p][2]][1];
  return level < 0 ? 'under' : level > 0 ? 'elev' : 'street';
}
