// Share my location with other fridge people for a while (fridge sign-in). The API keeps positions in memory
// only; they vanish when sharing ends. The page sends a position only while it is open and visible.
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { getJson, writeJson } from './api';
import type { PluginContext } from './registry';
import { useTrips } from './trips';

export type Incoming = { id: string; from: string; name: string; lat: number; lon: number; acc?: number; ts: number; until: number; eta?: number | null };
type Outgoing = { id: string; to: string[]; until: number; trip?: string };

const KEY = 'charliemaps.sharing';
/** Who you shared with last time and for how long: the floating button repeats it in one tap. */
const LAST = 'charliemaps.share-last';
type Last = { to: string[]; minutes: number };
const loadLast = (): Last | null => { try { const l = JSON.parse(localStorage.getItem(LAST) ?? 'null'); return Array.isArray(l?.to) && l.to.length && [15, 60, 240].includes(l.minutes) ? l : null; } catch { return null; } };
const untilText = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const ago = (ms: number) => { const m = Math.round((Date.now() - ms) / 60000); return m < 1 ? 'just now' : `${m} min ago`; };

/** Shares sent to me (polled every 15 s while visible; nothing when signed out). */
export function useIncoming(signedIn: boolean) {
  const [list, setList] = useState<Incoming[]>([]);
  useEffect(() => {
    if (!signedIn) { setList([]); return; }
    let alive = true;
    const poll = () => {
      if (document.visibilityState !== 'visible') return;
      getJson<{ incoming: Incoming[] }>('api/v1/shares').then(d => { if (alive) setList(d.incoming ?? []); }).catch(() => undefined);
    };
    poll();
    const t = window.setInterval(poll, 15_000);
    return () => { alive = false; clearInterval(t); };
  }, [signedIn]);
  return list;
}

