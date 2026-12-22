/** Numeric bus route numbers first, followed by lettered routes. */
export function sortRoutes(a: { short: string; id: string }, b: { short: string; id: string }): number {
  const x = a.short || a.id, y = b.short || b.id;
  const xn = /^\d+$/.test(x), yn = /^\d+$/.test(y);
  if (xn !== yn) return xn ? -1 : 1;
  return x.localeCompare(y, undefined, { numeric: true, sensitivity: 'base' }) || a.id.localeCompare(b.id);
}
