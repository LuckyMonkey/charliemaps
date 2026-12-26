// Original wall motifs inspired by the public art named by each MBTA station page.
// These are deliberately tiny SVG patterns, not copies of station photography or artwork.
export type StationArt = { pattern: string; credit: string; url: string };
export const stationArt: Record<string, StationArt> = {
  'place-aqucl': { pattern: '<path d="M1 12q5-8 10 0t10 0q-5 8-10 0t-10 0Z" fill="#244b63"/><path d="M1 21q5-6 10 0t10 0" stroke-width="2.8"/><circle cx="7" cy="10" r="1.2" fill="#aeb9c2"/>', credit: 'Art: Aquarium sea-life tile mural', url: 'https://www.mbta.com/stops/place-aqucl' },
  'place-state': { pattern: '<path d="M0 18h24M3 6l4 4 4-7 5 8 5-5"/><circle cx="6" cy="5" r="1.5"/>', credit: 'Art: State station public art', url: 'https://www.mbta.com/stops/place-state' },
  'place-pktrm': { pattern: '<path d="M2 3h20v18H2zM2 8h20M8 3v18M16 3v18"/><circle cx="12" cy="13" r="2"/>', credit: 'Art: Park Street station public art', url: 'https://www.mbta.com/stops/place-pktrm' },
  'place-sstat': { pattern: '<path d="M0 18l6-12 6 12 6-12 6 12M2 4h20"/><circle cx="12" cy="8" r="2"/>', credit: 'Art: South Station public art', url: 'https://www.mbta.com/stops/place-sstat' },
  'place-north': { pattern: '<path d="M2 19h20M5 19V7h4v12M15 19V4h4v15M4 7h6M14 4h6"/><circle cx="12" cy="11" r="2"/>', credit: 'Art: North Station public art', url: 'https://www.mbta.com/stops/place-north' },
  'place-gover': { pattern: '<path d="M2 19h20M5 19V9h14v10M8 9V5h8v4M3 5h18"/><circle cx="12" cy="14" r="2"/>', credit: 'Art: Government Center station public art', url: 'https://www.mbta.com/stops/place-gover' },
};

/** A repeating user-space tile: at the default 560-unit scene fit it repeats about every 28 screen pixels. */
export function stationPattern(id: string): string {
  const art = stationArt[id];
  if (!art) return '';
  const tagged = art.pattern.replace(/<(path|circle)(?=\s|>)/g, '<$1 data-kind="art"');
  return `<pattern id="cm-art-${id}" width="28" height="28" patternUnits="userSpaceOnUse" viewBox="0 0 24 24" preserveAspectRatio="none" fill="none" stroke="#123b53" stroke-width="3.2" opacity=".96">${tagged}</pattern>`;
}
