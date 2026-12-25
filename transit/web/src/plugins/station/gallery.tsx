// Stations in 3D (?stations): every station the MBTA has mapped, to open in the explorer on a phone or a desk. The six
// primitives first (docs/RUNBOOK-STATION-UI.md: underground, elevated, street level), then the super stations, then
// all of them with a search and kind filters. ?stations=place-state opens that one straight away; Back closes it.
import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import './gallery.css';
import { stationCatalog, type CatalogRow } from './data';
import { LINE_COLOR } from './model';

const InsideSheet = lazy(() => import('./explorer').then(m => ({ default: m.InsideSheet })));

type Kind = CatalogRow[2];
const KIND: Record<Kind, { word: string; icon: string }> = {
  under: { word: 'Underground', icon: '⬇' }, elevated: { word: 'Elevated', icon: '⬆' }, surface: { word: 'Street level', icon: '═' },
};
/** The primitives the look was drawn from, and the biggest stations: the ones to try first. */
const START: { title: string; ids: string[] }[] = [
  { title: 'Underground', ids: ['place-state', 'place-cntsq'] },
  { title: 'Elevated', ids: ['place-mlmnl', 'place-fldcr'] },
  { title: 'Street level', ids: ['place-lngmd', 'place-sthld'] },
  { title: 'Super stations', ids: ['place-north', 'place-dwnxg', 'place-gover', 'place-mvbcl'] },
];

function Lines({ lines }: { lines: string[] }) {
  return <span className="cm-gal-lines" aria-label={lines.join(', ')}>{lines.map(l => <i key={l} style={{ background: LINE_COLOR[l] ?? '#8a8f96' }} title={l} />)}</span>;
}

function about(r: CatalogRow) {
  return `${KIND[r[2]].word}${r[5] > 1 ? ` · ${r[5]} floors` : ''}${r[4] ? ' · walks inside' : ' · platforms'}`;
}

export default function Gallery({ first }: { first?: string }) {
  const [rows, setRows] = useState<CatalogRow[] | null>(null);
  const [q, setQ] = useState('');
  const [kind, setKind] = useState<Kind | 'all'>('all');
  const [inside, setInside] = useState(false);
  const [open, setOpen] = useState<CatalogRow | null>(null);

  useEffect(() => { let alive = true; void stationCatalog().then(r => { if (alive) setRows(r); }); return () => { alive = false; }; }, []);
  const byId = useMemo(() => {
    const m = new Map<string, CatalogRow>();
    for (const r of rows ?? []) for (const id of r[6]) m.set(id, r);
    return m;
  }, [rows]);
  // a link straight to one station
  useEffect(() => { if (first && byId.has(first) && !open) setOpen(byId.get(first)!); }, [first, byId]);   // eslint-disable-line react-hooks/exhaustive-deps
  // the address follows the open station, so it can be copied or shared
  useEffect(() => {
    const url = open ? `?stations=${open[0]}` : '?stations';
    if (location.search !== url) history.replaceState(history.state, '', url);
  }, [open]);
  const close = useCallback(() => setOpen(null), []);

  const shown = useMemo(() => {
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return (rows ?? []).filter(r => (kind === 'all' || r[2] === kind) && (!inside || r[4])
      && words.every(w => r[1].toLowerCase().includes(w) || r[3].some(l => l.toLowerCase().includes(w))));
  }, [rows, q, kind, inside]);
  const counts = useMemo(() => {
    const c: Record<string, number> = { all: 0, under: 0, elevated: 0, surface: 0 };
    for (const r of rows ?? []) { c.all++; c[r[2]]++; }
    return c;
  }, [rows]);
  const filtering = q.trim() !== '' || kind !== 'all' || inside;

  return (
    <main className="cm-gal">
      <header className="cm-gal-head">
        <h1>Stations in 3D <span className="cm-gal-tag">Preview</span></h1>
        <p className="muted">Every station the MBTA has mapped, as a dollhouse you can turn. Drag to turn, pinch to zoom, two fingers to move.</p>
        <input className="cm-gal-search" type="search" placeholder="Find a station or line" value={q} onChange={e => setQ(e.target.value)} aria-label="Find a station or line" />
        <div className="cm-gal-chips" role="group" aria-label="Kind of station">
          {(['all', 'under', 'elevated', 'surface'] as const).map(k => (
            <button key={k} type="button" className={kind === k ? 'on' : ''} aria-pressed={kind === k} onClick={() => setKind(k)}>
              {k === 'all' ? 'All' : `${KIND[k].icon} ${KIND[k].word}`} <small>{counts[k]}</small>
            </button>))}
          <button type="button" className={inside ? 'on' : ''} aria-pressed={inside} onClick={() => setInside(v => !v)}>🚶 Walks inside</button>
        </div>
      </header>

      {rows === null ? <p className="muted">Loading the stations…</p> : rows.length === 0 ? <p className="muted">The station list isn't available right now.</p> : <>
        {!filtering && START.map(s => {
          const picks = s.ids.map(id => byId.get(id)).filter((r): r is CatalogRow => !!r);
          if (!picks.length) return null;
          return <section key={s.title} className="cm-gal-start">
            <h2>{s.title}</h2>
            <div className="cm-gal-cards">{picks.map(r => (
              <button key={r[0]} type="button" className={`cm-gal-card k-${r[2]}`} onClick={() => setOpen(r)}>
                <span className="cm-gal-icon" aria-hidden="true">{KIND[r[2]].icon}</span>
                <b>{r[1]}</b><Lines lines={r[3]} /><small>{about(r)}</small>
              </button>))}</div>
          </section>;
        })}
        <section className="cm-gal-all">
          <h2>{filtering ? `${shown.length} ${shown.length === 1 ? 'station' : 'stations'}` : `All ${rows.length} stations`}</h2>
          <ul>{shown.map(r => (
            <li key={r[0]}><button type="button" onClick={() => setOpen(r)}>
              <Lines lines={r[3]} /><span><b>{r[1]}</b><small>{about(r)}</small></span><span className="cm-gal-go" aria-hidden="true">›</span>
            </button></li>))}</ul>
          {!shown.length && <p className="muted">No station matches.</p>}
        </section>
      </>}
      {open && <Suspense fallback={null}><InsideSheet station={open[0]} title={open[1]} onClose={close} /></Suspense>}
    </main>
  );
}
