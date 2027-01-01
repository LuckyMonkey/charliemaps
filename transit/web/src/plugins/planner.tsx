import { explicitTripLink, loadSession, saveSession } from './trip-session';
import { smoothClock, countdown, confirmDelay, type SmoothClock, type ConfirmedDelay } from './calm-time';
import { LineChoices } from '../lineChoices';
// The planner: From and To, when, then trip cards ("Leave in 6 min") and the chosen trip step by step.
// Plans come from the timetable first (api/v1/plan), then again with the MBTA's predictions worked in (live=1). An opened trip
// checks its own rides (api/v1/plan/live). Every time says which of the two it is (livetimes.ts, docs/TIMING.md).
import { Fragment, Suspense, lazy, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { stationIndex } from './station/data';
import { project, type Line, type Network } from '../data';
import { sliceTrack, type Trace } from '../MapView';
import { getJson } from './api';
import type { PlaceRef, PluginContext } from './registry';
import { SaveTrip, useTrips, type SavedTrip } from './trips';
import { Ribbons } from '../Brand';
import { createPortal } from 'react-dom';
import { RideCard, useGps } from './ride';
import { act, advance, createRideState, jumpTo, loadRideState, saveRideState, type RideState, type TrainReport, positionPhase, shouldAskRideCheck, estimatedDestinationAt } from './ridestate';
import { clearActiveTrip, loadActiveTrip, rideKey, saveActiveTrip, showMap, type ActiveTrip } from './activetrip';
import { WalkCard } from './walk';
import { vehicleWord } from './ridehelpers';
import { againFrom, againTo, dayText, loadHistory, minutesOf, planTime, recordEnd, recordStart, removeTrip, timeText, usualTrips } from './history';
import { TripDing } from './ding';
import { departTime, matchShared, sendLink, sharedAtLoad, shareQuery, shareUrl } from './triplink';
import popular from '../popular.json';
import { quickPlaces, useAgain } from './quickplaces';
import type { Used } from './quickplaces';
import { learnedStations, loadLearning, recordSignal, recordStation, saveLearning, signalUsuallyLost } from './learn';
import { atFor, dateFor, dayLabel, hourLabel, hoursFor, stepTime, whenFromUrl } from './when';
import { GO, tripOpened } from './playtest';
import { age, cardNote, catchUp, keepKnown, lateText, missedChange, ridesNow, worthAsking, type TimesFrom } from './livetimes';
import { rideEnd, stayText, wholeRides } from './stay';

// ---- shapes of the API --------------------------------------------------------------------------------------
type Place = { id: string; name: string; lat: number; lon: number };
export type RideLeg = {
  kind: 'ride'; route: string; routeName: string; short: string; mode: string; color: string; text: string; trip: string;
  headsign: string; from: Place; to: Place; dep: number; arr: number; stops: Place[]; stopTimes?: number[]; shuttle?: boolean; replaces?: string;
  sched?: { dep: number; arr: number }; times?: TimesFrom;
  /** The same vehicle as the ride before: nobody gets off (stay.ts). */
  stay?: boolean;
};
type WalkLeg = { kind: 'walk'; from: Place; to: Place; dep: number; arr: number; seconds: number };
type Leg = RideLeg | WalkLeg;
export type Fare = { card: number | null; cash: number | null; currency: 'USD'; parts: { legIndex: number; product: string; amount: number }[]; notes: string[] };
export type Itinerary = { dep: number; arr: number; leaveAt?: number; duration: number; transfers: number; walkS?: number; legs: Leg[]; notes?: string[]; fare?: Fare };
type LiveLeg = {
  instead: { trip: string; dep: number; arr: number | null; vehicle: string | null } | null; trip: string; status: string;
  depDelta: number | null; arrDelta: number | null; depPredicted: number | null; arrPredicted: number | null;
  vehicle: { label: string; station: string | null; status: string } | null;
  alerts: { id: string; header: string; severity: number; effect: string }[];
};
type Live = { live: boolean; asOf: number | null; legs: LiveLeg[]; leaveAt?: number };
type SearchResult = { type: 'station' | 'stop' | 'route'; id: string; name: string; detail: string; lines: { color: string; mode: string }[] };

export type When = { mode: 'now' | 'depart' | 'arrive'; time: string; date: string };

// ---- small helpers ------------------------------------------------------------------------------------------
const TZ = 'America/New_York';
export const clock = (t: number) => new Date(t * 1000).toLocaleTimeString([], { timeZone: TZ, hour: 'numeric', minute: '2-digit' });
export const mins = (s: number) => (s < 3600 ? `${Math.max(1, Math.round(s / 60))} min` : `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min`);
const nowS = () => Math.floor(Date.now() / 1000);
const FACILITY = new Set(['ELEVATOR_CLOSURE', 'ESCALATOR_CLOSURE', 'ACCESS_ISSUE', 'FACILITY_ISSUE', 'PARKING_ISSUE', 'PARKING_CLOSURE', 'BIKE_ISSUE', 'STATION_ISSUE']);
const isBus = (l: RideLeg) => vehicleWord(l) === 'bus';
const dollars = (c: number) => `$${(c / 100).toFixed(2)}`;
/** The same line with its price standing out: the first dollar amount is what people look for on a card. */
function fareParts(f?: Fare) {
  const line = fareLine(f), m = line ? /^\$[\d.]+/.exec(line) : null;
  return m ? <><b>{m[0]}</b>{line!.slice(m[0].length)}</> : line;
}
/** The trip's fare from the MBTA's fare data (the API prices it); nothing at all from an API without fares. */
function fareLine(f?: Fare) {
  if (!f) return null;
  if (f.card === null && f.cash === null) return 'Fare not known';
  if (f.card !== null && f.cash !== null)
    return f.card === f.cash ? `${dollars(f.card)} with a CharlieCard, contactless or cash` : `${dollars(f.card)} with a CharlieCard or contactless · ${dollars(f.cash)} cash`;
  return f.card !== null ? `${dollars(f.card)} with a CharlieCard or contactless` : `${dollars(f.cash!)} cash`;
}

/** "Leave in 6 min", "Leave now", "Leave at 8:12". */
export function leaveText(leaveAt: number, now: number, today = true) {
  if (!today) return `Leave at ${clock(leaveAt)}`;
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
function recentPlaces(): Used[] {
  try { return (JSON.parse(localStorage.getItem(RECENT) ?? '[]') as Used[]).filter(p => p && p.id && p.name).slice(0, 20); } catch { return []; }
}
function remember(p: PlaceRef) {
  if (p.kind === 'point') return; // a position is not a place to come back to
  try { localStorage.setItem(RECENT, JSON.stringify(useAgain(recentPlaces(), { id: p.id, name: p.name, kind: p.kind }))); } catch { /* private mode */ }
}

/** Tiles to start from: your own places, then the busiest stations, so the first station is one tap. */
function QuickPlaces({ net, trips, not, onPick }: { net: Network; trips: SavedTrip[]; not?: string; onPick: (p: PlaceRef) => void }) {
  const { yours, busy } = useMemo(() => quickPlaces({
    saved: trips.flatMap(t => [t.from, t.to].map(p => ({ ...placeOf(p), name: p.label }))), used: recentPlaces(), learned: learnedStations(loadLearning()).slice(0, 4),
    popular: popular.stations.map(s => String(s[0])), not: [not],
    station: id => { const s = net.stationById.get(id); return s && { id, name: s.name, kind: s.rank === 4 ? 'stop' : 'station' }; },
  }), [net, trips, not]);
  const tiles = (list: typeof yours) => <ul className="cm-tiles">{list.map(p => {
    const s = net.stationById.get(p.id);
    // subway colours first; a station on two branches of one line shows its colour once
    const colors = s && s.rank < 4 ? [...new Set(s.lines.map(l => net.lines[l]).filter(l => l && l.mode !== 'bus').sort((a, b) => a.index - b.index).map(l => (l.mode === 'rail' ? '#80276C' : l.color)))].slice(0, 4) : [];
    return <li key={p.id}><button onClick={() => onPick({ id: p.id, name: p.name, kind: p.kind })}>
      <span className="cm-tile-name">{p.name}</span>
      <span className="cm-tile-lines" aria-hidden="true">{colors.length ? colors.map(c => <i key={c} style={{ background: c }} />) : p.kind === 'point' ? '📍' : '🚏'}</span>
    </button></li>;
  })}</ul>;
  return <>
    {yours.length > 0 && <><h3 className="cm-h">Your places</h3>{tiles(yours)}</>}
    {busy.length > 0 && <><h3 className="cm-h">Busiest stations</h3>{tiles(busy)}</>}
  </>;
}

// ---- the plan request -----------------------------------------------------------------------------------------
export function planUrl(a: PlaceRef, b: PlaceRef, when: When, count = 4) {
  const q = new URLSearchParams({ from: a.id, to: b.id, count: String(count) });
  if (when.mode !== 'now' && when.time) {
    q.set('mode', when.mode === 'arrive' ? 'arrive' : 'depart');
    let at = atFor(when.date, when.time);
    if (!when.date && at < nowS() - 12 * 3600) at += 86400;
    q.set('at', String(at));
  }
  return `api/v1/plan?${q}`;
}

type Answer = { itineraries?: Itinerary[]; error?: string; source?: string; asOf?: number | null };
type PlanState = { its: Itinerary[]; error: string | null; loading: boolean; live: 'checking' | 'live' | 'none' | 'off'; asOf: number | null };
const NO_PLAN: PlanState = { its: [], error: null, loading: false, live: 'off', asOf: null };
/** `watching`: the list of trips is on screen, so its live times are asked again every minute. */
function usePlan(a: PlaceRef | null, b: PlaceRef | null, when: When, watching: boolean) {
  const [state, setState] = useState<PlanState>(NO_PLAN);
  const [tick, setTick] = useState(0);
  // The question itself decides when to plan again: places, time AND day. (A list of single fields once forgot the day, and
  // showed Thursday's trips under "Saturday": found in a playtest, 2026-12-31.)
  const asked = a && b ? planUrl(a, b, when) : null;
  const at = Number(new URLSearchParams(asked?.split('?')[1]).get('at')) || null;
  // Trips leaving soon go stale: ask again every minute while someone looks, and at once when they come back.
  useEffect(() => {
    if (!watching || !asked || (at && !worthAsking(at, nowS()))) return;
    const again = () => { if (document.visibilityState === 'visible') setTick(x => x + 1); };
    const t = window.setInterval(again, 60_000);
    document.addEventListener('visibilitychange', again);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', again); };
  }, [watching, asked, at]);
  const answered = useRef<string | null>(null);
  useEffect(() => {
    if (!asked) { answered.current = null; setState(NO_PLAN); return; }
    const ctl = new AbortController();
    const same = answered.current === asked;   // the same question again ("leave now", a minute later) keeps its trips meanwhile
    const live = !at || worthAsking(at, nowS());
    if (!same) setState({ ...NO_PLAN, loading: true });
    const ask = (url: string) => getJson<Answer>(url, { signal: ctl.signal });
    const show = (d: Answer, now: PlanState['live']) => { if (!ctl.signal.aborted) { answered.current = asked; setState({ its: d.itineraries ?? [], error: d.error ?? null, loading: false, live: now, asOf: d.asOf ?? null }); } };
    // a phone's time wheel changes the time at every notch: wait until it rests
    const t = window.setTimeout(async () => {
      try { if (!same) show(await ask(asked), live ? 'checking' : 'off'); }
      catch (e) { if (!ctl.signal.aborted) setState({ ...NO_PLAN, error: String((e as Error).message || e) }); return; }
      if (!live) return;
      try { const d = await ask(`${asked}&live=1`); show(d, d.source === 'live' ? 'live' : 'none'); }
      catch { if (!ctl.signal.aborted) setState(s => ({ ...s, live: s.live === 'live' ? 'live' : 'none' })); }
    }, when.mode === 'now' ? 0 : 350);
    return () => { ctl.abort(); clearTimeout(t); };
  }, [asked, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  return state;
}

// ---- the plugin -------------------------------------------------------------------------------------------
export function Planner(ctx: PluginContext) {
  const { net, sel, actions, me } = ctx;
  const [initial] = useState(() => explicitTripLink(location.search) ? null : loadSession(nowS()));
  // Opened from a shared trip link: plan that departure, then open the itinerary that rides the same trips.
  const [shared, setShared] = useState(sharedAtLoad);
  const [sharedNote, setSharedNote] = useState<string | null>(null);
  const [when, setWhen] = useState<When>(() => initial?.when ? { ...initial.when, date: initial.when.date ?? '' } : whenFromUrl(location.search) ?? (sharedAtLoad && sharedAtLoad.dep > nowS() ? { mode: 'depart', time: departTime(sharedAtLoad.dep), date: dateFor(sharedAtLoad.dep) } : { mode: 'now', time: '', date: '' }));
  const [chosen, setChosen] = useState<Itinerary | null>(initial?.screen === 'steps' ? initial.itinerary : null);
  const [active, setActive] = useState<ActiveTrip | null>(() => initial ? initial.active : !new URLSearchParams(location.search).has('a') && !new URLSearchParams(location.search).has('b') ? loadActiveTrip(nowS()) : null);
  const [go, setGo] = useState(() => initial ? initial.screen === 'go' : !new URLSearchParams(location.search).has('a') && !new URLSearchParams(location.search).has('b') && !!loadActiveTrip(nowS()));
  const [showActiveSteps, setShowActiveSteps] = useState(initial?.screen === 'steps' && !!initial.active && !initial.itinerary);
  const [picking, setPicking] = useState<'a' | 'b' | null>(null);
  const plan = usePlan(sel.a, sel.b, when, !chosen && !picking && !(active && (go || showActiveSteps)));
  const now = useNow(15_000);
  const trips = useTrips(me?.signedIn ?? false);
  const selection = useRef([sel.a?.id, sel.b?.id, when.mode, when.time, when.date].join('|'));
  useEffect(() => { const key = [sel.a?.id, sel.b?.id, when.mode, when.time, when.date].join('|'); if (selection.current !== key) { selection.current = key; setChosen(null); } }, [sel.a?.id, sel.b?.id, when.mode, when.time, when.date]);
  useEffect(() => {
    const q = new URLSearchParams(location.search);
    if (when.mode === 'now') { q.delete('when'); q.delete('time'); q.delete('date'); }
    else { q.set('when', when.mode); q.set('time', when.time); if (when.date) q.set('date', when.date); else q.delete('date'); }
    const url = `${location.pathname}${q.toString() ? `?${q}` : ''}${location.hash}`;
    if (url !== `${location.pathname}${location.search}${location.hash}`) history.replaceState(history.state, '', url);
  }, [when]);
  useEffect(() => { const refresh = () => { if (!loadActiveTrip(nowS())) { setActive(null); setGo(false); } }; window.addEventListener('cm-active-trip', refresh); return () => window.removeEventListener('cm-active-trip', refresh); }, []);
  const onScreen = !!active && (go || showActiveSteps);
  useEffect(() => { window.dispatchEvent(new CustomEvent('cm-go-visibility', { detail: onScreen })); return () => { window.dispatchEvent(new CustomEvent('cm-go-visibility', { detail: false })); }; }, [onScreen]);
  /** Leave the Go screen: arrived ends the trip; otherwise the map comes back and the floating pill returns to the trip. */
  const leaveGo = (arrived: boolean) => { if (arrived) { if (active) recordEnd(active.itinerary, 'arrived'); clearActiveTrip(); setActive(null); } else showMap(); setShowActiveSteps(false); setGo(false); };
  useEffect(() => { saveSession({ version: 2, updatedAt: nowS(), from: sel.a, to: sel.b, when, itinerary: chosen, active, screen: go && active ? 'go' : chosen || (active && showActiveSteps) ? 'steps' : 'map' }); }, [sel.a, sel.b, when, chosen, active, go, showActiveSteps]);
  useEffect(() => {
    if (!go) return;
    history.pushState({ cmGo: true }, '', '#go');
    const back = () => leaveGo(!!active && loadRideState(rideKey(active.itinerary))?.state === 'arrived');
    window.addEventListener('popstate', back);
    return () => { window.removeEventListener('popstate', back); if (history.state?.cmGo) history.back(); };
  }, [go]); // The active trip is fixed for this Go session.

  useEffect(() => { if (active && now >= active.itinerary.arr + 10800) { clearActiveTrip(); setActive(null); setGo(false); setShowActiveSteps(false); } }, [active, now]);
  useEffect(() => {
    if (!shared || plan.loading || !sel.a || !sel.b) return;
    const match = matchShared(plan.its, shared);
    if (match) { setChosen(match); setSharedNote(null); }
    else if (plan.its.length || plan.error) setSharedNote(shared.dep <= nowS() ? `The shared trip left at ${clock(shared.dep)}. Here are the next ones.` : 'The shared trip is not in the timetable any more. Here are the nearest ones.');
    else return;
    setShared(null);
  }, [shared, plan.its, plan.loading, plan.error, sel.a?.id, sel.b?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  // The address carries the chosen trip, so the address itself is a link to it.
  useEffect(() => {
    if (shared) return; // still opening a shared link: leave its address alone
    const q = new URLSearchParams(location.search);
    const t = chosen ? shareQuery(chosen, sel.a, sel.b) : null;
    if (t?.get('trip') && q.get('a') === t.get('a') && q.get('b') === t.get('b')) { q.set('trip', t.get('trip')!); q.set('dep', t.get('dep')!); }
    else { q.delete('trip'); q.delete('dep'); }
    const url = `${location.pathname}${q.toString() ? `?${q}` : ''}${location.hash}`;
    if (url !== `${location.pathname}${location.search}${location.hash}`) history.replaceState(history.state, '', url);
  }, [chosen, shared, sel.a?.id, sel.b?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const it = chosen;
  useTraces(net, it, ctx.map.traces, ctx.map.fit);

  const choose = (k: 'a' | 'b', p: PlaceRef | null) => {
    if (p) remember(p);
    actions.setPlaces(k === 'a' ? p : sel.a, k === 'b' ? p : sel.b);
  };

  if (picking) return <PlacePicker net={net} alerted={ctx.alerted} label={picking === 'a' ? 'From' : 'To'} other={(picking === 'a' ? sel.b : sel.a)?.id} trips={trips.list}
    onPick={p => { choose(picking, p); setPicking(null); }} onClose={() => setPicking(null)}
    onMap={() => { actions.pickOnMap(picking); setPicking(null); }} />;

  return (
    <section className="cm-planner" aria-label="Plan a trip">
      <div className="cm-places">
        <PlaceField label="From" value={sel.a} onOpen={() => setPicking('a')} onClear={() => choose('a', null)} />
        <button className="btn small cm-swap" onClick={() => actions.setPlaces(sel.b, sel.a)} aria-label="Swap From and To" title="Swap">⇅</button>
        <PlaceField label="To" value={sel.b} onOpen={() => setPicking('b')} onClear={() => choose('b', null)} />
      </div>
      <WhenPicker when={when} onChange={setWhen} />
      {active && showActiveSteps && !go && <TripSteps net={net} it={active.itinerary} me={me} from={active.from} to={active.to} share onBack={() => setShowActiveSteps(false)} onGo={() => setGo(true)} onSaved={trips.reload} />}
      {active && go && createPortal(<GoMode net={net} it={active.itinerary} from={active.from} to={active.to} onBack={leaveGo} onExpire={() => { clearActiveTrip(); setActive(null); setGo(false); setShowActiveSteps(false); }} onCancel={() => { recordEnd(active.itinerary, 'cancelled'); clearActiveTrip(); setActive(null); setGo(false); setChosen(null); setShowActiveSteps(false); }} />, document.body)}

      {!sel.a && !sel.b && me?.signedIn && <NextCommutes trips={trips.list} now={now} onOpen={t => {
        actions.setPlaces(placeOf(t.from), placeOf(t.to));
        if (t.arriveBy) setWhen({ mode: 'arrive', time: t.arriveBy, date: '' });
      }} />}
      {!sel.a && !sel.b && <TripHistory now={now} onPlan={(from, to, minutes) => { actions.setPlaces(from, to); setWhen({ mode: 'depart', time: planTime(minutes), date: '' }); }} />}

      {!(sel.a && sel.b) && <div className="cm-start" key={sel.a ? 'b' : 'a'}>
        <h2 className="cm-hello"><Ribbons /><span>{sel.a ? 'Where to?' : 'Where from?'}</span></h2>
        <QuickPlaces net={net} trips={trips.list} not={(sel.a ?? sel.b)?.id} onPick={p => choose(sel.a ? 'b' : 'a', p)} />
      </div>}

      {sel.a && sel.b && <>
        {plan.loading && !plan.its.length && <p className="muted">Planning…</p>}
        {!plan.loading && plan.error && <p className="notice warn">{plan.error === 'unknown_place' || plan.error === '404'
          ? 'One of the places is not in the timetable, or there is no timetable for that day yet.' : plan.error === '503' ? 'The timetable could not load. Check your connection and try again.' : 'No trip found. Try another time.'}</p>}
        {!plan.loading && !plan.error && !plan.its.length && <p className="notice warn">No trip in the next few hours.</p>}
        {sharedNote && it === null && <p className="notice warn">{sharedNote}</p>}
        {it === null && <>
          {when.mode !== 'now' && <h3 className="cm-plan-day">{dayLabel(when.date || dateFor(plan.its[0]?.dep ?? now))}</h3>}
          <ol className="cm-cards">
          {plan.its.map((o, i) => <li key={`${o.dep}-${o.arr}-${i}`}><ItineraryCard net={net} it={o} now={now} today={when.mode === 'now' || (when.date || dateFor(o.dep)) === dateFor(now)} live={plan.live} asOf={plan.asOf} onOpen={() => { setChosen(o); window.parent.postMessage(tripOpened(when, now), GO); }} /></li>)}
          </ol>
        </>}
        {it && <TripSteps net={net} it={it} me={me} from={sel.a} to={sel.b} share liveAllowed={when.mode === 'now' || (when.date || dateFor(it.dep)) === dateFor(now)} onBack={() => setChosen(null)} onGo={() => { const next: ActiveTrip = { version: 1, itinerary: it, from: sel.a!, to: sel.b!, startedAt: nowS() }; recordStart(it, sel.a!, sel.b!, nowS()); try { if (!active || rideKey(active.itinerary) !== rideKey(it)) localStorage.removeItem(rideKey(it)); /* same trip you are on: keep where you are */ } catch { /* unavailable */ } saveActiveTrip(next); setActive(next); setChosen(null); setShowActiveSteps(false); setGo(true); }} onSaved={trips.reload} />}
      </>}
    </section>
  );
}

/** Usual trips (learned from the history) and the history itself: every trip you started, until you remove it. */
function TripHistory({ now, onPlan }: { now: number; onPlan: (from: PlaceRef, to: PlaceRef, minutes: number) => void }) {
  const [list, setList] = useState(() => loadHistory());
  const [all, setAll] = useState(false);
  useEffect(() => {
    const reload = () => setList(loadHistory());
    window.addEventListener('cm-history', reload); window.addEventListener('storage', reload);
    return () => { window.removeEventListener('cm-history', reload); window.removeEventListener('storage', reload); };
  }, []);
  if (!list.length) return null;
  const usual = usualTrips(list, now).slice(0, 3);
  const shown = all ? list : list.slice(0, 5);
  const chip = (r: { short: string; routeName: string; mode: string; color: string; text: string }, i: number) =>
    <span key={i} className={`cm-hist-ride${r.mode === 'bus' ? ' bus' : ''}`} style={{ background: r.mode === 'bus' ? '#FFC72C' : r.color, color: r.mode === 'bus' ? '#000' : r.text || '#fff' }}>{r.short || r.routeName}</span>;
  return (
    <section className="cm-history" aria-label="Your trips">
      {usual.length > 0 && <>
        <h3 className="cm-h">Usual trips</h3>
        <ul className="cm-usual">{usual.map(u => <li key={u.key}><button onClick={() => onPlan(u.from, u.to, u.minutes)}>
          <b className="cm-usual-time">{timeText(u.minutes)}</b>
          <span className="cm-usual-what"><span>{u.from.name} → {u.to.name}</span>
            <small className="muted">{u.weekdays ? 'Weekdays' : 'Most days'} · {u.days} times lately {u.rides.map(chip)}</small></span>
        </button></li>)}</ul>
      </>}
      <details className="cm-line-fold" open={!usual.length}>
        <summary><span className="cm-h">Trip history</span><span className="cm-fold-n">{list.length}</span></summary>
        <p className="muted cm-hist-note">Kept on this phone. Remove the trips that aren't habits: your usual trips come from what is left.</p>
        <ul className="cm-hist">{shown.map(e => <li key={e.id} className={e.ended === 'cancelled' ? 'cancelled' : ''}>
          <button className="cm-hist-again" onClick={() => onPlan(againFrom(e), againTo(e), minutesOf(e.dep))} aria-label={`Plan again: ${againFrom(e).name} to ${againTo(e).name} at ${clock(e.dep)}`}>
            <span className="cm-hist-when">{dayText(e.dep, now)} · {clock(e.dep)}{e.ended === 'cancelled' ? ' · cancelled' : ''}</span>
            <span className="cm-hist-what">{againFrom(e).name} → {againTo(e).name} {e.rides.map(chip)}</span>
          </button>
          <button className="link cm-hist-remove" onClick={() => removeTrip(e.id)} aria-label={`Remove ${againFrom(e).name} to ${againTo(e).name}, ${dayText(e.dep, now)}, from the history`}>✕</button>
        </li>)}</ul>
        {list.length > shown.length && <button className="link" onClick={() => setAll(true)}>Show all {list.length}</button>}
      </details>
    </section>
  );
}

export const placeOf = (p: SavedTrip['from']): PlaceRef =>
  p.id ? { id: p.id, name: p.label, kind: p.id.startsWith('place-') ? 'station' : 'stop' } : { id: `ll:${p.lat},${p.lon}`, name: p.label, kind: 'point' };

// ---- From / To ----------------------------------------------------------------------------------------------
// A field is a button: tapping it opens the chooser (lines and their stations, saved and recent places, your location,
// the map). The keyboard only comes up when the person taps Search.
function PlaceField({ label, value, onOpen, onClear }: { label: 'From' | 'To'; value: PlaceRef | null; onOpen: () => void; onClear: () => void }) {
  return (
    <div className={`cm-place${value ? ' set' : ''}`}>
      <button className="cm-place-btn" onClick={onOpen} aria-label={`${label}: ${value?.name ?? 'not chosen'}. Change`}>
        <span className={`cm-place-dot ${label === 'From' ? 'a' : 'b'}`} aria-hidden="true" />
        <span className="cm-place-text">{value ? value.name : label === 'From' ? 'Where from?' : 'Where to?'}</span>
      </button>
      {value && <button className="link cm-place-clear" onClick={onClear} aria-label={`Clear ${label}`}>×</button>}
    </div>
  );
}

/** A line's stations in riding order: the longest pattern first, then what its branches add. */
function lineStations(line: Line): number[] {
  const out0 = line.patterns.filter(p => p.dir === 0);
  const typical = out0.filter(p => p.typical);
  const use = (typical.length ? typical : out0.length ? out0 : line.patterns).slice().sort((a, b) => b.stops.length - a.stops.length);
  const seen = new Set<number>();
  const out: number[] = [];
  for (const p of use) for (const s of p.stops) if (!seen.has(s)) { seen.add(s); out.push(s); }
  return out;
}

type PickView = { kind: 'home' } | { kind: 'search' } | { kind: 'line'; id: string };

function PlacePicker({ net, alerted, label, other, trips, onPick, onClose, onMap }: {
  net: Network; alerted: Record<string, number>; label: 'From' | 'To'; other?: string; trips: SavedTrip[]; onPick: (p: PlaceRef) => void; onClose: () => void; onMap: () => void;
}) {
  const [stack, setStack] = useState<PickView[]>([{ kind: 'home' }]);
  const view = stack[stack.length - 1];
  const push = (v: PickView) => setStack(s => [...s, v]);
  const back = () => (stack.length > 1 ? setStack(s => s.slice(0, -1)) : onClose());
  const [locating, setLocating] = useState<'idle' | 'busy' | 'denied'>('idle');

  const locate = () => {
    if (!navigator.geolocation) { setLocating('denied'); return; }
    setLocating('busy');
    navigator.geolocation.getCurrentPosition(
      pos => { setLocating('idle'); onPick({ id: `ll:${pos.coords.latitude.toFixed(5)},${pos.coords.longitude.toFixed(5)}`, name: 'Your location', kind: 'point' }); },
      () => setLocating('denied'),
      { enableHighAccuracy: true, timeout: 12_000, maximumAge: 60_000 },
    );
  };
  const station = (si: number) => {
    const s = net.stations[si];
    onPick({ id: s.id, name: s.name, kind: s.rank === 4 ? 'stop' : 'station' });
  };

  const line = view.kind === 'line' ? net.lineById.get(view.id) : undefined;
  const title = view.kind === 'line' && line ? lineName(line)
    : view.kind === 'search' ? 'Search' : label === 'From' ? 'Where from?' : 'Where to?';

  return (
    <section className="cm-picker" aria-label={`Choose ${label}`}>
      <header className="cm-picker-head">
        <button className="cm-icon-btn" onClick={back} aria-label={stack.length > 1 ? 'Back' : 'Close'}>{stack.length > 1 ? '‹' : '×'}</button>
        <h2>{title}</h2>
        <span className={`cm-place-dot ${label === 'From' ? 'a' : 'b'}`} aria-hidden="true" />
      </header>

      {view.kind === 'home' && <>
        <button className="cm-search-btn" onClick={() => push({ kind: 'search' })}>🔍 <span>Search stations, stops and bus routes</span></button>
        <div className="cm-quick">
          <button onClick={locate} disabled={locating === 'busy'}>📍 {locating === 'busy' ? 'Finding you…' : 'Your location'}</button>
          <button onClick={onMap}>🗺️ On the map</button>
        </div>
        {locating === 'denied' && <p className="cm-place-note">Location is off. Allow it in the browser to use this.</p>}
        <QuickPlaces net={net} trips={trips} not={other} onPick={onPick} />
        <LineChoices net={net} alerted={alerted} onLine={id => push({ kind: 'line', id })} />
      </>}

      {view.kind === 'line' && line && <ol className="cm-stops" style={{ '--line': line.color } as CSSProperties}>
        {lineStations(line).map(si => {
          const s = net.stations[si];
          return <li key={si} className={s.transfer ? 'transfer' : ''}><button onClick={() => station(si)}>
            <span className="cm-stop-dot" aria-hidden="true" /><span className="cm-plist-name">{s.name}</span>
          </button></li>;
        })}
      </ol>}

      {view.kind === 'search' && <PlaceSearch net={net} onPick={onPick} onLine={id => push({ kind: 'line', id })} />}
    </section>
  );
}

const lineName = (l: Line) => (l.mode === 'bus' ? `${l.short} ${l.name !== l.short ? `· ${l.name}` : ''}`.trim() : l.mode === 'silver' ? `${l.short} ${l.name}` : l.name);

/** Only opened on purpose, so the keyboard may come up here. */
function PlaceSearch({ net, onPick, onLine }: { net: Network; onPick: (p: PlaceRef) => void; onLine: (id: string) => void }) {
  const [q, setQ] = useState('');
  const [results, setResults] = useState<SearchResult[]>([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) { setResults([]); return; }
    const ctl = new AbortController();
    setBusy(true);
    const t = window.setTimeout(() => {
      getJson<{ results: SearchResult[] }>(`api/v1/search?q=${encodeURIComponent(term)}&next=0&limit=10`, { signal: ctl.signal })
        .then(d => { setResults(d.results ?? []); setBusy(false); })
        .catch(() => setBusy(false));
    }, 180);
    return () => { ctl.abort(); clearTimeout(t); };
  }, [q]);
  return <>
    <input className="cm-search-input" type="search" autoFocus value={q} onChange={e => setQ(e.target.value)}
      placeholder="Station, stop or bus number" aria-label="Search stations, stops and bus routes" enterKeyHint="search" />
    <ul className="cm-plist">{results.map(r => (
      <li key={`${r.type}:${r.id}`}><button onClick={() => (r.type === 'route' ? (net.lineById.has(r.id) ? onLine(r.id) : undefined)
        : onPick({ id: r.id, name: r.name, kind: r.type === 'stop' ? 'stop' : 'station', detail: r.detail }))}>
        <span className="cm-plist-ico">{r.type === 'route' ? '🛤️' : r.type === 'stop' ? '🚏' : '🚉'}</span>
        <span className="cm-plist-name">{r.name}{r.detail && <small>{r.detail}</small>}</span>
        {r.type === 'route' && <span className="cm-chev">›</span>}
      </button></li>
    ))}</ul>
    {q.trim().length >= 2 && !busy && !results.length && <p className="muted cm-place-note">Nothing found yet.</p>}
  </>;
}

const clockNow = () => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(nowS() * 1000)).map(x => [x.type, x.value]));
  return `${p.hour}:${p.minute}`;
};

/** One tap for an hour. A real tester took longest over the time field (31 December). It opens at the hour you have. */
function HourStrip({ hours, time, onPick }: { hours: string[]; time: string; onPick: (t: string) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const near = hours.findIndex(t => t.slice(0, 2) >= time.slice(0, 2));
  useEffect(() => {
    const el = box.current, chip = el?.children[Math.max(near, 0)] as HTMLElement | undefined;
    if (el && chip) el.scrollLeft = chip.offsetLeft - el.offsetLeft - 40;
  }, [near, hours.length]);
  if (!hours.length) return null;
  return <div className="cm-hours" role="group" aria-label="Hour" ref={box}>
    {hours.map(t => <button key={t} type="button" className={`btn small${t === time ? ' primary' : ''}`} aria-pressed={t === time} onClick={() => onPick(t)}>{hourLabel(t)}</button>)}
  </div>;
}

function WhenPicker({ when, onChange }: { when: When; onChange: (w: When) => void }) {
  const [end, setEnd] = useState('');
  useEffect(() => { getJson<{ end?: string }>('api/v1/feed').then(d => setEnd(d.end ? `${d.end.slice(0, 4)}-${d.end.slice(4, 6)}-${d.end.slice(6)}` : '')).catch(() => undefined); }, []);
  const today = dateFor(nowS());
  const dates = Array.from({ length: 7 }, (_, i) => {
    const t = atFor(today, '12:00') + i * 86400;
    return dateFor(t);
  }).filter(d => !end || end < today || d <= end);   // an out-of-date feed still offers the week
  const set = (mode: When['mode']) => {
    if (mode === 'now') { onChange({ mode, time: '', date: '' }); return; }
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(new Date((nowS() + 15 * 60) * 1000)).map(x => [x.type, x.value]));
    const rounded = Math.ceil(+parts.minute / 5) * 5;
    const time = when.time || `${String((+parts.hour + Math.floor(rounded / 60)) % 24).padStart(2, '0')}:${String(rounded % 60).padStart(2, '0')}`;
    onChange({ mode, time, date: when.date });
  };
  return (
    <div className="cm-when" role="group" aria-label="When">
      {(['now', 'depart', 'arrive'] as const).map(m => (
        <button key={m} className={`btn small${when.mode === m ? ' primary' : ''}`} aria-pressed={when.mode === m} onClick={() => set(m)}>
          {m === 'now' ? 'Leave now' : m === 'depart' ? 'Depart at' : 'Arrive by'}
        </button>
      ))}
      {when.mode !== 'now' && (
        <div className="cm-when-picked">
          <div className="cm-time-row">
            <button type="button" className="btn small cm-quarter" aria-label="15 minutes earlier" disabled={!when.time} onClick={() => onChange({ ...when, time: stepTime(when.time, -1) })}>−15</button>
            <input type="time" value={when.time} onChange={e => onChange({ ...when, time: e.target.value })} aria-label="Time" />
            <button type="button" className="btn small cm-quarter" aria-label="15 minutes later" disabled={!when.time} onClick={() => onChange({ ...when, time: stepTime(when.time, 1) })}>+15</button>
            <HourStrip hours={hoursFor((when.date || today) === today, clockNow())} time={when.time} onPick={time => onChange({ ...when, time })} />
          </div>
          <div className="cm-day-strip" role="group" aria-label="Day">
            {dates.map((date, i) => <button key={date} type="button" className={`btn small${(when.date || today) === date ? ' primary' : ''}`} onClick={() => onChange({ ...when, date: date === today ? '' : date })}>
              {i === 0 ? 'Today' : i === 1 ? 'Tomorrow' : (() => { const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: TZ, weekday: 'short', day: 'numeric' }).formatToParts(new Date(atFor(date, '12:00') * 1000)).map(x => [x.type, x.value])); return `${p.weekday} ${p.day}`; })()}
            </button>)}
            <label className="cm-date-pick">Pick a date <input type="date" min={today} max={end && end >= today ? end : undefined} value={when.date} onChange={e => onChange({ ...when, date: e.target.value === today ? '' : e.target.value })} /></label>
          </div>
        </div>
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

function ItineraryCard({ it, now, today, live, asOf, onOpen }: { net: Network; it: Itinerary; now: number; today: boolean; live: PlanState['live']; asOf: number | null; onOpen: () => void }) {
  const live0 = it.leaveAt ?? it.dep, leave = live0 - catchUp(it, null, now, live0);
  const shuttle = it.legs.find((l): l is RideLeg => l.kind === 'ride' && !!l.shuttle);
  const note = cardNote(it, live, asOf, now);
  return (
    <button className="cm-card" onClick={onOpen}>
      <span className="cm-card-top">
        <b className="cm-leave">{leaveText(leave, now, today)}</b>
        <span className="cm-dur">{mins(it.duration)}</span>
      </span>
      <span className="cm-card-times">{clock(it.dep)} – {clock(it.arr)}{it.transfers ? ` · ${it.transfers} change${it.transfers > 1 ? 's' : ''}` : ' · direct'}</span>
      {note && <span className={note.kind === 'warn' ? 'cm-card-note' : `chip${note.kind === 'plain' ? '' : ` ${note.kind}`}`}>{note.text}</span>}
      {it.fare && <span className="cm-card-fare">{fareParts(it.fare)}</span>}
      <span className="cm-card-legs">{wholeRides(it.legs).map((l, i) => <LegChip key={i} leg={l} />)}</span>
      {shuttle && <span className="cm-card-note">🚧 Shuttle bus{shuttle.replaces ? ` replaces the ${shuttle.replaces}` : ''}</span>}
    </button>
  );
}

// ---- one trip, step by step ---------------------------------------------------------------------------------
function useLive(it: Itinerary | null, enabled = true) {
  const [live, setLive] = useState<Live | null>(null);
  useEffect(() => {
    setLive(null);
    if (!enabled) return;
    const rides = it?.legs.filter((l): l is RideLeg => l.kind === 'ride') ?? [];
    if (!rides.length) return;
    const q = rides.map(l => [l.trip, l.from.id, l.to.id, l.dep, l.arr, l.route].join('|')).join(',');
    let alive = true;
    const check = () => {
      if (document.visibilityState !== 'visible') return;
      getJson<Live>(`api/v1/plan/live?legs=${encodeURIComponent(q)}&leaveAt=${encodeURIComponent(it?.leaveAt ?? it?.dep ?? 0)}`).then(d => { if (alive) setLive(old => keepKnown(old, d, nowS())); }).catch(() => undefined);
    };
    check();
    document.addEventListener('visibilitychange', check);
    const t = window.setInterval(check, 30_000);
    return () => { alive = false; clearInterval(t); document.removeEventListener('visibilitychange', check); };
  }, [it, enabled]);
  return live;
}

/** Share a trip: the phone's share sheet, or copy the link. The link never carries your position (see share.ts). */
function ShareButton({ it, from, to, className }: { it: Itinerary; from: PlaceRef | null; to: PlaceRef | null; className: string }) {
  const [said, setSaid] = useState('');
  const send = async () => {
    const r = await sendLink(shareUrl(it, from, to, `${location.origin}${location.pathname}`), `Trip to ${to?.name ?? 'a stop'} · ${clock(it.dep)}`);
    setSaid(r === 'copied' ? 'Link copied' : r === 'failed' ? 'Could not share' : '');
    if (r === 'copied' || r === 'failed') window.setTimeout(() => setSaid(''), 2500);
  };
  return <button className={className} onClick={send} aria-live="polite">{said || '↗ Share'}</button>;
}

function TripSteps({ net, it, me, from, to, share, liveAllowed = true, onBack, onGo, onSaved }: {
  net: Network; it: Itinerary; me: PluginContext['me']; from: PlaceRef | null; to: PlaceRef | null; share?: boolean;
  liveAllowed?: boolean; onBack: () => void; onGo: () => void; onSaved: () => void;
}) {
  const live = useLive(it, liveAllowed);
  const now = useNow(15_000);
  const [saving, setSaving] = useState(false);
  const stations = useStationIndex();
  let rideNo = -1;
  const rides = it.legs.filter((l): l is RideLeg => l.kind === 'ride');
  const last = rides.length - 1, missed = missedChange(it, live);
  const asked = (it.leaveAt ?? it.dep) + (live?.legs[0]?.depDelta ?? 0), early = catchUp(it, live, now, asked), leave = asked - early;
  const times = ridesNow(it, live);
  const arrive = it.arr + (last >= 0 ? times[last].arr - rides[last].arr : 0);
  return (
    <div className="cm-trip">
      <div className="cm-trip-head">
        <b>Your trip</b>
        <span className="cm-trip-actions">
          {share && <ShareButton it={it} from={from} to={to} className="btn small" />}
          {me?.signedIn && from && to && <button className="btn small" onClick={() => setSaving(s => !s)}>☆ Save</button>}
          {liveAllowed && <button className="btn small primary" onClick={onGo}>Go</button>}
        </span>
      </div>
      <p className="cm-trip-leave"><b>{leaveText(leave, now, liveAllowed)}</b> · Leave {clock(leave)}{it.legs.some(l => l.kind === 'ride') ? ` · ${2 + Math.round(early / 60)} min to spare at the stop${early >= 60 ? ', because a late ride can catch up' : ''}` : ''} · arrive {clock(arrive)} · {mins(it.duration)}</p>
      {it.fare && <p className="cm-trip-fare"><b>{fareLine(it.fare)}</b></p>}
      {saving && from && to && <SaveTrip from={from} to={to} arrive={it.arr} onDone={() => { setSaving(false); onSaved(); }} />}
      <ol className="cm-legs">
        {it.legs.map((leg, i) => {
          if (leg.kind === 'walk') {
            return <li key={i} className="walk"><span className="cm-leg-ico">🚶</span>
              <div><b>Walk {mins(leg.seconds)}</b> to {leg.to.name}</div></li>;
          }
          rideNo++;
          const after = nextRide(it.legs, i);
          const change = after && !isBus(leg) && !isBus(after) && stations.has(leg.to.id) ? <ChangeRow from={leg} to={after} /> : null;
          const lv = live?.legs[rideNo];
          const t = times[rideNo];
          const staysOn = rideEnd(it.legs, i) > i; // the vehicle goes on, and the next step says so
          const bus = isBus(leg);
          return (
            <Fragment key={i}>
            <li className={`ride${leg.shuttle ? ' shuttle' : ''}`} style={{ '--line': bus ? '#FFC72C' : leg.color } as CSSProperties}>
              <span className="cm-leg-ico"><LegChip leg={leg} /></span>
              <div className="cm-leg-body">
                <div><b>{clock(t.dep)}</b> {leg.stay ? stayText(leg) : `board at ${leg.from.name}`}</div>
                <div className="muted">{leg.shuttle ? `Shuttle bus${leg.replaces ? ` (replaces the ${leg.replaces})` : ''}` : leg.routeName}
                  {' '}towards {leg.headsign || '—'} · {leg.stops.length - 1} stop{leg.stops.length > 2 ? 's' : ''}</div>
                {!staysOn && <div><b>{clock(t.arr)}</b> get off at {leg.to.name}</div>}
                {missed === i && <p className="notice warn cm-leg-alert">You may miss this {vehicleWord(leg)}: it leaves before you get there. Go back for other trips.</p>}
                <div className="cm-live">
                  {!live && <span className="muted">Checking live times…</span>}
                  {t.live && <span className={`chip${t.late !== null && t.late > 120 ? ' late' : ' live'}`}>{t.late === null ? 'Live: extra trip, not in the timetable' : `Live: ${lateText(t.late)}${Math.abs(t.late) >= 60 ? ` · timetable ${clock(t.dep - t.late)}` : ''}`}</span>}
                  {t.old && lv?.status !== 'passed' && lv?.status !== 'cancelled' && <span className="chip">The last live time. No newer one right now</span>}
                  {lv?.status === 'passed' && !leg.stay && <span className="notice warn">This {vehicleWord(leg)} has already left {leg.from.name}.</span>}
                  {lv?.status === 'cancelled' && !lv.instead && <span className="notice bad">This trip is cancelled. Pick another option.</span>}
                  {lv?.instead && (!leg.stay || lv.status === 'cancelled') && <span className="chip live">{lv.status === 'cancelled' ? 'Replaced: ' : 'Live: '}next one leaves {clock(lv.instead.dep)}{lv.instead.arr ? `, arrives ${clock(lv.instead.arr)}` : ''}</span>}
                  {lv?.status === 'skipped' && <span className="notice warn">This stop is skipped on this trip.</span>}
                  {lv?.status === 'no_prediction' && !t.old && (leg.stay || !lv.instead) && <span className="chip">{leg.shuttle ? 'Shuttles run from the timetable' : leg.times === 'unseen' && !leg.stay ? 'Timetable only. The MBTA does not see this one, so it may not come' : 'Timetable. No live time yet'}</span>}
                  {lv?.status === 'unavailable' && !t.old && <span className="chip">Timetable only. No live times right now</span>}
                  {lv?.vehicle && <span className="muted"> · #{lv.vehicle.label}{lv.vehicle.station ? ` near ${net.stationById.get(lv.vehicle.station)?.name ?? ''}` : ''}</span>}
                  {lv?.alerts.filter(x => !FACILITY.has(x.effect)).slice(0, 1).map(x => <p key={x.id} className="notice warn cm-leg-alert">{x.header}</p>)}
                </div>
              </div>
            </li>
            {change}
            </Fragment>
          );
        })}
      </ol>
      {!!it.fare?.parts.length && <div className="cm-fare-breakdown">
        <b>Fare{it.fare.card !== null ? ' with a CharlieCard or contactless' : ''}</b>
        {it.fare.parts.map((p, n) => { const l = it.legs[p.legIndex]; return <div key={`${p.legIndex}-${n}`}>{l?.kind === 'ride' ? l.routeName : 'Ride'}: {p.product} · {dollars(p.amount)}</div>; })}
      </div>}
      {!!it.fare?.notes.length && <p className="cm-fare-note muted">{it.fare.notes[0]}</p>}
      {it.fare && it.fare.card === null && it.fare.cash !== null && <p className="cm-fare-note muted">No CharlieCard price for this trip in the MBTA's data (the Commuter Rail takes tickets, mTicket and cash).</p>}
      {it.fare && <p className="cm-fare-note muted">Reduced fares (TAP, seniors, students, youth) are not in the MBTA's data: see <a href="https://www.mbta.com/fares" target="_blank" rel="noreferrer">mbta.com/fares</a>.</p>}
      <p className="cm-source muted">{live?.live && live.asOf ? `Live times from the MBTA, ${age(live.asOf, now)}. ` : ''}Times without "Live" are from the published timetable.</p>
      <div className="k-foot"><button className="k-back" onClick={onBack}>Go back</button></div>
    </div>
  );
}

// The way through a station between two rides (docs/STATIONS.md): three.js and the station file load only when opened.
const ChangeView = lazy(() => import('./station/explorer').then(m => ({ default: m.ChangeExplorer })));
function useStationIndex() {
  const [ids, setIds] = useState<Set<string>>(() => new Set());
  useEffect(() => { let alive = true; void stationIndex().then(s => { if (alive) setIds(s); }); return () => { alive = false; }; }, []);
  return ids;
}
/** The ride after leg i, if the trip changes there (a ride next, or a short walk then a ride). */
function nextRide(legs: Leg[], i: number): RideLeg | null {
  const a = legs[i + 1], b = legs[i + 2];
  if (a?.kind === 'ride') return a.stay ? null : a;
  if (a?.kind === 'walk' && b?.kind === 'ride' && a.seconds <= 600) return b;
  return null;
}
function ChangeRow({ from, to }: { from: RideLeg; to: RideLeg }) {
  const [open, setOpen] = useState(false);
  const place = from.to.id === to.from.id ? from.to.name : `${from.to.name} and ${to.from.name}`;
  return (
    <li className="change">
      <span className="cm-leg-ico">🚶</span>
      <div className="cm-leg-body">
        <div><b>Change at {place}</b> <button className="btn small" aria-expanded={open} onClick={() => setOpen(o => !o)}>{open ? 'Hide the way' : 'See the way through'}</button></div>
        {open && <Suspense fallback={<p className="muted">Loading the station…</p>}>
          <ChangeView station={from.to.id} toStation={to.from.id} fromRoute={from.route} fromMode={from.mode} fromToward={from.headsign}
            toRoute={to.route} toMode={to.mode} toToward={to.headsign} title={place} />
        </Suspense>}
      </div>
    </li>
  );
}

/** Nothing heard about this ride yet: the first prediction counts at once (count -1). */
const NO_DELAY: ConfirmedDelay = { value: 0, candidate: null, count: -1 };

/** Go: a big countdown to leaving, then to each next step, readable at arm's length. */
export function GoMode({ net, it, from, to, onBack, onCancel, onExpire, demo }: { net: Network; it: Itinerary; from?: PlaceRef; to?: PlaceRef; onBack: (arrived: boolean) => void; onCancel: () => void; onExpire: () => void; demo?: { state: RideState; stopIndex?: number; phase?: 'next-stop' | 'approaching' | 'this-is'; walkPhase?: 'almost' | 'at' } }) {
  useEffect(() => {
    if (demo) return;
    let lock: WakeLockSentinel | null = null, alive = true;
    const request = async () => { if (document.visibilityState !== 'visible' || !navigator.wakeLock) return; try { const next = await navigator.wakeLock.request('screen'); if (alive) lock = next; else void next.release(); } catch { /* unsupported or denied */ } };
    void request(); document.addEventListener('visibilitychange', request);
    return () => { alive = false; document.removeEventListener('visibilitychange', request); if (lock) void lock.release(); };
  }, [demo]);
  const live = useLive(demo ? null : it);
  const now = useNow(1000);
  const realFix = useGps(!demo);
  const walkEnd = it.legs[0].to;
  const fix = demo?.walkPhase ? { lat: walkEnd.lat + (demo.walkPhase === 'almost' ? .0005 : 0), lon: walkEnd.lon, acc: 10, at: Date.now() } : realFix;
  // one state for the trip, kept on the phone so a reload or a sleeping phone picks it up again (src/plugins/ridestate.ts)
  const tripKey = rideKey(it);
  const [ride, setRide] = useState<RideState>(() => demo?.state ?? loadRideState(tripKey) ?? createRideState(it, now));
  useEffect(() => { if (!demo) setRide(loadRideState(tripKey) ?? createRideState(it, now)); }, [tripKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const keep = (next: RideState) => { setRide(next); if (!demo) saveRideState(tripKey, next); };
  const [pick, setPick] = useState<number | null>(null);
  const rideNo = (i: number) => it.legs.slice(0, i).filter(x => x.kind === 'ride').length;
  const leg = it.legs[ride.leg]?.kind === 'ride' ? it.legs[ride.leg] as RideLeg : null;
  const nextWalkingRide = it.legs.slice(ride.leg + 1).find((l): l is RideLeg => l.kind === 'ride') ?? null;
  const liveLeg = leg ? live?.legs[rideNo(ride.leg)] : undefined;
  const [confirmed, setConfirmed] = useState<ConfirmedDelay>(NO_DELAY);
  useEffect(() => { setConfirmed(NO_DELAY); }, [ride.leg]);
  useEffect(() => { const d = liveLeg?.depDelta; if (d !== null && d !== undefined) setConfirmed(s => confirmDelay(s, d, s.count === -1)); }, [live, ride.leg]);
  const [confirmedArrival, setConfirmedArrival] = useState<ConfirmedDelay>(NO_DELAY);
  useEffect(() => { setConfirmedArrival(NO_DELAY); }, [ride.leg]);
  useEffect(() => { const d = liveLeg?.arrDelta ?? liveLeg?.depDelta; if (d !== null && d !== undefined) setConfirmedArrival(s => confirmDelay(s, d, s.count === -1)); }, [live, ride.leg]);
  const delay = confirmed.value;
  const [routeVehicles, setRouteVehicles] = useState<NonNullable<TrainReport>[]>([]);
  useEffect(() => {
    if (demo || !leg || ride.state === 'arrived') return;
    let alive = true;
    const fetchVehicles = () => getJson<{ live: boolean; vehicles: NonNullable<TrainReport>[] }>(`api/vehicles?route=${encodeURIComponent(leg.route)}`)
      .then(data => { if (alive) setRouteVehicles(data.live ? data.vehicles : []); }).catch(() => { if (alive) setRouteVehicles([]); });
    setRouteVehicles([]); fetchVehicles();
    const timer = window.setInterval(fetchVehicles, 15000);
    return () => { alive = false; clearInterval(timer); };
  }, [leg?.route, ride.state === 'arrived']);

  useEffect(() => {
    if (demo || ride.state === 'arrived') return;
    const learned = loadLearning();
    const next = advance(ride, {
      now, delay, trains: routeVehicles,
      fix: fix ? { lat: fix.lat, lon: fix.lon, acc: fix.acc, at: Math.floor(fix.at / 1000) } : null,
      signalUsuallyLost: leg ? signalUsuallyLost(learned, leg.from.id) : false,
    });
    if (JSON.stringify(next) === JSON.stringify(ride)) return;
    // learn on the phone only: which stations you use, and where GPS works along the way
    let l = learned;
    if (leg && next.state === 'aboard' && ride.state !== 'aboard') l = recordSignal(recordStation(l, leg.from.id), leg.from.id, next.evidence === 'moving-on-line');
    if (leg && next.state === 'aboard' && next.stopIndex !== ride.stopIndex) l = recordSignal(l, leg.stops[next.stopIndex].id, next.source === 'gps');
    if (leg && ride.state === 'aboard' && next.leg !== ride.leg && !(it.legs[next.leg] as RideLeg | undefined)?.stay) l = recordStation(l, leg.to.id);
    if (l !== learned) saveLearning(l);
    keep(next);
  }, [now, fix?.at, liveLeg?.vehicle?.station, liveLeg?.vehicle?.status, routeVehicles, delay]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { if (ride.state === 'arrived' && now >= ride.updatedAt + 600) onExpire(); }, [ride.state, ride.updatedAt, now, onExpire]);

  const lastStop = leg ? leg.stops.length - 1 : 0;
  // Where you get off: the end of this ride, which may be a part or more further on when the vehicle goes on as another trip.
  const endLeg = rideEnd(it.legs, ride.leg), further = leg ? it.legs.slice(ride.leg + 1, endLeg + 1) as RideLeg[] : [], end = further[further.length - 1] ?? leg;
  const getOffNext = ride.state === 'aboard' && !!leg && !further.length && ride.stopIndex === lastStop - 1;
  useEffect(() => { if (getOffNext) navigator.vibrate?.([200, 100, 200]); }, [getOffNext, ride.leg]);

  const aboard = ride.state === 'aboard' && leg ? { leg, last: nextRideAfter(it, endLeg) < 0, stays: further.length > 0 } : null;
  const phase = leg && ride.position ? demo?.phase ? { phase: demo.phase, stopIndex: demo.stopIndex ?? 1, source: 'gps' as const, sure: true } : positionPhase(leg, ride.position, ride.sure !== false) : null;
  // arrival counted from where you really are (GPS, your train, or the schedule from the last sure place), not the planned departure
  const legEnds = leg && ride.position ? estimatedDestinationAt(leg, ride.position) : (leg?.arr ?? it.arr) + confirmedArrival.value;
  const arrAt = further.reduce((t, l) => Math.max(t, l.dep) + l.arr - l.dep, legEnds);
  const depAt = (leg?.dep ?? it.dep) + delay;
  const asked = (it.leaveAt ?? it.dep) + (rideNo(ride.leg) === 0 ? delay : 0), leave = asked - (rideNo(ride.leg) === 0 ? catchUp(it, live, now, asked) : 0);
  const name = leg ? (leg.shuttle ? 'Shuttle bus' : leg.short || leg.routeName) : '';
  let label: string, target: number | null;
  switch (ride.state) {
    case 'walking': label = !leg ? `Walk to ${it.legs[ride.leg]?.to.name}` : now < leave ? 'Leave in' : `Walk to ${leg.from.name} · ${name} leaves in`; target = !leg ? null : now < leave ? leave : depAt; break;
    case 'waiting': label = now < depAt ? `${name} leaves ${leg?.from.name} in` : `${name} is due`; target = now < depAt ? depAt : null; break;
    case 'changing': label = `Change to ${name} at ${leg?.from.name} · leaves in`; target = depAt; break;
    case 'missed': label = `Your ${name} left ${leg?.from.name} without you`; target = null; break;
    case 'aboard': label = getOffNext ? `Get off at the next stop: ${end?.to.name}` : `Get off at ${end?.to.name} in`; if (phase?.source === 'schedule') label += ' (estimated)'; target = arrAt; break;
    default: label = 'You have arrived'; target = null;
  }
  const smooth = useRef<{ key: string; clock: SmoothClock } | null>(null);
  const key = `${ride.state}:${ride.leg}:${label}`;
  if (target === null) smooth.current = null;
  else smooth.current = { key, clock: smoothClock(smooth.current?.key === key ? smooth.current.clock : null, target, now) };
  const left = smooth.current ? Math.max(0, smooth.current.clock.shown - now) : null;
  const eta = ride.state === 'aboard' && leg && ride.position ? arrAt + (it.arr - end!.arr) : it.arr + confirmedArrival.value;
  const etaText = `Arrive ${clock(eta)}`;
  const source = !leg || ride.state === 'aboard' || ride.state === 'arrived' ? '' : confirmed.count === -1 && leg.times !== 'live' && leg.times !== 'added' ? 'timetable time'
    : `live time${live?.asOf ? `, ${age(live.asOf, now)}` : ''}`;
  const grace = shouldAskRideCheck(ride, now);
  const steps = it.legs.map((l, i) => ({
    at: l.dep + (l.kind === 'ride' ? (live?.legs[rideNo(i)]?.depDelta ?? 0) : 0),
    text: l.kind === 'walk' ? `Walk to ${l.to.name}` : l.stay ? stayText(l) : `${l.shuttle ? 'Shuttle bus' : l.short || l.routeName} towards ${l.headsign} from ${l.from.name}`,
    state: ride.state === 'arrived' || i < ride.leg ? 'done' : i === ride.leg ? 'next' : '',
  }));
  return (
    <div className={`cm-go${aboard ? ' aboard' : ''}`} role="dialog" aria-label="Go">
      <div className="cm-go-band">Go</div>
      {(ride.state === 'walking' || ride.state === 'changing') && (() => { const walk = it.legs[ride.leg]?.kind === 'walk' ? it.legs[ride.leg] : it.legs[ride.leg - 1]; return walk?.kind === 'walk' ? <WalkCard leg={walk} nextRide={leg ?? nextWalkingRide} fix={fix} now={now} /> : null; })()}
      {aboard && phase && <RideCard net={net} aboard={aboard} phase={phase} />}
      {grace && <div className="cm-ride-actions" role="status"><span>Are you still on this ride?</span><button className="btn" onClick={() => keep(act(ride, 'dismiss-grace', now))}>Still on</button><button className="btn" onClick={() => keep(act(ride, 'off', now))}>I got off</button></div>}
      <div className="cm-go-readout">
        <p className="cm-go-label">{label}</p>
        {left !== null && <p className="cm-go-count" aria-live={getOffNext ? 'assertive' : 'off'}>{countdown(left)}</p>}
      </div>
      <p className="cm-go-eta">{phase ? `${phase.sure ? '' : 'Possibly aboard · '}${phase.source === 'gps' ? 'by GPS' : phase.source === 'train' ? 'vehicle report' : 'estimated'} · ${Math.max(0, lastStop - (ride.position?.index ?? phase.stopIndex)) + further.reduce((n, l) => n + l.stops.length - 1, 0)} stops · ` : ''}{source && `${source} · `}{etaText.toLowerCase()}</p>
      {(ride.state === 'waiting' || ride.state === 'walking' || ride.state === 'changing' || ride.state === 'missed') && leg && (
        <div className="cm-ride-actions"><button className="btn primary" onClick={() => keep(act(ride, 'on', now))}>{ride.state === 'missed' ? 'I’m on it after all' : `I’m on this ${vehicleWord(leg)}`}</button></div>
      )}
      {ride.state === 'aboard' && (
        <div className={`cm-ride-actions${ride.sure === false ? ' unsure' : ''}`}>
          <button className="btn" onClick={() => keep(act(ride, 'off', now))}>I got off</button>
          <button className="btn" onClick={() => keep(act(ride, 'not-this-train', now))}>Not on this {vehicleWord(leg!)}</button>
        </div>
      )}
      <ol className="cm-go-steps">
        {steps.map((s, i) => <li key={i} className={`${s.state}${pick === i ? ' picked' : ''}`} onClick={() => setPick(pick === i ? null : i)}>
          <b>{clock(s.at)}</b> {s.text}
          {pick === i && s.state !== 'next' && <button className="btn cm-step-start" onClick={e => { e.stopPropagation(); keep(jumpTo(ride, i, now)); setPick(null); }}>Start from here</button>}
        </li>)}
        <li className={ride.state === 'arrived' ? 'next' : ''}><b>{clock(ride.state === 'arrived' ? it.arr : eta)}</b> Arrive</li>
      </ol>
      <div className="k-foot"><button className="k-back" onClick={() => onBack(ride.state === 'arrived')}>{ride.state === 'arrived' ? 'Done' : 'Map'}</button>{from && to && <ShareButton it={it} from={from} to={to} className="k-back" />}{!demo && <TripDing it={it} leave={leave} tripKey={tripKey} />}<button className="k-cancel" onClick={() => { try { localStorage.removeItem(tripKey); } catch { /* private mode */ } onCancel(); }}>Cancel</button></div>
    </div>
  );
}

const nextRideAfter = (it: Itinerary, i: number) => it.legs.findIndex((l, j) => j > i && l.kind === 'ride');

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
    const when: When = trip.arriveBy && atFor(dateFor(nowS()), trip.arriveBy) > nowS() ? { mode: 'arrive', time: trip.arriveBy, date: '' } : { mode: 'now', time: '', date: '' };
    getJson<Answer>(`${planUrl(placeOf(trip.from), placeOf(trip.to), when, 1)}${when.mode === 'now' || worthAsking(atFor('', when.time), nowS()) ? '&live=1' : ''}`)
      .then(d => setIt(d.itineraries?.[0] ?? null)).catch(() => setIt(null));
  }, [trip.id, Math.floor(now / 300)]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <button className="cm-card cm-commute" onClick={onOpen}>
      <span className="cm-card-top"><b>{trip.name}</b>{it && <span className="cm-leave">{leaveText((it.leaveAt ?? it.dep) - catchUp(it, null, now, it.leaveAt ?? it.dep), now)}</span>}</span>
      <span className="cm-card-times">{trip.from.label} → {trip.to.label}{trip.arriveBy ? ` · arrive by ${trip.arriveBy}` : ''}</span>
      {it && <span className="cm-card-legs">{wholeRides(it.legs).map((l, i) => <LegChip key={i} leg={l} />)}</span>}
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
