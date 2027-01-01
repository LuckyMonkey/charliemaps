// The timetable on this phone: fetched in small pieces from the site's own files, only when a trip or a stop is asked about,
// and kept in the browser's storage so it also works with no connection (static/pieces.mjs makes the pieces).
// `version.json` is asked for at most once an hour; everything else is fetched once and never again until it changes.
import type { Raw } from '../../api/src/planner';

export type Version = { feed: { version: string; start: string; end: string }; builtAt: string; base: string; blocks: string[]; days: Record<string, number[]> };
type Block = { trips: Raw['trips']; times: number[] };
type Shelf = Pick<Cache, 'match' | 'put' | 'delete' | 'keys'>;
export const SHELF = 'charlie-timetable';
const CHECK_MS = 3_600_000, RETRY_MS = 60_000;

/** Pieces from storage first, then from the site. Works without storage (a private window): then it only fetches. */
export function timetable(root: string, open: () => Promise<Shelf | null> = () => (typeof caches === 'undefined' ? Promise.resolve(null) : caches.open(SHELF).catch(() => null)), now = () => Date.now()) {
  const url = (file: string) => `${root}data/timetable/${file}`;
  let version: Version | null = null, checkedAt = 0, base: Omit<Raw, 'trips' | 'times'> | null = null;
  let blocks = new Map<number, Block>();

  async function piece<T>(file: string): Promise<T> {
    const shelf = await open(), kept = await shelf?.match(url(file)).catch(() => undefined);
    if (kept) return kept.json();
    const r = await fetch(url(file));
    if (!r.ok) throw Object.assign(new Error(`${file}: ${r.status}`), { status: r.status });
    await shelf?.put(url(file), r.clone()).catch(() => undefined); // a full phone still gets its answer
    return r.json();
  }

  /** The newest version we can reach. Without a connection: the one kept. A new one is used at once, and the old pieces go. */
  async function check(force = false): Promise<Version> {
    if (version && !force && now() - checkedAt < CHECK_MS) return version;
    const shelf = await open();
    let next: Version | null = null;
    try {
      const r = await fetch(url('version.json'), { cache: 'no-cache' });
      if (!r.ok) throw new Error(String(r.status));
      const copy = r.clone();
      next = await r.json() as Version;
      await shelf?.put(url('version.json'), copy).catch(() => undefined);
      checkedAt = now();
    } catch {
      next = version ?? await shelf?.match(url('version.json')).then(r => r?.json()).catch(() => null) ?? null;
      checkedAt = now() - CHECK_MS + RETRY_MS;
    }
    if (!next) throw new Error('no timetable, and no connection');
    if (version?.base !== next.base || version.blocks.join() !== next.blocks.join()) {
      base = null; blocks = new Map();
      const keep = new Set([next.base, ...next.blocks, 'version.json'].map(url));
      for (const k of await shelf?.keys().catch(() => []) ?? []) if (!keep.has(k.url)) await shelf!.delete(k).catch(() => false);
    }
    return (version = next);
  }

  /** The timetable with (at least) the trips of these dates, or the same object as last time when nothing was added. */
  let whole: Raw | null = null, held = '';
  async function days(dates: string[], again = true): Promise<Raw> {
    const v = await check();
    const want = new Set(dates.flatMap(d => v.days[d] ?? []));
    try {
      const need = [...want].filter(b => !blocks.has(b));
      const [b, ...got] = await Promise.all([base ?? piece<NonNullable<typeof base>>(v.base), ...need.map(n => piece<Block>(v.blocks[n]))]);
      if (version !== v) return days(dates, again); // the version changed while we waited
      base = b; need.forEach((n, i) => blocks.set(n, got[i]));
    } catch (e) {
      // A piece that is gone: the site has a newer timetable than we thought.
      if (again && (e as { status?: number }).status === 404) { await check(true); return days(dates, false); }
      throw e;
    }
    const key = `${v.base}|${[...blocks.keys()].sort((x, y) => x - y)}`;
    if (whole && key === held) return whole;
    const trips: Raw['trips'] = { id: [], route: [], service: [], pattern: [], headsign: [], start: [] }, stay: string[] = [], times: number[] = [];
    for (const p of blocks.values()) {
      for (let i = 0; i < p.trips.id.length; i++) stay.push(p.trips.stay?.[i] ?? ''); // not in a block kept from before this column existed
      for (const k of Object.keys(trips) as Exclude<keyof Raw['trips'], 'stay'>[]) for (const x of p.trips[k]) (trips[k] as (string | number)[]).push(x);
      for (const x of p.times) times.push(x);
    }
    held = key;
    return (whole = { ...base, trips: { ...trips, stay }, times });
  }
  return { days, check };
}
