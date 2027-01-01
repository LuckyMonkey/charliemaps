import { explicitTripLink, initialSession } from './plugins/trip-session';
import { clearActiveTrip, loadActiveTrip, rideKey, showMap } from './plugins/activetrip';
import { loadRideState } from './plugins/ridestate';
import { vehicleWord } from './plugins/ridehelpers';
import { type ReactNode, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Basemap, Layer, Line, Network, Station } from './data';
import { BASE, loadBasemap, loadNetwork, project } from './data';
import { LOCAL_ONLY, request } from './backend';
import type { Hit, PersonMarker, Trace, Vehicle, View } from './MapView';
import { MapView, sliceTrack } from './MapView';
import { useFocusedLine } from './timetable';
import { plugins, registerPlugin, type Me, type PlaceRef, type PluginContext } from './plugins/registry';
import { GoMode, Planner } from './plugins/planner';
import { Trips } from './plugins/trips';
import { Share, useIncoming } from './plugins/share';
import SchematicView from './plugins/schematic/SchematicView';
import { Mark, Ribbons, Wordmark } from './Brand';
import { forgetLearning } from './plugins/learn';
import { LineChoices, LinePill } from './lineChoices';
import { LandmarkCard, LandmarkIcon, landmarkKind } from './LandmarkCard';
import { findLandmarks, landmark, landmarkName, landmarkPlace, withLandmarks, type Landmark } from './landmarks';
import { inkOn } from './ink';
import { InsideButton } from './plugins/station/inside';
import { MoreBuses, openMoreBuses } from './regional/MoreBuses';

// How it works (owner, 2026-11-15):
//  map -> click a line -> the map folds into that line's vertical diagram (stations morph into place)
//  -> click a station -> "start here" / "go here", or a bus stop next to it -> back to the map
//  -> the same for B -> the itinerary from the timetable, right now -> only then the live check.
//  Ctrl+K anywhere: type a station, stop or route, Enter picks it.

const MODE_LABEL: Record<string, string> = {
  subway: 'Subway', mattapan: 'Mattapan Trolley', silver: 'Silver Line', rail: 'Commuter Rail', ferry: 'Ferry', bus: 'Bus', shuttle: 'Shuttle bus',
};
const LAYERS: [Layer, string, string][] = [
  ['subway', '🚇', 'Subway'], ['rail', '🚆', 'Commuter Rail'], ['bus', '🚌', 'Bus'], ['ferry', '⛴️', 'Ferry'], ['live', '📡', 'Live'],
];
const FACILITY = new Set(['STATION_ISSUE', 'ACCESS_ISSUE', 'FACILITY_ISSUE', 'ELEVATOR_CLOSURE', 'ESCALATOR_CLOSURE', 'PARKING_ISSUE', 'PARKING_CLOSURE', 'BIKE_ISSUE', 'AMBER_ALERT', 'POLICY_CHANGE', 'STOP_MOVE', 'STOP_MOVED', 'SUMMARY']);
const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
const lineLabel = (l: { short: string; name: string; mode: string }) => (l.mode === 'bus' ? `${l.short || l.name}` : l.mode === 'silver' ? `${l.short} ${l.name}` : l.name);
const miniLabel = (l: { short: string; name: string }) => l.short || l.name.replace(/ Line$/, '').replace(/^Green Line /, 'GL ');
/** What you can change to, the way the station signs say it: one pill per line family (all commuter rail is CR, the
 *  Green Line branches are GL, each Silver Line route its own), ordered furthest first so the subway sits by the line. */
type SignPill = { key: string; label: string; color: string; text: string; title: string; order: number };
function signPills(lines: { id: string; short: string; name: string; color: string; text?: string; mode: string; group?: string }[]): SignPill[] {
  const out = new Map<string, SignPill>();
  for (const l of lines) {
    const fam = l.mode === 'rail' ? 'CR' : l.mode === 'ferry' ? 'ferry' : l.mode === 'silver' ? l.short || l.id
      : l.id.startsWith('Green') || l.group === 'Green' ? 'GL' : l.id === 'Mattapan' ? 'M' : l.id === 'Red' ? 'RL' : l.id === 'Orange' ? 'OL' : l.id === 'Blue' ? 'BL' : l.short || l.id;
    const have = out.get(fam);
    if (have) { have.title += `, ${l.name}`; continue; }
    out.set(fam, { key: fam, label: fam === 'ferry' ? '⛴' : fam, color: fam === 'CR' ? '#80276C' : fam === 'ferry' ? '#008EAA' : l.color, text: inkOn(fam === 'CR' ? '#80276C' : fam === 'ferry' ? '#008EAA' : l.color),
      title: l.name, order: l.mode === 'ferry' ? 0 : l.mode === 'rail' ? 1 : l.mode === 'silver' ? 2 : 3 });
  }
  // three or more Silver Line routes are one SL pill (the map's legend does the same; South Station would run off a phone)
  const silver = [...out.values()].filter(p => p.order === 2);
  if (silver.length >= 3) {
    for (const p of silver) out.delete(p.key);
    out.set('SL', { ...silver[0], key: 'SL', label: 'SL', title: silver.map(p => p.title).join(', ') });
  }
  return [...out.values()].sort((a, b) => a.order - b.order || a.label.localeCompare(b.label));
}
const clock = (t: number) => new Date(t * 1000).toLocaleTimeString([], { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' });
const mins = (s: number) => (s < 3600 ? `${Math.max(1, Math.round(s / 60))} min` : `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min`);
const untilNow = (t: number) => { const m = Math.round((t * 1000 - Date.now()) / 60000); return m <= 0 ? 'now' : m < 60 ? `${m} min` : clock(t); };

type Pick = PlaceRef;
/** `place`: a landmark whose card is open. */
type Sel = { line: string | null; branch: number; station: string | null; place: string | null; a: Pick | null; b: Pick | null };
type Arrival = { route: string; to: string; time: number; platform: string; status: string };
type Departures = { asOf: number | null; departures: (Arrival & { scheduled: number | null })[] };
type AlertItem = { id: string; effect: string; severity: number; header: string; description: string; timeframe: string; url: string };
type MiniLine = { id: string; short: string; name: string; color: string; mode: string };
type StationInfo = {
  id: string; name: string; municipality: string; accessible: boolean; kind: 'station' | 'stop'; lines: MiniLine[];
  nearby: { id: string; name: string; meters: number; lines: MiniLine[] }[];
  arrivals: { asOf: number | null; live: boolean; arrivals: Arrival[] };
  alerts: { alerts: AlertItem[] };
};
type Place = { id: string; name: string; lat: number; lon: number };
type RideLeg = { kind: 'ride'; route: string; routeName: string; short: string; mode: string; color: string; text: string; trip: string; headsign: string; from: Place; to: Place; dep: number; arr: number; stops: Place[] };
type Leg = RideLeg | { kind: 'walk'; from: Place; to: Place; dep: number; arr: number; seconds: number };
type Itinerary = { dep: number; arr: number; duration: number; transfers: number; legs: Leg[] };
type LiveLeg = { instead: { trip: string; dep: number; arr: number | null; vehicle: string | null } | null; trip: string; status: string; depDelta: number | null; arrDelta: number | null; depPredicted: number | null; arrPredicted: number | null;
  vehicle: { label: string; station: string | null; status: string } | null; alerts: { id: string; header: string; severity: number; effect: string }[] };

// ---- URL ----------------------------------------------------------------------------------------
const pickParam = (p: Pick | null) => (p ? (p.kind === 'point' ? p.id : `${p.kind === 'stop' ? 's' : 'p'}:${p.id}`) : '');
function readUrl(net: Network | null): { sel: Sel; view: View | undefined } {
  const q = new URLSearchParams(location.search);
  const at = (q.get('at') ?? '').split(',').map(Number);
  const pick = (v: string | null): Pick | null => {
    if (!v) return null;
    const id = v.replace(/^[sp]:/, '');
    const st = net?.stationById.get(id);
    if (id.startsWith('ll:')) return { id, name: landmarkName(id) ?? 'Your location', kind: 'point' };
    return { id, name: st?.name ?? id, kind: v.startsWith('s:') || st?.rank === 4 ? 'stop' : 'station' };
  };
  return {
    sel: { line: q.get('line'), branch: Number(q.get('branch') ?? 0) || 0, station: q.get('station'), place: landmark(q.get('place'))?.id ?? null, a: pick(q.get('a')), b: pick(q.get('b')) },
    view: at.length === 3 && at.every(Number.isFinite) ? { cx: at[0], cy: at[1], scale: at[2] } : undefined,
  };
}
function writeUrl(sel: Sel, view: View | null, push: boolean) {
  const q = new URLSearchParams();
  if (sel.a) q.set('a', pickParam(sel.a));
  if (sel.b) q.set('b', pickParam(sel.b));
  if (sel.line) q.set('line', sel.line);
  if (sel.line && sel.branch) q.set('branch', String(sel.branch));
  if (sel.station) q.set('station', sel.station);
  if (sel.place) q.set('place', sel.place);
  if (view) q.set('at', `${Math.round(view.cx)},${Math.round(view.cy)},${view.scale.toPrecision(3)}`);
  // a chosen trip (?trip=&dep=, see plugins/share.ts) stays in the address while From and To stay the same
  const cur = new URLSearchParams(location.search);
  if (cur.get('a') === q.get('a') && cur.get('b') === q.get('b')) for (const k of ['trip', 'dep']) { const v = cur.get(k); if (v) q.set(k, v); }
  for (const k of ['when', 'time', 'date']) { const v = cur.get(k); if (v) q.set(k, v); }
  const url = `${location.pathname}${q.toString() ? `?${q}` : ''}`;
  if (url === `${location.pathname}${location.search}`) return;
  (push ? history.pushState : history.replaceState).call(history, null, '', url);
}

function useJson<T>(url: string | null, refreshMs = 0) {
  const [data, setData] = useState<T | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!url) { setData(null); return; }
    let alive = true;
    setData(null); setFailed(false);
    const go = () => request(url).then(r => { if (!r.ok) throw new Error(String(r.status)); return r.json(); })
      .then(d => { if (alive) { setData(d); setFailed(false); } }).catch(() => { if (alive) setFailed(true); });
    void go();
    const t = refreshMs ? window.setInterval(go, refreshMs) : 0;
    return () => { alive = false; clearInterval(t); };
  }, [url, refreshMs]);
  return { data, failed };
}

