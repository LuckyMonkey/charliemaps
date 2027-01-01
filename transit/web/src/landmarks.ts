// Places visitors know, and Logan Airport. The data is made by tools/build-landmarks.py from OpenStreetMap; the icons are ours.
import placesFile from './landmarks.json' with { type: 'json' };
import loganFile from './logan.json' with { type: 'json' };

export type Terminal = { id: string; lat: number; lon: number; stops: string[]; doors: string[]; shuttle: string[]; shape: number[][] };
export type Logan = {
  facts: string; terminals: Terminal[]; buildings: number[][][]; roads: number[][]; runways: number[][];
  shuttles: { route: string; where: string; hours: string }[]; companies: string[];
};
export const LOGAN = loganFile as unknown as Logan;

/** rank 1 shows first when zooming in. `terminal`: a Logan terminal, drawn as its letter. */
export type Landmark = { id: string; name: string; icon: string; rank: number; lat: number; lon: number; words: string; terminal?: string };

const AIRPORT: Landmark = (() => {
  const mid = (k: 'lat' | 'lon') => LOGAN.terminals.reduce((n, t) => n + t[k], 0) / LOGAN.terminals.length;
  return { id: 'logan', name: 'Logan Airport', icon: 'plane', rank: 1, lat: mid('lat'), lon: mid('lon'), words: 'boston international airport bos flights terminal' };
})();
export const LANDMARKS: Landmark[] = [
  AIRPORT,
  ...LOGAN.terminals.map(t => ({ id: `logan-${t.id.toLowerCase()}`, name: `Logan Terminal ${t.id}`, icon: 'plane', rank: 2, lat: t.lat, lon: t.lon, words: 'airport', terminal: t.id })),
  ...(placesFile.places as Landmark[]),
];
const byId = new Map(LANDMARKS.map(m => [m.id, m]));
export const landmark = (id: string | null | undefined): Landmark | null => (id ? byId.get(id) ?? null : null);

/** What the planner gets: a position on the map, by name; a terminal is the Silver Line stop at its door. */
export function landmarkPlace(m: Landmark): { id: string; name: string; kind: 'stop' | 'point' } {
  const t = m.terminal ? LOGAN.terminals.find(x => x.id === m.terminal) : undefined;
  return t ? { id: t.stops[0], name: m.name, kind: 'stop' } : { id: `ll:${m.lat.toFixed(5)},${m.lon.toFixed(5)}`, name: m.name, kind: 'point' };
}
const byPlace = new Map(LANDMARKS.map(m => [landmarkPlace(m).id, m.name]));
/** The name of a position in a link, when it is one of ours. */
export const landmarkName = (placeId: string): string | undefined => byPlace.get(placeId);

const plain = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ'’]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const keys = LANDMARKS.map(m => ({ m, name: plain(m.name), all: plain(`${m.name} ${m.words}`).split(' ') }));
export function findLandmarks(q: string, limit = 4): Landmark[] {
  const n = plain(q);
  if (n.length < 2) return [];
  const words = n.split(' ');
  return keys.map(k => ({ m: k.m, score: k.name === n ? 4 : k.name.startsWith(n) ? 3 : words.every(w => k.name.split(' ').some(x => x.startsWith(w))) ? 2 : words.every(w => k.all.some(x => x.startsWith(w))) ? 1 : 0 }))
    .filter(k => k.score).sort((a, b) => b.score - a.score || a.m.rank - b.m.rank).slice(0, limit).map(k => k.m);
}
/** Stations stay first when they answer the question ("park" is Park Street); a place goes first when only it does ("fenway park"). */
export function withLandmarks<T extends { name: string }>(q: string, found: T[], marks: T[]): T[] {
  if (!marks.length) return found;
  const n = plain(q);
  const head = found.filter(r => plain(r.name).startsWith(n)).slice(0, 2);
  if (head.some(r => plain(r.name) === n) || !marks.some(r => plain(r.name).startsWith(n))) head.push(...found.filter(r => !head.includes(r)).slice(0, Math.max(0, 2 - head.length)));
  return [...head, ...marks, ...found.filter(r => !head.includes(r))];
}

