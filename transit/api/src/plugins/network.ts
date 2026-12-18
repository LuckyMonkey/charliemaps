import type { Plugin } from './types.js';
import { scheduleNetwork, lineSummaries, lineDetail, stationDetail, serverIndex } from '../schedule.js';
import { alertedRoutes, alertsFor, arrivalsAt, vehicleSnapshot, vehicleDetail } from '../realtime.js';
export const network: Plugin = {
  name: 'network',
  mount(router) {
    router.get('/network', async (_req, res) => {
      const n = scheduleNetwork();
      if (!n) return res.status(503).json({ mode: 'unavailable', lines: [], stations: [] });
      res.json({ mode: 'schedule', ...n });
    });
    router.get('/lines', (_req, res) =>
      res.json({ lines: lineSummaries().map(l => ({ ...l, alert: alertedRoutes()[l.id] ?? 0 })) }),
    );
    router.get('/lines/:id', (req, res) => {
      const l = lineDetail(req.params.id);
      if (!l) return res.status(404).json({ error: 'unknown_line' });
      res.json({ ...l, alerts: alertsFor({ route: l.id }), vehicles: vehicleSnapshot(l.id) });
    });
    router.get('/stations/:id', (req, res) => {
      const s = stationDetail(req.params.id);
      if (!s) return res.status(404).json({ error: 'unknown_station' });
      res.json({ ...s, arrivals: arrivalsAt(s.id), alerts: alertsFor({ station: s.id }) });
    });
    router.get('/vehicles/:id', (req, res) => {
      const v = vehicleDetail(req.params.id);
      if (!v) return res.status(404).json({ error: 'not_running' });
      res.json(v);
    });
    router.get('/vehicles', (req, res) =>
      res.json(vehicleSnapshot(typeof req.query.route === 'string' ? req.query.route : undefined)),
    );
    router.get('/arrivals', (req, res) => {
      const s = typeof req.query.station === 'string' ? req.query.station : '';
      if (!s) return res.status(400).json({ error: 'station_required' });
      res.json(arrivalsAt(s));
    });
    router.get('/alerts', (req, res) =>
      res.json(
        alertsFor({
          route: typeof req.query.route === 'string' ? req.query.route : undefined,
          station: typeof req.query.station === 'string' ? req.query.station : undefined,
        }),
      ),
    );
  },
};
export default network;
