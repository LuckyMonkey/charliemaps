import { useEffect, useMemo, useState } from 'react';
import type { PluginContext } from './registry';
import { getJson, apiPath } from './api';

type SearchResult = { id: string; name: string; type?: 'station' | 'stop' | 'route'; detail?: string };
type Place = { id?: string; lat?: number; lon?: number; label: string };
type Leg = { kind: string; route?: string; short?: string; color?: string; dep?: number; arr?: number; duration?: number; stops?: unknown[]; replaces?: string };
type Itinerary = { dep: number; arr: number; leaveAt?: number; duration: number; transfers: number; walkS?: number; legs: Leg[]; notes?: string[] };

const recentKey = 'charliemaps.recent';
const when = (t: number) => new Date(t * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const left = (t: number) => { const n = Math.ceil((t * 1000 - Date.now()) / 60000); return n <= 0 ? 'now' : `${n} min`; };
const placeParam = (p: Place) => p.id ?? (p.lat !== undefined && p.lon !== undefined ? `ll:${p.lat},${p.lon}` : '');

export function Planner({ sel, actions }: PluginContext) {
  const [from, setFrom] = useState<Place | null>(sel.a ? { id: sel.a.id, label: sel.a.name } : null);
  const [to, setTo] = useState<Place | null>(sel.b ? { id: sel.b.id, label: sel.b.name } : null);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SearchResult[]>([]);
  const [mode, setMode] = useState<'depart' | 'arrive'>('depart');
  const [at, setAt] = useState('');
  const [its, setIts] = useState<Itinerary[]>([]);
  const [selected, setSelected] = useState<Itinerary | null>(null);
  const [go, setGo] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [recent, setRecent] = useState<Place[]>(() => { try { return JSON.parse(localStorage.getItem(recentKey) ?? '[]') as Place[]; } catch { return []; } });
  const target = from ? 'to' : 'from';

  useEffect(() => { setFrom(sel.a ? { id: sel.a.id, label: sel.a.name } : null); setTo(sel.b ? { id: sel.b.id, label: sel.b.name } : null); }, [sel.a, sel.b]);
  useEffect(() => {
    if (query.trim().length < 2) { setResults([]); return; }
    const controller = new AbortController();
    const timer = window.setTimeout(() => getJson<SearchResult[] | { results: SearchResult[] }>(`api/v1/search?q=${encodeURIComponent(query.trim())}`, { signal: controller.signal })
      .then(data => setResults(Array.isArray(data) ? data : data.results ?? [])).catch(() => setResults([])), 180);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [query]);
  useEffect(() => { const timer = window.setInterval(() => { setIts(current => [...current]); if (go) setSelected(current => current ? { ...current } : current); }, go ? 1_000 : 15_000); return () => clearInterval(timer); }, [go]);

  const choose = (p: SearchResult) => {
    const place = { id: p.id, label: p.name };
    if (target === 'from') { setFrom(place); actions.pick({ id: p.id, name: p.name, kind: p.type === 'stop' ? 'stop' : 'station' }); }
    else { setTo(place); actions.pick({ id: p.id, name: p.name, kind: p.type === 'stop' ? 'stop' : 'station' }); }
    const next = [place, ...recent.filter(x => x.id !== place.id)].slice(0, 8); setRecent(next); localStorage.setItem(recentKey, JSON.stringify(next)); setQuery('');
  };
  const locate = () => navigator.geolocation?.getCurrentPosition(pos => {
    const place = { lat: pos.coords.latitude, lon: pos.coords.longitude, label: 'Current location' };
    if (target === 'from') setFrom(place); else setTo(place); setQuery('');
  }, () => setError('Location is off. Allow location to use Current location.'));
  const plan = async () => {
    if (!from || !to) return;
    setError(null); setSelected(null);
    const params = new URLSearchParams({ from: placeParam(from), to: placeParam(to), mode, count: '5' });
    if (at) params.set('at', String(Math.floor(new Date(`1970-01-01T${at}`).getTime() / 1000)));
    try {
      let response = await fetch(apiPath(`api/v1/plan?${params}`));
      if (response.status === 404) response = await fetch(apiPath(`api/plan?from=${encodeURIComponent(placeParam(from))}&to=${encodeURIComponent(placeParam(to))}`));
      if (!response.ok) throw new Error(response.status === 401 ? 'Please sign in to use this feature.' : 'Planning is temporarily unavailable.');
      const data = await response.json() as { itineraries?: Itinerary[] }; setIts(data.itineraries ?? []);
    } catch (e) { setError(e instanceof Error ? e.message : 'Planning is temporarily unavailable.'); }
  };
  const swap = () => { const next = from; setFrom(to); setTo(next); actions.swap(); };
  const chips = useMemo(() => selected?.legs ?? [], [selected]);
  return <section className="cm-planner" aria-label="Plan a trip">
    <div className="cm-planner-fields">
      <label><span>From</span><input value={from?.label ?? ''} onChange={e => { setFrom(null); setQuery(e.target.value); }} placeholder="Where from?" /></label>
      <button className="btn small cm-swap" onClick={swap} aria-label="Swap from and to">⇅</button>
      <label><span>To</span><input value={to?.label ?? ''} onChange={e => { setTo(null); setQuery(e.target.value); }} placeholder="Where to?" /></label>
    </div>
    <div className="cm-planner-actions"><button className="btn small" onClick={locate}>📍 Current location</button>{recent.length > 0 && <span className="muted">Recent: {recent.slice(0, 3).map(p => <button key={p.label} className="link" onClick={() => target === 'from' ? setFrom(p) : setTo(p)}>{p.label}</button>)}</span>}</div>
    {query && <ul className="cm-planner-search">{results.map(r => <li key={`${r.type}-${r.id}`}><button className="link" onClick={() => choose(r)}>{r.name}<small>{r.detail}</small></button></li>)}</ul>}
    <div className="cm-when"><button className={`btn small${mode === 'depart' && !at ? ' primary' : ''}`} onClick={() => { setMode('depart'); setAt(''); }}>Leave now</button><button className={`btn small${mode === 'depart' && at ? ' primary' : ''}`} onClick={() => setMode('depart')}>Depart at</button><button className={`btn small${mode === 'arrive' ? ' primary' : ''}`} onClick={() => setMode('arrive')}>Arrive by</button>{(at || mode === 'arrive') && <input type="time" value={at} onChange={e => setAt(e.target.value)} aria-label="Trip time" />}</div>
    <button className="primary cm-plan-button" disabled={!from || !to} onClick={plan}>Plan trip</button>
    {error && <p className="notice warn">{error}</p>}
    {its.map((it, i) => <button className="cm-itinerary" key={`${it.dep}-${i}`} onClick={() => setSelected(it)}><b>{it.leaveAt ? (it.leaveAt * 1000 > Date.now() ? `Leave in ${left(it.leaveAt)}` : `Leave at ${when(it.leaveAt)}`) : `Leave at ${when(it.dep)}`}</b><span>{when(it.dep)}–{when(it.arr)} · {Math.round(it.duration / 60)} min</span><span className="cm-leg-chips">{it.legs.map((leg, k) => <span className={`cm-leg-chip${leg.kind === 'shuttle' ? ' shuttle' : ''}`} key={k}>{leg.kind === 'walk' ? `Walk ${Math.max(1, Math.round((leg.duration ?? 60) / 60))} min` : leg.short ?? leg.route ?? 'Ride'}{leg.replaces ? ` · replaces ${leg.replaces}` : ''}</span>)}</span></button>)}
    {selected && <div className="cm-trip-detail"><h3>Trip steps <span><button className="btn small" onClick={() => setGo(!go)}>{go ? 'Stop Go' : 'Go'}</button> <button className="link" onClick={() => setSelected(null)}>Close</button></span></h3>{go && <p className="cm-share-banner"><b>{selected.leaveAt && selected.leaveAt * 1000 > Date.now() ? `Leaving in ${left(selected.leaveAt)}` : 'Next step now'}</b></p>}{chips.map((leg, i) => <p key={i}><b>{leg.kind === 'walk' ? 'Walk' : leg.kind === 'shuttle' ? 'Shuttle' : 'Ride'}</b> {leg.short ?? leg.route ?? ''}{leg.stops ? ` · ${leg.stops.length} stops` : ''} {leg.dep ? ` · ${when(leg.dep)}` : ''}</p>)}<p className="muted">Live check updates delays, cancellations, and vehicles.</p></div>}
  </section>;
}

export function registerPlanner(): void { /* registration lives beside the component for simple tree-shaking */ }
