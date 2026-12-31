// Playtests (fridge-go docs/playtests/CONTRACT.md): a test may end by itself when a trip is opened. go.fridge.run shows
// the app in a frame and listens; anywhere else nobody does, and nothing changes. No place or time is ever sent.
import { dateFor } from './when.ts';

export const GO = 'https://go.fridge.run';

/** What to say when a trip card is opened: a trip on a day the person picked is its own event. */
export function tripOpened(when: { mode: string; date?: string }, now: number): { fridgePlaytest: 'event'; name: string } {
  const other = when.mode !== 'now' && !!when.date && when.date !== dateFor(now);
  return { fridgePlaytest: 'event', name: other ? 'trip-other-day' : 'trip-opened' };
}
