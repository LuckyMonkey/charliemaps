/** White or near black, whichever reads better on a colour: at least 4.5 to 1 on every MBTA line colour. White stays wherever it
 *  passes; the Orange Line, the Silver Line and the ferries are too light for it (2.5, 3.7 and 3.9 to 1) and get dark words. */
export function inkOn(color: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(color.trim());
  if (!m) return '#fff';
  const [r, g, b] = [0, 2, 4].map(i => { const v = parseInt(m[1].slice(i, i + 2), 16) / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05) >= 4.5 ? '#fff' : '#111';
}
