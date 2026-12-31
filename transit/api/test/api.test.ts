import assert from 'node:assert/strict';
import { mkdtemp, readFile, stat, writeFile, mkdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import express from 'express';
import { identity, writable } from '../src/plugins/auth.js';
import share from '../src/plugins/share.js';
import { mountStationData } from '../src/station-data.js';

test('identity and CSRF rules', () => {
  const req: any = {
    get: (k: string) =>
      ({ 'x-fridge-user': 'alice', 'x-fridge-name': 'Alice', 'x-fridge-id': 'id1', 'x-fridge-groups': 'member' })[
        k.toLowerCase()
      ],
  };
  assert.deepEqual(identity(req), { signedIn: true, handle: 'alice', name: 'Alice', id: 'id1', groups: ['member'] });
  assert.equal(
    writable({
      get: (k: string) =>
        ({ 'x-requested-with': 'charliemaps', host: 'maps.test', origin: 'https://maps.test' })[k.toLowerCase()],
    } as any),
    true,
  );
  assert.equal(
    writable({ get: (k: string) => ({ 'x-requested-with': 'nope', host: 'maps.test' })[k.toLowerCase()] } as any),
    false,
  );
  assert.equal(
    writable({
      get: (k: string) =>
        ({ 'x-requested-with': 'charliemaps', host: 'maps.test', origin: 'https://evil.test' })[k.toLowerCase()],
    } as any),
    false,
  );
});

test('station data serves the feed station files and rejects unsafe ids', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'cm-stations-'));
  await mkdir(path.join(root, 'stations'));
  await writeFile(path.join(root, 'stations', 'index.json'), '["place-state"]');
  await writeFile(path.join(root, 'stations', 'place-state.json'), '{"id":"place-state"}');
  await writeFile(path.join(root, 'stations', 'place-NBM-0374.json'), '{"id":"place-NBM-0374"}');
  const handlers = new Map<string, (req: any, res: any) => any>();
  mountStationData({ get: (route: string, handler: any) => handlers.set(route, handler) } as any, () => root);
  const call = async (route: string, req: any) => {
    const response = {
      headers: {} as Record<string, string>, statusCode: 200, file: '', ended: false,
      setHeader(k: string, v: string) { this.headers[k.toLowerCase()] = v; },
      status(code: number) { this.statusCode = code; return this; },
      end() { this.ended = true; return this; },
      sendFile(file: string) { this.file = file; return this; },
    };
    await handlers.get(route)!(req, response);
    return response;
  };
  const index = await call('/data/stations/index.json', {});
  assert.equal(index.statusCode, 200);
  assert.equal(index.headers['cache-control'], 'public, max-age=600');
  assert.equal(index.file, path.join(root, 'stations', 'index.json'));
  assert.equal((await call('/data/stations/:id.json', { params: { id: 'place-state' } })).statusCode, 200);
  assert.equal((await call('/data/stations/:id.json', { params: { id: 'place-NBM-0374' } })).statusCode, 200);
  assert.equal((await call('/data/stations/:id.json', { params: { id: 'not-place' } })).statusCode, 404);
  assert.equal((await call('/data/stations/:id.json', { params: { id: 'place-../index' } })).statusCode, 404);
  assert.equal((await call('/data/stations/:id.json', { params: { id: 'place-missing' } })).statusCode, 404);
});

test('share expiry, recipients, and rate limit', async () => {
  const app = express();
  app.use(express.json());
  const ctx: any = {
    identity: (req: any) => ({
      signedIn: Boolean(req.get('x-fridge-user')),
      handle: req.get('x-fridge-user'),
      name: req.get('x-fridge-user'),
    }),
    bus: {},
    feedDir: () => '',
    onFeedChange: () => {},
  };
  const router = express.Router();
  share.mount(router, ctx);
  app.use(router);
  const server = app.listen(0);
  await new Promise<void>(r => server.once('listening', () => r()));
  const port = (server.address() as any).port;
  const headers = { 'content-type': 'application/json', 'x-requested-with': 'charliemaps', host: `127.0.0.1:${port}` };
  const make = (user: string, body: any) =>
    fetch(`http://127.0.0.1:${port}/shares`, {
      method: 'POST',
      headers: { ...headers, 'x-fridge-user': user },
      body: JSON.stringify(body),
    });
  const created = await make('alice', { to: ['bob'], minutes: 1 });
  assert.equal(created.status, 201);
  const id = (await created.json()).id;
  const hidden = await fetch(`http://127.0.0.1:${port}/shares`, { headers: { ...headers, 'x-fridge-user': 'carol' } });
  assert.deepEqual((await hidden.json()).incoming, []);
  const visible = await fetch(`http://127.0.0.1:${port}/shares`, { headers: { ...headers, 'x-fridge-user': 'bob' } });
  assert.equal((await visible.json()).incoming.length, 0);
  const pos = { lat: 42.37, lon: -71.1 };
  const put = () =>
    fetch(`http://127.0.0.1:${port}/shares/${id}/position`, {
      method: 'PUT',
      headers: { ...headers, 'x-fridge-user': 'alice' },
      body: JSON.stringify(pos),
    });
  assert.equal((await put()).status, 204);
  assert.equal((await put()).status, 429);
  const incoming = await fetch(`http://127.0.0.1:${port}/shares`, { headers: { ...headers, 'x-fridge-user': 'bob' } });
  assert.equal((await incoming.json()).incoming.length, 1);
  server.close();
});

