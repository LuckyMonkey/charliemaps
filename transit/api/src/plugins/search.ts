import type { Plugin } from './types.js';
import { searchWithArrivals, searchNode } from '../search.js';
export const search: Plugin = {
  name: 'search',
  mount(router) {
    router.get('/search', (req, res) => {
      const q = typeof (req.query.q || req.query.s) === 'string' ? String(req.query.q || req.query.s) : '';
      res.json({
        q,
        results: searchWithArrivals(
          q,
          Math.max(1, Math.min(50, Number(req.query.limit) || 12)),
          req.query.next === '0' ? 0 : 6,
        ),
      });
    });
    router.get('/__search', (req, res) => {
      const r = searchNode(
        String(req.query.s || req.query.q || ''),
        Math.min(30, Math.max(1, Number(req.query.limit) || 30)),
        String(req.query.cursor || ''),
      );
      if ('error' in r) return res.status(400).json(r);
      res.json(r);
    });
  },
};
export default search;
