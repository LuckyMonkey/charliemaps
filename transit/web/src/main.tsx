import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import AppBar from './AppBar';
import './styles.css';
import { RideDemo } from './plugins/ridedemo';
import type { RidePhase } from './plugins/ridestate';
const root = document.getElementById('root');
if (!root) throw new Error('Missing Charlie Maps root');
const bar = document.getElementById('appbar-root');
if (!bar) throw new Error('Missing Charlie Maps app bar root');
const params = new URLSearchParams(location.search);
const demo = params.get('ridedemo');
const requestedPhase = params.get('phase');
const phase: RidePhase['phase'] = requestedPhase === 'approaching' || requestedPhase === 'this-is' ? requestedPhase : 'next-stop';
if (demo === 'go' || demo === 'train' || demo === 'bus' || demo === 'walk') createRoot(root).render(<RideDemo mode={demo === 'go' ? params.get('mode') || 'train' : demo} phase={requestedPhase || phase} />);
else {
  createRoot(bar).render(<React.StrictMode><AppBar /></React.StrictMode>);
  createRoot(root).render(<React.StrictMode><App /></React.StrictMode>);
}
