// Timetable first (owner's rule): one line's day of trips for the page to run its vehicles from, and the realtime
// difference for a focused line. Both are shared by everyone: the day is cached per line and service day, the live
// answer is computed once per feed update (see realtime.ts lineLive).
import type { Plugin } from './types.js';
import { feedInfo } from '../feed.js';
import { knownTrip, lineDay } from '../planner.js';
import { lineLive } from '../realtime.js';

export const lines: Plugin = {
  name: 'lines',
  mount(router) {
    router.get('/lines/:id/day', (req, res) => {
      const at = Number(req.query.at) || Math.floor(Date.now() / 1000);
      const f = feedInfo();
      const day = lineDay(req.params.id, at, f.version);
      if (!day) {
        res.status(404).json({ error: 'unknown_line' });
        return;
      }
      const tag = `"${f.version.replace(/[^\w.-]/g, '')}-${day.route}-${day.date}"`;
      res.setHeader('ETag', tag);
      // Shared in the server's memory; private in the browser (the app is behind sign-in, never in a CDN).
      res.setHeader('Cache-Control', 'private, max-age=3600');
      if (req.headers['if-none-match'] === tag) {
        res.status(304).end();
        return;
      }
      res.json(day);
    });
    router.get('/lines/:id/live', async (req, res) => {
      res.json(await lineLive(req.params.id, knownTrip));
    });
  },
};
export default lines;
