'use strict';
self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
// No fetch handler and no caches: private admin responses always come from the server.
self.addEventListener('push', event => {
  let payload = {};
  try { payload = event.data?.json() || {}; } catch { /* Always show a visible notification. */ }
  const requestId = typeof payload.requestId === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(payload.requestId) ? payload.requestId : null;
  const url = new URL('/admin/', self.location.origin);
  if (requestId) url.hash = `request=${requestId}`;
  event.waitUntil(self.registration.showNotification('Alina · Administration', {
    body: payload.type === 'test' ? 'Les notifications sont activées sur cet appareil.' : 'Une nouvelle demande vous attend dans le cabinet.',
    icon: '/admin/icon-192.png',
    tag: requestId ? `alina-request-${requestId}` : 'alina-admin-test',
    data: { url: url.href },
  }));
});
self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil((async () => {
    const target = new URL(event.notification.data?.url || '/admin/', self.location.origin);
    // Never open an arbitrary URL supplied in notification data.
    if (target.origin !== self.location.origin || target.pathname !== '/admin/') return;
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of windows) {
      const current = new URL(client.url);
      if (current.origin === target.origin && current.pathname.startsWith('/admin/')) {
        const navigated = await client.navigate(target.href);
        if (navigated) return navigated.focus();
      }
    }
    return self.clients.openWindow(target.href);
  })());
});
