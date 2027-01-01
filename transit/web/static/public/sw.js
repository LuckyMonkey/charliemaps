/* Charlie Maps service worker. It lets an open page show a trip note and brings the page forward when the note is tapped,
   and it keeps the last copy of the page's own files, so the app still opens with no connection.
   The network always comes first: a kept copy is only used when it does not answer. The timetable keeps itself
   (static/timetable.ts), and requests to other sites (live times) are never touched. */
const PAGE = 'charlie-page', MAX = 120;
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));

async function keep(request, response) {
  const shelf = await caches.open(PAGE);
  await shelf.put(request, response);
  const all = await shelf.keys();
  for (const old of all.slice(0, Math.max(0, all.length - MAX))) await shelf.delete(old); // oldest first
}
/** The front page is one file whatever its query says. */
const front = () => new Request(self.registration.scope);
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url), scope = self.registration.scope;
  if (e.request.method !== 'GET' || !url.href.startsWith(scope) || url.href.startsWith(`${scope}data/timetable/`)) return;
  const page = e.request.mode === 'navigate', key = page ? front() : e.request;
  e.respondWith((async () => {
    const kept = async () => (await caches.open(PAGE)).match(key);
    if (url.href.startsWith(`${scope}assets/`)) { const hit = await kept(); if (hit) return hit; } // named by their contents: never change
    try {
      const r = await fetch(e.request);
      if (r.ok && r.type === 'basic') { const copy = r.clone(); e.waitUntil(keep(key, copy).catch(() => undefined)); }
      return r;
    } catch (error) {
      const hit = await kept();
      if (hit) return hit;
      throw error;
    }
  })());
});
/** The first visit: the page lists what it loaded before this worker was there. */
self.addEventListener('message', e => {
  const files = e.data?.keep;
  if (!Array.isArray(files)) return;
  e.waitUntil(Promise.all(files.slice(0, MAX).map(async f => {
    const url = String(f);
    if (!url.startsWith(self.registration.scope) || url.includes('/data/timetable/')) return;
    const r = await fetch(url).catch(() => null);
    if (r?.ok) await keep(new Request(url), r).catch(() => undefined);
  })));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil((async () => {
    const open = (await self.clients.matchAll({ type: 'window', includeUncontrolled: true })).find(c => c.url.startsWith(self.registration.scope));
    return open ? open.focus() : self.clients.openWindow(self.registration.scope);
  })());
});
