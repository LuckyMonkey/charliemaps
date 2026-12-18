import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, chmod, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Plugin } from './types.js';
import { requireUser, writable } from './auth.js';
type Place = { id?: string; lat?: number; lon?: number; label: string };
type Trip = { id: string; name: string; from: Place; to: Place; arriveBy?: string; days?: number[]; createdAt: string };
const dir = () => process.env.TRANSIT_USER_DIR || '/data/users';
const fileFor = (key: string) =>
  path.join(dir(), `${createHash('sha256').update(key).digest('hex').slice(0, 32)}.json`);
async function load(key: string): Promise<Trip[]> {
  try {
    return JSON.parse(await readFile(fileFor(key), 'utf8')) as Trip[];
  } catch {
    return [];
  }
}
export async function getTrip(key: string, id: string) {
  return (await load(key)).find(t => t.id === id) ?? null;
}
async function save(key: string, trips: Trip[]) {
  await mkdir(dir(), { recursive: true, mode: 0o700 });
  const f = fileFor(key),
    t = `${f}.${process.pid}.tmp`;
  await writeFile(t, JSON.stringify(trips), { mode: 0o600 });
  await chmod(t, 0o600);
  await rename(t, f);
}
function validPlace(p: any): p is Place {
  return (
    p &&
    typeof p === 'object' &&
    typeof p.label === 'string' &&
    p.label.length <= 60 &&
    ((typeof p.id === 'string' && /^[A-Za-z0-9][A-Za-z0-9:_.-]{0,63}$/.test(p.id)) ||
      (typeof p.lat === 'number' &&
        typeof p.lon === 'number' &&
        p.lat >= -90 &&
        p.lat <= 90 &&
        p.lon >= -180 &&
        p.lon <= 180))
  );
}
function validTrip(x: any): x is Omit<Trip, 'id' | 'createdAt'> {
  return (
    x &&
    typeof x.name === 'string' &&
    x.name.length <= 60 &&
    validPlace(x.from) &&
    validPlace(x.to) &&
    (x.arriveBy === undefined || /^([01]\d|2[0-3]):[0-5]\d$/.test(x.arriveBy)) &&
    (x.days === undefined ||
      (Array.isArray(x.days) &&
        x.days.length <= 7 &&
        x.days.every((d: any) => Number.isInteger(d) && d >= 0 && d <= 6)))
  );
}
export const trips: Plugin = {
  name: 'trips',
  mount(router, ctx) {
    router.get('/trips', async (req, res) => {
      const i = requireUser(ctx, req, res);
      if (!i) return;
      res.json({ trips: await load(i.id || i.handle!) });
    });
    router.post('/trips', async (req, res) => {
      const i = requireUser(ctx, req, res);
      if (!i) return;
      if (!writable(req)) return res.status(403).json({ error: 'csrf' });
      if (!validTrip(req.body)) return res.status(400).json({ error: 'invalid_trip' });
      const key = i.id || i.handle!,
        list = await load(key);
      if (list.length >= 50) return res.status(400).json({ error: 'trip_limit' });
      const trip = {
        ...req.body,
        id: createHash('sha256').update(`${Date.now()}-${Math.random()}`).digest('hex').slice(0, 16),
        createdAt: new Date().toISOString(),
      };
      list.push(trip);
      await save(key, list);
      res.status(201).json({ trip });
    });
    router.patch('/trips/:id', async (req, res) => {
      const i = requireUser(ctx, req, res);
      if (!i) return;
      if (!writable(req)) return res.status(403).json({ error: 'csrf' });
      const key = i.id || i.handle!,
        list = await load(key),
        n = list.findIndex(t => t.id === req.params.id);
      if (n < 0) return res.status(404).json({ error: 'not_found' });
      const { name, from, to, arriveBy, days } = req.body ?? {};
      const next = {
        ...list[n],
        ...Object.fromEntries(Object.entries({ name, from, to, arriveBy, days }).filter(([, v]) => v !== undefined)),
      };
      if (!validTrip(next)) return res.status(400).json({ error: 'invalid_trip' });
      list[n] = next as Trip;
      await save(key, list);
      res.json({ trip: next });
    });
    router.delete('/trips/:id', async (req, res) => {
      const i = requireUser(ctx, req, res);
      if (!i) return;
      if (!writable(req)) return res.status(403).json({ error: 'csrf' });
      const key = i.id || i.handle!,
        list = await load(key),
        next = list.filter(t => t.id !== req.params.id);
      if (next.length === list.length) return res.status(404).json({ error: 'not_found' });
      await save(key, next);
      res.status(204).end();
    });
  },
};
export default trips;
