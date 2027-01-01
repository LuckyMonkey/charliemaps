// Where the page's data comes from. Here: the Charlie Maps server, by plain fetch. The static build (static/, see
// docs/STATIC-PAGES.md) swaps this file for static/backend.ts, which answers the same requests inside the browser.

/** True in the static build: no server, no sign-in, everything personal stays in this browser. */
export const LOCAL_ONLY: boolean = false;
export const NOTE_ICON = 'https://go.fridge.run/assets/touch/transit-192.png';
export const request = (url: string, init?: RequestInit): Promise<Response> => fetch(url, init);
