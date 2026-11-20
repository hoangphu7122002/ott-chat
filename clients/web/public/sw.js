/* global self */
/* D-190: the one thing this worker does is answer a notification click.
 *
 * No fetch handler, no cache, no push: it cannot serve a stale bundle. It exists because
 * an installed PWA (iOS, Android) can show a notification only through a service worker
 * registration, and a click has to find its way back to the app. */
self.addEventListener('install', () => {
  void self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const id = event.notification.data && event.notification.data.conversationId;
  const safe = typeof id === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(id) ? id : null;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const open = windows[0];
      if (open) {
        await open.focus();
        if (safe) open.postMessage({ type: 'ott:open-conversation', conversationId: safe });
        return;
      }
      await self.clients.openWindow(safe ? '/c/' + safe : '/');
    })(),
  );
});
