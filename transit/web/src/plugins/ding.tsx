import { useEffect, useState } from 'react';
import { tripAlerts } from './alerts';
import { loadActiveTrip } from './activetrip';
import { cancelPush, chime, disableDing, dingWanted, enableDing, planPush, pushSupported, type DingState } from './notify';
import type { Itinerary } from './planner';
import { NOTE_ICON } from '../backend';

const clock = (t: number) => new Date(t * 1000).toLocaleTimeString([], { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' });
function localNote(title: string, body: string, tag: string) {
  if (!('Notification' in window) || Notification.permission !== 'granted' || !document.hidden) return;
  navigator.serviceWorker?.ready.then(r => r.showNotification(title, { body, tag, icon: NOTE_ICON })).catch(() => {});
}

/** The Go screen's "Ding me" button: plans this trip's alerts (leave in 5, time to go, get off soon) and rings them. */
export function TripDing({ it, leave, tripKey }: { it: Itinerary; leave: number; tripKey: string }) {
  const [state, setState] = useState<DingState>(() => !dingWanted() ? 'off' : pushSupported() && Notification.permission === 'granted' ? 'push' : 'app');
  const on = state !== 'off';
  const leaveMin = Math.round(leave / 60) * 60; // re-plan only when the leave time really moves
  useEffect(() => {
    if (!on) return;
    const now = Date.now() / 1000, alerts = tripAlerts(it.legs, leaveMin, now, clock);
    let pushed = false, alive = true;
    if (state === 'push') void planPush(tripKey, alerts).then(ok => { pushed = ok; if (!ok && alive) setState('app'); });
    const timers = alerts.map(a => window.setTimeout(() => { chime(); if (!pushed) localNote(a.title, a.body, a.tag); }, Math.max(0, (a.at - now) * 1000)));
    return () => { alive = false; timers.forEach(clearTimeout); };
  }, [on, state, leaveMin, tripKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { // the trip ended or was cancelled: drop its alerts on the server too
    const ended = () => { if (!loadActiveTrip(Math.floor(Date.now() / 1000))) cancelPush(tripKey); };
    window.addEventListener('cm-active-trip', ended);
    return () => window.removeEventListener('cm-active-trip', ended);
  }, [tripKey]);
  const label = state === 'off' ? '🔔 Ding me' : '🔔 Dings on';   // 'app open' is said by the note and the title, so the button stays one line
  return <>
    <button className="k-back cm-ding" aria-pressed={on} title={state === 'push' || state === 'off' ? undefined : 'Dings ring while Charlie Maps is open'} onClick={async () => { if (on) { disableDing(); setState('off'); } else setState(await enableDing()); }}>{label}</button>
    {state === 'install' && <p className="cm-ding-note">To ring your iPhone when Charlie Maps is closed: Share → Add to Home Screen, open it from there, then tap Ding me.</p>}
    {state === 'denied' && <p className="cm-ding-note">Notifications are blocked for this site in your phone's settings. Charlie Maps still dings while it is open.</p>}
  </>;
}
