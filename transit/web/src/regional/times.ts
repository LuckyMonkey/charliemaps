// When the buses leave one stop on one day. Times are the company's clock: minutes after the start of its service day,
// so a bus after midnight is 24:10 of the day before. Dates are Boston's (YYYYMMDD), wherever the reader is.
import type { Manifest, PluginMap, Times } from './format.ts';

const utc = (d: string) => Date.UTC(+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6, 8));
export const addDays = (d: string, n: number): string => new Date(utc(d) + n * 86_400_000).toISOString().slice(0, 10).replaceAll('-', '');
const between = (a: string, b: string) => Math.round((utc(b) - utc(a)) / 86_400_000);

export function bostonNow(ms: number = Date.now()): { date: string; minute: number } {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(new Date(ms)).map(x => [x.type, x.value]));
  return { date: `${p.year}${p.month}${p.day}`, minute: +p.hour * 60 + +p.minute };
}
export const longDate = (d: string): string => new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(utc(d)));
export const weekDate = (d: string): string => new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(utc(d)));
export const clockOf = (m: number): string => { const t = ((m % 1440) + 1440) % 1440, h = Math.floor(t / 60); return `${h % 12 || 12}:${String(t % 60).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; };

/** none: this plugin has no times. ended: its timetable is over, and old times are never shown. */
export type Coverage = 'ok' | 'none' | 'early' | 'ended';
export function coverage(m: Manifest, date: string): Coverage {
  if (!m.data.times || !m.data.from || !m.data.to) return 'none';
  return date > m.data.to ? 'ended' : date < m.data.from ? 'early' : 'ok';
}

/** A public holiday in Massachusetts. Some companies' files leave holidays out, and then show an ordinary day. */
export function holiday(date: string): boolean {
  const md = date.slice(4), d = +date.slice(6), m = +date.slice(4, 6), monday = new Date(utc(date)).getUTCDay() === 1, nth = Math.ceil(d / 7);
  if (['0101', '0619', '0704', '1111', '1225'].includes(md)) return true;
  if (m === 11 && new Date(utc(date)).getUTCDay() === 4) return nth === 4;
  return monday && ((nth === 3 && [1, 2, 4].includes(m)) || (m === 5 && d > 24) || (m === 9 && nth === 1) || (m === 10 && nth === 2));
}

const runs = (map: PluginMap, service: number, date: string) => !!map.from && map.services[service]?.[between(map.from, date)] === '1';

export type Departure = { route: number; to: string; minute: number };
/** Every bus that picks people up at `stop` on `date`, after midnight ones of the day before first. */
export function departures(m: Manifest, map: PluginMap, times: Map<number, Times>, stop: number, date: string): Departure[] {
  if (coverage(m, date) !== 'ok') return [];
  const out: Departure[] = [], seen = new Set<string>();
  for (const [day, back] of [[date, 0], [addDays(date, -1), 1440]] as const) {
    for (const [route, t] of times) {
      const where = t.patterns.map(p => p.stops.flatMap((s, i) => (s === stop && i < p.stops.length - 1 && !p.quiet.has(i) ? [i] : [])));
      for (let i = 0; i < t.trips.length; i += 4) {
        const at = where[t.trips[i]];
        if (!at.length || !runs(map, t.trips[i + 1], day)) continue;
        const prof = t.profiles[t.trips[i + 3]];
        for (const k of at) {
          let minute = t.trips[i + 2] - back;
          for (let j = 0; j <= k; j++) minute += prof[j];
          if (minute < 0) continue;
          const key = `${route}|${minute}|${t.patterns[t.trips[i]].to}`;
          if (seen.has(key)) continue; // two buses together are one line in a timetable
          seen.add(key);
          out.push({ route, to: t.patterns[t.trips[i]].to, minute });
        }
      }
    }
  }
  return out.sort((a, b) => a.minute - b.minute || a.route - b.route);
}
