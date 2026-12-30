// Stand-ins for the few Node modules the server's planner, search and realtime code touch, so the same source files
// run in the browser. "Files" are what the worker has downloaded, by file name.
export const files = new Map<string, string>();
const name = (p: string) => p.slice(p.lastIndexOf('/') + 1);
export const existsSync = (p: string) => files.has(name(p));
export function readFileSync(p: string): string {
  const f = files.get(name(p));
  if (f === undefined) throw new Error(`${name(p)} is not loaded`);
  return f;
}
export class EventEmitter { on() {} off() {} emit() {} setMaxListeners() {} }
export default { join: (...parts: string[]) => parts.join('/') };
