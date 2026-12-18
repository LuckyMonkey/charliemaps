import type { Plugin } from './types.js';
import { planRequest, plannerReady } from '../planner.js';
import { serverIndex } from '../schedule.js';
export const planner: Plugin = {
  name: 'planner',
  mount(router) {
    router.get('/plan', (req, res) => {
      const from = String(req.query.from || ''),
        to = String(req.query.to || '');
      if (!from || !to) return res.status(400).json({ error: 'from_and_to_required' });
      if (!plannerReady()) return res.status(503).json({ error: 'timetable_unavailable' });
      const mode = req.query.mode === 'arrive' ? 'arrive' : 'depart';
      const at = Number(req.query.at) || Math.floor(Date.now() / 1000);
      const out = planRequest({
        from,
        to,
        at,
        mode,
        arriveAt: mode === 'arrive' ? at : undefined,
        count: Number(req.query.count) || 3,
        stopParent: serverIndex()?.stopParent ?? {},
      });
      if ('error' in out) return res.status(out.error === 'unknown_place' ? 404 : 400).json(out);
      res.json(out);
    });
  },
};
export default planner;
