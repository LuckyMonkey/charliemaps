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
  const block = line.mode === 'bus' || line.mode === 'silver';
  return <button className={`cm-pill cm-choice-pill${block ? ' cm-bus-block' : ''}`} style={{ backgroundColor: line.mode === 'bus' ? '#FFC72C' : line.mode === 'rail' ? '#80276C' : line.color, color: line.mode === 'bus' ? '#000' : line.text || '#fff' }} title={line.name} aria-label={`${line.name}${line.frequent && line.mode === 'bus' ? ', frequent service' : ''}${alert ? ', service alert' : ''}`} onClick={onClick}>{pillLabel(line)}{line.mode === 'bus' && line.frequent && <span className="cm-freq" aria-hidden="true" title="Frequent: every 15 min or better" />}{!!alert && <span aria-hidden="true">⚠️</span>}</button>;
}
/** The lines as accordions (owner 2026-12-23): the subway open first; Commuter Rail, Bus (Silver Line first) and Ferry
 * each their own fold, every route inside. */
export function LineChoices({ net, alerted, onLine }: { net: Network; alerted: Record<string, number>; onLine: (id: string) => void }) {
  const groups: [string, Line[], boolean][] = [
    ['Subway', net.lines.filter(l => l.mode === 'subway' || l.mode === 'mattapan'), true],
    ['Commuter Rail', net.lines.filter(l => l.mode === 'rail'), false],
    ['Bus', [...net.lines.filter(l => l.mode === 'silver'), ...net.lines.filter(l => l.mode === 'bus').sort(sortRoutes)], false],
    ['Ferry', net.lines.filter(l => l.mode === 'ferry'), false],
  ];
  return <div className="cm-line-choices">{groups.map(([title, lines, open]) => lines.length > 0 && <details key={title} className="cm-line-fold" open={open}>
    <summary><span className="cm-h">{title}</span><span className="cm-fold-n">{lines.length}</span></summary>
    <div className={`cm-choice-grid${title === 'Bus' ? ' dense' : ''}`}>{lines.map(l => <LinePill key={l.id} line={l} alert={alerted[l.id]} onClick={() => onLine(l.id)} />)}</div>
  </details>)}</div>;
}
