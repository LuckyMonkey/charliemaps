export function walkPhase(metres: number, seconds: number, at: boolean): 'walk' | 'almost' | 'at' {
  return at ? 'at' : metres <= 80 || seconds <= 60 ? 'almost' : 'walk';
}
export function mapsWalkingUrl(to: {lat: number; lon: number; name: string}, userAgent: string): string {
  const coords = `${to.lat},${to.lon}`;
  if (/Android/i.test(userAgent)) return `geo:${coords}?q=${coords}(${encodeURIComponent(to.name)})`;
  return `https://maps.apple.com/?daddr=${coords}&dirflg=w`;
}
