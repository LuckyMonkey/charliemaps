// The planner: From and To, when, then trip cards ("Leave in 6 min") and the chosen trip step by step.
// Plans come from the timetable (api/v1/plan); only an opened trip asks for live times (api/v1/plan/live).
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { project, type Network } from '../data';
import { sliceTrack, type Trace } from '../MapView';
import { getJson } from './api';
import type { PlaceRef, PluginContext } from './registry';
import { SaveTrip, useTrips, type SavedTrip } from './trips';
import { Ribbons } from '../Brand';
import { createPortal } from 'react-dom';

// ---- shapes of the API --------------------------------------------------------------------------------------
type Place = { id: string; name: string; lat: number; lon: number };
export type RideLeg = {
  kind: 'ride'; route: string; routeName: string; short: string; mode: string; color: string; text: string; trip: string;
  headsign: string; from: Place; to: Place; dep: number; arr: number; stops: Place[]; shuttle?: boolean; replaces?: string;
};
type WalkLeg = { kind: 'walk'; from: Place; to: Place; dep: number; arr: number; seconds: number };
type Leg = RideLeg | WalkLeg;
export type Itinerary = { dep: number; arr: number; leaveAt?: number; duration: number; transfers: number; walkS?: number; legs: Leg[]; notes?: string[] };
type LiveLeg = {
  instead: { trip: string; dep: number; arr: number | null; vehicle: string | null } | null; trip: string; status: string;
  depDelta: number | null; arrDelta: number | null; depPredicted: number | null; arrPredicted: number | null;
  vehicle: { label: string; station: string | null; status: string } | null;
  alerts: { id: string; header: string; severity: number; effect: string }[];
};
type Live = { live: boolean; asOf: number | null; legs: LiveLeg[]; leaveAt?: number };
type SearchResult = { type: 'station' | 'stop' | 'route'; id: string; name: string; detail: string; lines: { color: string; mode: string }[] };

export type When = { mode: 'now' | 'depart' | 'arrive'; time: string };

