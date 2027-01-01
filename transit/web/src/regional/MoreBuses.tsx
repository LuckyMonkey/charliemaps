// Bus companies other than the MBTA, as plugins the rider switches on (docs/REGIONAL.md). This small part is always in the
// page. The screens, the code that reads a plugin and its data are fetched only when one is on or the list is opened.
import { Component, lazy, Suspense, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Network } from '../data';
import { setOverlay } from '../mapOverlay';
import { savedIds } from './store';

const OPEN = 'cm-more-buses';
export const openMoreBuses = () => window.dispatchEvent(new Event(OPEN));

/** Whatever goes wrong in here stays in here: the map goes on without the extra buses. */
class Guard extends Component<{ say: boolean; children: ReactNode }, { failed: boolean; shut: boolean }> {
  state = { failed: false, shut: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch() { setOverlay(null); }
  render() {
    if (!this.state.failed) return this.props.children;
    if (!this.props.say || this.state.shut) return null;
    return <div className="cm-maphint" role="status"><span>The extra buses could not be shown. The map still works.</span>
      <button className="link" onClick={() => this.setState({ shut: true })}>Close</button></div>;
  }
}

const someOn = () => { try { return savedIds(localStorage).length > 0; } catch { return false; } };

export function MoreBuses({ net }: { net: Network }) {
  const [asked, setAsked] = useState(() => (location.hash === '#buses' ? 1 : 0));
  const [round, setRound] = useState(0);
  useEffect(() => {
    const on = () => { setRound(r => r + 1); setAsked(n => n + 1); };
    window.addEventListener(OPEN, on);
    return () => window.removeEventListener(OPEN, on);
  }, []);
  const [left] = useState(someOn);
  const Screens = useMemo(() => lazy(() => import('./Screens')), [round]); // a failed download is tried again at the next opening
  if (!asked && !left) return null;
  return <Guard key={round} say={asked > 0}><Suspense fallback={null}><Screens net={net} open={asked} /></Suspense></Guard>;
}
