// One extra layer on the geographic map, drawn by someone else (the bus plugins, regional/). With none set the map draws,
// answers taps and limits its camera exactly as it does without this file.
import type { FarLand } from './staticLayer';

export type OverlayHit = { kind: 'other'; id: string; name: string; detail: string; pill: string; color: string; text: string; open: () => void };
export type Box = [number, number, number, number];
export type MapOverlay = {
  /** world metres: the camera may go this far */
  box: Box | null;
  /** land beyond the detailed map */
  far: FarLand | null;
  /** world coordinates, under the stations */
  draw: (ctx: CanvasRenderingContext2D, view: Box, scale: number) => void;
  /** screen coordinates, over the stations; `taken` is null while the map moves (keep the last places) */
  labels: (ctx: CanvasRenderingContext2D, toScreen: (x: number, y: number) => [number, number], view: Box, scale: number, taken: number[][] | null) => void;
  hits: (x: number, y: number, radius: number, scale: number) => OverlayHit[];
};

let current: MapOverlay | null = null;
const watchers = new Set<() => void>();
export const overlay = () => current;
export function setOverlay(next: MapOverlay | null): void { current = next; for (const f of watchers) f(); }
export function watchOverlay(f: () => void): () => void { watchers.add(f); return () => { watchers.delete(f); }; }
