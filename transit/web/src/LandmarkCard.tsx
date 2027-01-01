// A place on the map: what it is, and the two things you can do with it. Logan gets its terminals, stops and shuttles.
import type { Network } from './data';
import { ICONS, LANDMARKS, LOGAN, type Landmark } from './landmarks';
import { inkOn } from './ink';

const KIND: Record<string, string> = {
  museum: 'Museum', hall: 'Landmark', dome: 'Landmark', church: 'Landmark', house: 'Historic house', tower: 'Tower', obelisk: 'Landmark', tree: 'Park', fish: 'Aquarium',
  ship: 'Museum ship', ball: 'Ballpark', arena: 'Arena', stage: 'Music and theater', market: 'Shops and food', library: 'Library', science: 'Science museum', gate: 'Landmark',
  fort: 'Park and fort', beach: 'Beach', paw: 'Zoo', kids: 'For children', star: 'Resort', plane: 'Airport',
};
export function LandmarkIcon({ mark, size = 24 }: { mark: Landmark; size?: number }) {
  return mark.terminal ? <b className="cm-lm-letter" aria-hidden="true">{mark.terminal}</b>
    : <svg className="cm-lm-icon" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true"><path fillRule="evenodd" d={ICONS[mark.icon] ?? ICONS.star} /></svg>;
}
export const landmarkKind = (m: Landmark) => (m.terminal ? 'Airport terminal' : KIND[m.icon] ?? 'Landmark');

export function LandmarkCard({ net, mark, onFrom, onTo, onOpen, onStation, onClose }: {
  net: Network; mark: Landmark; onFrom: () => void; onTo: () => void; onOpen: (id: string) => void; onStation: (id: string) => void; onClose: () => void;
}) {
  const airport = mark.id === 'logan';
  return <div className="cm-chooser cm-lm-card">
    <div className="cm-row-between">
      <h2 className="cm-title"><LandmarkIcon mark={mark} /> {mark.name}</h2>
      <button className="cm-icon-btn" onClick={onClose} aria-label="Close">×</button>
    </div>
    <p className="cm-sub muted">{landmarkKind(mark)}</p>
    {airport ? <>
      <p>Which terminal? Your airline's name is on your ticket and on the signs.</p>
      <div className="cm-lm-terminals">{LANDMARKS.filter(m => m.terminal).map(m => <button key={m.id} className="btn" onClick={() => onOpen(m.id)}><LandmarkIcon mark={m} /> Terminal {m.terminal}</button>)}</div>
    </> : <div className="cm-lm-go">
      <button className="btn primary" onClick={onTo}>To here</button>
      <button className="btn" onClick={onFrom}>From here</button>
    </div>}
    {(airport || mark.terminal) && <LoganFacts net={net} terminal={mark.terminal} onStation={onStation} />}
  </div>;
}

function LoganFacts({ net, terminal, onStation }: { net: Network; terminal?: string; onStation: (id: string) => void }) {
  const t = LOGAN.terminals.find(x => x.id === terminal);
  const sl1 = net.lineById.get('741');
  const stops = (t ? t.stops : LOGAN.terminals.flatMap(x => x.stops)).map(id => net.stationById.get(id)).filter(s => !!s);
  const shuttles = t ? LOGAN.shuttles.filter(s => t.shuttle.includes(s.route)) : LOGAN.shuttles;
  return <>
    {sl1 && stops.length > 0 && <>
      <h3 className="cm-h">Silver Line to South Station</h3>
      <ul className="cm-lm-list">{stops.map(s => <li key={s!.id}><button className="link" onClick={() => onStation(s!.id)}>
        <span className="cm-mini" style={{ background: sl1.color, color: inkOn(sl1.color) }}>SL1</span> {s!.name}</button></li>)}</ul>
    </>}
    <h3 className="cm-h">{t ? 'Massport shuttle to Airport station' : 'Massport shuttles'}</h3>
    <ul className="cm-lm-list">{shuttles.map(s => <li key={s.route}><span className="cm-mini cm-lm-shuttle">{s.route}</span> <span>{s.where} <small className="muted">{s.hours}</small></span></li>)}</ul>
    {net.stationById.has('place-aport') && <button className="btn" onClick={() => onStation('place-aport')}>Airport station, Blue Line</button>}
    <h3 className="cm-h">Buses to other towns</h3>
    <p>{t ? <>Look near {t.doors.length > 1 ? 'doors' : 'door'} <b>{t.doors.join(' and ')}</b> on the Arrivals level. </> : 'On the Arrivals level of each terminal. '}
      {LOGAN.companies.join(', ')} come to Logan. Ask the company whether it stops at your terminal.</p>
    <p className="cm-source muted">Shuttles and doors: Massport, 31 December 2026. They are not in the trip planner.</p>
  </>;
}
