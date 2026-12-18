import type { Plugin } from './types.js';
import { linesGeoJSON, stationsGeoJSON } from '../search.js';
import { vehicleSnapshot } from '../realtime.js';
import { serverIndex } from '../schedule.js';
export const geo: Plugin = {
  name: 'geo',
  mount(router) {
    router.get('/geo/lines.geojson', (_q, r) => {
      const g = linesGeoJSON();
      if (!g) return r.status(503).end();
      r.type('application/geo+json').json(g);
    });
    router.get('/geo/stations.geojson', (_q, r) => {
      const g = stationsGeoJSON();
      if (!g) return r.status(503).end();
      r.type('application/geo+json').json(g);
    });
    router.get('/geo/vehicles.geojson', (q, r) => {
      const s = vehicleSnapshot(typeof q.query.route === 'string' ? q.query.route : undefined);
      const routes = serverIndex()?.routes ?? {};
      r.type('application/geo+json').json({
        type: 'FeatureCollection',
        asOf: s.asOf,
        live: s.live,
        features: s.live
          ? s.vehicles.map(v => ({
              type: 'Feature',
              id: v.id,
              properties: { ...v, color: routes[v.route]?.color ?? '#7C878E', mode: routes[v.route]?.mode ?? '' },
              geometry: { type: 'Point', coordinates: [v.lon, v.lat] },
            }))
          : [],
      });
    });
  },
};
export default geo;
