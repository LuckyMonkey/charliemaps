// Saved trips (fridge sign-in): "Work, arrive by 8:45 on weekdays". Stored by the API per person
// (api/v1/trips); the planner shows today's ones first with when to leave.
import { useCallback, useEffect, useState } from 'react';
import { getJson, writeJson } from './api';
import type { PlaceRef, PluginContext } from './registry';

type SavedPlace = { id?: string; lat?: number; lon?: number; label: string };
export type SavedTrip = { id: string; name: string; from: SavedPlace; to: SavedPlace; arriveBy?: string; days?: number[]; createdAt: string };

const CHANGED = 'cm-trips-changed';
const DAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];

/** The signed-in person's saved trips (an empty list when signed out). */
export function useTrips(signedIn: boolean) {
  const [list, setList] = useState<SavedTrip[]>([]);
  const reload = useCallback(() => {
    if (!signedIn) { setList([]); return; }
    getJson<{ trips: SavedTrip[] }>('api/v1/trips').then(d => setList(d.trips ?? [])).catch(() => setList([]));
  }, [signedIn]);
  useEffect(reload, [reload]);
  // the list is on screen in more than one place: a trip saved in one shows in the others at once
  useEffect(() => { window.addEventListener(CHANGED, reload); return () => window.removeEventListener(CHANGED, reload); }, [reload]);
  return { list, reload };
}

const toSaved = (p: PlaceRef): SavedPlace => {
  if (p.id.startsWith('ll:')) {
    const [lat, lon] = p.id.slice(3).split(',').map(Number);
    return { lat, lon, label: p.name };
  }
  return { id: p.id, label: p.name };
};

/** Save the trip on screen: a name, arrive-by time (optional) and weekdays. */
export function SaveTrip({ from, to, arrive, onDone }: { from: PlaceRef; to: PlaceRef; arrive: number; onDone: () => void }) {
  const d = new Date(arrive * 1000);
  const [name, setName] = useState('');
  const [arriveBy, setArriveBy] = useState(`${String(d.getHours()).padStart(2, '0')}:${String(Math.ceil(d.getMinutes() / 5) * 5 % 60).padStart(2, '0')}`);
  const [useTime, setUseTime] = useState(true);
  const [days, setDays] = useState<number[]>([0, 1, 2, 3, 4]);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    try {
      await writeJson('api/v1/trips', 'POST', {
        name: name.trim() || `${from.name} → ${to.name}`.slice(0, 60), from: toSaved(from), to: toSaved(to),
        ...(useTime ? { arriveBy } : {}), days,
      });
      window.dispatchEvent(new Event(CHANGED));
      onDone();
    } catch (e) {
      setError(String((e as Error).message) === '400' ? 'Could not save: check the name (up to 60 characters).' : 'Could not save right now.');
    }
  };
  return (
    <form className="cm-save" onSubmit={e => { e.preventDefault(); void save(); }}>
      <label>Name <input value={name} maxLength={60} placeholder="Work" onChange={e => setName(e.target.value)} autoFocus /></label>
      <label className="cm-save-time"><input type="checkbox" checked={useTime} onChange={e => setUseTime(e.target.checked)} /> Arrive by
        <input type="time" value={arriveBy} disabled={!useTime} onChange={e => setArriveBy(e.target.value)} /></label>
      <DayPicker days={days} onChange={setDays} />
      {error && <p className="notice warn">{error}</p>}
      <button className="btn primary" type="submit">Save trip</button>
    </form>
  );
}

function DayPicker({ days, onChange }: { days: number[]; onChange: (d: number[]) => void }) {
  return (
    <div className="cm-days" role="group" aria-label="Days">
      {DAYS.map((d, i) => (
        <button key={d} type="button" className={`cm-day${days.includes(i) ? ' on' : ''}`} aria-pressed={days.includes(i)}
          onClick={() => onChange(days.includes(i) ? days.filter(x => x !== i) : [...days, i].sort())}>{d}</button>
      ))}
    </div>
  );
}

/** The "Saved trips" panel: list, edit, delete; tap one to plan it. */
export function Trips({ me, actions }: PluginContext) {
  const { list, reload } = useTrips(me?.signedIn ?? false);
  const [editing, setEditing] = useState<string | null>(null);
  if (!me?.signedIn || !list.length) return null;
  const remove = async (id: string) => { await writeJson(`api/v1/trips/${encodeURIComponent(id)}`, 'DELETE').catch(() => undefined); reload(); };
  return (
    <section className="cm-account">
      <h3 className="cm-h">Saved trips</h3>
      <ul className="cm-saved">
        {list.map(t => (
          <li key={t.id}>
            {editing === t.id
              ? <EditTrip trip={t} onDone={() => { setEditing(null); reload(); }} />
              : <>
                <button className="link cm-saved-open" onClick={() => actions.setPlaces(refOf(t.from), refOf(t.to))}>
                  <b>{t.name}</b>
                  <span>{t.from.label} → {t.to.label}{t.arriveBy ? ` · by ${t.arriveBy}` : ''}{t.days?.length && t.days.length < 7 ? ` · ${t.days.map(d => DAYS[d]).join(' ')}` : ''}</span>
                </button>
                <span className="cm-saved-tools">
                  <button className="link" onClick={() => setEditing(t.id)}>Edit</button>
                  <button className="link" onClick={() => void remove(t.id)}>Delete</button>
                </span>
              </>}
          </li>
        ))}
      </ul>
    </section>
  );
}

const refOf = (p: SavedPlace): PlaceRef =>
  p.id ? { id: p.id, name: p.label, kind: p.id.startsWith('place-') ? 'station' : 'stop' } : { id: `ll:${p.lat},${p.lon}`, name: p.label, kind: 'point' };

function EditTrip({ trip, onDone }: { trip: SavedTrip; onDone: () => void }) {
  const [name, setName] = useState(trip.name);
  const [arriveBy, setArriveBy] = useState(trip.arriveBy ?? '');
  const [days, setDays] = useState<number[]>(trip.days ?? []);
  const save = async () => {
    await writeJson(`api/v1/trips/${encodeURIComponent(trip.id)}`, 'PATCH', { name: name.trim() || trip.name, days, ...(arriveBy ? { arriveBy } : {}) }).catch(() => undefined);
    onDone();
  };
  return (
    <form className="cm-save" onSubmit={e => { e.preventDefault(); void save(); }}>
      <label>Name <input value={name} maxLength={60} onChange={e => setName(e.target.value)} /></label>
      <label className="cm-save-time">Arrive by <input type="time" value={arriveBy} onChange={e => setArriveBy(e.target.value)} /></label>
      <DayPicker days={days} onChange={setDays} />
      <span className="cm-save-row"><button className="btn primary small" type="submit">Save</button> <button className="link" type="button" onClick={onDone}>Cancel</button></span>
    </form>
  );
}
