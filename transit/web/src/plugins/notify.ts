/** Trip dings: a friendly two-note chime in the app, and phone notifications by Web Push when it is closed.
 *  Push needs a signed-in member and a browser that allows it (on iPhone: Charlie Maps added to the Home Screen).
 *  Without push, the app still dings while it is open. The choice is kept on this device only. */
import { getJson, writeJson } from './api';
import type { TripAlert } from './alerts';

const KEY = 'charliemaps.ding';
export const dingWanted = () => { try { return localStorage.getItem(KEY) === '1'; } catch { return false; } };
const want = (on: boolean) => { try { on ? localStorage.setItem(KEY, '1') : localStorage.removeItem(KEY); } catch { /* private mode */ } };
export const pushSupported = () => typeof navigator !== 'undefined' && 'serviceWorker' in navigator && typeof window !== 'undefined' && 'PushManager' in window && 'Notification' in window;
/** iPhone Safari only allows notifications for a web app opened from the Home Screen. */
export const iosNeedsInstall = () => /iP(hone|ad|od)/.test(navigator.userAgent) && !(navigator as { standalone?: boolean }).standalone && !matchMedia('(display-mode: standalone)').matches;

/** The chime: two soft bell notes, like a tram's "ding ding". */
export function chime() {
  try {
    const A = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ac = new A(), t0 = ac.currentTime + 0.02;
    [[1318.5, 0], [1046.5, 0.32]].forEach(([f, d]) => {
      for (const [mul, vol] of [[1, 0.22], [2.76, 0.05]]) {
        const o = ac.createOscillator(), g = ac.createGain();
        o.type = 'sine'; o.frequency.value = f * mul;
        g.gain.setValueAtTime(0, t0 + d); g.gain.linearRampToValueAtTime(vol, t0 + d + 0.008); g.gain.exponentialRampToValueAtTime(0.0001, t0 + d + 1.1);
        o.connect(g).connect(ac.destination); o.start(t0 + d); o.stop(t0 + d + 1.2);
      }
    });
    setTimeout(() => void ac.close(), 2000);
  } catch { /* no audio here */ }
}

function key(b64: string) {
  const s = atob(b64.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (b64.length % 4)) % 4));
  return Uint8Array.from(s, c => c.charCodeAt(0));
}
async function subscription(): Promise<PushSubscription> {
  const reg = await navigator.serviceWorker.register(new URL('sw.js', document.baseURI).pathname, { scope: new URL('./', document.baseURI).pathname });
  await navigator.serviceWorker.ready;
  const had = await reg.pushManager.getSubscription();
  if (had) return had;
  const { key: k } = await getJson<{ key: string }>('api/push/key');
  return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key(k) });
}

export type DingState = 'off' | 'push' | 'app' | 'denied' | 'install';
/** Turn dings on (from a tap). 'push' rings the phone when closed; 'app' only while the app is open. */
export async function enableDing(): Promise<DingState> {
  want(true);
  chime();
  if (!pushSupported()) return iosNeedsInstall() ? 'install' : 'app';
  const p = await Notification.requestPermission();
  if (p !== 'granted') return 'denied';
  try { await subscription(); return 'push'; } catch { return 'app'; }
}
export function disableDing() { want(false); void writeJson('api/push/cancel', 'POST', {}).catch(() => {}); }

/** Send this trip's alerts to the server (replaces any earlier plan for it). False when only the app can ding. */
export async function planPush(trip: string, alerts: TripAlert[]): Promise<boolean> {
  if (!pushSupported() || Notification.permission !== 'granted') return false;
  try {
    const sub = (await subscription()).toJSON();
    await writeJson('api/push/plan', 'POST', { sub, trip, alerts });
    return true;
  } catch { return false; }
}
export function cancelPush(trip?: string) { void writeJson('api/push/cancel', 'POST', trip ? { trip } : {}).catch(() => {}); }
