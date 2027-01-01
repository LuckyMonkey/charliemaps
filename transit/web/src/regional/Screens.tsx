// The screens of the bus plugins: the switches, one company's routes, one stop's buses. Fetched only when needed
// (MoreBuses.tsx). What a plugin says is always shown as plain text.
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { BASE, decode, project, type Network } from '../data';
import { setOverlay } from '../mapOverlay';
import type { FarLand } from '../staticLayer';
import type { MapView } from '../MapView';
import { addDays, bostonNow, clockOf, coverage, departures, holiday, longDate, weekDate } from './times';
import { busLayer, ink, routeLabel, type Focus } from './layer';
import { BusPlugins, sentence, type Loaded } from './store';
import type { Manifest, Times } from './format';
import './regional.css';

async function getJson(path: string): Promise<unknown> {
  const r = await fetch(`${BASE}regional/${path}`);
  if (!r.ok) throw new Error(String(r.status));
  return r.json();
}
const store = new BusPlugins(getJson, { getItem: k => localStorage.getItem(k), setItem: (k, v) => localStorage.setItem(k, v) });
const theMap = () => (window as unknown as { charlieMap?: MapView }).charlieMap;

/** Plain land for the towns beyond the detailed map. If it does not load, the buses are drawn without it. */
let farLand: Promise<FarLand | null> | null = null;
const loadFarLand = () => farLand ??= getJson('land.json').then(v => {
  const raw = v as { land: number[][]; water: number[][]; borders: number[][]; inside: FarLand['inside'] };
  return { land: raw.land.map(decode), water: raw.water.map(decode), borders: raw.borders.map(decode), inside: raw.inside };
}).catch(() => { farLand = null; return null; });