// ---- the app ----------------------------------------------------------------------------------------
export default function App() {
  const [net, setNet] = useState<Network | null>(null);
  const [base, setBase] = useState<Basemap | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sel, setSel] = useState<Sel>({ line: null, branch: 0, station: null, place: null, a: null, b: null });
  const [layers, setLayers] = useState<Set<Layer>>(() => new Set(['subway', 'rail', 'ferry', 'bus', 'live']));
  const [textSize, setTextSize] = useState(() => { try { const v = localStorage.getItem('charliemaps.text-size'); return v === 'smaller' || v === 'larger' ? v : 'normal'; } catch { return 'normal'; } });
  useEffect(() => { document.body.style.setProperty('--cm-text-scale', textSize === 'smaller' ? '.88' : textSize === 'larger' ? '1.15' : '1'); try { localStorage.setItem('charliemaps.text-size', textSize); } catch { /* private mode */ } }, [textSize]);
  const [mapOptionsOpen, setMapOptionsOpen] = useState(false);
  const [mapOptions, setMapOptions] = useState(() => { try { return JSON.parse(localStorage.getItem('charliemaps.map-options') ?? '{"labels":true,"detail":true}') as { labels: boolean; detail: boolean; landmarks?: boolean }; } catch { return { labels: true, detail: true, landmarks: true }; } });
  const big = false;
  const [vehicles, setVehicles] = useState<{ live: boolean; asOf: number | null; list: Vehicle[] }>({ live: false, asOf: null, list: [] });
  const [alerted, setAlerted] = useState<Record<string, number>>({});
  const [me, setMe] = useState<Me | null>(null);
  const [mapMode, setMapMode] = useState<'geographic' | 'schematic'>(() => (localStorage.getItem('charliemaps.view') === 'schematic' ? 'schematic' : 'geographic'));
  const [schLine, setSchLine] = useState<string | null>(null);
  const [mapChoices, setMapChoices] = useState<{ hits: NonNullable<Hit>[]; x: number; y: number } | null>(null);
  const [tip, setTip] = useState<{ hit: Hit; x: number; y: number } | null>(null);
  const [panelOpen, setPanelOpen] = useState(true);
  const phone = typeof matchMedia === 'function' && matchMedia('(max-width: 760px)').matches;
  const [sheet, setSheet] = useState<Sheet>(() => phone && (!new URLSearchParams(location.search).has('b') || !!loadActiveTrip(Math.floor(Date.now() / 1000))) ? 'peek' : 'half');
  useEffect(() => { const up = () => setSheet('half'); window.addEventListener('cm-open-sheet', up); return () => window.removeEventListener('cm-open-sheet', up); }, []);
  useEffect(() => { const down = () => { if (phone) setSheet('map'); }; window.addEventListener('cm-show-map', down); return () => window.removeEventListener('cm-show-map', down); }, [phone]);
  const panelRef = useRef<HTMLElement>(null);
  const sheetDrag = useSheetDrag(panelRef, phone, sheet, next => { setSheet(next); setPanelOpen(true); });
  // "On the map" from the planner: the next station picked fills this field
  const [mapTarget, setMapTarget] = useState<'a' | 'b' | null>(null);
  const mapTargetRef = useRef<'a' | 'b' | null>(null);
  mapTargetRef.current = mapTarget;
  const [morph, setMorph] = useState<{ line: string; origins: Record<number, [number, number]> } | null>(null);
  const [traces, setTraces] = useState<Trace[]>([]);
  const [followId, setFollowId] = useState<string | null>(null);
  const [following, setFollowing] = useState(true);
  // Timetable first: only the focused line's vehicles run, and only it asks for realtime.
  const focusLine = sel.line ?? (mapMode === 'schematic' ? schLine : null);
  const focused = useFocusedLine(net, focusLine);
  const incoming = useIncoming(!LOCAL_ONLY && (me?.signedIn ?? false));
  useEffect(() => { request(`${BASE}api/v1/me`).then(r => (r.ok ? r.json() : null)).then(d => setMe(d ?? { signedIn: false })).catch(() => setMe({ signedIn: false })); }, []);
  // Line badges: one shared, cached alerts answer every five minutes.
  useEffect(() => {
    const load = () => request(`${BASE}api/v1/lines`).then(r => (r.ok ? r.json() : null))
      .then(d => d && setAlerted(Object.fromEntries((d.lines as { id: string; alert: number }[]).filter(l => l.alert).map(l => [l.id, l.alert]))))
      .catch(() => undefined);
    load();
    const t = window.setInterval(load, 300_000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => { try { localStorage.setItem('charliemaps.view', mapMode); } catch { /* private mode */ } }, [mapMode]);
  useEffect(() => { try { localStorage.setItem('charliemaps.map-options', JSON.stringify(mapOptions)); } catch { /* private mode */ } }, [mapOptions]);
  const mapRef = useRef<MapView | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const viewRef = useRef<View | null>(null);
  const selRef = useRef(sel);
  selRef.current = sel;
  const initial = useRef<{ view: View | undefined } | null>(null);

  useEffect(() => {
    loadNetwork().then(n => {
      const u = readUrl(n);
      initial.current = { view: u.view };
      viewRef.current = u.view ?? null;
      const session = initialSession;
      // a link to a station or a line opens it, also for someone with a trip in hand; the trip stays in From and To
      const linked = u.sel.station || u.sel.line ? {} : { line: null, station: null };
      setSel(session ? { ...u.sel, a: session.from, b: session.to, ...linked } : !explicitTripLink(location.search) && loadActiveTrip(Math.floor(Date.now() / 1000)) ? { ...u.sel, ...linked } : u.sel);
      setNet(n);
    }).catch(e => setError(e instanceof Error ? e.message : 'The map could not load.'));
    loadBasemap().then(setBase);
  }, []);

  const line = net && sel.line ? net.lineById.get(sel.line) ?? null : null;
  const station = net && sel.station ? net.stationById.get(sel.station) ?? null : null;

  const update = useCallback((next: Partial<Sel>, push = true) => {
    setSel(prev => {
      const merged = { ...prev, place: null, ...next };   // anything else chosen closes a landmark's card
      if (next.line !== undefined && next.line !== prev.line && next.branch === undefined) merged.branch = 0;
      writeUrl(merged, viewRef.current, push);
      return merged;
    });
  }, []);

  /** Open a line: fly to it, then fold the map into its vertical diagram. */
  const openLine = useCallback((id: string) => {
    const m = mapRef.current;
    const l = net?.lineById.get(id);
    if (!m || !l || !net) { update({ line: id, station: null }); return; }
    const capture = () => {
      const origins: Record<number, [number, number]> = {};
      for (const si of l.stationSet) origins[si] = m.screenOf(net.stations[si]);
      setMorph({ line: id, origins });
      update({ line: id, station: null });
    };
    m.selectedLine = l; m.invalidate();
    if (reducedMotion()) { capture(); return; }
    m.fit(l.bbox, true, l.mode === 'bus' ? 0.5 : 0.25);
    window.setTimeout(capture, 240);
  }, [net, update]);

  /** A or B chosen: back to the map; with both, the plan. */
  const pick = useCallback((p: Pick) => {
    const cur = selRef.current;
    const t = mapTargetRef.current;
    if (t) { setMapTarget(null); setSheet('half'); setPanelOpen(true); update({ [t]: p, line: null, station: null } as Partial<Sel>); return; }
    if (cur.a?.id === p.id && !cur.b) { update({ line: null, station: null }); return; } // same place twice
    const next: Partial<Sel> = { line: null, station: null };
    if (!cur.a) next.a = p; else next.b = p;
    update(next);
    const st = net?.stationById.get(p.id);
    const m = mapRef.current;
    if (st && m && !next.b) m.flyTo({ cx: st.sx, cy: st.sy, scale: Math.max(m.view.scale, 0.06) });
  }, [net, update]);

  /** A landmark's card: open it and bring the place into view. */
  const openPlace = useCallback((id: string, fly = true) => {
    const mark = landmark(id), m = mapRef.current;
    if (!mark || !net) return;
    update({ place: id, station: null, line: null });
    // after the sheet has come up, so the place lands in the part of the map that is still free
    if (fly && m) setTimeout(() => { const [x, y] = project(net, mark.lat, mark.lon); mapRef.current?.fit([x - 400, y - 400, x + 400, y + 400], true, Math.max(m.view.scale, 0.14)); }, 260);
  }, [net, update]);
  const pickPlace = useCallback((k: 'a' | 'b', mark: Landmark) => {
    setMapTarget(null); setSheet('half'); setPanelOpen(true);
    update({ [k]: landmarkPlace(mark) } as Partial<Sel>);
  }, [update]);

  const choose = useCallback((r: { type: string; id: string; name: string }) => {
    if (r.type === 'landmark') { openPlace(r.id); return; }
    if (r.type === 'route') openLine(r.id);
    else pick({ id: r.id, name: r.name, kind: r.type === 'stop' ? 'stop' : 'station' });
  }, [openLine, openPlace, pick]);

  // the map
  useEffect(() => {
    if (!net || !canvasRef.current) return;
    const m = new MapView(canvasRef.current, net, {
      onPick: (hits, x, y) => {
        setTip(null);
        if (hits.length > 1) { setMapChoices({ hits, x, y }); return; }
        setMapChoices(null);
        const hit = hits[0];
        if (!hit) { update({ station: null }); return; }
        if (hit.kind === 'station') update({ station: hit.station.id });
        else if (hit.kind === 'landmark') update({ place: hit.mark.id, station: null });
        else if (hit.kind === 'line') openLine(hit.line.id);
        else if (hit.kind === 'other') hit.open();
        else { setFollowId(hit.vehicle.id); setFollowing(true); update({ station: null }); }
      },
      onHover: (hit, x, y) => setTip(hit ? { hit, x, y } : null),
      onView: view => { setMapChoices(null); viewRef.current = view; writeUrl(selRef.current, view, false); },
      onMotion: on => document.body.classList.toggle('cm-moving', on),   // phones: From and To step back (styles.css)
    }, initial.current?.view);
    mapRef.current = m;
    (window as unknown as { charlieMap: MapView }).charlieMap = m;
    if (!initial.current?.view) {
      const st = selRef.current.station ? net.stationById.get(selRef.current.station) : null;
      if (st) m.fit([st.sx - 100, st.sy - 100, st.sx + 100, st.sy + 100], false, st.rank === 4 ? 0.9 : 0.12);   // above the sheet, not under it
      const mark = landmark(selRef.current.place);
      if (mark) { const [x, y] = project(net, mark.lat, mark.lon); m.fit([x - 400, y - 400, x + 400, y + 400], false, 0.2); }
    }
    return () => { m.destroy(); mapRef.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [net]);

  useEffect(() => { mapRef.current?.setBasemap(mapOptions.detail ? base : null); }, [base, mapOptions.detail, net]);
  useEffect(() => {
    const m = mapRef.current;
    if (!m || !net) return;
    m.selectedLine = line;
    m.selectedStation = station;
    m.selectedLandmark = sel.place;
    const pins: { label: 'A' | 'B'; x: number; y: number }[] = [];
    for (const [k, p] of [['A', sel.a], ['B', sel.b]] as const) {
      if (p?.id.startsWith('ll:')) {
        const [lat, lon] = p.id.slice(3).split(',').map(Number);
        const [x, y] = project(net, lat, lon);
        pins.push({ label: k, x, y });
        continue;
      }
      const st = p ? net.stationById.get(p.id) : null;
      if (st) pins.push({ label: k, x: st.sx, y: st.sy });
    }
    m.pins = pins;
    m.invalidate();
  }, [line, station, sel.place, sel.a, sel.b, net]);
  useEffect(() => {
    const m = mapRef.current;
    if (!m) return;
    m.layers = layers; m.big = big; m.showLandmarks = mapOptions.landmarks !== false; m.labelStops = mapOptions.labels && net ? new Set(net.stations.map(s => s.index)) : new Set(); m.invalidateStatic();
  }, [layers, big, net, mapOptions.labels, mapOptions.landmarks]);
  useEffect(() => { const m = mapRef.current; if (m) { m.traces = traces; m.invalidate(); } }, [traces]);
  useEffect(() => {
    const m = mapRef.current;
    if (!m) return;
    m.setVehicles(vehicles.list, vehicles.live);
  }, [vehicles, net]);
  // Follow the chosen train or bus: the camera glides with it on every update (drag the map to pause).
  useEffect(() => {
    const m = mapRef.current;
    if (!m) return;
    m.selectedVehicle = followId;
    m.invalidate();
    if (!followId || !following) return;
    const v = vehicles.list.find(x => x.id === followId);
    if (v && !m.interacting) m.flyTo({ cx: v.x, cy: v.y, scale: Math.max(m.view.scale, 0.09) }, true, 1200);
  }, [vehicles, followId, following]);
  useEffect(() => {
    const c = canvasRef.current;
    if (!c) return;
    const pause = () => setFollowing(false);
    c.addEventListener('pointerdown', pause);
    c.addEventListener('wheel', pause, { passive: true });
    return () => { c.removeEventListener('pointerdown', pause); c.removeEventListener('wheel', pause); };
  }, [net]);

  useEffect(() => {
    const onPop = () => { setMorph(null); setSel(readUrl(net).sel); };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [net]);

  // Timetable positions are always shown for the focused line; live is only the difference from them.
  useEffect(() => {
    if (!net || !focusLine) { setVehicles({ live: false, asOf: null, list: [] }); return; }
    setVehicles({ live: !!focused.live?.live, asOf: focused.live?.asOf ?? null, list: focused.vehicles.map(v => {
      const [lat, lon] = [0, 0];
      return { id: v.trip, label: v.label ?? v.headsign, route: focusLine, dir: null, lat, lon, bearing: null,
        status: v.source, station: v.from, ts: Date.now(), x: v.x, y: v.y, source: v.source, delay: v.delay, added: v.added } as Vehicle;
    }) });
  }, [focused.vehicles, focused.live, net, focusLine]);
  useEffect(() => {
    if (!mapRef.current || !net) return;
    const people: PersonMarker[] = incoming.filter(p => Number.isFinite(p.lat) && Number.isFinite(p.lon)).map(p => {
      const [x, y] = project(net, p.lat, p.lon);
      return { id: p.id, name: p.name || p.from, x, y, ts: p.ts };
    });
    mapRef.current.setPeople(people);
  }, [incoming, net]);

  const toggleLayer = useCallback((layer: Layer) => setLayers(prev => {
    const next = new Set(prev);
    if (next.has(layer)) next.delete(layer); else next.add(layer);
    return next;
  }), []);
  const fitBox = useCallback((box: [number, number, number, number]) => mapRef.current?.fit(box, true, 0.4), []);

  const lineOpen = !!line;
  const forceTarget = mapTarget ? (mapTarget === 'a' ? 'A' : 'B') as 'A' | 'B' : undefined;
  useEffect(() => { if ((sel.station || sel.place) && (sheet === 'peek' || sheet === 'map')) { setSheet('half'); setPanelOpen(true); } }, [sel.station, sel.place]); // eslint-disable-line react-hooks/exhaustive-deps

  const ctx: PluginContext | null = net ? {
    net, sel: { line: sel.line, station: sel.station, a: sel.a, b: sel.b }, me, layers, alerted, vehicles,
    actions: {
      setPlaces: (a, b) => { setTraces([]); update({ a, b, line: null, station: null }); },
      openLine, toggleLayer,
      pickOnMap: k => { setMapTarget(k); setSheet('peek'); setPanelOpen(true); update({ line: null, station: null }); },
    },
    map: { traces: setTraces, fit: fitBox },
  } : null;

  if (error) return <div className="cm-empty card"><p>{error}</p></div>;

  return <>
    <canvas ref={canvasRef} className={`cm-canvas${lineOpen ? ' folded' : ''}`} tabIndex={0}
      aria-label="MBTA map. Drag or use the arrow keys to move, the wheel or plus and minus to zoom. Ctrl+K to find a place." />
    {!net && <div className="cm-loading"><Ribbons /><span><Mark /> Loading the MBTA map…</span></div>}
    {net && <>
      <BarSearch onChoose={choose} next={sel.a ? 'B' : 'A'} />
      {mapChoices && !lineOpen && <div className="cm-map-choices" role="dialog" aria-label="Choose a map feature" style={{ left: `clamp(8px, ${mapChoices.x}px, calc(100% - 280px))`, top: `clamp(8px, ${mapChoices.y}px, calc(100% - 220px))` }}>
        <div className="cm-map-choice-head"><b>Choose one</b><button onClick={() => setMapChoices(null)} aria-label="Close choices">×</button></div>
        <div className="cm-choice-grid">{mapChoices.hits.filter((h): h is Extract<NonNullable<Hit>, {kind: 'line'}> => h.kind === 'line').map(h => <LinePill key={h.line.id} line={h.line} alert={alerted[h.line.id]} onClick={() => { setMapChoices(null); openLine(h.line.id); }} />)}</div>
        {mapChoices.hits.filter(h => h.kind !== 'line').map(h => h.kind === 'station' ? <button className="cm-map-station-choice" key={`s-${h.station.id}`} onClick={() => { setMapChoices(null); update({ station: h.station.id }); }}><span>{h.station.name}</span><span className="cm-map-station-pills">{signPills(h.station.lines.map(i => net.lines[i])).map(p => <span key={p.key} className="cm-map-mini-pill" style={{ background: p.color, color: p.text }}>{p.label}</span>)}</span></button> : h.kind === 'vehicle' ? <button className="cm-map-station-choice" key={`v-${h.vehicle.id}`} onClick={() => { setMapChoices(null); setFollowId(h.vehicle.id); setFollowing(true); update({ station: null }); }}>Vehicle {h.vehicle.label}</button> : h.kind === 'other' ? <button className="cm-map-station-choice" key={`o-${h.id}`} onClick={() => { setMapChoices(null); h.open(); }}><span>{h.name}</span><span className="cm-map-station-pills"><span className="cm-map-mini-pill" style={{ background: h.color, color: h.text }}>{h.pill}</span></span></button> : null)}
      </div>}
      {mapTarget && !line && !station && <div className="cm-maphint" role="status">
        <span className={`cm-place-dot ${mapTarget}`} aria-hidden="true" />
        <span>Tap a station or a line for <b>{mapTarget === 'a' ? 'From' : 'To'}</b></span>
        <button className="link" onClick={() => { setMapTarget(null); setSheet('half'); }}>Cancel</button>
      </div>}
      {line && <LineStage key={line.id} net={net} line={line} branch={sel.branch} sel={sel} forceTarget={forceTarget} vehicles={vehicles} alerted={alerted}
        origins={morph?.line === line.id ? morph.origins : null}
        mapPos={st => (mapRef.current ? mapRef.current.screenOf(st) : null)}
        onBranch={b => update({ branch: b }, false)}
        onClose={() => { setMorph(null); update({ line: null, station: null }); }}
        onPick={p => { setMorph(null); pick(p); }} />}
      {!lineOpen && <aside ref={panelRef} onPointerDownCapture={() => mapRef.current?.rest()} onFocusCapture={() => mapRef.current?.rest()} className={`card cm-panel${panelOpen ? '' : ' closed'}${big ? ' big' : ''} sheet-${sheet}`} aria-label="Charlie Maps">
        <div className="cm-panel-top" {...sheetDrag.handlers}>
          <button className="link cm-grip" onClick={() => { if (sheetDrag.dragged()) return; const next: Sheet = phone ? (sheet === 'map' ? 'half' : 'map') : sheet === 'peek' ? 'full' : 'peek'; setSheet(next); setPanelOpen(phone || next !== 'peek'); }}
            aria-expanded={panelOpen} aria-label={sheet === 'map' ? 'Show the panel' : 'Lower the panel to see the map'}><span /></button>
          <Wordmark />
        </div>
        {panelOpen && <div className="cm-panel-body" onClickCapture={() => { if (phone && sheet === 'peek') setSheet('full'); }}>
          {followId
            ? <VehiclePanel net={net} id={followId} following={following} onFollow={() => setFollowing(true)}
                onLine={id => { setFollowId(null); openLine(id); }} onClose={() => setFollowId(null)} />
            : station
              ? <StationChooser net={net} station={station} sel={sel} forceTarget={forceTarget} onPick={pick} onLine={openLine} onClose={() => update({ station: null })} onCancel={() => update({ station: null })} />
              : landmark(sel.place)
                ? <LandmarkCard net={net} mark={landmark(sel.place)!} onFrom={() => pickPlace('a', landmark(sel.place)!)} onTo={() => pickPlace('b', landmark(sel.place)!)}
                    onOpen={openPlace} onStation={id => update({ station: id })} onClose={() => update({ place: null })} />
                : <RegisteredPanels ctx={ctx!} />}
        </div>}
      </aside>}
      {mapMode === 'schematic' && !lineOpen && <div className="cm-schematic-host">
        <SchematicHost ctx={ctx!} line={schLine} vehicles={focused.vehicles}
          onLine={id => setSchLine(l => (l === id ? null : id))} onStation={id => update({ station: id })} />
        {schLine && <div className="cm-sch-focus card">
          <b>{net.lineById.get(schLine)?.name}</b>
          <span className="muted"> · {focused.vehicles.length} running{focused.live?.live ? ' · live' : ' · from the timetable'}</span>
          <button className="link" onClick={() => openLine(schLine)}>Open</button>
          <button className="link" aria-label="Clear" onClick={() => setSchLine(null)}>×</button>
        </div>}
      </div>}
      {!lineOpen && <div className="cm-zoom" role="group" aria-label="Zoom">
        <button className="btn small" onClick={() => mapRef.current?.zoomAt(1.6)} aria-label="Zoom in" title="Zoom in">＋</button>
        <button className="btn small" onClick={() => mapRef.current?.zoomAt(1 / 1.6)} aria-label="Zoom out" title="Zoom out">－</button>
        <button className="btn small" onClick={() => mapRef.current?.fitCore()} aria-label="Fit the subway" title="Fit the subway">🚇</button>
        <FullMap />
        <button className="btn small" onClick={() => mapRef.current?.fitAll()} aria-label="Show the whole region" title="Whole region">🗺️</button>
        <NearMe net={net} onFound={(s, x, y) => { update({ station: s.id }); mapRef.current?.flyTo({ cx: x, cy: y, scale: 0.5 }); }} />
        <button className="btn small cm-map-options-button" onClick={() => setMapOptionsOpen(x => !x)} aria-expanded={mapOptionsOpen} aria-label="Map options" title="Map options">⚙︎</button>
        {mapOptionsOpen && <div className="cm-map-options" role="dialog" aria-label="Map options">
          <b>Map options</b>
          <label>Text size <select value={textSize} onChange={e => setTextSize(e.target.value)}><option value="smaller">Smaller</option><option value="normal">Normal</option><option value="larger">Larger</option></select></label>
          <Layers layers={layers} toggle={toggleLayer} />
          <label><input type="checkbox" checked={mapOptions.labels} onChange={e => setMapOptions(x => ({ ...x, labels: e.target.checked }))} /> Station labels</label>
          <label><input type="checkbox" checked={mapOptions.landmarks !== false} onChange={e => setMapOptions(x => ({ ...x, landmarks: e.target.checked }))} /> Places to visit</label>
          <label><input type="checkbox" checked={mapOptions.detail} onChange={e => setMapOptions(x => ({ ...x, detail: e.target.checked }))} /> Detailed base map</label>
          <button className="btn small" onClick={() => { setMapOptionsOpen(false); openMoreBuses(); }}>🚌 More buses</button>
          <button className="link" onClick={e => { forgetLearning(); e.currentTarget.textContent = 'Forgotten: it starts learning again from your next trip'; }}>Forget what Charlie Maps learned</button>
          <small className="muted">What it learns (stations you use, where GPS drops) stays on this phone.</small>
          <a className="link cm-osm" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">Map and places © OpenStreetMap contributors</a>
        </div>}
      </div>}
      {!lineOpen && <Status net={net} vehicles={vehicles} live={layers.has('live') && !!focusLine}>
        <div className="cm-views" role="group" aria-label="Map view">
          {plugins().filter(p => p.view).map(p => (
            <button key={p.id} className={`btn small${mapMode === p.view!.id ? ' primary' : ''}`} aria-pressed={mapMode === p.view!.id}
              onClick={() => { setMapMode(p.view!.id as typeof mapMode); setSchLine(null); }}>{p.view!.title}</button>
          ))}
        </div>
      </Status>}
      <FeedWarning />
      <ReturnTrip net={net} />
      <MoreBuses net={net} />
      {tip && !lineOpen && <Tooltip tip={tip} net={net} />}
    </>}
  </>;
}

function ReturnTrip({ net }: { net: Network }) {
  const [active, setActive] = useState(() => loadActiveTrip(Math.floor(Date.now() / 1000)));
  const [otherGo, setOtherGo] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const refresh = () => setActive(loadActiveTrip(Math.floor(Date.now() / 1000)));
    const visibility = (event: Event) => setOtherGo(!!(event as CustomEvent<boolean>).detail);
    window.addEventListener('cm-active-trip', refresh); window.addEventListener('storage', refresh);
    window.addEventListener('cm-go-visibility', visibility);
    const timer = window.setInterval(refresh, 15000);
    return () => { window.removeEventListener('cm-active-trip', refresh); window.removeEventListener('storage', refresh); window.removeEventListener('cm-go-visibility', visibility); clearInterval(timer); };
  }, []);
  useEffect(() => {
    if (!open) return;
    history.pushState({ cmReturnGo: true }, '', '#go');
    const back = () => setOpen(false);
    window.addEventListener('popstate', back);
    return () => { window.removeEventListener('popstate', back); if (history.state?.cmReturnGo) history.back(); };
  }, [open]);
  if (!active) return null;
  const state = loadRideState(rideKey(active.itinerary));
  const legs = active.itinerary.legs;
  const current = legs.slice(state?.leg ?? 0).find(l => l.kind === 'ride') ?? legs.find(l => l.kind === 'ride');
  const label = current?.kind === 'ride' ? `${vehicleWord(current) === 'bus' ? current.short || current.routeName : current.routeName} to ${current.headsign || current.to.name}` : `Walk to ${active.to.name}`;
  const close = () => { setOpen(false); showMap(); };
  const end = () => { clearActiveTrip(); setOpen(false); setActive(null); };
  return <>
    {!open && !otherGo && createPortal(<button className="cm-return-trip" style={{ background: current?.kind === 'ride' ? current.color : '#315e82', color: current?.kind === 'ride' ? inkOn(current.color) : '#fff' }} onClick={() => setOpen(true)} aria-label={`Back to your trip: ${label}`}><span aria-hidden="true">↩</span> {label}</button>, document.body)}
    {open && createPortal(<GoMode net={net} it={active.itinerary} onBack={arrived => arrived ? end() : close()} onCancel={end} onExpire={end} />, document.body)}
  </>;
}

/** Full map: the panel and the bar step aside, and the browser goes full screen where it can (not on iPhone, which
 * only allows it for video); the same button or Escape brings everything back. */
function FullMap() {
  const [on, setOn] = useState(false);
  // The app's own full map: the chrome hides and the map pins itself to the screen (styles: body.cm-fullmap).
  // Never the browser's Fullscreen API: on iPhone (WebKit) it hid or froze the whole app (2026-12-23).
  useEffect(() => {
    document.body.classList.toggle('cm-fullmap', on);
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setOn(false); };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [on]);
  useEffect(() => () => document.body.classList.remove('cm-fullmap'), []);
  return <button className={`btn small cm-fullmap-btn${on ? ' on' : ''}`} onClick={() => setOn(x => !x)} aria-pressed={on}
    aria-label={on ? 'Leave the full map' : 'Full map'} title={on ? 'Leave the full map' : 'Full map'}>{on ? '✕' : '⛶'}</button>;
}

function FeedWarning() {
  const { data } = useJson<{ stale?: boolean; end?: string; daysLeft?: number | null }>(`${BASE}api/v1/feed`, 300_000);
  if (data && !data.stale && typeof data.daysLeft === 'number' && data.daysLeft <= 3)
    return <div className="cm-feed-warning" role="status">This timetable ends {data.daysLeft === 0 ? 'today' : data.daysLeft === 1 ? 'tomorrow' : `in ${data.daysLeft} days`}. Later trips may be missing.</div>;
  if (!data?.stale) return null;
  return <div className="cm-feed-warning" role="status">Timetable out of date{data.end ? ` (ends ${data.end})` : ''}</div>;
}

type Sheet = 'map' | 'peek' | 'half' | 'full';
const SHEETS: Sheet[] = ['map', 'peek', 'half', 'full'];
/** Drag the panel's top edge on a phone: it follows the finger, then settles on the nearest height (map only, the
 *  trip inputs, half, full). A quick flick moves one step in its direction. The grip still works as a tap. */
function useSheetDrag(panel: React.RefObject<HTMLElement | null>, phone: boolean, sheet: Sheet, settle: (s: Sheet) => void) {
  const d = useRef<{ y0: number; h0: number; y: number; t: number; v: number; moved: boolean; id: number } | null>(null);
  const was = useRef(false);
  const end = (e: React.PointerEvent) => {
    const g = d.current, el = panel.current; d.current = null;
    if (!g || !el || !g.moved) return;
    const room = el.parentElement?.getBoundingClientRect().height || innerHeight, f = el.getBoundingClientRect().height / room;
    let i = f < 0.13 ? 0 : f < 0.36 ? 1 : f < 0.75 ? 2 : 3;
    const from = SHEETS.indexOf(sheet);
    if (g.v > 0.5) i = Math.min(i, Math.max(0, from - 1)); else if (g.v < -0.5) i = Math.max(i, Math.min(3, from + 1));
    el.style.height = ''; el.style.maxHeight = ''; el.classList.remove('dragging');
    (e.currentTarget as HTMLElement).releasePointerCapture?.(g.id);
    was.current = true; setTimeout(() => { was.current = false; }, 300);
    settle(SHEETS[i]);
  };
  return {
    dragged: () => was.current,
    handlers: {
      onPointerDown: (e: React.PointerEvent) => {
        if (!phone || !panel.current || (e.target as HTMLElement).closest('input, a, button:not(.cm-grip)')) return;
        d.current = { y0: e.clientY, h0: panel.current.getBoundingClientRect().height, y: e.clientY, t: e.timeStamp, v: 0, moved: false, id: e.pointerId };
      },
      onPointerMove: (e: React.PointerEvent) => {
        const g = d.current, el = panel.current;
        if (!g || !el) return;
        const dy = e.clientY - g.y0;
        if (!g.moved) { if (Math.abs(dy) < 6) return; g.moved = true; (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId); el.classList.add('dragging'); }
        g.v = (e.clientY - g.y) / Math.max(1, e.timeStamp - g.t); g.y = e.clientY; g.t = e.timeStamp;
        const room = el.parentElement?.getBoundingClientRect().height || innerHeight;
        el.style.maxHeight = 'none'; el.style.height = `${Math.round(Math.max(48, Math.min(room * 0.94, g.h0 - dy)))}px`;
      },
      onPointerUp: end, onPointerCancel: end,
    },
  };
}

/** A phone-sized screen (the sheet layout); read once per render, which is enough for a placeholder. */
const narrow = () => typeof window !== 'undefined' && window.matchMedia('(max-width: 480px)').matches;

function RegisteredPanels({ ctx }: { ctx: PluginContext }) {
  return <div className="cm-registered-panels">{plugins().filter(p => p.panel).map(p => {
    const Panel = p.panel!;
    return <Panel key={p.id} {...ctx} />;
  })}</div>;
}

/** The T map with the context's selection, the line's disruptions (suspensions drawn with their shuttle). */
function SchematicHost({ ctx, line, vehicles, onLine, onStation }: {
  ctx: PluginContext; line: string | null; vehicles: ReturnType<typeof useFocusedLine>['vehicles'];
  onLine: (id: string) => void; onStation: (id: string) => void;
}) {
  const { data } = useJson<{ alerts: { effect: string; lifecycle: string; routes: string[]; stations: string[] }[] }>(`${BASE}api/v1/alerts`, 300_000);
  const disrupted = useMemo(() => (data?.alerts ?? [])
    .filter(a => (a.effect === 'SUSPENSION' || a.effect === 'SHUTTLE') && a.lifecycle !== 'UPCOMING' && a.stations.length > 1)
    .flatMap(a => a.routes.map(route => ({ route, stations: a.stations }))), [data]);
  return <SchematicView net={ctx.net} alerted={ctx.alerted} vehicles={vehicles} disrupted={disrupted}
    focus={{ line: line ?? ctx.sel.line, station: ctx.sel.station, a: ctx.sel.a?.id ?? null, b: ctx.sel.b?.id ?? null }}
    onLine={onLine} onStation={onStation} />;
}

// ---- the bar search (the house fsearch box, in the app bar) -------------------------------------------
type Result = { type: 'station' | 'stop' | 'route' | 'landmark'; id: string; name: string; detail: string; mode: string; lines: MiniLine[];
  next?: { route: string; short: string; color: string; mode: string; to: string; time: number }[] };

/** Coloured dots for a result: one per line colour that calls there (yellow for buses). */
function Dots({ r }: { r: Result }) {
  const colors = r.type === 'route'
    ? [r.mode === 'bus' ? '#FFC72C' : (r.lines[0]?.color ?? '#7C878E')]
    : [...new Set(r.lines.filter(l => l.mode !== 'bus').map(l => l.color)), ...(r.lines.some(l => l.mode === 'bus') ? ['#FFC72C'] : [])];
  return <span className="cm-dots" aria-hidden="true">{colors.slice(0, 5).map(c => <span key={c} className="cm-d" style={{ background: c }} />)}</span>;
}

/** Charlie Maps' own search: it looks down into stations, stops and lines only, never up into the rest of fridge.run
 *  (owner 2026-12-23; wiki dev:search). */
function BarSearch({ onChoose, next }: { onChoose: (r: Result) => void; next: 'A' | 'B' }) {
  const host = document.getElementById('cm-bar-search');
  const [q, setQ] = useState('');
  const [found, setResults] = useState<Result[]>([]);
  const results = useMemo(() => withLandmarks<Result>(q, q.trim() ? found : [], findLandmarks(q, 3).map(m => ({ type: 'landmark', id: m.id, name: m.name, detail: landmarkKind(m), mode: '', lines: [] }))), [q, found]);
  const [active, setActive] = useState(0);
  const [open, setOpen] = useState(false);
  const input = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); input.current?.focus(); input.current?.select(); setOpen(true); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  useEffect(() => {
    const term = q.trim();
    if (!term) { setResults([]); return; }
    const ctl = new AbortController();
    const t = window.setTimeout(() => {
      request(`${BASE}api/search?q=${encodeURIComponent(term)}&limit=10`, { signal: ctl.signal })
        .then(r => r.json()).then(d => { setResults(d.results ?? []); setActive(0); }).catch(() => undefined);
    }, 90);
    // Without a server the next departures are one MBTA request, sent only once the typing has stopped.
    const next = LOCAL_ONLY && term.length > 1 ? window.setTimeout(() => {
      request(`${BASE}api/search?q=${encodeURIComponent(term)}&limit=10&next=live`, { signal: ctl.signal })
        .then(r => r.json()).then(d => { if (d.results) setResults(d.results); }).catch(() => undefined);
    }, 900) : 0;
    return () => { clearTimeout(t); clearTimeout(next); ctl.abort(); };
  }, [q]);
  const go = (r: Result) => { onChoose(r); setQ(''); setResults([]); setOpen(false); input.current?.blur(); };
  if (!host) return null;
  return createPortal(<form className="fsearch cm-fsearch" role="search" onSubmit={e => { e.preventDefault(); if (results[active]) go(results[active]); }}>
    <span className="fsearch-icon" aria-hidden="true">🔍</span>
    <input ref={input} type="search" value={q} placeholder={narrow() ? 'Find a place' : `Find a station, stop or route (picks ${next})`} aria-label="Find a station, stop, route or place to visit"
      autoComplete="off" role="combobox" aria-expanded={open && results.length > 0} aria-autocomplete="list"
      onFocus={() => setOpen(true)} onBlur={() => window.setTimeout(() => setOpen(false), 150)}
      onChange={e => { setQ(e.target.value); setOpen(true); }}
      onKeyDown={e => {
        if (e.key === 'ArrowDown') { e.preventDefault(); setActive(a => Math.min(results.length - 1, a + 1)); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(a => Math.max(0, a - 1)); }
        else if (e.key === 'Escape') { setQ(''); input.current?.blur(); }
      }} />
    <kbd className="fsearch-key">Ctrl+K</kbd>
    {open && q.trim() && <ul className="fsearch-list" role="listbox">
      <li className="fsearch-group"><div className="fsearch-app"><b>Charlie Maps</b> <i>›</i> {results.length ? 'Enter picks the first' : 'Nothing here yet'}</div>
        <ul>{results.map((r, i) => <li key={r.type + r.id} role="option" aria-selected={i === active}>
          <a href="#" className={i === active ? 'on' : ''} onMouseDown={e => { e.preventDefault(); go(r); }}>
            <span className="fsearch-title">{r.type === 'landmark' ? <LandmarkIcon mark={landmark(r.id)!} size={20} /> : <Dots r={r} />} {r.name}</span>
            <span className="fsearch-type">{r.type === 'route' ? 'open line' : r.type === 'landmark' ? 'show' : `pick ${next}`}</span>
            {r.next && r.next.length > 0
              ? <span className="fsearch-detail cm-next">{r.next.map((a, k) => <span key={k}><span className="cm-d" style={{ background: a.mode === 'bus' ? '#FFC72C' : a.color }} />{a.short} → {a.to || '…'} <b>{untilNow(a.time)}</b></span>)}</span>
              : <span className="fsearch-detail">{r.detail}{r.lines.length && r.type !== 'route' ? ` · ${r.lines.slice(0, 8).map(miniLabel).join(', ')}` : ''}</span>}
          </a>
        </li>)}</ul>
      </li>
    </ul>}
  </form>, host);
}

// ---- A -> B -------------------------------------------------------------------------------------------

const Layers = memo(function Layers({ layers, toggle }: { layers: Set<Layer>; toggle: (l: Layer) => void }) {
  return <div className="cm-layers" role="group" aria-label="Show on the map">
    {LAYERS.map(([key, emoji, label]) => <button key={key} className={`link cm-toggle${layers.has(key) ? ' on' : ''}`} aria-pressed={layers.has(key)} onClick={() => toggle(key)}>{emoji} {label}</button>)}
  </div>;
});

const LineList = memo(function LineList({ net, alerted, onLine }: { net: Network; alerted: Record<string, number>; onLine: (id: string) => void }) {
  return <LineChoices net={net} alerted={alerted} onLine={onLine} />;
});

// ---- the line, straightened ---------------------------------------------------------------------------
function LineStage({ net, line, branch, sel, forceTarget, vehicles, alerted, origins, mapPos, onBranch, onClose, onPick }: {
  net: Network; line: Line; branch: number; sel: Sel; forceTarget?: 'A' | 'B'; vehicles: { live: boolean; list: Vehicle[] }; alerted: Record<string, number>;
  origins: Record<number, [number, number]> | null; mapPos: (st: Station) => [number, number] | null;
  onBranch: (b: number) => void; onClose: () => void; onPick: (p: Pick) => void;
}) {
  const tabs = line.patterns.map((p, i) => ({ p, i })).filter(({ p }) => p.typical && (line.mode === 'bus' || p.dir === 0));
  const choices = tabs.length ? tabs : line.patterns.map((p, i) => ({ p, i }));
  const current = choices.find(c => c.i === branch) ?? choices[0];
  const pattern = current.p;
  const [open, setOpen] = useState<number | null>(null);
  const [leaving, setLeaving] = useState(false);
  const root = useRef<HTMLDivElement | null>(null);
  const stripRef = useRef<HTMLOListElement | null>(null);
  const dots = useRef(new Map<number, HTMLElement>());
  const { data: info } = useJson<{ alerts: { alerts: AlertItem[] } }>(`${BASE}api/lines/${encodeURIComponent(line.id)}`, 60_000);
  const service = (info?.alerts.alerts ?? []).filter(a => !FACILITY.has(a.effect) && a.severity >= 3);
  const here = vehicles.list.filter(v => v.route === line.id);

  // The morph: every station dot starts where it was on the map and slides into the straight line.
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    if (!origins || reducedMotion()) { el.classList.add('in'); return; }
    const box = el.getBoundingClientRect();
    for (const [si, dot] of dots.current) {
      const o = origins[si];
      if (!o) continue;
      const r = dot.getBoundingClientRect();
      dot.style.transition = 'none';
      dot.style.transform = `translate(${o[0] - (r.left + r.width / 2 - box.left)}px, ${o[1] - (r.top + r.height / 2 - box.top)}px)`;
    }
    void el.offsetHeight;
    requestAnimationFrame(() => {
      el.classList.add('in');
      for (const dot of dots.current.values()) { dot.style.transition = ''; dot.style.transform = ''; }
    });
  }, [origins]);

  const leave = (then: () => void) => {
    const el = root.current;
    if (!el || reducedMotion()) { then(); return; }
    const box = el.getBoundingClientRect();
    setLeaving(true);
    for (const [si, dot] of dots.current) {
      const p = mapPos(net.stations[si]);
      if (!p) continue;
      const r = dot.getBoundingClientRect();
      dot.style.transform = `translate(${p[0] - (r.left + r.width / 2 - box.left)}px, ${p[1] - (r.top + r.height / 2 - box.top)}px)`;
    }
    el.classList.remove('in');
    window.setTimeout(then, 300);
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { if (open !== null) setOpen(null); else leave(onClose); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  return <div ref={root} className={`cm-linestage${leaving ? ' leaving' : ''}`} style={{ '--line': line.color } as React.CSSProperties} role="dialog" aria-label={`${line.name}, straightened`}>
    <header className="cm-ls-head">
      <button className="btn small cm-ls-close" onClick={() => leave(onClose)} aria-label="Close the line, back to the map">✕ Close</button>
      <nav className="cm-crumbs" aria-label="Where you are">
        <a href="?" onClick={e => { e.preventDefault(); leave(onClose); }}>🗺️ Map</a> › <span>{lineLabel(line)}</span>
      </nav>
      <h2 className="cm-title"><span className="cm-bullet" style={{ background: line.color, color: line.text }}>{line.short || line.name.split(' ')[0]}</span> {line.name}</h2>
      <p className="cm-sub muted">{MODE_LABEL[line.mode]}{line.frequent ? ' · frequent service' : ''}
        {vehicles.live ? ` · ${here.length} ${line.mode === 'bus' ? 'buses' : line.mode === 'ferry' ? 'boats' : 'trains'} running now` : ''}
        {alerted[line.id] ? ' · ⚠️ service alert' : ''}</p>
      <p className="cm-sub">Pick a station to {(forceTarget ?? (sel.a ? 'B' : 'A')) === 'B' ? <>end at (<b>B</b>)</> : <>start from (<b>A</b>)</>}.</p>
      {choices.length > 1 && <div className="tabs cm-tabs" role="tablist" aria-label="Branches">
        {choices.map(({ p, i }) => <a key={p.id} role="tab" href="#" aria-current={i === current.i ? 'page' : undefined} aria-selected={i === current.i}
          onClick={e => { e.preventDefault(); setOpen(null); onBranch(i); }}>{line.mode === 'bus' ? `to ${p.to || p.name}` : p.name}</a>)}
      </div>}
    </header>
    {service.length > 0 && <details className="cm-ls-alerts"><summary>⚠️ {service.length} service alert{service.length > 1 ? 's' : ''} on this line</summary><Alerts alerts={service} /></details>}
    <ol ref={stripRef} className="cm-ls-strip" aria-label={`${pattern.name}, stops in order`}>
      <LiveOnLine net={net} line={line} stops={pattern.stops} dir={pattern.dir} vehicles={here} rows={dots} strip={stripRef} />
      {pattern.stops.map((si, k) => {
        const s = net.stations[si];
        const others = s.lines.map(li => net.lines[li]).filter(l => l !== line && l.mode !== 'bus');
        const buses = s.lines.map(li => net.lines[li]).filter(l => l !== line && l.mode === 'bus');
        const isA = sel.a?.id === s.id, isB = sel.b?.id === s.id;
        const end = k === 0 || k === pattern.stops.length - 1;
        return <li key={`${s.id}${k}`} className={`${s.transfer ? 'transfer' : ''}${end ? ' end' : ''}${open === k ? ' open' : ''}`}>
          <button className="link cm-ls-row" onClick={() => setOpen(open === k ? null : k)} aria-expanded={open === k}>
            <span className="cm-conn">
              {buses.length > 0 && <span className="cm-pill bus" title={`Buses: ${buses.map(b => b.short).join(', ')}`}>🚌 {buses.length}</span>}
              {signPills(others).map(p => <span key={p.key} className="cm-pill" style={{ background: p.color, color: p.text }} title={p.title}>{p.label}</span>)}
            </span>
            <span className="cm-ls-dot" ref={el => { if (el) dots.current.set(si, el); else dots.current.delete(si); }} aria-hidden="true" />
            <span className="cm-ls-name">{s.name}
              {isA && <span className="cm-pin a">A</span>}{isB && <span className="cm-pin b">B</span>}</span>
          </button>
          {open === k && <div className="cm-ls-choose">
            <StationChooser net={net} station={s} sel={sel} forceTarget={forceTarget} onPick={p => leave(() => onPick(p))} onCancel={() => setOpen(null)} compact />
          </div>}
        </li>;
      })}
    </ol>
  </div>;
}

/** A station: start or end here, or at a bus stop next to it; departures below. */
function StationChooser({ net, station, sel, forceTarget, onPick, onLine, onClose, onCancel, compact }: {
  net: Network; station: Station; sel: Sel; forceTarget?: 'A' | 'B'; onPick: (p: Pick) => void; onLine?: (id: string) => void; onClose?: () => void; onCancel?: () => void; compact?: boolean;
}) {
  const { data, failed } = useJson<StationInfo>(`${BASE}api/stations/${encodeURIComponent(station.id)}`, 30_000);
  // Live times where there are any, the timetable for the rest (docs/TIMING.md).
  const { data: board } = useJson<Departures>(`${BASE}api/v1/departures?station=${encodeURIComponent(station.id)}&live=1`, 30_000);
  const times = board?.departures ?? data?.arrivals.arrivals, asOf = board?.asOf ?? (data?.arrivals.live ? data.arrivals.asOf : null);
  const target = forceTarget ?? (sel.a && sel.a.id !== station.id ? 'B' : 'A');
  const kind: 'station' | 'stop' = station.rank === 4 ? 'stop' : 'station';
  const rapid = station.lines.map(li => net.lines[li]).filter(l => l.mode !== 'bus');
  const busesHere = station.lines.map(li => net.lines[li]).filter(l => l.mode === 'bus');
  const groups = useMemo(() => {
    const out = new Map<string, Arrival[]>();
    for (const a of times ?? []) {
      const k = `${a.route}|${a.to}`;
      const list = out.get(k) ?? [];
      if (list.length < 3) list.push(a);
      out.set(k, list);
    }
    return [...out.entries()].sort((a, b) => a[1][0].time - b[1][0].time).slice(0, compact ? 6 : 12);
  }, [times, compact]);
  const serviceAlerts = (data?.alerts.alerts ?? []).filter(a => !FACILITY.has(a.effect) && a.severity >= 3);

  return <div className="cm-chooser">
    {!compact && <nav className="cm-crumbs"><a href="?" onClick={e => { e.preventDefault(); onClose?.(); }}>Lines</a> › <span>{station.name}</span></nav>}
    {!compact && <h2 className="cm-title">{kind === 'stop' ? '🚏' : '🚉'} {station.name}</h2>}
    {!compact && <p className="cm-sub muted">{kind === 'stop' ? 'Bus stop' : 'Station'}{station.muni ? ` · ${station.muni}` : ''}</p>}
    <button className="primary cm-pick" onClick={() => onPick({ id: station.id, name: station.name, kind })}>
      {target === 'A' ? 'Start here' : 'Go here'} <span className={`cm-pin ${target.toLowerCase()}`}>{target}</span>
    </button>
    {onCancel && <button className="btn small cm-cancel" onClick={onCancel}>✕ Cancel</button>}
    {kind === 'station' && <InsideButton net={net} station={station} />}
    {(busesHere.length > 0 || (data?.nearby.length ?? 0) > 0) && <details className="cm-fold">
      <summary>🚌 Or take a bus {kind === 'stop' ? 'from a stop nearby' : 'from here'} <small>({(busesHere.length ? 1 : 0) + (data?.nearby.length ?? 0)} stops)</small></summary>
      <ul className="cm-nearby">
        {busesHere.length > 0 && kind === 'station' && <li>
          <button className="link cm-near" onClick={() => onPick({ id: station.id, name: `${station.name} (bus)`, kind: 'station' })}>
            <span className="cm-near-name">🚏 {station.name}: its own bus stops</span>
            <span className="cm-near-lines">{busesHere.slice(0, 10).map(l => <span key={l.id} className="cm-mini bus">{l.short}</span>)}</span>
          </button>
        </li>}
        {data?.nearby.slice(0, 8).map(n => <li key={n.id}>
          <button className="link cm-near" onClick={() => onPick({ id: n.id, name: n.name, kind: 'stop' })}>
            <span className="cm-near-name">🚏 {n.name} <small>{n.meters} m</small></span>
            <span className="cm-near-lines">{n.lines.slice(0, 8).map(l => <span key={l.id} className={`cm-mini${l.mode === 'bus' ? ' bus' : ''}`} style={l.mode === 'bus' ? undefined : { background: l.color, color: inkOn(l.color) }}>{miniLabel(l)}</span>)}</span>
          </button>
        </li>)}
      </ul>
    </details>}
    {!compact && rapid.length > 0 && onLine && <div className="cm-serves cm-choice-grid">
      {rapid.map(l => <LinePill key={l.id} line={l} onClick={() => onLine(l.id)} />)}
    </div>}
    {serviceAlerts.length > 0 && <Alerts alerts={serviceAlerts} />}
    <h3 className="cm-h">Next departures {asOf ? <small>live, {clock(asOf)}</small> : null}</h3>
    {!data && !failed && <p className="muted">Loading…</p>}
    {failed && <p className="notice warn">Departures are unavailable right now.</p>}
    {times && !asOf && <p className="notice warn">{groups.length ? 'No live times right now. These are from the timetable.' : 'No live times right now.'}</p>}
    {times && asOf && groups.length === 0 && <p className="muted">Nothing leaves here in the next hour and a half.</p>}
    {groups.length > 0 && <ul className="cm-deps">{groups.map(([k, list]) => {
      const l = net.lineById.get(list[0].route);
      return <li key={k}>
        <span className={`cm-mini${!l || l.mode === 'bus' ? ' bus' : ''}`} style={l && l.mode !== 'bus' ? { background: l.color, color: l.text } : undefined}>{l ? miniLabel(l) : list[0].route}</span>
        <span className="cm-dep-to">{list[0].to || '—'}</span>
        <span className="cm-dep-times">{list.map((a, i) => <span key={i} className={a.status === 'cancelled' || a.status === 'skipped' ? 'off' : ''} title={a.status === 'unseen' ? 'The MBTA does not see this one, so it may not come' : undefined}>{a.status === 'cancelled' ? 'cancelled' : untilNow(a.time)}{a.status === 'scheduled' && '*'}{a.status === 'unseen' && '?'}</span>)}</span>
      </li>;
    })}</ul>}
    {asOf && groups.some(([, l]) => l.some(a => a.status === 'scheduled')) && <p className="muted">* from the timetable, no live time yet</p>}
    {asOf && groups.some(([, l]) => l.some(a => a.status === 'unseen')) && <p className="muted">? in the timetable, but the MBTA does not see it: it may not come</p>}
  </div>;
}

// ---- the itinerary ------------------------------------------------------------------------------------
function PlanView({ net, a, b, onTraces, fit }: { net: Network; a: Pick; b: Pick; onTraces: (t: Trace[]) => void; fit: (box: [number, number, number, number]) => void }) {
  const [stamp, setStamp] = useState(() => Math.floor(Date.now() / 1000));
  const url = `${BASE}api/plan?from=${encodeURIComponent(a.id)}&to=${encodeURIComponent(b.id)}&at=${stamp}`;
  const { data, failed } = useJson<{ itineraries: Itinerary[]; error?: string }>(url);
  const [choice, setChoice] = useState(0);
  const [live, setLive] = useState<{ live: boolean; asOf: number | null; legs: LiveLeg[] } | null>(null);
  const its = data?.itineraries ?? [];
  const it = its.length ? its[Math.min(choice, its.length - 1)] : null;
  useEffect(() => setChoice(0), [url]);

  // draw it on the map, on the real track
  useEffect(() => {
    if (!it) { onTraces([]); return; }
    const traces: Trace[] = [];
    const box: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
    const grow = (pts: Float32Array) => { for (let i = 0; i < pts.length; i += 2) { box[0] = Math.min(box[0], pts[i]); box[2] = Math.max(box[2], pts[i]); box[1] = Math.min(box[1], pts[i + 1]); box[3] = Math.max(box[3], pts[i + 1]); } };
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
      traces.push({ color: leg.kind === 'ride' ? (leg.mode === 'bus' ? '#e0a800' : leg.color) : '#1d1d1f', walk: leg.kind === 'walk', pts });
    }
    onTraces(traces);
    if (Number.isFinite(box[0])) fit(box);
    return () => onTraces([]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [it]);

  // only now: ask the realtime feed about these exact trips
  useEffect(() => {
    setLive(null);
    if (!it) return;
    const rides = it.legs.filter((l): l is RideLeg => l.kind === 'ride');
    if (!rides.length) return;
    const q = rides.map(l => [l.trip, l.from.id, l.to.id, l.dep, l.arr, l.route].join('|')).join(',');
    let alive = true;
    const check = () => request(`${BASE}api/plan/live?legs=${encodeURIComponent(q)}`).then(r => r.json()).then(d => { if (alive) setLive(d); }).catch(() => undefined);
    void check();
    const t = window.setInterval(check, 30_000);
    return () => { alive = false; clearInterval(t); };
  }, [it]);

  const delta = (s: number | null) => (s === null ? null : Math.abs(s) < 60 ? 'on time' : s > 0 ? `${Math.round(s / 60)} min late` : `${Math.round(-s / 60)} min early`);
  let rideNo = -1;
  return <div className="cm-plan">
    <h2 className="cm-title">🧭 {a.name} → {b.name}</h2>
    <p className="cm-sub muted">From the timetable, leaving {stamp > Date.now() / 1000 - 90 ? 'now' : `at ${clock(stamp)}`}.
      {' '}<button className="link" onClick={() => setStamp(Math.floor(Date.now() / 1000))}>Refresh</button></p>
    {!data && !failed && <p className="muted">Planning…</p>}
    {(failed || data?.error) && <p className="notice warn">No route found{data?.error === 'unknown_place' ? ': one of the places is not in the timetable' : ' in the next few hours'}.</p>}
    {data && !data.error && its.length === 0 && <p className="notice warn">No trip in the next few hours.</p>}
    {its.length > 1 && <div className="tabs cm-tabs" role="tablist" aria-label="Options">
      {its.map((o, i) => <a key={i} href="#" role="tab" aria-current={i === choice ? 'page' : undefined} aria-selected={i === choice}
        onClick={e => { e.preventDefault(); setChoice(i); }}>{clock(o.dep)} → {clock(o.arr)}</a>)}
    </div>}
    {it && <>
      <p className="cm-summary"><b>{mins(it.duration)}</b> · arrive {clock(it.arr)} · {it.transfers === 0 ? 'no changes' : `${it.transfers} change${it.transfers > 1 ? 's' : ''}`}</p>
      <ol className="cm-legs">
        {it.legs.map((leg, i) => {
          if (leg.kind === 'walk') return <li key={i} className="walk"><span className="cm-leg-ico">🚶</span>
            <div><b>Walk {mins(leg.seconds)}</b> to {leg.to.name}</div></li>;
          rideNo++;
          const lv = live?.legs[rideNo];
          const late = lv ? delta(lv.depDelta) : null;
          const busy = leg.mode === 'bus' || leg.mode === 'shuttle';
          return <li key={i} className="ride" style={{ '--line': busy ? '#FFC72C' : leg.color } as React.CSSProperties}>
            <span className={`cm-mini${busy ? ' bus' : ''}`} style={busy ? undefined : { background: leg.color, color: leg.text }}>{leg.short || leg.routeName.replace(/ Line$/, '')}</span>
            <div className="cm-leg-body">
              <div><b>{clock(leg.dep)}</b> {leg.from.name}</div>
              <div className="muted">{MODE_LABEL[leg.mode] ?? ''} towards {leg.headsign || '—'} · {leg.stops.length - 1} stop{leg.stops.length > 2 ? 's' : ''}</div>
              <div><b>{clock(leg.arr)}</b> {leg.to.name}</div>
              <div className="cm-live">
                {!live && <span className="muted">Checking live times…</span>}
                {lv && lv.status === 'predicted' && <span className={`chip${lv.depDelta !== null && lv.depDelta > 120 ? '' : ' live'}`}>{late ?? 'live'}{lv.depPredicted ? ` · leaves ${clock(lv.depPredicted)}` : ''}</span>}
                {lv && lv.status === 'cancelled' && !lv.instead && <span className="notice bad">This trip is cancelled. Pick another option.</span>}
                {lv?.instead && <span className="chip live">{lv.status === 'cancelled' ? 'Replaced: ' : 'Live: '}next one leaves {clock(lv.instead.dep)}{lv.instead.arr ? `, arrives ${clock(lv.instead.arr)}` : ''}</span>}
                {lv && lv.status === 'skipped' && <span className="notice warn">This stop is skipped on this trip.</span>}
                {lv && lv.status === 'no_prediction' && !lv.instead && <span className="chip">No live data yet (scheduled)</span>}
                {lv && lv.status === 'unavailable' && <span className="chip">Live feed stale</span>}
                {lv?.vehicle && <span className="muted"> · vehicle #{lv.vehicle.label}{lv.vehicle.station ? ` near ${net.stationById.get(lv.vehicle.station)?.name ?? ''}` : ''}</span>}
                {lv?.alerts.filter(x => !FACILITY.has(x.effect)).slice(0, 1).map(x => <p key={x.id} className="notice warn cm-leg-alert">{x.header}</p>)}
              </div>
            </div>
          </li>;
        })}
      </ol>
      {live && <p className="cm-source muted">Live check{live.asOf ? `, ${clock(live.asOf)}` : ''}: MBTA predictions for these exact trips. The plan itself is the published timetable.</p>}
    </>}
  </div>;
}

// Kept temporarily as a compatibility reference for old deep links during the planner migration.
void PlanView;

function Alerts({ alerts }: { alerts: AlertItem[] }) {
  const [open, setOpen] = useState<string | null>(null);
  const shown = alerts.slice(0, 3);
  return <ul className="cm-alerts">
    {shown.map(a => <li key={a.id} className={`notice ${a.severity >= 7 ? 'bad' : 'warn'}`}>
      <button className="link cm-alert-h" onClick={() => setOpen(open === a.id ? null : a.id)} aria-expanded={open === a.id}>{a.header}</button>
      {open === a.id && <div className="cm-alert-b">
        {a.timeframe && <p><b>{a.timeframe}</b></p>}
        {a.description && <p>{a.description}</p>}
        {a.url && /^https:\/\//.test(a.url) && <p><a href={a.url} target="_blank" rel="noreferrer">More from the MBTA</a></p>}
      </div>}
    </li>)}
    {alerts.length > shown.length && <li className="muted">+ {alerts.length - shown.length} more</li>}
  </ul>;
}

function Tooltip({ tip, net }: { tip: { hit: Hit; x: number; y: number }; net: Network }) {
  const { hit, x, y } = tip;
  if (!hit) return null;
  let body: React.ReactNode = null;
  if (hit.kind === 'station') {
    const ls = hit.station.lines.map(li => net.lines[li]);
    const rapid = ls.filter(l => l.mode !== 'bus');
    const bus = ls.filter(l => l.mode === 'bus');
    body = <><b>{hit.station.name}</b><span className="cm-tip-lines">
      {rapid.map(l => <span key={l.id} className="cm-mini" style={{ background: l.color, color: l.text }}>{miniLabel(l)}</span>)}
      {bus.length > 0 && <span className="cm-mini bus">🚌 {bus.slice(0, 8).map(b => b.short).join(' ')}{bus.length > 8 ? ' …' : ''}</span>}
    </span></>;
  } else if (hit.kind === 'landmark') {
    body = <><b>{hit.mark.name}</b> <small>{landmarkKind(hit.mark)}</small></>;
  } else if (hit.kind === 'line') {
    body = <><span className="cm-swatch" style={{ background: hit.line.color }} /> <b>{lineLabel(hit.line)}</b> <small>click to open</small></>;
  } else if (hit.kind === 'other') {
    body = <><b>{hit.name}</b> <small>{hit.detail}</small></>;
  } else {
    const v = hit.vehicle;
    const l = net.lineById.get(v.route);
    const at = v.station ? net.stationById.get(v.station)?.name : null;
    const verb = v.status === 'STOPPED_AT' ? 'At' : v.status === 'INCOMING_AT' ? 'Arriving at' : 'Next stop';
    body = <><b>{l ? lineLabel(l) : v.route}</b> <small>#{v.label}</small>{at && <span className="cm-tip-sub">{verb} {at}</span>}<span className="cm-tip-sub">seen {clock(v.ts)}</span></>;
  }
  return <div className="cm-tip" style={{ left: x + 14, top: y + 14 }} role="status">{body}</div>;
}

function Status({ net, vehicles, live, children }: { net: Network; vehicles: { live: boolean; asOf: number | null; list: Vehicle[] }; live: boolean; children?: ReactNode }) {
  return <div className="cm-status">
    {children}
    {live && (vehicles.asOf ? (vehicles.live
      ? <span className="chip live">{vehicles.list.length} vehicles · {clock(vehicles.asOf)}</span>
      : <span className="chip">Live feed stale</span>) : <span className="chip">Live feed connecting…</span>)}
    <span className="cm-credit">Schedule: MBTA {net.feed.version.split(',')[0]} · Map © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> contributors</span>
  </div>;
}

function NearMe({ net, onFound }: { net: Network; onFound: (s: Station, x: number, y: number) => void }) {
  const [state, setState] = useState<'idle' | 'busy' | 'denied'>('idle');
  if (!('geolocation' in navigator)) return null;
  return <button className="btn small" aria-label="Nearest station to me" title={state === 'denied' ? 'Location is off' : 'Nearest station to me (your location stays on this device)'}
    disabled={state === 'busy'}
    onClick={() => {
      setState('busy');
      navigator.geolocation.getCurrentPosition(pos => {
        const [x, y] = project(net, pos.coords.latitude, pos.coords.longitude);
        let best: Station | null = null, bd = Infinity;
        for (const s of net.stations) {
          if (s.rank > 3) continue;
          const d = Math.hypot(s.sx - x, s.sy - y);
          if (d < bd) { bd = d; best = s; }
        }
        setState('idle');
        if (best) onFound(best, x, y);
      }, () => setState('denied'), { enableHighAccuracy: false, timeout: 10_000, maximumAge: 60_000 });
    }}>{state === 'denied' ? '🚫' : '📍'}</button>;
}


// ---- live vehicles beside the straightened line --------------------------------------------------------
/** Trains and buses on this line, drawn left of the rail between the stations they are between. */
function LiveOnLine({ net, line, stops, dir, vehicles, rows, strip }: {
  net: Network; line: Line; stops: number[]; dir: number; vehicles: Vehicle[];
  rows: React.MutableRefObject<Map<number, HTMLElement>>; strip: React.RefObject<HTMLOListElement | null>;
}) {
  const [, relayout] = useState(0);
  useEffect(() => {
    const el = strip.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => relayout(n => n + 1));
    ro.observe(el);
    return () => ro.disconnect();
  }, [strip]);
  const el = strip.current;
  if (!el) return null;
  const top0 = el.getBoundingClientRect().top;
  const centre = (si: number) => {
    const d = rows.current.get(si);
    if (!d) return null;
    const r = d.getBoundingClientRect();
    return r.top + r.height / 2 - top0;
  };
  const ids = stops.map(si => net.stations[si].id);
  const items = vehicles.map(v => {
    const k = v.station ? ids.indexOf(v.station) : -1;
    if (k < 0) return null;
    const here = centre(stops[k]);
    if (here === null) return null;
    let y = here;
    // between the previous stop and the next one, by where the vehicle actually is
    const towards = v.dir === null || v.dir === dir ? 1 : -1;
    const pk = k - towards;
    if (v.status !== 'STOPPED_AT' && pk >= 0 && pk < stops.length) {
      const a = net.stations[stops[pk]], b = net.stations[stops[k]];
      const prevY = centre(stops[pk]);
      const dx = b.sx - a.sx, dy = b.sy - a.sy, den = dx * dx + dy * dy;
      const t = den ? Math.max(0, Math.min(1, ((v.x - a.sx) * dx + (v.y - a.sy) * dy) / den)) : 0.5;
      if (prevY !== null) y = prevY + (here - prevY) * t;
    }
    return { v, y, up: towards < 0 };
  }).filter(Boolean) as { v: Vehicle; y: number; up: boolean }[];
  return <div className="cm-live-rail" aria-label={`${items.length} vehicles on this line now`}>
    {items.map(({ v, y, up }) => <span key={v.id} className={`cm-live-veh${line.mode === 'bus' ? ' bus' : ''}`}
      style={{ transform: `translateY(${Math.round(y)}px)`, ['--veh' as string]: line.mode === 'bus' ? '#9a6b00' : line.color }}
      title={`#${v.label} ${v.status === 'STOPPED_AT' ? 'at' : 'to'} ${net.stationById.get(v.station ?? '')?.name ?? ''}`}>{up ? '▲' : '▼'}</span>)}
  </div>;
}

// The registry is deliberately data-only: App owns the map state and each panel receives the
// narrow contract. A later schematic plugin can register another view without changing App.
// on phones the same chips live in Map options (the gear by the zoom buttons) instead of under the planner
function LayersPanel({ layers, actions }: PluginContext) { return <div className="cm-layers-panel"><Layers layers={layers} toggle={actions.toggleLayer} /></div>; }
function LinesPanel({ net, alerted, actions }: PluginContext) { return <LineList net={net} alerted={alerted} onLine={actions.openLine} />; }
const NoView = () => null;
function registerWebPlugins() {
  registerPlugin({ id: 'planner', title: 'Plan', order: 10, icon: '🧭', panel: Planner });
  if (!LOCAL_ONLY) registerPlugin({ id: 'share', title: 'Share', order: 20, panel: Share });
  registerPlugin({ id: 'trips', title: 'Saved trips', order: 30, panel: Trips });
  registerPlugin({ id: 'layers', title: 'Layers', order: 40, panel: LayersPanel });
  registerPlugin({ id: 'lines', title: 'Lines', order: 50, panel: LinesPanel });
  registerPlugin({ id: 'geographic', title: 'Map', order: 100, view: { id: 'geographic', title: 'Map', component: NoView } });
  registerPlugin({ id: 'schematic', title: 'T map', order: 110, view: { id: 'schematic', title: 'T map', component: NoView } });
}
registerWebPlugins();

// ---- one vehicle, followed ---------------------------------------------------------------------------
function VehiclePanel({ net, id, following, onFollow, onLine, onClose }: {
  net: Network; id: string; following: boolean; onFollow: () => void; onLine: (id: string) => void; onClose: () => void;
}) {
  const { data, failed } = useJson<{ vehicle: Vehicle; to: string; live: boolean; next: { station: string; time: number; status: string }[] }>(`${BASE}api/vehicles/${encodeURIComponent(id)}`, 15_000);
  const v = data?.vehicle;
  const line = v ? net.lineById.get(v.route) : null;
  const at = v?.station ? net.stationById.get(v.station)?.name : null;
  return <div className="cm-vehicle">
    <div className="cm-row-between">
      <h2 className="cm-title">{line ? <span className="cm-bullet" style={{ background: line.mode === 'bus' ? '#FFC72C' : line.color, color: line.mode === 'bus' ? '#000' : line.text }}>{line.short || line.name.split(' ')[0]}</span> : null}
        {line ? lineLabel(line) : 'Vehicle'} {v ? <small className="muted">#{v.label}</small> : null}</h2>
      <button className="btn small" onClick={onClose}>✕ Close</button>
    </div>
    {failed && <p className="notice warn">This vehicle is not reporting any more.</p>}
    {v && <p className="cm-sub">{data?.to ? <>towards <b>{data.to}</b> · </> : null}{v.status === 'STOPPED_AT' ? 'at' : v.status === 'INCOMING_AT' ? 'arriving at' : 'next stop'} <b>{at ?? '…'}</b></p>}
    <div className="cm-trip-tools left">
      {following ? <span className="chip live">Following</span> : <button className="btn small primary" onClick={onFollow}>Follow</button>}
      {line && <button className="btn small" onClick={() => onLine(line.id)}>Open the line</button>}
    </div>
    {data && data.next.length > 0 && <>
      <h3 className="cm-h">Next stops</h3>
      <ol className="cm-nextstops">{data.next.map((n, i) => <li key={i} className={n.status === 'skipped' ? 'off' : ''}>
        <span className="cm-ns-name">{net.stationById.get(n.station)?.name ?? n.station}</span><b>{untilNow(n.time)}</b></li>)}</ol>
    </>}
    <p className="cm-source muted">Drag the map to look around; Follow brings it back. Positions are the MBTA's, about every 15 seconds.</p>
  </div>;
}
