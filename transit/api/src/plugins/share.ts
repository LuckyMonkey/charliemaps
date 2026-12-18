import { randomUUID } from 'node:crypto';
import type { Plugin } from './types.js';
import { requireUser, writable } from './auth.js';
import { getTrip } from './trips.js';
type Share = {
  id: string;
  owner: string;
  name: string;
  to: string[];
  until: number;
  trip?: string;
  position?: { lat: number; lon: number; acc?: number; ts: number };
  lastPut?: number;
};
const shares = new Map<string, Share>();
const etaCache = new Map<string, { at: number; eta: number | null }>();
function clean() {
  const now = Date.now();
  for (const [id, s] of shares) if (s.until <= now) shares.delete(id);
}
export const share: Plugin = {
  name: 'share',
  mount(router, ctx) {
    router.get('/shares', async (req, res) => {
      const i = requireUser(ctx, req, res);
      if (!i) return;
      clean();
      const h = i.handle!;
      const outgoing = [...shares.values()]
        .filter(s => s.owner === h)
        .map(({ id, to, until, trip }) => ({ id, to, until, ...(trip ? { trip } : {}) }));
      const incoming = await Promise.all(
        [...shares.values()]
          .filter(s => s.to.includes(h) && s.position)
          .map(async s => {
            const value: any = { id: s.id, from: s.owner, name: s.name, ...s.position, until: s.until };
            if (s.trip) {
              const key = `${s.owner}:${s.trip}`,
                cached = etaCache.get(key);
              let eta = cached && Date.now() - cached.at < 60000 ? cached.eta : null;
              if (!cached || Date.now() - cached.at >= 60000) {
                const trip = await getTrip(s.owner, s.trip);
                const to = trip?.to?.id || (trip?.to?.lat !== undefined ? `ll:${trip.to.lat},${trip.to.lon}` : '');
                const { planRequest } = await import('../planner.js');
                const { serverIndex } = await import('../schedule.js');
                const result =
                  trip && to
                    ? planRequest({
                        from: `ll:${s.position!.lat},${s.position!.lon}`,
                        to,
                        at: Math.floor(Date.now() / 1000),
                        count: 1,
                        stopParent: serverIndex()?.stopParent ?? {},
                      })
                    : null;
                eta = result && !('error' in result) && result.itineraries[0] ? result.itineraries[0].arr : null;
                etaCache.set(key, { at: Date.now(), eta });
              }
              if (eta !== null) value.eta = eta;
            }
            return value;
          }),
      );
      res.json({ outgoing, incoming });
    });
    router.post('/shares', (req, res) => {
      const i = requireUser(ctx, req, res);
      if (!i) return;
      if (!writable(req)) return res.status(403).json({ error: 'csrf' });
      const to = req.body?.to,
        minutes = req.body?.minutes;
      if (
        !Array.isArray(to) ||
        to.length > 10 ||
        !to.every((x: any) => typeof x === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(x) && x !== i.handle) ||
        !Number.isInteger(minutes) ||
        minutes < 1 ||
        minutes > 240
      )
        return res.status(400).json({ error: 'invalid_share' });
      const s: Share = {
        id: randomUUID(),
        owner: i.handle!,
        name: i.name || i.handle!,
        to,
        until: Date.now() + minutes * 60000,
        ...(typeof req.body.trip === 'string' ? { trip: req.body.trip } : {}),
      };
      shares.set(s.id, s);
      res.status(201).json({ id: s.id, until: s.until });
    });
    router.put('/shares/:id/position', (req, res) => {
      const i = requireUser(ctx, req, res);
      if (!i) return;
      if (!writable(req)) return res.status(403).json({ error: 'csrf' });
      const s = shares.get(req.params.id);
      if (!s || s.owner !== i.handle) return res.status(404).json({ error: 'not_found' });
      if (s.lastPut && Date.now() - s.lastPut < 10000) return res.status(429).json({ error: 'rate_limited' });
      const { lat, lon, acc } = req.body || {};
      if (
        typeof lat !== 'number' ||
        typeof lon !== 'number' ||
        lat < 41 ||
        lat > 43.5 ||
        lon < -72.5 ||
        lon > -69.5 ||
        (acc !== undefined && typeof acc !== 'number')
      )
        return res.status(400).json({ error: 'invalid_position' });
      s.position = { lat, lon, ...(acc === undefined ? {} : { acc }), ts: Date.now() };
      s.lastPut = Date.now();
      res.status(204).end();
    });
    router.delete('/shares/:id', (req, res) => {
      const i = requireUser(ctx, req, res);
      if (!i) return;
      if (!writable(req)) return res.status(403).json({ error: 'csrf' });
      const s = shares.get(req.params.id);
      if (!s || s.owner !== i.handle) return res.status(404).json({ error: 'not_found' });
      shares.delete(req.params.id);
      res.status(204).end();
    });
  },
  start() {
    const t = setInterval(clean, 60000);
    t.unref();
  },
};
export default share;
