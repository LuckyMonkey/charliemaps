import { existsSync } from 'node:fs';
import path from 'node:path';
import type { Application, Response } from 'express';

const STATION_ID = /^place-[A-Za-z0-9-]+$/;   // commuter rail ids have capitals (place-NBM-0374)

export function mountStationData(app: Application, feedDir: () => string) {
  const send = (file: string, res: Response) => {
    res.setHeader('Cache-Control', 'public, max-age=600');
    if (!existsSync(file)) return res.status(404).end();
    return res.sendFile(file);
  };

  app.get('/data/stations/index.json', (_req, res) => send(path.join(feedDir(), 'stations', 'index.json'), res));
  // the station browser's list (?stations): one row per station graph, written by tools/build-stations.py
  app.get('/data/stations/catalog.json', (_req, res) => send(path.join(feedDir(), 'stations', 'catalog.json'), res));
  app.get('/data/stations/:id.json', (req, res) => {
    res.setHeader('Cache-Control', 'public, max-age=600');
    if (!STATION_ID.test(req.params.id)) return res.status(404).end();
    return send(path.join(feedDir(), 'stations', `${req.params.id}.json`), res);
  });
}
