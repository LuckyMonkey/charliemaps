// Which bus plugins are on, and their data. Nothing is asked for until a plugin is switched on or the list is opened.
// Each plugin loads and fails by itself.
import { BadPlugin, PLUGIN_ID, readIndex, readManifest, readMap, readTimes, type Manifest, type PluginMap, type Times } from './format.ts';

export const KEY = 'charliemaps.bus-plugins';
type Keep = Pick<Storage, 'getItem' | 'setItem'>;
type Get = (path: string) => Promise<unknown>;

/** The ids kept on this phone. A damaged record is an empty one. */
export function savedIds(keep: Pick<Storage, 'getItem'>): string[] {
  try {
    const v = JSON.parse(keep.getItem(KEY) ?? '[]');
    return Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string' && PLUGIN_ID.test(x)))].slice(0, 60) : [];
  } catch { return []; }
}

export type Loaded = { manifest: Manifest; map: PluginMap };
export type State = { on: boolean; busy: boolean; error: string | null; loaded: Loaded | null };
const OFF: State = { on: false, busy: false, error: null, loaded: null };
export const sentence = (e: unknown) => (e instanceof BadPlugin ? 'Its data is damaged, so it is not shown.' : 'It could not be loaded. Check your connection and try again.');

export class BusPlugins {
  private states = new Map<string, State>();
  private times = new Map<string, Promise<Times>>();
  private list: Promise<Manifest[]> | null = null;
  private watchers = new Set<() => void>();
  private get: Get;
  private keep: Keep;
  version = 0;
  constructor(get: Get, keep: Keep) {
    this.get = get; this.keep = keep;
    for (const id of savedIds(keep)) this.states.set(id, { ...OFF, on: true });
  }

  watch = (f: () => void) => { this.watchers.add(f); return () => { this.watchers.delete(f); }; };
  state(id: string): State { return this.states.get(id) ?? OFF; }
  get ids(): string[] { return [...this.states].filter(([, s]) => s.on).map(([id]) => id); }
  get shown(): Loaded[] { return [...this.states.values()].flatMap(s => (s.on && s.loaded ? [s.loaded] : [])); }

  private set(id: string, next: Partial<State>) {
    this.states.set(id, { ...this.state(id), ...next });
    this.version++;
    for (const f of this.watchers) { try { f(); } catch { /* one listener must not stop the others */ } }
  }
  private save() { try { this.keep.setItem(KEY, JSON.stringify(this.ids)); } catch { /* private mode */ } }

  /** The switches: one small file, asked for when the list is opened. */
  index(): Promise<Manifest[]> {
    this.list ??= this.get('index.json').then(readIndex);
    this.list.catch(() => { this.list = null; });
    return this.list;
  }

  /** Load the plugins that were left on. */
  async start(): Promise<void> { await Promise.all(this.ids.map(id => this.load(id))); }

  async turn(id: string, on: boolean): Promise<void> {
    if (!PLUGIN_ID.test(id)) return;
    if (!on) { this.set(id, OFF); for (const k of [...this.times.keys()]) if (k.startsWith(`${id}/`)) this.times.delete(k); this.save(); return; }
    this.set(id, { on: true });
    this.save();
    await this.load(id);
  }

  private async load(id: string): Promise<void> {
    if (this.state(id).busy || this.state(id).loaded) return;
    this.set(id, { busy: true, error: null });
    try {
      const manifest = readManifest(await this.get(`${id}/manifest.json`), id);
      const map = readMap(await this.get(`${id}/map.json?v=${encodeURIComponent(manifest.data.version)}`), manifest);
      if (this.state(id).on) this.set(id, { busy: false, loaded: { manifest, map } }); // switched off meanwhile: forget it
      else this.set(id, OFF);
    } catch (e) {
      if (this.state(id).on) this.set(id, { busy: false, error: sentence(e) }); else this.set(id, OFF);
    }
  }

  /** The timetable files of the routes at one stop, each asked for once. A route whose file is bad is named in `missing`. */
  async timesAt(p: Loaded, stop: number): Promise<{ times: Map<number, Times>; missing: number[] }> {
    const { manifest: m, map } = p, out = new Map<number, Times>(), missing: number[] = [];
    if (!m.data.times) return { times: out, missing };
    await Promise.all(map.routes.map(async (r, i) => {
      if (!r.stops.includes(stop)) return;
      const key = `${m.id}/times-${i}.json?v=${encodeURIComponent(m.data.version)}`;
      let t = this.times.get(key);
      if (!t) { t = this.get(key).then(raw => readTimes(raw, m, map, i)); this.times.set(key, t); }
      try { out.set(i, await t); } catch { this.times.delete(key); missing.push(i); }
    }));
    return { times: new Map([...out].sort((a, b) => a[0] - b[0])), missing };
  }
}
