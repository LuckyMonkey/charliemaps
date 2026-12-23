/** Trip alerts by Web Push ("ding ding, time to go"), so the phone rings even when Charlie Maps is closed.
 *  Signed-in members plan up to a few alerts per trip; a ticker sends each one when it is due, then forgets it.
 *  Kept on disk only until sent (a release restarts the pod). The VAPID key is made once, in the data volume.
 *  Pushes only go to the browsers' own push services, never to any other address. */
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import webpush from 'web-push';
import type { Plugin } from './types.js';
import { requireUser, writable } from './auth.js';

type Sub = { endpoint: string; keys: { p256dh: string; auth: string } };
type Alert = { id: string; user: string; trip: string; at: number; title: string; body: string; tag: string; sub: Sub };
const dir = () => process.env.TRANSIT_PUSH_DIR || '/data/push';
const PUSH_HOSTS = ['web.push.apple.com', 'fcm.googleapis.com', 'updates.push.services.mozilla.com', '.notify.windows.com', '.push.apple.com'];
const MAX_PER_TRIP = 8, MAX_TRIPS_PER_USER = 3, MAX_ALL = 3000, AHEAD_S = 14 * 3600;
let alerts: Alert[] = [];
let ready: Promise<string> | null = null;
let timer: NodeJS.Timeout | null = null;
let sent = 0, failed = 0;

export function pushHostAllowed(endpoint: string) {
  try {
    const u = new URL(endpoint);
    return u.protocol === 'https:' && !u.port && PUSH_HOSTS.some(h => (h.startsWith('.') ? u.hostname.endsWith(h) : u.hostname === h));
  } catch { return false; }
}
const text = (v: unknown, n: number) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n) : '');
export function validSub(s: any): s is Sub {
  return !!s && typeof s.endpoint === 'string' && s.endpoint.length < 1024 && pushHostAllowed(s.endpoint)
    && typeof s.keys?.p256dh === 'string' && s.keys.p256dh.length < 200 && typeof s.keys?.auth === 'string' && s.keys.auth.length < 100;
}

async function writeJson(file: string, value: unknown) {
  await mkdir(dir(), { recursive: true, mode: 0o700 });
  const t = `${file}.${process.pid}.tmp`;
  await writeFile(t, JSON.stringify(value), { mode: 0o600 });
  await rename(t, file);
}
const save = () => writeJson(path.join(dir(), 'pending.json'), alerts).catch(e => console.error('push: save', e));
/** The VAPID key pair: read it, or make it the first time. Returns the public key. */
function keys() {
  ready ??= (async () => {
    const f = path.join(dir(), 'vapid.json');
    let k: { publicKey: string; privateKey: string };
    try { k = JSON.parse(await readFile(f, 'utf8')); } catch { k = webpush.generateVAPIDKeys(); await writeJson(f, k); }
    webpush.setVapidDetails(process.env.TRANSIT_PUSH_SUBJECT || 'https://go.fridge.run/transit/', k.publicKey, k.privateKey);
    try { alerts = JSON.parse(await readFile(path.join(dir(), 'pending.json'), 'utf8')); } catch { alerts = []; }
    return k.publicKey;
  })();
  return ready;
}

async function tick() {
  const now = Date.now() / 1000;
  const due = alerts.filter(a => a.at <= now);
  if (!due.length) return;
  alerts = alerts.filter(a => a.at > now);
  const gone = new Set<string>();
  await Promise.all(due.map(async a => {
    if (now - a.at > 300) return; // missed by more than 5 minutes (the pod was down): stale, drop it
    try {
      await webpush.sendNotification(a.sub, JSON.stringify({ title: a.title, body: a.body, tag: a.tag }), { TTL: 300, urgency: 'high' });
      sent++;
    } catch (e: any) {
      failed++;
      if (e?.statusCode === 404 || e?.statusCode === 410) gone.add(a.sub.endpoint);
    }
  }));
  if (gone.size) alerts = alerts.filter(a => !gone.has(a.sub.endpoint));
  await save();
}

export const push: Plugin = {
  name: 'push',
  mount(router, ctx) {
    router.get('/push/key', async (_req, res) => { res.json({ key: await keys() }); });
    // Replace the alerts for one trip: { sub, trip, alerts: [{ at, title, body, tag }] }. An empty list cancels.
    router.post('/push/plan', async (req, res) => {
      const i = requireUser(ctx, req, res);
      if (!i) return;
      if (!writable(req)) return void res.status(403).json({ error: 'forbidden' });
      await keys();
      const { sub, trip } = req.body ?? {};
      const list: any[] = Array.isArray(req.body?.alerts) ? req.body.alerts : [];
      const id = text(trip, 200);
      if (!validSub(sub) || !id || list.length > MAX_PER_TRIP) return void res.status(400).json({ error: 'bad_request' });
      const now = Date.now() / 1000;
      const next = list.map(a => ({ at: Number(a?.at), title: text(a?.title, 80), body: text(a?.body, 180), tag: text(a?.tag, 40) || 'trip' }))
        .filter(a => Number.isFinite(a.at) && a.at > now - 30 && a.at < now + AHEAD_S && a.title);
      const user = i.handle!;
      alerts = alerts.filter(a => !(a.user === user && a.trip === id));
      const trips = new Set(alerts.filter(a => a.user === user).map(a => a.trip));
      if (next.length && trips.size >= MAX_TRIPS_PER_USER) {
        const oldest = [...trips][0];
        alerts = alerts.filter(a => !(a.user === user && a.trip === oldest));
      }
      if (alerts.length + next.length > MAX_ALL) return void res.status(503).json({ error: 'busy' });
      for (const a of next) alerts.push({ id: randomUUID(), user, trip: id, sub: { endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth } }, ...a });
      await save();
      res.json({ planned: next.length });
    });
    router.post('/push/cancel', async (req, res) => {
      const i = requireUser(ctx, req, res);
      if (!i) return;
      if (!writable(req)) return void res.status(403).json({ error: 'forbidden' });
      await keys();
      const id = text(req.body?.trip, 200);
      const before = alerts.length;
      alerts = alerts.filter(a => !(a.user === i.handle && (!id || a.trip === id)));
      if (alerts.length !== before) await save();
      res.json({ ok: true });
    });
  },
  start() {
    void keys().catch(e => console.error('push: keys', e));
    timer = setInterval(() => { void tick().catch(e => console.error('push: tick', e)); }, 15000);
  },
  stop() { if (timer) clearInterval(timer); },
  health: () => ({ pending: alerts.length, sent, failed }),
};
export default push;
