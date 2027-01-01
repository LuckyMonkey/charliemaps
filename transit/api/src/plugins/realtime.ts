import type { Plugin } from './types.js';
import { DEPARTURES_MS, alertedRoutes, want, realtimeState, vehicleSnapshot, legDeltas } from '../realtime.js';

export const realtime: Plugin = {
  name: 'realtime',
  mount(router, ctx) {
    router.get('/realtime', (_req, res) => res.json(realtimeState()));
    router.get('/events', (req, res) => {
      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders();
      const send = (event: string, data: unknown) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      send('status', { mode: 'deltas-only', realtime: realtimeState() });
      send('vehicles', vehicleSnapshot());
      const update = (key: string) => {
        if (key === 'vehicles') send('vehicles', vehicleSnapshot());
        else if (key === 'alerts') send('alerts', { alerted: alertedRoutes() });
      };
      ctx.bus.on('update', update);
      const timer = setInterval(() => res.write(': heartbeat\n\n'), 25_000);
      req.on('close', () => {
        clearInterval(timer);
        ctx.bus.off('update', update);
      });
    });
    router.get('/plan/live', async (req, res) => {
      await want(['trip-updates', 'vehicles', 'alerts'], 5000, DEPARTURES_MS);
      const legs = String(req.query.legs || '')
        .split(',')
        .filter(Boolean)
        .slice(0, 12)
        .map(x => {
          const [trip, from, to, dep, arr, route] = x.split('|');
          return { trip, from, to, dep: Number(dep), arr: Number(arr), route: route || '' };
        })
        .filter(x => x.trip && x.from && x.to);
      const out = legDeltas(legs);
      const first = legs[0];
      const delta = out.legs.find(x => x.trip === first?.trip);
      const requestedLeave = Number(req.query.leaveAt);
      const plannedLeave = first && req.query.leaveAt !== undefined && Number.isFinite(requestedLeave) && requestedLeave <= first.dep ? requestedLeave : first?.dep;
      res.json({ ...out, ...(first && plannedLeave !== undefined ? { leaveAt: plannedLeave + (delta?.depDelta ?? 0) } : {}) });
    });
  },
};
export default realtime;
