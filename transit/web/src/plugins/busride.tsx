import { useEffect, useRef, useState } from 'react';
import { Mark } from '../Brand';
import { LOCAL_ONLY } from '../backend';
import type { RideLeg } from './planner';
import type { Place, RidePhase } from './ridestate';

/** The street scenes are one fixed 420 x 196 picture scaled to the card's width, so a phone and a desktop show the
 *  same street: buildings, bus, sign and walker keep their sizes to each other (owner: "the bus stop proportions are
 *  all fucked because of the responsive scaling"). */
export const SCENE_W = 420;   // x 196 (styles.css .cm-bus-stage)
export function useSceneScale() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current; if (!el) return;
    const fit = () => el.style.setProperty('--s', String(el.clientWidth / SCENE_W));
    fit();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(fit); ro.observe(el); return () => ro.disconnect();
  }, []);
  return ref;
}

/** A few repeated, static SVG shapes; only their enclosing layers are animated. */
export function Street() {
  return <svg viewBox="0 0 600 150" preserveAspectRatio="none" aria-hidden="true">
    <path fill="#d9b9a2" d="M0 140V55l48-29 48 29v85z"/><path fill="#aa6e64" d="M114 140V38h92v102z"/><path fill="#c58a69" d="M220 140V53l54-31 54 31v87z"/><path fill="#b8735d" d="M355 140V25h103v115z"/><path fill="#d7b99c" d="M480 140V56l55-32 55 32v84z"/>
    <g fill="#e9e4d1"><path d="M16 66h20v20H16zm43 0h20v20H59zm71-15h20v20h-20zm35 0h20v20h-20zm-35 34h20v20h-20zm35 0h20v20h-20zm72-18h22v22h-22zm45 0h22v22h-22zm90-27h20v22h-20zm36 0h20v22h-20zm-36 39h20v22h-20zm36 0h20v22h-20zm88-10h22v22h-22zm43 0h22v22h-22z"/></g>
    <g fill="#5b8062"><circle cx="104" cy="93" r="23"/><circle cx="340" cy="95" r="26"/><circle cx="472" cy="96" r="22"/></g><g stroke="#665f53" strokeWidth="4"><path d="M104 100v40m236-40v40m132-40v40M75 140V53m0 0h14m180 87V57m0 0h14m230 83V53m0 0h14"/></g>
  </svg>;
}
/** The stop's sign, drawn to the MBTA's 2024 design (14 in wide, about three times as tall): a yellow half-round head,
 *  black route pills with the destination under each, the frequent-route clock, the tow-zone panel and a yellow foot
 *  with the stop number. It stands still at the kerb; only the bus and the street move. */
export function StopSign({ leg, stop, frequent }: { leg: RideLeg; stop: Place; frequent: boolean }) {
  const fit = (text: string, most: number) => Math.max(8, Math.min(most, 260 / Math.max(1, text.length)));
  const num = stop.id.replace(/^place-/, '');
  return <div className="cm-bus-sign"><div className="cm-bus-plate">
    <div className="cm-bus-dome"><Mark size={30}/></div>
    <div className="cm-bus-signbody">
      <div className="cm-bus-route"><b>{leg.short || leg.routeName}</b>{frequent && <span className="cm-bus-frequent">15</span>}</div>
      <strong className="cm-bus-destination" style={{ fontSize: fit(leg.headsign, 14) }}>{leg.headsign}</strong>
    </div>
    <div className="cm-bus-tow"><span>NO STOPPING</span><span>TOW ZONE</span></div>
    <div className="cm-bus-band"><span>{LOCAL_ONLY ? '' : 'MBTA.COM'}</span><span className="cm-bus-code"><span>BUS STOP #</span>{/^\d{1,6}$/.test(num) ? num : ''}</span></div>
  </div></div>;
}
export function BusRide({ leg, stop, phase, frequent, eta }: { leg: RideLeg; stop: Place; phase: RidePhase; frequent: boolean; eta?: string }) {
  const ref = useRef<HTMLElement>(null), [visible, setVisible] = useState(false);
  useEffect(() => {
    let intersecting = false;
    const update = () => setVisible(intersecting && !document.hidden);
    if (typeof IntersectionObserver === 'undefined') { intersecting = true; update(); document.addEventListener('visibilitychange', update); return () => document.removeEventListener('visibilitychange', update); }
    const observer = new IntersectionObserver(entries => { intersecting = !!entries[0]?.isIntersecting; update(); });
    if (ref.current) observer.observe(ref.current);
    document.addEventListener('visibilitychange', update);
    return () => { observer.disconnect(); document.removeEventListener('visibilitychange', update); };
  }, []);
  void eta;
  const scene = useSceneScale();
  const moving = phase.phase !== 'this-is';
  const heading = phase.phase === 'this-is' ? 'This is' : phase.phase === 'approaching' ? 'Approaching' : 'Next stop';
  return <section ref={ref} className={`cm-bus-card cm-bus-${phase.phase}${moving && visible ? ' cm-bus-running' : ''}`} aria-label={`${heading} ${stop.name}`}>
    <div className="cm-bus-title"><span>{heading}</span><strong aria-live="polite">{stop.name}</strong></div>
    <div className="cm-bus-scene" ref={scene} aria-hidden="true"><div className="cm-bus-stage">
      <div className="cm-bus-layer cm-bus-back"><Street/><Street/></div><div className="cm-bus-layer cm-bus-foreground" aria-hidden="true"><svg viewBox="0 0 600 150"><g fill="#6e9b78"><circle cx="120" cy="130" r="20"/><circle cx="300" cy="133" r="19"/><circle cx="510" cy="130" r="22"/></g></svg><svg viewBox="0 0 600 150"><g fill="#6e9b78"><circle cx="120" cy="130" r="20"/><circle cx="300" cy="133" r="19"/><circle cx="510" cy="130" r="22"/></g></svg></div><div className="cm-bus-ground"/>
      <StopSign leg={leg} stop={stop} frequent={frequent}/>
      <svg className="cm-bus-vehicle" viewBox="0 0 210 90"><g className="cm-bus-bob"><path d="M10 18Q10 8 22 8H175Q195 8 201 29L204 65H8z" fill="#f9b428" stroke="#262b30" strokeWidth="3"/><path d="M22 17h142v24H22zM171 17h10q10 0 13 24h-23z" fill="#b5dce2"/><path d="M10 49h192v7H10z" fill="#fff"/><circle cx="45" cy="65" r="13" fill="#2b3034"/><circle cx="168" cy="65" r="13" fill="#2b3034"/><g transform="translate(45 65)"><g className="cm-bus-wheel"><circle r="6" fill="#ddd"/><path d="M-6 0H6M0-6V6" stroke="#777"/></g></g><g transform="translate(168 65)"><g className="cm-bus-wheel"><circle r="6" fill="#ddd"/><path d="M-6 0H6M0-6V6" stroke="#777"/></g></g></g></svg>
    </div></div>
  </section>;
}
