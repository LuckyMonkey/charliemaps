import { useState } from 'react';
import type { Line, Network } from './data';
import { sortRoutes } from './routeSort';

export function pillLabel(l: Line): string {
  if (l.id === 'Red') return 'RL';
  if (l.id === 'Orange') return 'OL';
  if (l.id === 'Blue') return 'BL';
  if (l.id === 'Mattapan' || l.mode === 'mattapan') return 'Mattapan';
  if (l.id.startsWith('Green-')) return `GL-${l.id.slice(6)}`;
  return l.short || l.name.replace(/ Line$/, '').replace(/^CR-/, '');
}
export function LinePill({ line, alert, onClick }: { line: Line; alert?: number; onClick: () => void }) {
  return <button className="cm-pill cm-choice-pill" style={{ backgroundColor: line.mode === 'bus' ? '#FFC72C' : line.mode === 'rail' ? '#80276C' : line.color, color: line.mode === 'bus' ? '#000' : line.text || '#fff' }} title={line.name} aria-label={`${line.name}${line.frequent && line.mode === 'bus' ? ', frequent service' : ''}${alert ? ', service alert' : ''}`} onClick={onClick}>{pillLabel(line)}{line.mode === 'bus' && line.frequent && <span className="cm-choice-clock" aria-hidden="true">◷<br />15</span>}{!!alert && <span aria-hidden="true">⚠️</span>}</button>;
}
export function LineChoices({ net, alerted, onLine }: { net: Network; alerted: Record<string, number>; onLine: (id: string) => void }) {
  const [bus, setBus] = useState(false);
  const buses = net.lines.filter(l => l.mode === 'bus').sort(sortRoutes);
  const groups: [string, Line[]][] = [
    ['Subway', net.lines.filter(l => l.mode === 'subway' || l.mode === 'mattapan')],
    ['Silver Line', net.lines.filter(l => l.mode === 'silver')],
    ['Commuter Rail', net.lines.filter(l => l.mode === 'rail')],
    ['Ferry', net.lines.filter(l => l.mode === 'ferry')],
  ];
  if (bus) return <section><button className="cm-choice-back" onClick={() => setBus(false)}>‹ Lines</button><h3 className="cm-h">Bus routes</h3><div className="cm-choice-grid">{buses.map(l => <LinePill key={l.id} line={l} alert={alerted[l.id]} onClick={() => onLine(l.id)} />)}</div></section>;
  return <div className="cm-line-choices">{groups.map(([title, lines]) => lines.length > 0 && <section key={title}><h3 className="cm-h">{title}</h3><div className="cm-choice-grid">{lines.map(l => <LinePill key={l.id} line={l} alert={alerted[l.id]} onClick={() => onLine(l.id)} />)}</div></section>)}{buses.length > 0 && <section><h3 className="cm-h">Bus</h3><div className="cm-choice-grid"><button className="cm-pill cm-choice-pill cm-bus-choice" onClick={() => setBus(true)}>Bus · {buses.length}{buses.some(l => alerted[l.id]) && <span aria-label="Service alerts">⚠️</span>}</button></div></section>}</div>;
}
