// Station labels for the T map, placed greedily in scaled units so none overlap a line, a dot or another label.
import type { Pt, Schematic } from './layout';

export type Label = { id: string; text: string; at: Pt; dx: number; dy: number; anchor: 'start' | 'end' | 'middle'; fs: number; bold: boolean };
type Rect = [number, number, number, number];

/** Greedy label placement in scaled units: ends and interchanges first, then the rest where they fit. */
export function placeLabels(map: Schematic, s: number, large: boolean): Label[] {
  const fs = large ? 17 : 14;
  const cell = 48;
  const grid = new Map<string, Rect[]>();
  const keys = (r: Rect) => {
    const out: string[] = [];
    for (let x = Math.floor(r[0] / cell); x <= Math.floor(r[2] / cell); x++)
      for (let y = Math.floor(r[1] / cell); y <= Math.floor(r[3] / cell); y++) out.push(`${x},${y}`);
    return out;
  };
  const hits = (r: Rect) => keys(r).some(k => (grid.get(k) ?? []).some(o => r[0] < o[2] && r[2] > o[0] && r[1] < o[3] && r[3] > o[1]));
  const add = (r: Rect) => { for (const k of keys(r)) (grid.get(k) ?? grid.set(k, []).get(k)!).push(r); };
  // Lines and dots are obstacles too: sample every segment.
  for (const g of map.segs) {
    const [ax, ay] = [g.a[0] * s, g.a[1] * s], [bx, by] = [g.b[0] * s, g.b[1] * s];
    const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / 6));
    for (let i = 0; i <= n; i++) {
      const x = ax + ((bx - ax) * i) / n, y = ay + ((by - ay) * i) / n;
      add([x - 4, y - 4, x + 4, y + 4]);
    }
  }
  const order = [...map.stations].sort((a, b) => rank(b) - rank(a));
  const out: Label[] = [];
  for (const st of order) {
    const text = short(st.name);
    const bold = st.terminus || st.interchange;
    const w = text.length * fs * (bold ? 0.6 : 0.56), h = fs * 1.25;
    const [x, y] = [st.at[0] * s, st.at[1] * s];
    const gap = st.interchange ? 13 : 10;
    const tries: [number, number, Label['anchor']][] = [
      [gap, 0, 'start'], [-gap, 0, 'end'], [0, -gap - h / 2, 'middle'], [0, gap + h / 2, 'middle'],
      [gap * 0.8, -gap - h / 3, 'start'], [-gap * 0.8, -gap - h / 3, 'end'], [gap * 0.8, gap + h / 3, 'start'], [-gap * 0.8, gap + h / 3, 'end'],
    ];
    for (const [dx, dy, anchor] of tries) {
      const left = anchor === 'start' ? x + dx : anchor === 'end' ? x + dx - w : x + dx - w / 2;
      const r: Rect = [left, y + dy - h / 2, left + w, y + dy + h / 2];
      if (hits(r)) continue;
      add(r);
      out.push({ id: st.id, text, at: st.at, dx, dy, anchor, fs, bold });
      break;
    }
  }
  return out;
}

function rank(st: { terminus: boolean; interchange: boolean; routes: string[] }) {
  return (st.terminus ? 4 : 0) + (st.interchange ? 3 : 0) + (st.routes.some(r => !r.startsWith('Green-') && !/^\d/.test(r)) ? 1 : 0);
}

/** Shorter station names for the diagram (the full name is in the station panel). */
function short(name: string) {
  return name
    .replace('Hynes Convention Center', 'Hynes')
    .replace('Massachusetts Avenue', 'Mass Ave')
    .replace('Tufts Medical Center', 'Tufts Medical')
    .replace('Science Park/West End', 'Science Park')
    .replace('Boston University ', 'BU ')
    .replace('Museum of Fine Arts', 'MFA')
    .replace('Longwood Medical Area', 'Longwood Medical')
    .replace('Northeastern University', 'Northeastern')
    .replace('Chestnut Hill Avenue', 'Chestnut Hill Ave')
    .replace('Silver Line Way', 'SL Way')
    .replace(/ (Stop \d+ )?- (Arrivals|Departures) Level$/, '');
}
