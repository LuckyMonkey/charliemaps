// The station you're walking to, drawn into the walking scene (docs/STATIONS.md, "Station scene"): one kit, three kinds.
// Underground (Central Square, Park Street, ...): a headhouse on the sidewalk with stairs going down. Elevated (Malden
// Center, Charles/MGH, ...): a raised deck with trains of the line's colour passing overhead. Street level
// (Sutherland Road, ...): a kerb platform with a shelter, a tram pulling in. Which kind comes from the MBTA's own
// station map: the level of the platform for the line you're about to ride. Drawn in the 420 x 196 street stage.
import { useEffect, useState } from 'react';
import { LOCAL_ONLY } from '../../backend';
import { loadStation } from './data';
import { sceneKind, type SceneKind } from './scene-kind';
export { sceneKind, type SceneKind };

export function useSceneKind(station: string | undefined, route: string, mode: string, toward: string): SceneKind | null {
  const [kind, setKind] = useState<SceneKind | null>(null);
  useEffect(() => {
    if (!station) { setKind(null); return; }
    let alive = true;
    void loadStation(station).then(d => { if (alive) setKind(sceneKind(d, station, route, mode, toward)); });
    return () => { alive = false; };
  }, [station, route, mode, toward]);
  return kind;
}

/** The sign on the pole. The public static build must not draw the MBTA's mark (MassDOT licence, 4.1): a small train instead. */
const T = ({ x, y, r = 11 }: { x: number; y: number; r?: number }) => LOCAL_ONLY ? <g transform={`translate(${x} ${y})`}>
  <rect x={-r} y={-r} width={r * 2} height={r * 2} rx={r * 0.35} fill="#fff" stroke="#1d1d1b" strokeWidth={r * 0.2} />
  <rect x={-r * 0.5} y={-r * 0.6} width={r} height={r * 1.05} rx={r * 0.25} fill="#1d1d1b" /><rect x={-r * 0.32} y={-r * 0.4} width={r * 0.64} height={r * 0.35} fill="#fff" />
</g> : <g transform={`translate(${x} ${y})`}>
  <circle r={r} fill="#fff" stroke="#1d1d1b" strokeWidth={r * 0.28} />
  <text y={r * 0.4} textAnchor="middle" fontSize={r * 1.25} fontWeight="800" fontFamily="Arial, sans-serif" fill="#1d1d1b">T</text>
</g>;

function Train({ color, cars = 3 }: { color: string; cars?: number }) {
  return <g>
    {Array.from({ length: cars }, (_, i) => <g key={i} transform={`translate(${i * 62} 0)`}>
      <rect width="60" height="24" rx="5" fill="#e9edf1" stroke="#4a525b" strokeWidth="1.5" />
      <rect y="15" width="60" height="5" fill={color} />
      {[6, 22, 38].map(x => <rect key={x} x={x} y="4" width="12" height="8" rx="1.5" fill="#9fc3d6" />)}
    </g>)}
  </g>;
}

/** The station part of the walking scene. `color` is the line's colour. */
export function StationScene({ kind, color, name }: { kind: SceneKind; color: string; name: string }) {
  if (kind === 'under') return (
    <svg className="cm-scene cm-scene-under" viewBox="0 0 420 196" aria-hidden="true">
      {/* the headhouse: a glass and steel shelter over the stairs, the T on its pole beside it */}
      <g transform="translate(286 86)">
        <rect x="-4" y="0" width="104" height="9" rx="2" fill="#5f6b75" />
        <rect x="2" y="9" width="5" height="65" fill="#5f6b75" /><rect x="89" y="9" width="5" height="65" fill="#5f6b75" />
        <rect x="7" y="9" width="82" height="40" fill="#bcd9e6" opacity=".55" />
        {/* cut away under the sidewalk: the stairs going down */}
        <rect x="10" y="78" width="80" height="34" fill="#2f353b" />
        <path d={`M14 80 ${Array.from({ length: 7 }, () => 'h10 v4.4').join(' ')} V112 H14 Z`} fill="#9aa3ab" />
        <rect x="10" y="78" width="80" height="2" fill="#d9d1bc" />
        <text x="48" y="31" textAnchor="middle" fontSize="9" fontWeight="700" fontFamily="Arial, sans-serif" fill="#1d2330">{name.length > 18 ? `${name.slice(0, 17)}…` : name}</text>
        <rect x="112" y="-6" width="4" height="80" fill="#4a525b" /><T x={114} y={-14} />
        <rect x="0" y="44" width="96" height="4" fill={color} />
      </g>
    </svg>
  );
  if (kind === 'elev') return (
    <svg className="cm-scene cm-scene-elev" viewBox="0 0 420 196" aria-hidden="true">
      {/* the raised deck across the street, pillars down to the sidewalk, trains passing overhead */}
      <g className="cm-scene-pass"><g transform="translate(-200 30)"><Train color={color} cars={4} /></g></g>
      <rect x="-10" y="54" width="440" height="12" fill="#8d959c" />
      <rect x="-10" y="66" width="440" height="4" fill="#6d757c" />
      {[40, 170, 300].map(x => <rect key={x} x={x} y="70" width="10" height="96" fill="#9aa2a9" />)}
      <g transform="translate(300 104)">
        <rect width="92" height="54" fill="#d9cdb8" stroke="#8d7f69" strokeWidth="1.5" />
        <rect x="34" y="22" width="24" height="32" fill="#46505a" />
        <rect y="0" width="92" height="7" fill={color} />
        <T x={-14} y={8} />
      </g>
    </svg>
  );
  return (
    <svg className="cm-scene cm-scene-street" viewBox="0 0 420 196" aria-hidden="true">
      {/* a kerb platform with a shelter; the tram pulls in, waits, and goes */}
      <g className="cm-scene-tram"><g transform="translate(150 128)"><Train color={color} cars={2} /></g></g>
      <rect x="140" y="154" width="250" height="10" fill="#c7c9c6" stroke="#9a9c99" />
      <g transform="translate(300 98)">
        <path d="M-6 0 H74 L70 8 H-2 Z" fill="#4b5a66" />
        <rect x="0" y="8" width="4" height="48" fill="#4b5a66" /><rect x="64" y="8" width="4" height="48" fill="#4b5a66" />
        <rect x="4" y="12" width="60" height="30" fill="#bcd9e6" opacity=".5" />
        <rect x="80" y="-4" width="4" height="60" fill="#4a525b" /><T x={82} y={-12} />
      </g>
    </svg>
  );
}