// ---- small helpers ------------------------------------------------------------------------------------------
export const clock = (t: number) => new Date(t * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
export const mins = (s: number) => (s < 3600 ? `${Math.max(1, Math.round(s / 60))} min` : `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min`);
const nowS = () => Math.floor(Date.now() / 1000);
const FACILITY = new Set(['ELEVATOR_CLOSURE', 'ESCALATOR_CLOSURE', 'ACCESS_ISSUE', 'FACILITY_ISSUE', 'PARKING_ISSUE', 'PARKING_CLOSURE', 'BIKE_ISSUE', 'STATION_ISSUE']);
const isBus = (l: RideLeg) => l.mode === 'bus' || l.mode === 'shuttle' || l.shuttle;

/** "08:45" today as epoch seconds; a time more than 12 h past means tomorrow. */
export function todayAt(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  const d = new Date();
  d.setHours(h, m, 0, 0);
  let t = Math.floor(d.getTime() / 1000);
  if (t < nowS() - 12 * 3600) t += 86400;
  return t;
}

/** "Leave in 6 min", "Leave now", "Leave at 8:12". */
export function leaveText(leaveAt: number, now: number) {
  const m = Math.round((leaveAt - now) / 60);
  if (m <= 0) return m < -1 ? `Left ${clock(leaveAt)}` : 'Leave now';
  return m < 60 ? `Leave in ${m} min` : `Leave at ${clock(leaveAt)}`;
}

/** A ticking clock (seconds) that only runs while mounted. */
function useNow(everyMs: number) {
  const [now, setNow] = useState(nowS);
  useEffect(() => { const t = window.setInterval(() => setNow(nowS()), everyMs); return () => clearInterval(t); }, [everyMs]);
  return now;
}

const RECENT = 'charliemaps.recent';
function recentPlaces(): PlaceRef[] {
  try { return (JSON.parse(localStorage.getItem(RECENT) ?? '[]') as PlaceRef[]).filter(p => p && p.id && p.name).slice(0, 8); } catch { return []; }
}
function remember(p: PlaceRef) {
  if (p.kind === 'point') return; // a position is not a place to come back to
  const next = [p, ...recentPlaces().filter(x => x.id !== p.id)].slice(0, 8);
  try { localStorage.setItem(RECENT, JSON.stringify(next)); } catch { /* private mode */ }
}

// ---- the plan request -----------------------------------------------------------------------------------------
export function planUrl(a: PlaceRef, b: PlaceRef, when: When, count = 4) {
  const q = new URLSearchParams({ from: a.id, to: b.id, count: String(count) });
  if (when.mode !== 'now' && when.time) {
    q.set('mode', when.mode === 'arrive' ? 'arrive' : 'depart');
    q.set('at', String(todayAt(when.time)));
  }
  return `api/v1/plan?${q}`;
}

function usePlan(a: PlaceRef | null, b: PlaceRef | null, when: When) {
  const [state, setState] = useState<{ its: Itinerary[]; error: string | null; loading: boolean }>({ its: [], error: null, loading: false });
  const [tick, setTick] = useState(0);
  // "Leave now" plans go stale: plan again every two minutes while open.
  useEffect(() => {
    if (when.mode !== 'now') return;
    const t = window.setInterval(() => setTick(x => x + 1), 120_000);
    return () => clearInterval(t);
  }, [when.mode]);
  useEffect(() => {
    if (!a || !b) { setState({ its: [], error: null, loading: false }); return; }
    let alive = true;
    setState(s => ({ ...s, loading: true, error: null }));
    getJson<{ itineraries?: Itinerary[]; error?: string }>(planUrl(a, b, when))
      .then(d => { if (alive) setState({ its: d.itineraries ?? [], error: d.error ?? null, loading: false }); })
      .catch(e => { if (alive) setState({ its: [], error: String(e.message || e), loading: false }); });
    return () => { alive = false; };
  }, [a?.id, b?.id, when.mode, when.time, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  return state;
}

// ---- the plugin -------------------------------------------------------------------------------------------
export function Planner(ctx: PluginContext) {
  const { net, sel, actions, me } = ctx;
  const [when, setWhen] = useState<When>({ mode: 'now', time: '' });
  const [chosen, setChosen] = useState<number | null>(null);
  const [go, setGo] = useState(false);
  const plan = usePlan(sel.a, sel.b, when);
  const now = useNow(15_000);
  const trips = useTrips(me?.signedIn ?? false);
  useEffect(() => { setChosen(null); setGo(false); }, [sel.a?.id, sel.b?.id, when.mode, when.time]);
  const it = chosen !== null ? plan.its[chosen] ?? null : null;
  useTraces(net, it, ctx.map.traces, ctx.map.fit);

  const choose = (k: 'a' | 'b', p: PlaceRef | null) => {
    if (p) remember(p);
    actions.setPlaces(k === 'a' ? p : sel.a, k === 'b' ? p : sel.b);
  };

  return (
    <section className="cm-planner" aria-label="Plan a trip">
      <div className="cm-places">
        <PlaceField label="From" value={sel.a} onPick={p => choose('a', p)} trips={trips.list} autoFocus={false} />
        <button className="btn small cm-swap" onClick={() => actions.setPlaces(sel.b, sel.a)} aria-label="Swap From and To" title="Swap">⇅</button>
        <PlaceField label="To" value={sel.b} onPick={p => choose('b', p)} trips={trips.list} autoFocus={false} />
      </div>
      <WhenPicker when={when} onChange={setWhen} />

      {!sel.a && !sel.b && <div className="cm-hello"><Ribbons /><p>Where to?</p></div>}
      {!sel.a && !sel.b && me?.signedIn && <NextCommutes trips={trips.list} now={now} onOpen={t => {
        actions.setPlaces(placeOf(t.from), placeOf(t.to));
        if (t.arriveBy) setWhen({ mode: 'arrive', time: t.arriveBy });
      }} />}

      {sel.a && sel.b && <>
        {plan.loading && !plan.its.length && <p className="muted">Planning…</p>}
        {!plan.loading && plan.error && <p className="notice warn">{plan.error === 'unknown_place' || plan.error === '404'
          ? 'One of the places is not in the timetable.' : 'No trip found. Try another time.'}</p>}
        {!plan.loading && !plan.error && !plan.its.length && <p className="notice warn">No trip in the next few hours.</p>}
        {it === null && <ol className="cm-cards">
          {plan.its.map((o, i) => <li key={`${o.dep}-${o.arr}-${i}`}><ItineraryCard net={net} it={o} now={now} onOpen={() => setChosen(i)} /></li>)}
        </ol>}
        {it && <TripSteps net={net} it={it} me={me} from={sel.a} to={sel.b} onBack={() => { setChosen(null); setGo(false); }} onGo={() => setGo(true)} onSaved={trips.reload} />}
        {it && go && createPortal(<GoMode it={it} onBack={() => setGo(false)} onCancel={() => { setGo(false); setChosen(null); }} />, document.body)}
      </>}
    </section>
  );
}

export const placeOf = (p: SavedTrip['from']): PlaceRef =>
  p.id ? { id: p.id, name: p.label, kind: p.id.startsWith('place-') ? 'station' : 'stop' } : { id: `ll:${p.lat},${p.lon}`, name: p.label, kind: 'point' };

// ---- From / To --------------------------------------------------------------------------------------------
function PlaceField({ label, value, onPick, trips }: { label: string; value: PlaceRef | null; onPick: (p: PlaceRef | null) => void; trips: SavedTrip[]; autoFocus: boolean }) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [results, setResults] = useState<SearchResult[]>([]);
  const [active, setActive] = useState(0);
  const [locating, setLocating] = useState<'idle' | 'busy' | 'denied'>('idle');
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) { setResults([]); return; }
    const ctl = new AbortController();
    const t = window.setTimeout(() => {
      getJson<{ results: SearchResult[] }>(`api/v1/search?q=${encodeURIComponent(term)}&next=0&limit=8`, { signal: ctl.signal })
        .then(d => { setResults((d.results ?? []).filter(r => r.type !== 'route')); setActive(0); })
        .catch(() => undefined);
    }, 180);
    return () => { ctl.abort(); clearTimeout(t); };
  }, [q]);

  // Offered before typing: your location, saved places, recent ones.
  const offers = useMemo(() => {
    const seen = new Set<string>();
    const out: PlaceRef[] = [];
    for (const t of trips) for (const p of [t.from, t.to]) {
      const r = placeOf(p);
      if (!seen.has(r.id)) { seen.add(r.id); out.push({ ...r, name: p.label }); }
    }
    for (const r of recentPlaces()) if (!seen.has(r.id)) { seen.add(r.id); out.push(r); }
    return out.slice(0, 8);
  }, [trips, open]); // eslint-disable-line react-hooks/exhaustive-deps

  const list: PlaceRef[] = q.trim().length >= 2
    ? results.map(r => ({ id: r.id, name: r.name, kind: r.type === 'stop' ? 'stop' : 'station', detail: r.detail }))
    : offers;

  const pick = (p: PlaceRef | null) => { onPick(p); setQ(''); setOpen(false); input.current?.blur(); };
  const locate = () => {
    if (!navigator.geolocation) { setLocating('denied'); return; }
    setLocating('busy');
    navigator.geolocation.getCurrentPosition(
      pos => { setLocating('idle'); pick({ id: `ll:${pos.coords.latitude.toFixed(5)},${pos.coords.longitude.toFixed(5)}`, name: 'Your location', kind: 'point' }); },
      () => setLocating('denied'),
      { enableHighAccuracy: true, timeout: 12_000, maximumAge: 60_000 },
    );
  };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive(a => Math.min(list.length - 1, a + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(a => Math.max(0, a - 1)); }
    else if (e.key === 'Enter' && list[active]) { e.preventDefault(); pick(list[active]); }
    else if (e.key === 'Escape') { setOpen(false); input.current?.blur(); }
  };

  return (
    <div className={`cm-place${open ? ' open' : ''}`}>
      <label>
        <span className="cm-place-label">{label}</span>
        <input ref={input} value={open ? q : value?.name ?? ''} placeholder={label === 'From' ? 'Where from?' : 'Where to?'}
          onFocus={() => { setOpen(true); setQ(''); }} onBlur={() => window.setTimeout(() => setOpen(false), 150)}
          onChange={e => setQ(e.target.value)} onKeyDown={onKey} role="combobox" aria-expanded={open} aria-autocomplete="list" />
      </label>
      {value && !open && <button className="link cm-place-clear" onClick={() => onPick(null)} aria-label={`Clear ${label}`}>×</button>}
      {open && (
        <ul className="cm-place-list" role="listbox">
          {q.trim().length < 2 && (
            <li><button onMouseDown={e => e.preventDefault()} onClick={locate}>
              📍 {locating === 'busy' ? 'Finding you…' : 'Your location'}
              {locating === 'denied' && <small className="cm-place-note">Location is off. Allow it in the browser to use this.</small>}
            </button></li>
          )}
          {list.map((p, i) => (
            <li key={p.id} aria-selected={i === active}>
              <button onMouseDown={e => e.preventDefault()} onClick={() => pick(p)}>
                <span>{p.kind === 'stop' ? '🚏' : p.kind === 'point' ? '📍' : '🚉'} {p.name}</span>
                {p.detail && <small>{p.detail}</small>}
              </button>
            </li>
          ))}
          {q.trim().length >= 2 && !results.length && <li className="muted cm-place-empty">No match yet…</li>}
        </ul>
      )}
    </div>
  );
}

