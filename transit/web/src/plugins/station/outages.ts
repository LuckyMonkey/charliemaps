// Elevators and escalators that are out of service now, from the MBTA's alerts, which the page already asks for (one
// shared answer: the static site keeps it two minutes, the server reads the MBTA once a minute for everybody).
export type Outage = { id: string; header: string; advice: string };
type AlertRow = { effect: string; header: string; description?: string; facilities?: string[] };

/** The MBTA's number of each one -> its alert. Numbers come from the alert's facilities, else from its first line
 *  ("Kenmore Elevator 948 (Lobby to Commonwealth Avenue) is unavailable"). */
export function outagesFrom(alerts: AlertRow[]): Map<string, Outage> {
  const out = new Map<string, Outage>();
  for (const a of alerts) {
    const closure = a.effect === 'ELEVATOR_CLOSURE' || a.effect === 'ESCALATOR_CLOSURE';
    if (!closure && !(a.effect === 'ACCESS_ISSUE' && /\b(elevator|escalator)s?\b.*(unavailable|out of service)/i.test(a.header))) continue;
    const named = a.facilities?.length ? a.facilities : [...a.header.matchAll(/(?:Elevator|Escalator)s? (\d+)|\band (\d+) \(/g)].map(m => m[1] ?? m[2]);
    for (const id of named) out.set(id, { id, header: a.header, advice: (a.description ?? '').replace(/\\n/g, '\n').trim() });
  }
  return out;
}
