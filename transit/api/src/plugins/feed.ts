import type { Plugin } from './types.js';
import { feedInfo } from '../feed.js';
export const feed: Plugin = {
  name: 'feed',
  mount(router) {
    router.get('/feed', (_req, res) => {
      const f = feedInfo();
      const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' })
        .format(new Date())
        .replace(/-/g, '');
      const daysLeft = f.end
        ? Math.round(
            (Date.UTC(+f.end.slice(0, 4), +f.end.slice(4, 6) - 1, +f.end.slice(6)) -
              Date.UTC(+today.slice(0, 4), +today.slice(4, 6) - 1, +today.slice(6))) /
              86400000,
          )
        : null;
      res.json({
        version: f.version,
        start: f.start,
        end: f.end,
        builtAt: f.builtAt,
        ageS: f.builtAt ? Math.round((Date.now() - Date.parse(f.builtAt)) / 1000) : null,
        daysLeft,
        stale: daysLeft === null || daysLeft < 0 || today < f.start,
      });
    });
  },
};
export default feed;
