/** Return every line whose geometry is within the world-space hit radius. */
export function linesNear<T extends { bbox: [number, number, number, number]; paths: Float32Array[] }>(lines: T[], x: number, y: number, radius: number): T[] {
  return lines.filter(line => {
    const [x0, y0, x1, y1] = line.bbox;
    if (x < x0 - radius || x > x1 + radius || y < y0 - radius || y > y1 + radius) return false;
    return line.paths.some(path => {
      for (let i = 0; i + 3 < path.length; i += 2) {
        const ax = path[i], ay = path[i + 1], dx = path[i + 2] - ax, dy = path[i + 3] - ay;
        if (x < Math.min(ax, ax + dx) - radius || x > Math.max(ax, ax + dx) + radius || y < Math.min(ay, ay + dy) - radius || y > Math.max(ay, ay + dy) + radius) continue;
        const den = dx * dx + dy * dy;
        const t = den ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / den)) : 0;
        if (Math.hypot(ax + t * dx - x, ay + t * dy - y) <= radius) return true;
      }
      return false;
    });
  });
}
