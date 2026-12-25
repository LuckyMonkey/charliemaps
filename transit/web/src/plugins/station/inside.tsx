// "Inside the station": the station card's way into the 3D explorer, shown only for stations the MBTA has mapped
// inside (the station index). The explorer itself is a lazy chunk, fetched on the first tap.
import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import type { Network, Station } from '../../data';
import { stationIndex } from './data';
import { trackHints } from './tracks';

const InsideSheet = lazy(() => import('./explorer').then(m => ({ default: m.InsideSheet })));

export function InsideButton({ net, station }: { net: Network; station: Station }) {
  const [mapped, setMapped] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let alive = true;
    setMapped(false);
    void stationIndex().then(ids => { if (alive) setMapped(ids.has(station.id)); });
    return () => { alive = false; };
  }, [station.id]);
  const hints = useMemo(() => open ? trackHints(net, station.id) : undefined, [open, net, station.id]);
  const close = useCallback(() => setOpen(false), []);
  if (!mapped) return null;
  return <>
    <button type="button" className="btn small cm-inside-open" onClick={() => setOpen(true)}>🧭 Inside the station, in 3D</button>
    {open && <Suspense fallback={null}><InsideSheet station={station.id} title={station.name} hints={hints} onClose={close} /></Suspense>}
  </>;
}
