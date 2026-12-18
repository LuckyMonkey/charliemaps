// The page's plugins: panels in the side sheet and whole map views (the geographic map, the T map). App owns the
// state and hands every plugin the same context; a plugin registers itself and needs no change to App.
import type { ComponentType } from 'react';
import type { Layer, Network } from '../data';
import type { Trace, Vehicle } from '../MapView';

/** A place for From/To: a station, a stop, or a position ("ll:lat,lon"). */
export type PlaceRef = { id: string; name: string; kind: 'station' | 'stop' | 'point'; detail?: string };
export type Me = { signedIn: boolean; handle?: string; name?: string };

export type PluginSelection = { line: string | null; station: string | null; a: PlaceRef | null; b: PlaceRef | null };

export type PluginActions = {
  /** set From and To together (null clears one) */
  setPlaces: (a: PlaceRef | null, b: PlaceRef | null) => void;
  openLine: (id: string) => void;
  /** Choose From ('a') or To ('b') by tapping a station or a line on the map. */
  pickOnMap: (k: 'a' | 'b') => void;
  toggleLayer: (layer: Layer) => void;
};

export type PluginContext = {
  net: Network;
  sel: PluginSelection;
  actions: PluginActions;
  me: Me | null;
  layers: Set<Layer>;
  alerted: Record<string, number>;
  vehicles: { live: boolean; asOf: number | null; list: Vehicle[] };
  /** draw on the geographic map */
  map: { traces: (t: Trace[]) => void; fit: (box: [number, number, number, number]) => void };
};

export type MapViewPlugin = { id: string; title: string; component: ComponentType<PluginContext & { onStation: (id: string) => void }> };
export type WebPlugin = {
  id: string;
  title: string;
  order: number;
  icon?: string;
  panel?: ComponentType<PluginContext>;
  view?: MapViewPlugin;
};

const items: WebPlugin[] = [];

export function registerPlugin(plugin: WebPlugin): void {
  const at = items.findIndex(item => item.id === plugin.id);
  if (at >= 0) items[at] = plugin;
  else items.push(plugin);
  items.sort((a, b) => a.order - b.order);
}

export function plugins(): readonly WebPlugin[] { return items; }