export function Share({ me }: PluginContext) {
  const signedIn = me?.signedIn ?? false;
  const incoming = useIncoming(signedIn);
  const trips = useTrips(signedIn);
  const [open, setOpen] = useState(false);
  const [to, setTo] = useState('');
  const [minutes, setMinutes] = useState(60);
  const [trip, setTrip] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [mine, setMine] = useState<Outgoing | null>(() => {
    try { const s = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as Outgoing | null; return s && s.until > Date.now() ? s : null; } catch { return null; }
  });

  // While sharing: send the position every 15 s, only while the page is visible.
  useEffect(() => {
    if (!mine) return;
    const send = () => {
      if (Date.now() > mine.until) { setMine(null); return; }
      if (document.visibilityState !== 'visible' || !navigator.geolocation) return;
      navigator.geolocation.getCurrentPosition(
        p => void writeJson(`api/v1/shares/${mine.id}/position`, 'PUT', { lat: p.coords.latitude, lon: p.coords.longitude, acc: Math.round(p.coords.accuracy) })
          .catch(e => { if (String((e as Error).message) === '404') setMine(null); }),
        () => setError('Location is off, so nothing is being sent. Allow it in the browser.'),
        { enableHighAccuracy: true, timeout: 12_000, maximumAge: 10_000 },
      );
    };
    send();
    const t = window.setInterval(send, 15_000);
    return () => clearInterval(t);
  }, [mine]);
  useEffect(() => {
    try { if (mine) sessionStorage.setItem(KEY, JSON.stringify(mine)); else sessionStorage.removeItem(KEY); } catch { /* private mode */ }
  }, [mine]);

  const [last, setLast] = useState(loadLast);
  const [goOpen, setGoOpen] = useState(false);
  useEffect(() => { const on = (e: Event) => setGoOpen(!!(e as CustomEvent).detail); window.addEventListener('cm-go-visibility', on); return () => window.removeEventListener('cm-go-visibility', on); }, []);

  if (!signedIn) return null;

  const start = async (again?: Last) => {
    setError(null);
    const handles = again ? again.to : to.split(/[\s,]+/).map(h => h.replace(/^@/, '').trim()).filter(Boolean);
    const mins = again ? again.minutes : minutes;
    if (!handles.length) { setError('Add at least one fridge handle.'); return; }
    try {
      const d = await writeJson<{ id: string; until: number | string }>('api/v1/shares', 'POST', { to: handles, minutes: mins, ...(trip && !again ? { trip } : {}) });
      if (d) {
        const l = { to: handles, minutes: mins };
        try { localStorage.setItem(LAST, JSON.stringify(l)); } catch { /* private mode */ }
        setLast(l);
        setMine({ id: d.id, to: handles, until: typeof d.until === 'number' ? d.until : Date.parse(d.until), trip: again ? undefined : trip || undefined }); setOpen(false); }
    } catch (e) {
      setError(String((e as Error).message) === '400' ? 'Check the handles (letters, numbers, . _ -; up to 10, not yourself).' : 'Could not start sharing right now.');
    }
  };
  const stop = async () => {
    if (mine) await writeJson(`api/v1/shares/${mine.id}`, 'DELETE').catch(() => undefined);
    setMine(null);
  };

  // Not sharing: a small floating button. With the people from last time it shares in one tap, then goes away;
  // the first time it opens the form so you choose who.
  const fab = !mine && !open && !goOpen && createPortal(
    <button className="cm-share-fab" onClick={() => { if (last) void start(last); else { setOpen(true); window.dispatchEvent(new CustomEvent('cm-open-sheet')); } }}
      aria-label={last ? `Share my location with ${last.to.join(', ')} for ${last.minutes < 60 ? `${last.minutes} minutes` : `${last.minutes / 60} hours`}` : 'Share my location'}>
      📍 {last ? `Share with ${last.to.length === 1 ? last.to[0] : `${last.to.length} people`}` : 'Share location'}
    </button>, document.body);

  return (
    <section className="cm-share">
      {fab}
      {mine && (
        <p className="cm-share-banner" role="status">
          📡 Sharing your location with {mine.to.join(', ')} until {untilText(mine.until)}
          <button className="btn small" onClick={() => void stop()}>Stop</button>
        </p>
      )}
      {incoming.length > 0 && (
        <>
          <h3 className="cm-h">Shared with you</h3>
          <ul className="cm-people">
            {incoming.map(p => (
              <li key={p.id}><b>{p.name || p.from}</b> <span className="muted">· {ago(p.ts)}{p.eta ? ` · arrives about ${new Date(p.eta * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : ''} · until {untilText(p.until)}</span></li>
            ))}
          </ul>
        </>
      )}
      {!mine && !open && <button className="btn small" onClick={() => setOpen(true)}>📍 Share my location…</button>}
      {!mine && open && (
        <form className="cm-save" onSubmit={e => { e.preventDefault(); void start(); }}>
          <label>With (fridge handles) <input value={to} onChange={e => setTo(e.target.value)} placeholder="kenny, matt" autoFocus /></label>
          <div className="cm-days" role="group" aria-label="For how long">
            {[15, 60, 240].map(m => (
              <button key={m} type="button" className={`cm-day${minutes === m ? ' on' : ''}`} aria-pressed={minutes === m} onClick={() => setMinutes(m)}>
                {m < 60 ? `${m} min` : `${m / 60} h`}
              </button>
            ))}
          </div>
          {trips.list.length > 0 && (
            <label>With my trip (shows when I arrive)
              <select value={trip} onChange={e => setTrip(e.target.value)}>
                <option value="">None</option>
                {trips.list.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
            </label>
          )}
          <p className="muted cm-small">Only the people you name see it, only while this page is open, and it is never stored.</p>
          {error && <p className="notice warn">{error}</p>}
          <span className="cm-save-row"><button className="btn primary small" type="submit">Start sharing</button> <button className="link" type="button" onClick={() => setOpen(false)}>Cancel</button></span>
        </form>
      )}
    </section>
  );
}