/** Move the map so these places are in the part of it that this card leaves free. */
function lookAt(net: Network, pts: [number, number][], closest: number) {
  const map = theMap(), card = document.querySelector('.cm-rb')?.getBoundingClientRect();
  if (!map || !pts.length) return;
  const xy = pts.map(([lat, lon]) => project(net, lat, lon)), xs = xy.map(a => a[0]), ys = xy.map(a => a[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const p = map.room(), all = { w: Math.max(120, p.w - p.left - p.right - 48), h: Math.max(120, p.h - p.top - p.bottom - 48) };
  const phone = !!card && card.width > p.w * 0.8;
  const right = card && !phone ? Math.min(card.width, all.w - 120) : 0, below = card && phone ? Math.min(Math.max(0, card.height - p.bottom), all.h - 120) : 0;
  const scale = Math.min(closest, (all.w - right) / Math.max(1, x1 - x0), (all.h - below) / Math.max(1, y1 - y0));
  const left = (x0 + x1) / 2 - (all.w - right) / 2 / scale, top = (y0 + y1) / 2 - (all.h - below) / 2 / scale;
  map.fit([left, top, left + all.w / scale, top + all.h / scale], true, scale);
}

type Screen = { at: 'list' } | { at: 'company'; id: string; route: number | null } | { at: 'stop'; id: string; stop: number; back: Screen | null };
const size = (bytes: number) => (bytes < 1e6 ? `${Math.max(1, Math.round(bytes / 1000))} KB` : `${(bytes / 1e6).toFixed(1)} MB`);
const until = (m: Manifest, today: string) => {
  const c = coverage(m, today);
  return c === 'none' ? 'Routes and stops only, no times' : c === 'ended' ? `Times ended on ${longDate(m.data.to!)}` : `Times until ${longDate(m.data.to!)}`;
};

export default function Screens({ net, open }: { net: Network; open: number }) {
  useSyncExternalStore(store.watch, () => store.version);
  const [screen, setScreen] = useState<Screen | null>(open ? { at: 'list' } : null);
  const [far, setFar] = useState<FarLand | null>(null);
  const box = useRef<HTMLElement>(null);
  useEffect(() => { void store.start(); }, []);

  const version = store.version, shown = store.shown;
  const anyOn = shown.length > 0;
  useEffect(() => { if (anyOn) void loadFarLand().then(setFar); }, [anyOn]);
  const show = useCallback((next: Screen | null) => setScreen(next), []);
  const focus: Focus = useMemo(() => !screen || screen.at === 'list' ? null
    : screen.at === 'company' ? { id: screen.id, route: screen.route, stop: null } : { id: screen.id, route: null, stop: screen.stop }, [screen]);
  useEffect(() => {
    setOverlay(busLayer(store.shown, (lat, lon) => project(net, lat, lon), far, {
      stop: (id, stop) => show({ at: 'stop', id, stop, back: null }),
      route: (id, route) => show({ at: 'company', id, route }),
    }, focus));
  }, [version, far, net, focus, show]);
  useEffect(() => () => setOverlay(null), []);
  useEffect(() => {
    if (!screen) return;
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setScreen(null); };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [screen]);
  const place = screen ? `${screen.at}${screen.at === 'list' ? '' : screen.id}${screen.at === 'stop' ? screen.stop : ''}` : '';
  useEffect(() => { if (place) { box.current?.focus({ preventScroll: true }); box.current?.scrollTo?.(0, 0); } }, [place]);

  if (!screen) return null;
  const p = screen.at === 'list' ? null : shown.find(x => x.manifest.id === screen.id) ?? null;
  const close = () => setScreen(null);
  return <section ref={box} className={`cm-rb${screen.at === 'list' ? ' tall' : ''}`} tabIndex={-1} role="dialog" aria-label="More buses">
    {screen.at === 'list' || !p ? <List onOpen={id => show({ at: 'company', id, route: null })} onClose={close} />
      : screen.at === 'company' ? <Company key={p.manifest.id} p={p} route={screen.route} net={net}
          onRoute={route => show({ at: 'company', id: p.manifest.id, route })} onStop={stop => { const s = p.map.stops[stop]; show({ at: 'stop', id: p.manifest.id, stop, back: screen }); window.requestAnimationFrame(() => lookAt(net, [[s.lat, s.lon]], 0.1)); }}
          onBack={() => show({ at: 'list' })} onClose={close} />
        : <StopCard key={`${p.manifest.id}/${screen.stop}`} p={p} stop={screen.stop} onRoute={route => show({ at: 'company', id: p.manifest.id, route })}
            onBack={screen.back ? () => show(screen.back) : undefined} onClose={close} />}
  </section>;
}

function Head({ title, sub, onBack, onClose }: { title: string; sub?: string; onBack?: () => void; onClose: () => void }) {
  return <header className="cm-rb-head">
    {onBack && <button className="cm-rb-round" onClick={onBack} aria-label="Back">‹</button>}
    <div><h2>{title}</h2>{sub && <p>{sub}</p>}</div>
    <button className="cm-rb-round" onClick={onClose} aria-label="Close">×</button>
  </header>;
}

// ---- the switches ------------------------------------------------------------------------------------
function List({ onOpen, onClose }: { onOpen: (id: string) => void; onClose: () => void }) {
  const [all, setAll] = useState<Manifest[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  const today = bostonNow().date;
  useEffect(() => {
    let alive = true;
    setFailed(null);
    store.index().then(v => { if (alive) setAll(v); }).catch(e => { if (alive) setFailed(sentence(e)); });
    return () => { alive = false; };
  }, [round]);
  const group = (kind: Manifest['kind'], title: string) => {
    const list = (all ?? []).filter(m => m.kind === kind);
    return list.length > 0 && <><h3>{title}</h3><ul className="cm-rb-list">{list.map(m => <Row key={m.id} m={m} today={today} onOpen={() => onOpen(m.id)} />)}</ul></>;
  };
  return <>
    <Head title="More buses" sub="Companies other than the MBTA" onClose={onClose} />
    <p className="cm-rb-intro">Switch on the ones you use. Their routes show on the map, and a tap on a stop shows its buses. A company is downloaded only when you switch it on. The trip planner does not use them yet.</p>
    {failed && <p className="cm-rb-warn" role="alert">The list: {failed} <button className="link" onClick={() => setRound(r => r + 1)}>Try again</button></p>}
    {!all && !failed && <p className="cm-rb-intro" role="status">Loading the list…</p>}
    {all && all.length === 0 && <p className="cm-rb-intro">There are no companies to show.</p>}
    {group('local', 'Local buses')}
    {group('intercity', 'Buses between towns')}
  </>;
}

function Row({ m, today, onOpen }: { m: Manifest; today: string; onOpen: () => void }) {
  const s = store.state(m.id);
  return <li>
    <span className="cm-rb-dot" style={{ background: m.color }} aria-hidden="true" />
    <div className="cm-rb-what">
      <b>{m.name}</b>
      <span>{m.covers}</span>
      <small className={coverage(m, today) === 'ended' ? 'over' : ''}>{until(m, today)} · {size(m.data.mapBytes).replace(' ', '\u00a0')}{s.busy ? ' · loading…' : ''}</small>
      {s.error && <small className="over" role="alert">{s.error} <button className="link" onClick={() => void store.turn(m.id, true)}>Try again</button></small>}
      {s.on && s.loaded && <button className="link" onClick={onOpen}>Routes and stops</button>}
    </div>
    <button className={`cm-rb-switch${s.on ? ' on' : ''}`} role="switch" aria-checked={s.on} aria-label={m.name} onClick={() => void store.turn(m.id, !s.on)}><i /></button>
  </li>;
}

// ---- one company -------------------------------------------------------------------------------------
function Ended({ m, today }: { m: Manifest; today: string }) {
  const c = coverage(m, today);
  if (c === 'ended') return <p className="cm-rb-warn" role="status">This timetable ended on {longDate(m.data.to!)}. Old times are not shown. <a href={m.site} target="_blank" rel="noreferrer">See {m.short}'s own page</a></p>;
  if (c === 'none') return <p className="cm-rb-warn" role="status">There is no open timetable for {m.short}, so no times are shown here. <a href={m.site} target="_blank" rel="noreferrer">See {m.short}'s own page</a>{m.note ? ` ${m.note}` : ''}</p>;
  return m.note ? <p className="cm-rb-warn">{m.note}</p> : null;
}
function Credit({ m }: { m: Manifest }) {
  return <p className="cm-rb-credit">
    {m.licence.credit}{m.licence.stated ? <>, used under the <a href={m.licence.url} target="_blank" rel="noreferrer">{m.licence.name}</a></> : null}. <a href={m.source.url} target="_blank" rel="noreferrer">Source</a>, checked {longDate(m.source.checked)}.
    {m.data.shapes === 'simplified' && ' The lines on the map are simplified: they join the stops and do not follow every road.'}
    {' '}Not an official product of {m.name}. It may be wrong: check before you travel.
  </p>;
}
const Pill = ({ p, route }: { p: Loaded; route: number }) => { const r = p.map.routes[route]; return <span className="cm-rb-pill" style={{ background: r.color, color: ink(r.color) }}>{r.short || r.name}</span>; };
/** A route without a number: its colour, since its name stands beside it. */
const Mark = ({ p, route }: { p: Loaded; route: number }) => (p.map.routes[route].short ? <Pill p={p} route={route} /> : <span className="cm-rb-dot" style={{ background: p.map.routes[route].color }} aria-hidden="true" />);
function Company({ p, route, net, onRoute, onStop, onBack, onClose }: {
  p: Loaded; route: number | null; net: Network; onRoute: (r: number | null) => void; onStop: (s: number) => void; onBack: () => void; onClose: () => void;
}) {
  const { manifest: m, map } = p, today = bostonNow().date;
  const [find, setFind] = useState('');
  const fit = (pts: [number, number][]) => lookAt(net, pts, 0.3);
  const word = find.trim().toLowerCase();
  const found = word.length > 1 ? map.stops.flatMap((s, i) => (s.name.toLowerCase().includes(word) ? [i] : [])).slice(0, 30) : [];
  return <>
    <Head title={m.name} sub={m.covers} onBack={onBack} onClose={onClose} />
    <Ended m={m} today={today} />
    {coverage(m, today) === 'ok' && <p className="cm-rb-intro">{until(m, today)}.</p>}
    <div className="cm-rb-tools">
      <button className="cm-rb-chip" onClick={() => fit(map.stops.map(s => [s.lat, s.lon]))}>Show on the map</button>
      <a className="cm-rb-chip" href={m.site} target="_blank" rel="noreferrer">{m.short}'s own page</a>
    </div>
    <input className="cm-rb-find" type="search" value={find} onChange={e => setFind(e.target.value)} placeholder="Find a stop" aria-label={`Find a stop of ${m.name}`} />
    {word.length > 1 && <ul className="cm-rb-stops">{found.map(i => <li key={i}><button onClick={() => onStop(i)}>{map.stops[i].name}</button></li>)}{!found.length && <li className="none">No stop with that name.</li>}</ul>}
    {word.length <= 1 && <ul className="cm-rb-routes">{map.routes.map((r, i) => <li key={i}>
      <button className="cm-rb-route" aria-expanded={route === i} onClick={() => { onRoute(route === i ? null : i); if (route !== i) fit(r.paths.flat()); }}><Mark p={p} route={i} /><span>{r.name || routeLabel(r)}</span></button>
      {route === i && <ul className="cm-rb-stops">{r.stops.map(s => <li key={s}><button onClick={() => onStop(s)}>{map.stops[s].name}</button></li>)}</ul>}
    </li>)}</ul>}
    <Credit m={m} />
  </>;
}

// ---- one stop ----------------------------------------------------------------------------------------
function StopCard({ p, stop, onRoute, onBack, onClose }: { p: Loaded; stop: number; onRoute: (r: number) => void; onBack?: () => void; onClose: () => void }) {
  const { manifest: m, map } = p, s = map.stops[stop];
  const [now, setNow] = useState(() => bostonNow());
  const [day, setDay] = useState<string | null>(null); // null is today, also when midnight passes
  const [whole, setWhole] = useState(false);
  const [only, setOnly] = useState<number | null>(null);
  const [got, setGot] = useState<{ times: Map<number, Times>; missing: number[] } | null>(null);
  const [round, setRound] = useState(0);
  useEffect(() => { const t = window.setInterval(() => setNow(bostonNow()), 20_000); return () => clearInterval(t); }, []);
  const date = day ?? now.date, state = coverage(m, date), todayState = coverage(m, now.date);
  const useful = todayState === 'ok' || todayState === 'early';
  useEffect(() => {
    if (!useful) return;
    let alive = true;
    void store.timesAt(p, stop).then(v => { if (alive) setGot(v); });
    return () => { alive = false; };
  }, [p, stop, useful, round]);
  const routes = map.routes.flatMap((r, i) => (r.stops.includes(stop) ? [i] : []));
  const all = useMemo(() => (got ? departures(m, map, got.times, stop, date) : []), [got, m, map, stop, date]);
  const mine = all.filter(d => only === null || d.route === only);
  const left = date === now.date ? mine.filter(d => d.minute >= now.minute) : mine;
  const rows = whole ? mine : left.slice(0, 12);
  const move = (n: number) => { const next = addDays(date, n); setDay(next === now.date ? null : next); setWhole(false); };
  return <>
    <Head title={s.name} sub={`${m.name}${s.approx ? ' · the place on the map is only the town' : ''}`} onBack={onBack} onClose={onClose} />
    <Ended m={m} today={now.date} />
    {useful && <div className="cm-rb-day" role="group" aria-label="Day">
      <button className="cm-rb-round" onClick={() => move(-1)} disabled={date <= now.date} aria-label="Day before">‹</button>
      <b aria-live="polite">{date === now.date ? `Today, ${weekDate(date)}` : weekDate(date)}</b>
      <button className="cm-rb-round" onClick={() => move(1)} disabled={date >= m.data.to!} aria-label="Next day">›</button>
    </div>}
    <div className="cm-rb-tools">{routes.map(i => useful
      ? <button key={i} className={`cm-rb-filter${only === i ? ' on' : ''}`} aria-pressed={only === i} onClick={() => setOnly(only === i ? null : i)} title={routeLabel(map.routes[i])}><Pill p={p} route={i} /></button>
      : <button key={i} className="cm-rb-chip" onClick={() => onRoute(i)}>{routeLabel(map.routes[i])}</button>)}</div>
    {useful && state === 'ok' && holiday(date) && <p className="cm-rb-warn" role="status">This is a holiday. Fewer buses may run than this timetable says, or none. <a href={m.site} target="_blank" rel="noreferrer">See {m.short}'s own page</a></p>}
    {useful && !got && <p className="cm-rb-intro" role="status">Loading the times…</p>}
    {got && got.missing.length > 0 && <p className="cm-rb-warn" role="alert">The times of {got.missing.map(i => routeLabel(map.routes[i])).join(', ')} could not be loaded. <button className="link" onClick={() => setRound(r => r + 1)}>Try again</button></p>}
    {useful && <p className="cm-rb-intro">* Timetable only. There are no live times here for these buses. {until(m, now.date)}.</p>}
    {got && state === 'ok' && rows.length > 0 && <ol className="cm-rb-times">{rows.map((d, i) => <li key={i} className={date === now.date && d.minute < now.minute ? 'gone' : ''}>
      <time title="From the timetable, not live">{clockOf(d.minute)}*</time><Mark p={p} route={d.route} /><span>to {d.to}{d.minute >= 1440 && ' (after midnight)'}</span></li>)}</ol>}
    {got && got.missing.length === 0 && state === 'ok' && rows.length === 0 && <p className="cm-rb-intro">{mine.length ? 'No more buses from this stop today.' : 'No times are listed here for this day. The stop may be drop off only, or the buses may not run.'}</p>}
    {got && mine.length > rows.length && <button className="cm-rb-chip wide" onClick={() => setWhole(true)}>Show the whole day ({mine.length})</button>}
    <Credit m={m} />
  </>;
}
