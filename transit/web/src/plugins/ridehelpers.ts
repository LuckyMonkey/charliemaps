import type { Line, Network } from '../data';
import type { RideLeg } from './planner';
import { inkOn } from '../ink.ts';

type Pill = { key: string; label: string; bg: string; ink: string };
/** Connections the way the car's screen lists them: bus numbers, commuter rail lines by name, other lines by name. */
export function connections(net: Network, stopId: string, leg: RideLeg): Pill[] {
  const st = net.stationById.get(stopId);
  if (!st) return [];
  const seen = new Set<string>();
  const out: (Pill & { order: number })[] = [];
  for (const li of st.connections ?? st.lines) {
    const l: Line = net.lines[li];
    if (l.id === leg.route) continue;
    const fam = l.mode === 'subway' && l.group ? l.group : l.id;
    if (seen.has(fam)) continue;
    seen.add(fam);
    const bus = l.mode === 'bus';
    out.push({
      key: fam, order: bus ? 0 : l.mode === 'silver' ? 1 : l.mode === 'rail' ? 3 : l.mode === 'ferry' ? 4 : 2,
      label: bus ? l.short || l.name : l.mode === 'rail' ? l.name.replace(/ Line$/, '') : l.mode === 'subway' && l.group ? (l.groupName || l.name) : l.short && l.mode === 'silver' ? l.short : l.name,
      bg: bus ? '#FFC72C' : l.mode === 'silver' ? '#7C878E' : l.mode === 'rail' ? '#80276C' : l.color, ink: bus ? '#000' : l.mode === 'silver' ? inkOn('#7C878E') : l.mode === 'rail' ? '#fff' : l.text || '#fff',
    });
  }
  return out.sort((a, b) => a.order - b.order || a.label.localeCompare(b.label, undefined, { numeric: true }));
}


/** Passenger-facing word for the vehicle on this leg. */
export function vehicleWord(leg: { mode?: string; shuttle?: boolean }): 'bus' | 'boat' | 'train' {
  return leg.shuttle || leg.mode === 'bus' || leg.mode === 'silver' || leg.mode === 'shuttle' ? 'bus' : leg.mode === 'ferry' ? 'boat' : 'train';
}

/** Count the leading pills that fit in two rows, leaving room for an overflow pill. */
export function fittingPills(widths: number[], available: number, gap: number, moreWidth: number): number {
  const fits = (count: number, more: boolean) => {
    let row = 1, used = 0;
    for (const w of [...widths.slice(0, count), ...(more ? [moreWidth] : [])]) {
      if (w > available) return false;
      if (used && used + gap + w > available) { row++; used = 0; }
      used += (used ? gap : 0) + w;
    }
    return row <= 2;
  };
  if (fits(widths.length, false)) return widths.length;
  for (let i = widths.length - 1; i >= 0; i--) if (fits(i, true)) return i;
  return 0;
}
