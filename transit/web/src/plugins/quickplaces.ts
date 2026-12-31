/** The stations offered before anything is typed: the person's own places first, then the busiest ones.
 *  "Busiest" is the MBTA's fare gate count (tools/build-popular.py); a person's own places never leave their phone. */
export type Quick = { id: string; name: string; kind: 'station' | 'stop' | 'point' };
export type Used = Quick & { n?: number };

/** Choosing a place again counts it and moves it to the front; the list stays short. */
export function useAgain(list: Used[], p: Used, keep = 20): Used[] {
  const old = list.find(x => x.id === p.id);
  return [{ ...p, n: (old?.n ?? (old ? 1 : 0)) + 1 }, ...list.filter(x => x.id !== p.id)].slice(0, keep);
}

/** Most used first; among equals the one used last. */
export const byUse = (list: Used[]): Used[] => list.map((p, i) => ({ p, i })).sort((a, b) => (b.p.n ?? 1) - (a.p.n ?? 1) || a.i - b.i).map(x => x.p);

export function quickPlaces({ saved, used, learned, popular, station, not = [], yours = 6, total = 10 }: {
  saved: Quick[]; used: Used[]; learned: string[]; popular: string[]; station: (id: string) => Quick | undefined;
  not?: (string | undefined)[]; yours?: number; total?: number;
}): { yours: Quick[]; busy: Quick[] } {
  const seen = new Set(not.filter(Boolean));
  const take = (from: (Quick | undefined)[], most: number) => {
    const out: Quick[] = [];
    for (const p of from) if (p && out.length < most && !seen.has(p.id)) { seen.add(p.id); out.push({ id: p.id, name: p.name, kind: p.kind }); }
    return out;
  };
  const own = take([...saved, ...byUse(used), ...learned.map(station)], yours);
  return { yours: own, busy: take(popular.map(station), total - own.length) };
}