function WhenPicker({ when, onChange }: { when: When; onChange: (w: When) => void }) {
  const set = (mode: When['mode']) => {
    if (mode === 'now') { onChange({ mode, time: '' }); return; }
    const d = new Date(Date.now() + 15 * 60_000);
    const time = when.time || `${String(d.getHours()).padStart(2, '0')}:${String(Math.ceil(d.getMinutes() / 5) * 5 % 60).padStart(2, '0')}`;
    onChange({ mode, time });
  };
  return (
    <div className="cm-when" role="group" aria-label="When">
      {(['now', 'depart', 'arrive'] as const).map(m => (
        <button key={m} className={`btn small${when.mode === m ? ' primary' : ''}`} aria-pressed={when.mode === m} onClick={() => set(m)}>
          {m === 'now' ? 'Leave now' : m === 'depart' ? 'Depart at' : 'Arrive by'}
        </button>
      ))}
      {when.mode !== 'now' && (
        <input type="time" value={when.time} onChange={e => onChange({ ...when, time: e.target.value })} aria-label="Time" />
      )}
    </div>
  );
}

// ---- results ---------------------------------------------------------------------------------------------
function LegChip({ leg }: { leg: Leg }) {
  if (leg.kind === 'walk') return leg.seconds >= 60 ? <span className="cm-chip walk" title="Walk">🚶 {Math.round(leg.seconds / 60)}</span> : null;
  if (leg.shuttle) {
    return <span className="cm-chip shuttle" title={`Shuttle bus${leg.replaces ? `, replaces the ${leg.replaces}` : ''}`}>🚌 Shuttle</span>;
  }
  const bus = isBus(leg);
  const name = leg.short || leg.routeName.replace(/ Line$/, '');
  return <span className={`cm-chip${bus ? ' bus' : ''}`} style={bus ? undefined : { background: leg.color, color: leg.text }}>{bus ? '🚌 ' : ''}{name}</span>;
}

