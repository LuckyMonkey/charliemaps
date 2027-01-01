import type { Plugin } from './types.js';
import type { Request, Response } from 'express';
import { departuresAt, inSeason, planRequest, plannerReady } from '../planner.js';
import { feedInfo } from '../feed.js';
import { DEPARTURES_MS, overlay, want } from '../realtime.js';
import type { Overlay } from '../overlay.js';
import { serverIndex } from '../schedule.js';
/** `live=1`: what the MBTA predicts now. The static build has already fetched it and hands it over with the request. */
async function liveFor(req: Request): Promise<Overlay | undefined> {
  if (req.query.live !== '1') return undefined;
  const given = (req as Request & { overlay?: Overlay }).overlay;
  if (given) return given;
  await want(['trip-updates'], 5000, DEPARTURES_MS);
  return overlay();
}

/** An error in an async answer goes to the server's error page, never to the process. */
const safe = (answer: (req: Request, res: Response) => Promise<unknown>) => async (req: Request, res: Response, next?: (e: unknown) => void) => {
  try { await answer(req, res); } catch (e) { if (next) next(e); else throw e; }
};

export const planner: Plugin = {
  name: 'planner',
  mount(router) {
    router.get('/plan', safe(async (req, res) => {
      const from = String(req.query.from || ''),
        to = String(req.query.to || '');
      if (!from || !to) return res.status(400).json({ error: 'from_and_to_required' });
      if (!plannerReady()) return res.status(503).json({ error: 'timetable_unavailable' });
      const mode = req.query.mode === 'arrive' ? 'arrive' : 'depart';
      const at = Number(req.query.at) || Math.floor(Date.now() / 1000);
      // A day the timetable does not cover: say so. "No trip" would be wrong, and another day's trips worse.
      const f = feedInfo();
      if (!inSeason(at, f.start, f.end)) return res.status(404).json({ error: 'no_timetable' });
      const out = planRequest({
        from,
        to,
        at,
        mode,
        arriveAt: mode === 'arrive' ? at : undefined,
        count: Number(req.query.count) || 3,
        stopParent: serverIndex()?.stopParent ?? {},
        live: await liveFor(req),
      });
      if ('error' in out) return res.status(out.error === 'unknown_place' ? 404 : 400).json(out);
      res.json(out);
    }));
    router.get('/departures', safe(async (req, res) => {
      if (!plannerReady()) return res.status(503).json({ error: 'timetable_unavailable' });
      const out = departuresAt(String(req.query.station || ''), Number(req.query.at) || Math.floor(Date.now() / 1000), serverIndex()?.stopParent ?? {}, await liveFor(req));
      if (!out) return res.status(404).json({ error: 'unknown_station' });
      res.json(out);
    }));
  },
};
export default planner;
