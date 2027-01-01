// The ride card (owner 2026-12-19, from a photo of the screen inside an Orange Line car): while you are aboard a ride
// of your trip and the phone knows where it is, Go shows the train's own screen as a live header card: THIS IS /
// NEXT STOP and the station, a band in the line's colour, the connections there, and a black marquee reading the
// announcement. Your position never leaves the phone: it is only compared with the stops of the trip you opened.
import { inkOn } from '../ink';
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { Network } from '../data';
import { connections, fittingPills, vehicleWord } from './ridehelpers';
import type { RideLeg } from './planner';
import type { RidePhase } from './ridestate';
import { BusRide } from './busride';
import { doorSide, doorWords } from './doors';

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

/** `last`: nothing to ride after this one. `stays`: the vehicle goes on as the next part of the trip, and so do you. */
export type Aboard = { leg: RideLeg; last: boolean; stays?: boolean };


export function RideCard({ net, aboard, phase, demo: _demo = false, eta }: { net: Network; aboard: Aboard; phase: RidePhase; demo?: boolean; eta?: string }) {
  void _demo;
  const { leg, last, stays } = aboard;
  const idx = phase.stopIndex;
  const stop = leg.stops[idx];
  const pills = useMemo(() => connections(net, stop.id, leg), [net, stop.id, leg]);
  const step = !!net.stationById.get(stop.id)?.acc;
  const nameRef = useRef<HTMLDivElement>(null);
  const measureRef = useRef<HTMLDivElement>(null);
  const [shownCount, setShownCount] = useState(pills.length);
  useEffect(() => {
    const el = measureRef.current; if (!el || !el.parentElement) return;
    const measure = () => { const spans = Array.from(el.children) as HTMLElement[]; const widths = spans.slice(0, -1).map(x => x.getBoundingClientRect().width); const gap = parseFloat(getComputedStyle(el).gap) || 0; const style = getComputedStyle(el.parentElement!); const available = el.parentElement!.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight); setShownCount(fittingPills(widths, available, gap, spans.at(-1)?.getBoundingClientRect().width ?? 0)); };
    measure(); const ro = new ResizeObserver(measure); ro.observe(el.parentElement); return () => ro.disconnect();
  }, [pills]);
  useEffect(() => {
    const el = nameRef.current; if (!el) return;
    const fit = () => { const b = el.querySelector('b'); if (!b) return; b.style.fontSize = '7.3cqw'; const scale = Math.max(.6, Math.min(1, el.clientWidth / (b.scrollWidth || 1))); b.style.fontSize = `${scale * 7.3}cqw`; };
    fit(); const ro = new ResizeObserver(fit); ro.observe(el); return () => ro.disconnect();
  }, [stop.name, step]);
  const name = stop.name;
  const heading = phase.phase === 'this-is' ? 'THIS IS' : phase.phase === 'approaching' ? 'APPROACHING' : 'NEXT STOP';
  if (vehicleWord(leg) === 'bus') return <BusRide leg={leg} stop={stop} phase={phase} frequent={!!net.lineById.get(leg.route)?.frequent} eta={eta} />;
  const yours = idx === leg.stops.length - 1;
  const terminus = !stays && !!leg.headsign && leg.headsign.toLowerCase().startsWith(name.toLowerCase());
  const band = yours ? (stays ? 'STAY ON' : last ? 'YOUR STOP' : 'CHANGE HERE') : terminus ? 'LAST STOP' : leg.headsign ? `TO ${leg.headsign.toUpperCase()}` : '';
  const bus = leg.mode === 'bus';
  // the side the doors open at the station on the screen (trains only; nothing when not known well enough)
  const doors = bus ? null : doorSide(leg.route, leg.stops[idx - 1]?.id, stop.id);
  const others = pills.filter(p => p.bg !== '#FFC72C'), buses = pills.filter(p => p.bg === '#FFC72C');
  const shown = pills.slice(0, shownCount);
  const said = [
    `${heading}: ${name}.`,
    terminus ? 'This is the last stop.' : '',
    yours ? (stays ? `Stay on the ${vehicleWord(leg)}. It continues from here.` : last ? 'This is your stop.' : 'Change here for the next part of your trip.') : '',
    pills.length ? `Connections: ${[...others, ...buses].slice(0, 8).map(p => buses.includes(p) ? `bus ${p.label}` : p.label).join(', ')}.` : '',
    leg.headsign && !terminus ? `This ${vehicleWord(leg)} goes to ${leg.headsign}.` : '',
    doors ? doorWords[doors].said : '',
  ].filter(Boolean).join(' ');
  return (
    <section className={`cm-ride ph-${phase.phase}`} aria-label={`${heading} ${name}`}
      style={{ '--band': bus ? '#FFC72C' : leg.color, '--band-ink': bus ? '#000' : inkOn(leg.color) } as CSSProperties}>
      <div className="cm-ride-head">
        <div ref={nameRef} className="cm-ride-change"><small>{heading}</small><b aria-live="polite">{name}</b></div>
        {step && <svg className="cm-ride-step" viewBox="0 0 24 24" role="img" aria-label="Step-free access"><circle cx="11" cy="3.6" r="2.1" fill="currentColor" />
          <path d="M10.2 7.2v6.1h5.3l2.4 5.6 2.2-.9M10.2 10.2h4.6M7.6 10.4a5.6 5.6 0 1 0 8.1 6.9" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" /></svg>}
      </div>
      <div className="cm-ride-band">{doors && <span className="cm-ride-doors">{doorWords[doors].band}</span>}<span>{band}</span></div>
      <div className="cm-ride-body">
        {pills.length > 0 && <>
          <small>CONNECTIONS</small>
          <div className="cm-ride-pills">
            {shown.map(p => <span key={p.key} style={{ background: p.bg, color: p.ink }}>{p.label}</span>)}
            {pills.length > shown.length && <span className="more">+{pills.length - shown.length}</span>}
          </div>
          <div className="cm-ride-pills cm-ride-measure" ref={measureRef} aria-hidden="true">{pills.map(p => <span key={p.key}>{p.label}</span>)}<span>+{pills.length}</span></div>
        </>}
      </div>
      <div className="cm-ride-marquee" aria-hidden="true"><div><span>{said}</span><span>{said}</span></div></div>
    </section>
  );
}