function ItineraryCard({ it, now, onOpen }: { net: Network; it: Itinerary; now: number; onOpen: () => void }) {
  const leave = it.leaveAt ?? it.dep;
  const shuttle = it.legs.find((l): l is RideLeg => l.kind === 'ride' && !!l.shuttle);
  return (
    <button className="cm-card" onClick={onOpen}>
      <span className="cm-card-top">
        <b className="cm-leave">{leaveText(leave, now)}</b>
        <span className="cm-dur">{mins(it.duration)}</span>
      </span>
      <span className="cm-card-times">{clock(it.dep)} – {clock(it.arr)}{it.transfers ? ` · ${it.transfers} change${it.transfers > 1 ? 's' : ''}` : ' · direct'}</span>
      <span className="cm-card-legs">{it.legs.map((l, i) => <LegChip key={i} leg={l} />)}</span>
      {shuttle && <span className="cm-card-note">🚧 Shuttle bus{shuttle.replaces ? ` replaces the ${shuttle.replaces}` : ''}</span>}
    </button>
  );
}

// ---- one trip, step by step ---------------------------------------------------------------------------------
function useLive(it: Itinerary | null) {
  const [live, setLive] = useState<Live | null>(null);
  useEffect(() => {
    setLive(null);
    const rides = it?.legs.filter((l): l is RideLeg => l.kind === 'ride') ?? [];
    if (!rides.length) return;
    const q = rides.map(l => [l.trip, l.from.id, l.to.id, l.dep, l.arr, l.route].join('|')).join(',');
    let alive = true;
    const check = () => {
      if (document.visibilityState !== 'visible') return;
      getJson<Live>(`api/v1/plan/live?legs=${encodeURIComponent(q)}`).then(d => { if (alive) setLive(d); }).catch(() => undefined);
    };
    check();
    const t = window.setInterval(check, 30_000);
    return () => { alive = false; clearInterval(t); };
  }, [it]);
  return live;
}

