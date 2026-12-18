import type { ComponentType, ReactNode } from 'react';
import type { Network } from '../data';

export type PluginSelection = {
  line: string | null;
  station: string | null;
  a: { id: string; name: string; kind: 'station' | 'stop' } | null;
  b: { id: string; name: string; kind: 'station' | 'stop' } | null;
};

export type PluginActions = {
  pick: (place: PluginSelection['a']) => void;
  swap: () => void;
  openLine: (id: string) => void;
  toggleLayer: (layer: string) => void;
};

export type PluginContext = { net: Network; sel: PluginSelection; actions: PluginActions };
export type MapViewPlugin = { id: string; title: string; component: ComponentType<{ net: Network }> };
export type WebPlugin = {
  id: string;
  title: string;
  order: number;
  icon?: string;
  panel?: ComponentType<PluginContext>;
  view?: MapViewPlugin;
  mapLayer?: (ctx: { net: Network }) => ReactNode;
};

const items: WebPlugin[] = [];

export function registerPlugin(plugin: WebPlugin): void {
  const at = items.findIndex(item => item.id === plugin.id);
  if (at >= 0) items[at] = plugin;
  else items.push(plugin);
  items.sort((a, b) => a.order - b.order);
}

export function plugins(): readonly WebPlugin[] { return items; }

