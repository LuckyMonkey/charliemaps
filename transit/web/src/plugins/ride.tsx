// The ride card (owner 2026-12-19, from a photo of the screen inside an Orange Line car): while you are aboard a ride
// of your trip and the phone knows where it is, Go shows the train's own screen as a live header card: THIS IS /
// NEXT STOP and the station, a band in the line's colour, the connections there, and a black marquee reading the
// announcement. Your position never leaves the phone: it is only compared with the stops of the trip you opened.
import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import type { Line, Network } from '../data';
import { getJson } from './api';
import type { Itinerary, RideLeg } from './planner';

type Fix = { lat: number; lon: number; acc: number; at: number };

/** The phone's position while `on` (Go is open and the trip has a ride); nothing is asked for otherwise. */
export function useGps(on: boolean) {
  const [fix, setFix] = useState<Fix | null>(null);
  useEffect(() => {
    if (!on || !('geolocation' in navigator)) return;
    const id = navigator.geolocation.watchPosition(
      p => setFix({ lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy || 50, at: Date.now() }),
      () => undefined,
      { enableHighAccuracy: true, maximumAge: 15_000, timeout: 30_000 },
    );
    return () => navigator.geolocation.clearWatch(id);
  }, [on]);
  return fix;
}

export type Aboard = { leg: RideLeg; last: boolean; at: number | null; next: number | null };

/** Which ride of the trip you are on, and where along it: at a stop (within ~100 m), or between two. The card is shown
 *  only when the live position can be trusted (owner: "only if the live GPS is correct"): a fix under a minute old,
 *  150 m accuracy or better, on the track of a ride that is running now. Otherwise null, and Go stays as it was. */
export function whereAboard(it: Itinerary, fix: Fix | null, now: number): Aboard | null {
  if (!fix || Date.now() - fix.at > 60_000 || fix.acc > 150) return null;
  const c = Math.cos(fix.lat * Math.PI / 180), M = 111_320;
  const xy = (p: { lat: number; lon: number }) => [p.lon * M * c, p.lat * M] as const;
  const [px, py] = xy(fix);
  const rides = it.legs.filter((l): l is RideLeg => l.kind === 'ride' && l.stops.length > 1);
  let best: { score: number; d: number; leg: RideLeg; i: number; da: number; db: number } | null = null;
  for (const leg of rides) {
    if (now < leg.dep - 600 || now > leg.arr + 900) continue; // only the ride that is running now (with room for delays)
    for (let i = 0; i < leg.stops.length - 1; i++) {
      const [ax, ay] = xy(leg.stops[i]), [bx, by] = xy(leg.stops[i + 1]);
      const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy || 1;
      const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
      const d = Math.hypot(ax + t * dx - px, ay + t * dy - py), seg = Math.sqrt(len2);
      if (!best || d < best.score) best = { score: d, d, leg, i, da: t * seg, db: (1 - t) * seg };
    }
  }
  if (!best || best.d > Math.max(150, fix.acc)) return null;
  const near = Math.max(90, Math.min(fix.acc, 180));
  const n = best.leg.stops.length;
  const at = best.da <= near ? best.i : best.db <= near ? best.i + 1 : null;
  const next = at === null ? best.i + 1 : at + 1 < n ? at + 1 : null;
  return { leg: best.leg, last: best.leg === rides[rides.length - 1], at, next };
}

/** whereAboard, believed only once two fixes in a row agree on the ride (no flicker from one stray fix). */
export function useAboard(it: Itinerary, fix: Fix | null, now: number): Aboard | null {
  const raw = whereAboard(it, fix, now);
  const key = raw ? `${raw.leg.trip}|${raw.at ?? 'n' + raw.next}` : '';
  const [seen, setSeen] = useState<{ fix: number; key: string; count: number }>({ fix: 0, key: '', count: 0 });
  useEffect(() => {
    if (!fix || fix.at === seen.fix) return;
    const sameRide = !!raw && seen.key.split('|')[0] === raw.leg.trip;
    setSeen({ fix: fix.at, key, count: raw ? (sameRide ? seen.count + 1 : 1) : 0 });
  }, [fix?.at]); // eslint-disable-line react-hooks/exhaustive-deps
  return raw && seen.count >= 2 && seen.key.split('|')[0] === raw.leg.trip ? raw : null;
}