const delta = (s: number | null) => (s === null ? null : Math.abs(s) < 60 ? 'on time' : s > 0 ? `${Math.round(s / 60)} min late` : `${Math.round(-s / 60)} min early`);

function TripSteps({ net, it, me, from, to, onBack, onGo, onSaved }: {
  net: Network; it: Itinerary; me: PluginContext['me']; from: PlaceRef | null; to: PlaceRef | null;
  onBack: () => void; onGo: () => void; onSaved: () => void;
}) {
  const live = useLive(it);
  const now = useNow(15_000);
  const [saving, setSaving] = useState(false);
  let rideNo = -1;
  const leave = live?.leaveAt ?? it.leaveAt ?? it.dep;
  return (
    <div className="cm-trip">
      <div className="cm-trip-head">
        <b>Your trip</b>
        <span className="cm-trip-actions">
          {me?.signedIn && from && to && <button className="btn small" onClick={() => setSaving(s => !s)}>☆ Save</button>}
          <button className="btn small primary" onClick={onGo}>Go</button>
        </span>
      </div>
      <p className="cm-trip-leave"><b>{leaveText(leave, now)}</b> · arrive {clock(it.arr)} · {mins(it.duration)}</p>
      {saving && from && to && <SaveTrip from={from} to={to} arrive={it.arr} onDone={() => { setSaving(false); onSaved(); }} />}
      <ol className="cm-legs">
        {it.legs.map((leg, i) => {
          if (leg.kind === 'walk') {
            return <li key={i} className="walk"><span className="cm-leg-ico">🚶</span>
              <div><b>Walk {mins(leg.seconds)}</b> to {leg.to.name}</div></li>;
          }
          rideNo++;
          const lv = live?.legs[rideNo];
          const late = lv ? delta(lv.depDelta) : null;
          const bus = isBus(leg);
          return (
            <li key={i} className={`ride${leg.shuttle ? ' shuttle' : ''}`} style={{ '--line': bus ? '#FFC72C' : leg.color } as CSSProperties}>
              <span className="cm-leg-ico"><LegChip leg={leg} /></span>
              <div className="cm-leg-body">
                <div><b>{clock(leg.dep)}</b> board at {leg.from.name}</div>
                <div className="muted">{leg.shuttle ? `Shuttle bus${leg.replaces ? ` (replaces the ${leg.replaces})` : ''}` : leg.routeName}
                  {' '}towards {leg.headsign || '—'} · {leg.stops.length - 1} stop{leg.stops.length > 2 ? 's' : ''}</div>
                <div><b>{clock(leg.arr)}</b> get off at {leg.to.name}</div>
                <div className="cm-live">
                  {!live && <span className="muted">Checking live times…</span>}
                  {lv?.status === 'predicted' && <span className={`chip${lv.depDelta !== null && lv.depDelta > 120 ? ' late' : ' live'}`}>{late ?? 'live'}{lv.depPredicted ? ` · leaves ${clock(lv.depPredicted)}` : ''}</span>}
                  {lv?.status === 'cancelled' && !lv.instead && <span className="notice bad">This trip is cancelled. Pick another option.</span>}
                  {lv?.instead && <span className="chip live">{lv.status === 'cancelled' ? 'Replaced: ' : 'Live: '}next one leaves {clock(lv.instead.dep)}{lv.instead.arr ? `, arrives ${clock(lv.instead.arr)}` : ''}</span>}
                  {lv?.status === 'skipped' && <span className="notice warn">This stop is skipped on this trip.</span>}
                  {lv?.status === 'no_prediction' && !lv.instead && <span className="chip">{leg.shuttle ? 'Shuttles run from the timetable' : 'No live data yet (scheduled)'}</span>}
                  {lv?.status === 'unavailable' && <span className="chip">Live times unavailable</span>}
                  {lv?.vehicle && <span className="muted"> · #{lv.vehicle.label}{lv.vehicle.station ? ` near ${net.stationById.get(lv.vehicle.station)?.name ?? ''}` : ''}</span>}
                  {lv?.alerts.filter(x => !FACILITY.has(x.effect)).slice(0, 1).map(x => <p key={x.id} className="notice warn cm-leg-alert">{x.header}</p>)}
                </div>
              </div>
            </li>
          );
        })}
      </ol>
      <p className="cm-source muted">The plan is MBTA's published timetable{live?.asOf ? `; live check ${clock(live.asOf)}` : ''}.</p>
      <div className="k-foot"><button className="k-back" onClick={onBack}>Go back</button></div>
    </div>
  );
}

/** Go: a big countdown to leaving, then to each next step, readable at arm's length. */
function GoMode({ it, onBack, onCancel }: { it: Itinerary; onBack: () => void; onCancel: () => void }) {
  const live = useLive(it);
  const now = useNow(1000);
  const steps = it.legs.map((l, i) => ({
    at: l.dep + (l.kind === 'ride' ? (live?.legs[it.legs.slice(0, i).filter(x => x.kind === 'ride').length]?.depDelta ?? 0) : 0),
    text: l.kind === 'walk' ? `Walk to ${l.to.name}` : `${l.shuttle ? 'Shuttle bus' : l.short || l.routeName} towards ${l.headsign} from ${l.from.name}`,
  }));
  const leave = live?.leaveAt ?? it.leaveAt ?? it.dep;
  const nextIdx = steps.findIndex(s => s.at > now);
  const target = now < leave ? leave : nextIdx >= 0 ? steps[nextIdx].at : it.arr;
  const left = Math.max(0, target - now);
  const mm = Math.floor(left / 60), ss = String(left % 60).padStart(2, '0');
  const label = now < leave ? 'Leave in' : nextIdx >= 0 ? 'Next step in' : now < it.arr ? 'Arriving in' : 'You have arrived';
  return (
    <div className="cm-go" role="dialog" aria-label="Go">
      <div className="cm-go-band">Go</div>
      <div className="cm-go-readout">
        <p className="cm-go-label">{label}</p>
        {label !== 'You have arrived' && <p className="cm-go-count" aria-live="polite">{mm}:{ss}</p>}
      </div>
      <ol className="cm-go-steps">
        {steps.map((s, i) => <li key={i} className={i === nextIdx ? 'next' : s.at <= now ? 'done' : ''}><b>{clock(s.at)}</b> {s.text}</li>)}
        <li><b>{clock(it.arr)}</b> Arrive</li>
      </ol>
      <div className="k-foot"><button className="k-back" onClick={onBack}>Go back</button><button className="k-cancel" onClick={onCancel}>Cancel</button></div>
    </div>
  );
}

// ---- saved trips: "Next commute" -----------------------------------------------------------------------------
function NextCommutes({ trips, now, onOpen }: { trips: SavedTrip[]; now: number; onOpen: (t: SavedTrip) => void }) {
  const weekday = (new Date().getDay() + 6) % 7; // 0 = Monday
  const today = trips.filter(t => !t.days?.length || t.days.includes(weekday)).slice(0, 3);
  if (!today.length) return null;
  return (
    <div className="cm-commutes">
      <h3 className="cm-h">Today</h3>
      {today.map(t => <CommuteCard key={t.id} trip={t} now={now} onOpen={() => onOpen(t)} />)}
    </div>
  );
}

function CommuteCard({ trip, now, onOpen }: { trip: SavedTrip; now: number; onOpen: () => void }) {
  const [it, setIt] = useState<Itinerary | null | undefined>(undefined);
  useEffect(() => {
    const when: When = trip.arriveBy && todayAt(trip.arriveBy) > nowS() ? { mode: 'arrive', time: trip.arriveBy } : { mode: 'now', time: '' };
    getJson<{ itineraries?: Itinerary[] }>(planUrl(placeOf(trip.from), placeOf(trip.to), when, 1))
      .then(d => setIt(d.itineraries?.[0] ?? null)).catch(() => setIt(null));
  }, [trip.id, Math.floor(now / 300)]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <button className="cm-card cm-commute" onClick={onOpen}>
      <span className="cm-card-top"><b>{trip.name}</b>{it && <span className="cm-leave">{leaveText(it.leaveAt ?? it.dep, now)}</span>}</span>
      <span className="cm-card-times">{trip.from.label} → {trip.to.label}{trip.arriveBy ? ` · arrive by ${trip.arriveBy}` : ''}</span>
      {it && <span className="cm-card-legs">{it.legs.map((l, i) => <LegChip key={i} leg={l} />)}</span>}
      {it === null && <span className="muted">No trip found right now.</span>}
    </button>
  );
}

// ---- the chosen trip on the map ---------------------------------------------------------------------------
function useTraces(net: Network, it: Itinerary | null, setTraces: (t: Trace[]) => void, fit: (b: [number, number, number, number]) => void) {
  useEffect(() => {
    if (!it) { setTraces([]); return; }
    const traces: Trace[] = [];
    const box: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
    const grow = (pts: Float32Array) => {
      for (let i = 0; i < pts.length; i += 2) {
        box[0] = Math.min(box[0], pts[i]); box[2] = Math.max(box[2], pts[i]);
        box[1] = Math.min(box[1], pts[i + 1]); box[3] = Math.max(box[3], pts[i + 1]);
      }
    };
    for (const leg of it.legs) {
      const [ax, ay] = project(net, leg.from.lat, leg.from.lon);
      const [bx, by] = project(net, leg.to.lat, leg.to.lon);
      let pts: Float32Array | null = null;
      if (leg.kind === 'ride') {
        const l = net.lineById.get(leg.route);
        if (l) pts = sliceTrack(l, ax, ay, bx, by);
        if (!pts) pts = new Float32Array(leg.stops.flatMap(s => project(net, s.lat, s.lon)));
      } else pts = new Float32Array([ax, ay, bx, by]);
      grow(pts);
      traces.push({ color: leg.kind === 'ride' ? (isBus(leg) ? '#e0a800' : leg.color) : '#1d1d1f', walk: leg.kind === 'walk', pts });
    }
    setTraces(traces);
    if (Number.isFinite(box[0])) fit(box);
    return () => setTraces([]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [it]);
}
