import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import AppBar from './AppBar';
import './styles.css';
import { RideDemo } from './plugins/ridedemo';
import type { RidePhase } from './plugins/ridestate';
import { lineWord } from './plugins/station/route';
const root = document.getElementById('root');
if (!root) throw new Error('Missing Charlie Maps root');
const bar = document.getElementById('appbar-root');
if (!bar) throw new Error('Missing Charlie Maps app bar root');
const params = new URLSearchParams(location.search);
const demo = params.get('ridedemo');
const requestedPhase = params.get('phase');
const phase: RidePhase['phase'] = requestedPhase === 'approaching' || requestedPhase === 'this-is' ? requestedPhase : 'next-stop';
const stationDemo = params.get('stationdemo') || params.get('inside');
if (stationDemo) {
  // ?inside=place-state: the in-station explorer alone (a link, screenshots, review);
  // ?stationdemo=place-state&fr=Orange&ft=Forest Hills&tr=Blue&tt=Bowdoin[&to=place-...]: opened on that change
  const Explorer = React.lazy(() => import('./plugins/station/explorer'));
  const fr = params.get('fr'), tr = params.get('tr'), target = params.get('to');
  const toStation = target?.startsWith('place-') ? target : stationDemo;
  const toNode = params.get('toNode') || (target?.startsWith('place-') ? null : target);
  createRoot(root).render(<React.Suspense fallback={null}><div className="cm-st-demo"><Explorer station={stationDemo} toStation={toStation}
    fromLine={fr ? lineWord(fr) : undefined} fromToward={params.get('ft') || ''} toLine={tr ? lineWord(tr) : undefined} toToward={params.get('tt') || ''}
    fromNode={params.get('from')} toNode={toNode} enterNode={params.get('enter')} title={params.get('title') || stationDemo} /></div></React.Suspense>);
} else if (params.has('stations')) {
  // ?stations: every mapped station in 3D (the station browser); ?stations=place-state opens that one
  const Gallery = React.lazy(() => import('./plugins/station/gallery'));
  createRoot(bar).render(<React.StrictMode><AppBar /></React.StrictMode>);
  createRoot(root).render(<React.StrictMode><React.Suspense fallback={null}><Gallery first={params.get('stations') || undefined} /></React.Suspense></React.StrictMode>);
} else if (demo === 'go' || demo === 'train' || demo === 'bus' || demo === 'walk') createRoot(root).render(<RideDemo mode={demo === 'go' ? params.get('mode') || 'train' : demo} phase={requestedPhase || phase} />);
else {
  createRoot(bar).render(<React.StrictMode><AppBar /></React.StrictMode>);
  createRoot(root).render(<React.StrictMode><App /></React.StrictMode>);
}