type Pill = { key: string; label: string; bg: string; ink: string };
/** Connections the way the car's screen lists them: bus numbers, commuter rail lines by name, other lines by name. */
function connections(net: Network, stopId: string, leg: RideLeg): Pill[] {
  const st = net.stationById.get(stopId);
  if (!st) return [];
  const seen = new Set<string>();
  const out: (Pill & { order: number })[] = [];
  for (const li of st.lines) {
    const l: Line = net.lines[li];
    if (l.id === leg.route) continue;
    const fam = l.mode === 'subway' && l.group ? l.group : l.id;
    if (seen.has(fam)) continue;
    seen.add(fam);
    const bus = l.mode === 'bus';
    out.push({
      key: fam, order: bus ? 0 : l.mode === 'rail' ? 2 : l.mode === 'ferry' ? 3 : 1,
      label: bus ? l.short || l.name : l.mode === 'rail' ? l.name.replace(/ Line$/, '') : l.mode === 'subway' && l.group ? (l.groupName || l.name) : l.short && l.mode === 'silver' ? l.short : l.name,
      bg: bus ? '#FFC72C' : l.mode === 'rail' ? '#80276C' : l.color, ink: bus ? '#000' : l.mode === 'rail' ? '#fff' : l.text || '#fff',
    });
  }
  return out.sort((a, b) => a.order - b.order || a.label.localeCompare(b.label, undefined, { numeric: true }));
}

export function RideCard({ net, aboard, source }: { net: Network; aboard: Aboard; source?: string }) {
  const { leg, at, next, last } = aboard;
  const idx = at ?? next ?? leg.stops.length - 1;
  const stop = leg.stops[idx];
  const pills = useMemo(() => connections(net, stop.id, leg), [net, stop.id, leg]);
  const [step, setStep] = useState<boolean | null>(null);
  useEffect(() => {
    let alive = true;
    setStep(null);
    getJson<{ accessible?: boolean }>(`api/stations/${encodeURIComponent(stop.id)}`).then(d => { if (alive) setStep(!!d.accessible); }).catch(() => undefined);
    return () => { alive = false; };
  }, [stop.id]);
  const name = stop.name;
  const yours = idx === leg.stops.length - 1;
  const terminus = !!leg.headsign && leg.headsign.toLowerCase().startsWith(name.toLowerCase());
  const band = yours ? (last ? (at !== null ? 'GET OFF HERE' : 'YOUR STOP') : 'CHANGE HERE') : terminus ? 'LAST STOP' : leg.headsign ? `TO ${leg.headsign.toUpperCase()}` : '';
  const bus = leg.mode === 'bus';
  // lines other than buses always show (Haverhill at Malden Center); buses fill the rest, buses first like the screen
  const others = pills.filter(p => p.bg !== '#FFC72C'), buses = pills.filter(p => p.bg === '#FFC72C');
  const shown = [...buses.slice(0, Math.max(0, 7 - others.length)), ...others];
  const said = [
    at !== null ? `This is: ${name}.` : `Next stop: ${name}.`,
    terminus ? 'This is the last stop.' : '',
    yours ? (last ? 'This is your stop.' : 'Change here for the next part of your trip.') : '',
    pills.length ? `Connections: ${[...others, ...buses].slice(0, 8).map(p => buses.includes(p) ? `bus ${p.label}` : p.label).join(', ')}.` : '',
    leg.headsign && !terminus ? `This ${bus ? 'bus' : 'train'} goes to ${leg.headsign}.` : '',
  ].filter(Boolean).join(' ');
  return (
    <section className="cm-ride" aria-label={at !== null ? `This is ${name}` : `Next stop ${name}`}
      style={{ '--band': bus ? '#FFC72C' : leg.color, '--band-ink': bus ? '#000' : leg.text || '#fff' } as CSSProperties}>
      <div className="cm-ride-head">
        <div><small>{at !== null ? 'THIS IS' : 'NEXT STOP'}</small><b aria-live="polite">{name}</b></div>
        {step && <svg className="cm-ride-step" viewBox="0 0 24 24" role="img" aria-label="Step-free access"><circle cx="11" cy="3.6" r="2.1" fill="currentColor" />
          <path d="M10.2 7.2v6.1h5.3l2.4 5.6 2.2-.9M10.2 10.2h4.6M7.6 10.4a5.6 5.6 0 1 0 8.1 6.9" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" /></svg>}
      </div>
      <div className="cm-ride-band"><span>{band}</span></div>
      <div className="cm-ride-body">
        <small className="cm-ride-source">{source ?? 'by GPS'}</small>
        <small className="cm-ride-left">{Math.max(0, leg.stops.length - 1 - idx)} stop{Math.max(0, leg.stops.length - 1 - idx) === 1 ? '' : 's'} left · arrive {new Date(leg.arr * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</small>
        {shown.length > 0 ? <>
          <small>CONNECTIONS</small>
          <div className="cm-ride-pills">
            {shown.map(p => <span key={p.key} style={{ background: p.bg, color: p.ink }}>{p.label}</span>)}
            {pills.length > shown.length && <span className="more">+{pills.length - shown.length}</span>}
          </div>
        </> : <small className="cm-ride-none">{leg.stops.length - 1 - idx > 0 ? `${leg.stops.length - 1 - idx} more stop${leg.stops.length - 1 - idx > 1 ? 's' : ''} to ${leg.to.name}` : ' '}</small>}
      </div>
      <div className="cm-ride-marquee" aria-hidden="true"><div><span>{said}</span><span>{said}</span></div></div>
    </section>
  );
}
