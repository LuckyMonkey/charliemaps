/* Charlie Maps service worker: shows trip alerts sent by Web Push, and opens the app when one is tapped.
   It caches nothing and never handles page requests. */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('push', e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { title: 'Charlie Maps', body: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.registration.showNotification(d.title || 'Charlie Maps', {
    body: d.body || '', tag: d.tag || 'trip', renotify: true, icon: 'https://go.fridge.run/assets/touch/transit-192.png', badge: 'https://go.fridge.run/assets/touch/transit-192.png', vibrate: [120, 80, 120],
  }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const open = all.find(c => new URL(c.url).pathname.startsWith(new URL(self.registration.scope).pathname));
    if (open) return open.focus();
    return self.clients.openWindow(self.registration.scope);
  })());
});
