import type { Network } from '../data';
import type { RideLeg } from './planner';
import type { RidePhase } from './ridestate';
import { WalkCard } from './walk';
import { RideCard } from './ride';
export function RideDemo({ mode, phase }: { mode: string; phase: RidePhase['phase'] }) {
  const stops = [
    { id: 'place-alfcl', name: 'Fictional Stop One', lat: 10, lon: 10 },
    { id: 'place-astao', name: 'Fictional Stop Two', lat: 10.01, lon: 10 },
    { id: 'place-ccmnl', name: 'Fictional Stop Three', lat: 10.02, lon: 10 },
  ];
  const leg: RideLeg = { kind:'ride', route:'demo', routeName:'42', short:'42', mode:mode === 'bus' ? 'bus' : 'subway', color:'#ed8b00', text:'#000', trip:'demo', headsign:'Fictional Stop Three', from:stops[0], to:stops[2], dep:0, arr:300, stops };
  const net = { stationById: new Map(), lineById: new Map(), lines: [] } as unknown as Network;
  if (mode === 'walk') return <main style={{ maxWidth: 560, margin: '30px auto' }}><WalkCard leg={{kind:'walk', from:stops[0], to:stops[1], dep:0, arr:300}} nextRide={leg} fix={null} now={phase === 'approaching' ? 250 : 100} /></main>;
  return <main style={{ maxWidth: 560, margin: '30px auto' }}><RideCard net={net} aboard={{leg, last:true}} phase={{phase, stopIndex:1, source:'schedule', sure:true}} demo /></main>;
}
