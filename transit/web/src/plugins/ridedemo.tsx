import type { Line, Network, Station } from '../data';
import { GoMode, type Itinerary, type RideLeg } from './planner';
import { createRideState, type RideState } from './ridestate';

export function RideDemo({ mode, phase }: { mode: string; phase: string }) {
  const now = Math.floor(Date.now() / 1000);
  const stops = [
    { id: 'place-state', name: 'State', lat: 42.358, lon: -71.057 },
    { id: 'place-dwnxg', name: 'Downtown Crossing', lat: 42.3555, lon: -71.0605 },
    { id: 'place-masta', name: 'Massachusetts Avenue', lat: 42.3415, lon: -71.083 },
    { id: 'place-ogmnl', name: 'Oak Grove', lat: 42.4367, lon: -71.071 },
  ];
  // walk demo at a real station: &wst=place-chmnl&wname=Charles/MGH&wroute=Red&wcolor=%23da291c&wtoward=Alewife
  const q = new URLSearchParams(typeof location === 'undefined' ? '' : location.search), wst = q.get('wst');
  if (wst) { stops[0] = { ...stops[0], id: wst, name: q.get('wname') || wst }; stops[1] = stops[0]; }
  const bus = mode === 'bus';
  const leg: RideLeg = { kind:'ride', route:bus ? '111' : q.get('wroute') || 'Orange', routeName:bus ? '111' : `${q.get('wroute') || 'Orange'} Line`, short:bus ? '111' : '', mode:bus ? 'bus' : 'subway', color:bus ? '#FFC72C' : q.get('wcolor') || '#ed8b00', text:bus ? '#000' : '#fff', trip:'demo', headsign:q.get('wtoward') || 'Oak Grove', from:stops[0], to:stops[3], dep:now-60, arr:now+900, stops };
  const walk = {kind:'walk' as const, from:stops[0], to:stops[1], dep:now-60, arr:now+300, seconds:360};
  const it: Itinerary = { dep:now-60, arr:now+900, duration:960, transfers:0, legs:mode === 'walk' ? [walk, leg] : [leg] };
  const lines = [
    { id:'Orange', name:'Orange Line', mode:'subway', group:'Orange', color:'#ed8b00', text:'#fff' },
    { id:'Red', name:'Red Line', mode:'subway', group:'Red', groupName:'Red Line', color:'#da291c', text:'#fff' },
    { id:'Green', name:'Green Line', mode:'subway', group:'Green', groupName:'Green Line', color:'#00843d', text:'#fff' },
    { id:'SL5', name:'Silver Line 5', short:'SL5', mode:'silver', color:'#7c878e', text:'#fff' },
  ] as unknown as Line[];
  const stations = stops.map(s => ({...s, acc:true, lines:[0,1,2,3]} as unknown as Station));
  const net = { stationById:new Map(stations.map(s => [s.id,s])), lineById:new Map(lines.map(l => [l.id,l])), lines } as unknown as Network;
  const position = { index:0, fraction:.5, at:now, dwelling:false, source:'gps' as const };
  const state: RideState = mode === 'walk' ? createRideState(it, now) : { ...createRideState(it, now), state:'aboard', position, anchor:position, sure:true };
  const ridePhase = phase === 'approaching' || phase === 'this-is' ? phase : 'next-stop';
  return <GoMode net={net} it={it} demo={{ state, stopIndex:phase === 'this-is' && mode === 'train' ? 2 : 1, phase:ridePhase, walkPhase:phase === 'almost' || phase === 'at' ? phase : undefined }} onBack={() => {}} onCancel={() => {}} onExpire={() => {}} />;
}
