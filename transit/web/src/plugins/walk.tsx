import { useEffect, useRef, useState } from 'react';
import type { RideLeg } from './planner';
import { distance, type WalkLegLike } from './ridestate';
import { vehicleWord } from './ridehelpers';
import { walkPhase, mapsWalkingUrl } from './walkhelpers';
import { StopSign, Street, useSceneScale } from './busride';
import { StationScene, useSceneKind } from './station/scene';
type Fix = { lat: number; lon: number; acc: number; at: number } | null;
export function WalkCard({ leg, nextRide, fix, now, eta }: { leg: WalkLegLike; nextRide: RideLeg | null; fix: Fix; now: number; eta?: string }) {
  const ref = useRef<HTMLElement>(null), [visible, setVisible] = useState(false);
  const scene = useSceneScale();
  useEffect(() => {
    let intersecting = false;
    const update = () => setVisible(intersecting && !document.hidden);
    const observer = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver(entries => { intersecting = !!entries[0]?.isIntersecting; update(); });
    if (observer && ref.current) observer.observe(ref.current); else { intersecting = true; update(); }
    document.addEventListener('visibilitychange', update);
    return () => { observer?.disconnect(); document.removeEventListener('visibilitychange', update); };
  }, []);
  const gps = !!fix && fix.acc <= 100 && fix.at <= now * 1000 + 5000 && now * 1000 - fix.at <= 45000;
  const fraction = Math.max(0, Math.min(1, (leg.arr - now) / Math.max(1, leg.arr - leg.dep)));
  const metres = gps ? distance(fix!, leg.to) : distance(leg.from, leg.to) * fraction;
  const seconds = gps ? metres / 1.3 : Math.max(0, leg.arr - now);
  const phase = walkPhase(metres, seconds, gps && metres <= 25);
  const close = phase !== 'walk';
  const bus = nextRide && vehicleWord(nextRide) === 'bus';
  // the station you're walking to, by kind (underground / elevated / street level), once you're close
  const kind = useSceneKind(close && nextRide && !bus ? nextRide.from.id : undefined, nextRide?.route ?? '', nextRide?.mode ?? '', nextRide?.headsign ?? '');
  return <section ref={ref} className={`cm-bus-card cm-walk-card${visible ? ' cm-walk-running' : ''}`}>
    <div className="cm-bus-title">{eta && <small className="cm-card-eta">{eta}</small>}<strong>{phase === 'at' ? `You’re at ${leg.to.name}` : phase === 'almost' ? 'Almost there' : `Walk to ${leg.to.name}`}</strong><small>{Math.max(1, Math.ceil(seconds / 60))} min left · {Math.round(metres / 10) * 10} m left · {gps ? 'GPS estimate' : 'Planned time estimate'}</small></div>
    <div className="cm-bus-scene" ref={scene} aria-hidden="true"><div className="cm-bus-stage"><div className="cm-bus-layer cm-bus-back"><Street/><Street/></div><div className="cm-bus-ground"/>
      {close && (bus && nextRide ? <StopSign leg={nextRide} stop={leg.to} frequent={false}/> : kind && nextRide ? <StationScene kind={kind} color={nextRide.color || '#555'} name={leg.to.name}/> : <div className="cm-walk-station" style={{ background: nextRide?.color || '#555' }}><span>●</span></div>)}
      <svg className="cm-walker" viewBox="0 0 80 140"><circle cx="40" cy="18" r="12" fill="#735548"/><path d="M29 34 Q40 27 51 34 L53 78 H27Z" fill="#315e82"/><g className="cm-walk-arm"><path d="M30 39 L17 69" stroke="#735548" strokeWidth="8" strokeLinecap="round"/></g><g className="cm-walk-arm reverse"><path d="M50 39 L62 69" stroke="#735548" strokeWidth="8" strokeLinecap="round"/></g><g className="cm-walk-leg"><path d="M34 76 L25 121" stroke="#303d4b" strokeWidth="10" strokeLinecap="round"/></g><g className="cm-walk-leg reverse"><path d="M46 76 L55 121" stroke="#303d4b" strokeWidth="10" strokeLinecap="round"/></g></svg>
    </div></div><a className="cm-walk-maps" href={mapsWalkingUrl(leg.to, navigator.userAgent)}>Open directions in Maps</a></section>;
}
