// The ride card (owner 2026-12-19, from a photo of the screen inside an Orange Line car): while you are aboard a ride
// of your trip and the phone knows where it is, Go shows the train's own screen as a live header card: THIS IS /
// NEXT STOP and the station, a band in the line's colour, the connections there, and a black marquee reading the
// announcement. Your position never leaves the phone: it is only compared with the stops of the trip you opened.
import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import type { Line, Network } from '../data';
import { getJson } from './api';
import type { RideLeg } from './planner';
import type { RidePhase } from './ridestate';
import { BusRide } from './busride';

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

export type Aboard = { leg: RideLeg; last: boolean };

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

export function RideCard({ net, aboard, phase, demo = false, eta }: { net: Network; aboard: Aboard; phase: RidePhase; demo?: boolean; eta?: string }) {
  const { leg, last } = aboard;
  const idx = phase.stopIndex;
  const stop = leg.stops[idx];
  const pills = useMemo(() => connections(net, stop.id, leg), [net, stop.id, leg]);
  const [step, setStep] = useState<boolean | null>(null);
  useEffect(() => {
    let alive = true;
    setStep(null);
    if (demo) return;
    getJson<{ accessible?: boolean }>(`api/stations/${encodeURIComponent(stop.id)}`).then(d => { if (alive) setStep(!!d.accessible); }).catch(() => undefined);
    return () => { alive = false; };
  }, [stop.id, demo]);
  const name = stop.name;
  const heading = phase.phase === 'this-is' ? 'THIS IS' : phase.phase === 'approaching' ? 'APPROACHING' : 'NEXT STOP';
  if (leg.mode === 'bus' || leg.mode === 'shuttle' || leg.shuttle) return <BusRide leg={leg} stop={stop} phase={phase} frequent={!!net.lineById.get(leg.route)?.frequent} eta={eta} />;
  const yours = idx === leg.stops.length - 1;
  const terminus = !!leg.headsign && leg.headsign.toLowerCase().startsWith(name.toLowerCase());
  const band = yours ? (last ? (phase.phase === 'this-is' ? 'GET OFF HERE' : 'YOUR STOP') : 'CHANGE HERE') : terminus ? 'LAST STOP' : leg.headsign ? `TO ${leg.headsign.toUpperCase()}` : '';
  const bus = leg.mode === 'bus';
  // lines other than buses always show (Haverhill at Malden Center); buses fill the rest, buses first like the screen
  const others = pills.filter(p => p.bg !== '#FFC72C'), buses = pills.filter(p => p.bg === '#FFC72C');
  const shown = [...buses.slice(0, Math.max(0, 7 - others.length)), ...others];
  const said = [
    `${heading}: ${name}.`,
    terminus ? 'This is the last stop.' : '',
    yours ? (last ? 'This is your stop.' : 'Change here for the next part of your trip.') : '',
    pills.length ? `Connections: ${[...others, ...buses].slice(0, 8).map(p => buses.includes(p) ? `bus ${p.label}` : p.label).join(', ')}.` : '',
    leg.headsign && !terminus ? `This ${bus ? 'bus' : 'train'} goes to ${leg.headsign}.` : '',
  ].filter(Boolean).join(' ');
  return (
    <section className={`cm-ride ph-${phase.phase}`} aria-label={`${heading} ${name}`}
      style={{ '--band': bus ? '#FFC72C' : leg.color, '--band-ink': bus ? '#000' : leg.text || '#fff' } as CSSProperties}>
      <div className="cm-ride-head">
        {eta && <small className="cm-card-eta">{eta}</small>}
        <div key={`${phase.phase}-${idx}`} className="cm-ride-change"><small>{heading}</small><b aria-live="polite">{name}</b></div>
        {step && <svg className="cm-ride-step" viewBox="0 0 24 24" role="img" aria-label="Step-free access"><circle cx="11" cy="3.6" r="2.1" fill="currentColor" />
          <path d="M10.2 7.2v6.1h5.3l2.4 5.6 2.2-.9M10.2 10.2h4.6M7.6 10.4a5.6 5.6 0 1 0 8.1 6.9" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" /></svg>}
      </div>
      <div className="cm-ride-band"><span>{band}</span></div>
      <div className="cm-ride-body">
        <small className="cm-ride-source">{phase.sure ? '' : 'Possibly aboard · '}{phase.source === 'schedule' ? 'Estimated, no signal' : phase.source === 'train' ? 'Train report' : 'GPS'}</small>
        <small className="cm-ride-left">{Math.max(0, leg.stops.length - 1 - idx)} stop{Math.max(0, leg.stops.length - 1 - idx) === 1 ? '' : 's'} left</small>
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