test('planner uses the real winter feed', async () => {
  process.env.TRANSIT_DATA_DIR ||= '/home/fridge/work/.cm-gtfs/out';
  const { planRequest } = await import('../src/planner.js');
  const { serverIndex } = await import('../src/schedule.js');
  const stopParent = serverIndex()?.stopParent ?? {};
  const at = Math.floor(Date.parse('2026-12-18T13:00:00Z') / 1000);
  // The Blue Line is suspended Orient Heights–Bowdoin on this day: the trip must ride the replacement shuttle.
  const orient = planRequest({ from: 'place-orhte', to: 'place-pktrm', at, count: 1, stopParent });
  assert.ok(!('error' in orient) && orient.itineraries.length > 0);
  const shuttle = orient.itineraries[0].legs.find((l: any) => l.shuttle === true) as any;
  assert.ok(shuttle, 'a shuttle leg');
  assert.equal(shuttle.replaces, 'Blue Line');
  const airport = planRequest({ from: 'place-aport', to: 'place-pktrm', at, count: 1, stopParent });
  assert.ok(!('error' in airport) && airport.itineraries.length > 0);
  const coordinate = planRequest({ from: 'll:42.3734,-71.1189', to: 'place-pktrm', at, count: 1, stopParent });
  assert.ok(!('error' in coordinate) && coordinate.itineraries[0].legs[0].kind === 'walk');
  const arrive = planRequest({
    from: 'place-aport',
    to: 'place-pktrm',
    at: at + 3600,
    mode: 'arrive',
    arriveAt: at + 3600,
    count: 1,
    stopParent,
  });
  assert.ok(!('error' in arrive) && arrive.itineraries.length > 0 && arrive.itineraries[0].arr <= at + 3600);
});

test('planner uses the requested service day and Christmas exceptions', async () => {
  const { planRequest } = await import('../src/planner.js');
  const at = (date: string) => Math.floor(Date.parse(`${date}T14:00:00Z`) / 1000); // 9:00 a.m. EST
  const firstRide = (x: any) => x.itineraries[0].legs.find((l: any) => l.kind === 'ride')?.trip;
  const options = { from: 'place-orhte', to: 'place-pktrm', count: 1, stopParent: {} };
  const weekday = planRequest({ ...options, at: at('2026-12-18') });
  const saturday = planRequest({ ...options, at: at('2026-12-19') });
  assert.ok(!('error' in weekday) && !('error' in saturday));
  assert.notEqual(firstRide(weekday), firstRide(saturday), 'Friday and Saturday must scan different service');

  // This feed contains ChristmasDay-NewYearsDay added on 2026-12-25 and weekday services removed that day.
  const beforeChristmas = planRequest({ ...options, at: at('2026-12-24') });
  const christmas = planRequest({ ...options, at: at('2026-12-25') });
  assert.ok(!('error' in beforeChristmas) && !('error' in christmas));
  assert.notEqual(firstRide(beforeChristmas), firstRide(christmas), 'Christmas calendar exceptions must change the result');
});

test('"arrive by" also offers a calmer trip than the latest dash', async () => {
  const { planRequest, withoutWorse } = await import('../src/planner.js');
  const by = Math.floor(Date.parse('2027-01-03T17:30:00Z') / 1000); // a Sunday, 12:30 p.m. EST
  const p = planRequest({ from: 'place-davis', to: 'place-ER-0168', at: by, mode: 'arrive', arriveAt: by, count: 4, stopParent: {} });
  assert.ok(!('error' in p) && p.itineraries.length > 1, 'more than one way');
  assert.ok(p.itineraries.every(i => i.arr <= by), 'all in time');
  const latest = p.itineraries.reduce((a, b) => (b.dep > a.dep ? b : a));
  assert.ok(p.itineraries.some(i => i.transfers < latest.transfers), `a calmer one is there too: ${p.itineraries.map(i => i.transfers)}`);
  const trip = (dep: number, arr: number, transfers: number) => ({ dep, arr, transfers });
  const dash = trip(20, 90, 3), calm = trip(10, 90, 1), worse = trip(5, 90, 1), early = trip(5, 60, 2);
  assert.deepEqual(withoutWorse([dash, calm, worse, early]), [dash, calm, early]);
  assert.deepEqual(withoutWorse([calm, { ...calm }]), [calm], 'the same trip once');
});
