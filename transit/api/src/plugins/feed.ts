import type { Plugin } from './types.js';
import { feedInfo } from '../feed.js';
export const feed: Plugin = {
  name: 'feed',
  mount(router) {
    router.get('/feed', (_req, res) => {
      const f = feedInfo();
      // by parts: the text of a locale's date differs between browsers (ICU 72 changed en-CA)
      const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' })
        .formatToParts(new Date()).map(x => [x.type, x.value]));
      const today = `${p.year}${p.month}${p.day}`;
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
