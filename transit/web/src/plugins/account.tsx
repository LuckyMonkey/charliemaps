import { useEffect, useState } from 'react';
import type { PluginContext } from './registry';
import { getJson, writeJson } from './api';

type Me = { signedIn: boolean; handle?: string; name?: string };
type Place = { id?: string; label: string; lat?: number; lon?: number };
type Trip = { id: string; name: string; arriveBy?: string; days?: number[]; from: Place; to: Place };

const weekdays = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];

export function Trips({ sel }: PluginContext) {
  const [me, setMe] = useState<Me | null>(null); const [trips, setTrips] = useState<Trip[]>([]); const [name, setName] = useState(''); const [arriveBy, setArriveBy] = useState(''); const [days, setDays] = useState<number[]>([0, 1, 2, 3, 4]);
  useEffect(() => { getJson<Me>('api/v1/me').then(setMe).catch(() => setMe({ signedIn: false })); }, []);
  useEffect(() => { if (me?.signedIn) getJson<{ trips: Trip[] }>('api/v1/trips').then(d => setTrips(d.trips ?? [])).catch(() => undefined); }, [me]);
  if (!me?.signedIn) return null;
  const save = async () => { if (!name || !sel.a || !sel.b) return; try { const d = await writeJson<{ trip: Trip }>('api/v1/trips', 'POST', { name, arriveBy: arriveBy || undefined, days, from: { id: sel.a.id, label: sel.a.name }, to: { id: sel.b.id, label: sel.b.name } }); if (d?.trip) setTrips(x => [d.trip, ...x]); setName(''); } catch { /* Keep planning usable when the session expires. */ } };
  return <section className="cm-account"><h3 className="cm-h">Saved trips</h3>{trips.map(t => <div className="cm-saved-trip" key={t.id}><b>{t.name}</b><span>{t.from.label} → {t.to.label}{t.arriveBy ? ` · arrive ${t.arriveBy}` : ''}</span><span><button className="link" onClick={() => { const next = window.prompt('Trip name', t.name); if (next) void writeJson(`api/v1/trips/${t.id}`, 'PATCH', { name: next }).then(() => setTrips(x => x.map(y => y.id === t.id ? { ...y, name: next } : y))).catch(() => undefined); }}>Edit</button> <button className="link" onClick={() => void writeJson(`api/v1/trips/${t.id}`, 'DELETE').then(() => setTrips(x => x.filter(y => y.id !== t.id))).catch(() => undefined)}>Delete</button></span></div>)}{sel.a && sel.b && <div className="cm-save-trip"><input value={name} onChange={e => setName(e.target.value)} placeholder="Name this trip" /><input type="time" value={arriveBy} onChange={e => setArriveBy(e.target.value)} aria-label="Optional arrive by time" /><div className="cm-weekdays">{weekdays.map((d, i) => <button key={d} className={`btn small${days.includes(i) ? ' primary' : ''}`} onClick={() => setDays(x => x.includes(i) ? x.filter(v => v !== i) : [...x, i])}>{d}</button>)}</div><button className="btn small" onClick={() => void save()}>Save this trip</button></div>}</section>;
}

export function Share(_context: PluginContext) {
  const [me, setMe] = useState<Me | null>(null); const [to, setTo] = useState(''); const [minutes, setMinutes] = useState('15'); const [sharing, setSharing] = useState<{ id: string; until: string } | null>(null); const [incoming, setIncoming] = useState<{ id: string; name: string; eta?: string; ts: number }[]>([]);
  useEffect(() => { getJson<Me>('api/v1/me').then(setMe).catch(() => setMe({ signedIn: false })); }, []);
  useEffect(() => { if (!me?.signedIn) return; const poll = () => getJson<{ incoming: typeof incoming }>('api/v1/shares').then(d => setIncoming(d.incoming ?? [])).catch(() => undefined); poll(); const t = setInterval(() => { if (document.visibilityState === 'visible') poll(); }, 15_000); return () => clearInterval(t); }, [me]);
  useEffect(() => { if (!sharing) return; const send = () => { if (document.visibilityState !== 'visible' || !navigator.geolocation) return; navigator.geolocation.getCurrentPosition(p => { void writeJson(`api/v1/shares/${sharing.id}/position`, 'PUT', { lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy }).catch(() => undefined); }, () => undefined, { maximumAge: 10_000, timeout: 8_000 }); }; send(); const t = setInterval(send, 15_000); return () => clearInterval(t); }, [sharing]);
  if (!me?.signedIn) return null;
  const start = async () => { try { const d = await writeJson<{ id: string; until: string }>('api/v1/shares', 'POST', { to: to.split(',').map(x => x.trim()).filter(Boolean), minutes: Number(minutes) }); if (d) setSharing(d); } catch { /* Signed-out/API failure does not block the map. */ } };
  return <section className="cm-share"><h3 className="cm-h">Share my location</h3>{sharing ? <p className="cm-share-banner">Sharing with {to} until {new Date(sharing.until).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} · <button className="link" onClick={() => void writeJson(`api/v1/shares/${sharing.id}`, 'DELETE').then(() => setSharing(null))}>Stop</button></p> : <><input value={to} onChange={e => setTo(e.target.value)} placeholder="Handles, separated by commas" /><select value={minutes} onChange={e => setMinutes(e.target.value)}><option value="15">15 min</option><option value="60">1 hour</option><option value="240">4 hours</option></select><button className="btn small" onClick={() => void start()}>Share</button></>}{incoming.length > 0 && <ul className="cm-share-list">{incoming.map(x => <li key={x.id}><b>{x.name}</b> <span>ETA {x.eta ?? '—'} · position {Math.max(0, Math.round((Date.now() - x.ts) / 60000))} min old</span></li>)}</ul>}</section>;
}
