export type SmoothClock = { target: number; shown: number; at: number };
// Target and shown are absolute seconds, so the normal countdown continues during a correction.
export function smoothClock(previous: SmoothClock | null, target: number, now: number): SmoothClock {
  if (!previous) return { target, shown: target, at: now };
  const accepted = Math.abs(target - previous.target) >= 30 ? target : previous.target;
  // A big change is news, not noise: gliding there showed a wrong countdown for minutes. Earlier matters sooner than later.
  const moved = accepted - previous.target;
  if (moved <= -60 || moved >= 180) return { target: accepted, shown: accepted, at: now };
  const elapsed = Math.max(0, now - previous.at);
  const difference = accepted - previous.shown;
  // A later target may slow the countdown but never make it count up.
  const correction = Math.max(-elapsed * 4, Math.min(elapsed, difference * Math.min(1, elapsed / 20)));
  return { target: accepted, shown: previous.shown + correction, at: now };
}
export function countdown(seconds: number): string {
  const n = Math.max(0, Math.ceil(seconds));
  return n > 120 ? `${Math.ceil(n / 60)} min` : `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`;
}
export type ConfirmedDelay = { value: number; candidate: number | null; count: number };
/**
 * Small changes wait for a second look. An earlier time counts at once (being late costs the bus), and two looks within a
 * minute of each other agree: predictions move by seconds every time, so asking for the same second twice kept old times.
 */
export function confirmDelay(s: ConfirmedDelay, value: number, first = false): ConfirmedDelay {
  if (value === s.value) return { value, candidate: null, count: 0 };
  if (first || value < s.value || (s.candidate !== null && Math.abs(value - s.candidate) <= 60)) return { value, candidate: null, count: 0 };
  return { ...s, candidate: value, count: 1 };
}
