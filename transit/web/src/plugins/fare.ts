// What a trip costs, in words. The API prices it from the MBTA's fare data.
export type Fare = { card: number | null; cash: number | null; currency: 'USD'; parts: { legIndex: number; product: string; amount: number }[]; notes: string[] };
export const dollars = (c: number) => (c === 0 ? 'Free' : `$${(c / 100).toFixed(2)}`);
/** The trip's fare; nothing at all from an API without fares. */
export function fareLine(f?: Fare) {
  if (!f) return null;
  if (f.card === null && f.cash === null) return 'Fare not known';
  if (f.card !== null && f.cash !== null) {
    if (f.card === 0 && f.cash === 0) return 'Free';
    return f.card === f.cash ? `${dollars(f.card)} with a CharlieCard, contactless or cash` : `${dollars(f.card)} with a CharlieCard or contactless · ${dollars(f.cash)} cash`;
  }
  return f.card !== null ? `${dollars(f.card)} with a CharlieCard or contactless` : `${dollars(f.cash!)} cash`;
}
