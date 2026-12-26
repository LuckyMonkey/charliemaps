// Which way each line's track runs through a station, from the map's own stop order (the stops before and after this
// one on a typical trip). The explorer lays platforms and rails along it; without it, it guesses from the platforms.
import type { Network } from '../../data';
import type { TrackHints } from './model';
import { lineWord } from './route.ts';

export function trackHints(net: Network, stationId: string): TrackHints {
  const st = net.stationById.get(stationId);
  if (!st) return {};
  const p = net.projection, out: TrackHints = {};
  const east = 111320 * Math.cos(p.lat0 * Math.PI / 180) / p.kx, south = 110540 / p.ky;   // map units -> metres
  for (const li of st.lines) {
    const line = net.lines[li];
    if (!line || line.mode === 'bus') continue;
    const word = lineWord(line.id, line.mode);
    if (out[word]) continue;
    const pattern = line.patterns.find(pt => pt.typical && pt.stops.includes(st.index)) ?? line.patterns.find(pt => pt.stops.includes(st.index));
    if (!pattern) continue;
    const k = pattern.stops.indexOf(st.index);
    const a = net.stations[pattern.stops[Math.max(0, k - 1)]], b = net.stations[pattern.stops[Math.min(pattern.stops.length - 1, k + 1)]];
    if (!a || !b || a === b) continue;
    const dx = (b.sx - a.sx) * east, dz = (b.sy - a.sy) * south, l = Math.hypot(dx, dz);
    if (l > 0) out[word] = [dx / l, dz / l];
  }
  return out;
}