/** One drawing per kind of place, on a 24 by 24 grid, filled (even-odd: a shape inside a shape is a hole). Drawn for this app. */
export const ICONS: Record<string, string> = {
  museum: 'M12 3 21 8v2H3V8ZM5 11.5h2.6V18H5ZM10.7 11.5h2.6V18h-2.6ZM16.4 11.5H19V18h-2.6ZM3 19.5h18V21H3Z',
  hall: 'M11.3 2h1.4v2.2L16 7.5V10h4v11h-6v-5h-4v5H4V10h4V7.5l3.3-3.3ZM6 12.5v2.5h2v-2.5ZM16 12.5v2.5h2v-2.5Z',
  dome: 'M11.3 2h1.4v2.6A6.5 6.5 0 0 1 18.5 11h-13a6.5 6.5 0 0 1 5.8-6.4ZM5 12.5h14V14H5ZM5.5 15.5h2.4V19H5.5ZM10.8 15.5h2.4V19h-2.4ZM16.1 15.5h2.4V19h-2.4ZM3.5 20h17v1.5h-17Z',
  church: 'M11.3 1.5h1.4v1.6h1.5v1.3h-1.5v1.8L16 11v2l4.5 2.5V21H14v-4a2 2 0 0 0-4 0v4H3.5v-5.5L8 13v-2l3.3-4.8V4.4H9.8V3.1h1.5Z',
  house: 'M12 3 22 11.5 20.7 13 19 11.6V21h-5v-6h-4v6H5v-9.4L3.3 13 2 11.5Z',
  tower: 'M7 21V5l5-3 5 3v16ZM9.3 7v2h1.9V7ZM12.8 7v2h1.9V7ZM9.3 11v2h1.9v-2ZM12.8 11v2h1.9v-2ZM9.3 15v2h1.9v-2ZM12.8 15v2h1.9v-2Z',
  obelisk: 'M12 2l2.2 2.6L15.4 18H8.6L9.8 4.600ZM6.500 19h11v2.500h-11Z',
  tree: 'M12 2a5 5 0 0 1 4.800 3.700A4.600 4.600 0 0 1 16 15h-2.800v6.500h-2.400V15H8a4.600 4.600 0 0 1-.8-9.300A5 5 0 0 1 12 2Z',
  fish: 'M2 12c3-5 9-6.500 13.500-2.500L21 5.500v13l-5.500-4C11 18.500 5 17 2 12ZM7 9.800a1.300 1.300 0 1 0 .01 0Z',
  ship: 'M11 2.500h1.500v2L18 11h-5.500v2.500H21L18.500 19h-13L3 13.500h8V11H5.500L11 6ZM4 20.500h16V22H4Z',
  ball: 'M12 2.500a9.500 9.500 0 1 0 .01 0ZM6.300 6.700c2.800 3 2.800 7.600 0 10.600l-1-1c2.200-2.400 2.200-6.200 0-8.600ZM17.700 6.700l1 1c-2.200 2.400-2.200 6.200 0 8.600l-1 1c-2.800-3-2.800-7.600 0-10.600Z',
  arena: 'M12 5c5.800 0 10 2 10 4.800v5.400C22 18 17.800 20 12 20S2 18 2 15.200V9.800C2 7 6.200 5 12 5ZM12 7c-4.200 0-7.500 1.200-7.500 2.800S7.800 12.600 12 12.600s7.500-1.200 7.500-2.800S16.200 7 12 7Z',
  stage: 'M3 3h18v2H3ZM4 6h6c0 5-2 8.500-6 10ZM20 6h-6c0 5 2 8.500 6 10ZM3 18h18v3H3Z',
  market: 'M4 3h16l2 6a2.500 2.500 0 0 1-3 2.300V21H5v-9.700A2.500 2.500 0 0 1 2 9ZM7.500 13v4h9v-4Z',
  library: 'M2.500 5C6 4 9 4.300 11.300 6v14C9 18.500 6 18.200 2.500 19ZM21.500 5C18 4 15 4.300 12.700 6v14c2.300-1.500 5.300-1.800 8.800-1Z',
  science: 'M9 2.500h6V4h-1v5l5.800 9.500A2 2 0 0 1 18 21.500H6a2 2 0 0 1-1.800-3L10 9V4H9ZM9.800 13 7 17.500h10L14.200 13Z',
  gate: 'M2 4c6 1.500 14 1.500 20 0v3h-2v14h-3.500V10h-9v11H4V7H2Z',
  fort: 'M3 6h3v2.500h3V6h6v2.500h3V6h3v15h-6.500v-4a2.500 2.500 0 0 0-5 0v4H3ZM11.300 1h4.200v3h-3v1.500h-1.200Z',
  beach: 'M12.800 2.300A9 9 0 0 1 21 11h-8.200v7.500h-1.600V11H3a9 9 0 0 1 8.200-8.700ZM2 19c2.500-1 4 1.200 6.500 1s4-1.800 6.500-1 4.500 1 7 0v2.500H2Z',
  paw: 'M12 11c3 0 6 3.500 6 6.500 0 2-1.300 3.500-3 3.500-1.200 0-2-.5-3-.5s-1.800.5-3 .5c-1.700 0-3-1.500-3-3.500C6 14.500 9 11 12 11ZM8.800 3a2 2.800 0 1 0 .01 0ZM15.200 3a2 2.800 0 1 0 .01 0ZM4.300 8a1.900 2.600 0 1 0 .01 0ZM19.700 8a1.900 2.600 0 1 0 .01 0Z',
  kids: 'M11 3a4 4 0 0 1 4 4c0 1-.3 1.800-.8 2.500C18 9.500 20 8.500 21.500 7c.8 7-2.500 12.500-9 12.500-5 0-8.500-2.500-8.500-6 0-2.200 1.400-3.700 3.300-4.300C7 8.500 7 7.800 7 7.500L3.500 7 7.200 5.500A4 4 0 0 1 11 3ZM10.300 5.600a1 1 0 1 0 .01 0Z',
  star: 'M12 2l3 6.700 7.200.8-5.400 4.900 1.500 7.100L12 17.900l-6.300 3.600 1.500-7.100L1.800 9.500 9 8.700Z',
  plane: 'M12 1.500c1 0 1.600 1.500 1.600 3.200v4.100l8.400 5v2l-8.400-2.500v4.400l2.400 1.900v1.600L12 20.300l-4 .9v-1.600l2.400-1.900v-4.400L2 15.800v-2l8.400-5V4.700c0-1.700.6-3.200 1.600-3.200Z',
};
