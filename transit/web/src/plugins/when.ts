const TZ = 'America/New_York';

export function dateFor(t: number): string {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(new Date(t * 1000)).map(x => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}

/** Convert a wall-clock time in the API's timezone to epoch seconds, including DST transitions. */
export function atFor(date: string, hhmm: string): number {
  const d = date || dateFor(Math.floor(Date.now() / 1000));
  const [y, mo, day] = d.split('-').map(Number);
  const [h, m] = hhmm.split(':').map(Number);
  const wanted = Date.UTC(y, mo - 1, day, h, m, 0);
  let guess = wanted;
  for (let i = 0; i < 3; i++) {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
      .formatToParts(new Date(guess)).map(x => [x.type, x.value]));
    guess += wanted - Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
  }
  return Math.floor(guess / 1000);
}

export function dayLabel(date: string): string {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: TZ, weekday: 'long', day: 'numeric', month: 'short' })
    .formatToParts(new Date(atFor(date, '12:00') * 1000)).map(x => [x.type, x.value]));
  return `${p.weekday} ${p.day} ${p.month}`;
}

export function whenFromUrl(search: string): { mode: 'depart' | 'arrive'; time: string; date: string } | null {
  const q = new URLSearchParams(search), mode = q.get('when');
  if (mode !== 'depart' && mode !== 'arrive') return null;
  const time = q.get('time') ?? '';
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(time)
    ? { mode, time, date: /^\d{4}-\d{2}-\d{2}$/.test(q.get('date') ?? '') ? q.get('date')! : '' }
    : null;
}

/** The hours you can tap for a day: 5 in the morning to 11 at night, and on today only those still to come. */
export function hoursFor(isToday: boolean, now: string): string[] {
  return Array.from({ length: 19 }, (_, i) => `${String(i + 5).padStart(2, '0')}:00`).filter(t => !isToday || t > now);
}
export const hourLabel = (t: string) => { const h = +t.slice(0, 2); return h === 12 ? 'Noon' : `${h % 12 || 12} ${h < 12 ? 'AM' : 'PM'}`; };
/** A quarter of an hour earlier or later, landing on the quarter; it stays within the day. */
export function stepTime(time: string, by: 1 | -1): string {
  const m = +time.slice(0, 2) * 60 + +time.slice(3, 5);
  const q = by > 0 ? Math.floor(m / 15) + 1 : Math.ceil(m / 15) - 1;
  const at = Math.min(Math.max(q, 0), 95) * 15;
  return `${String(Math.floor(at / 60)).padStart(2, '0')}:${String(at % 60).padStart(2, '0')}`;
}
