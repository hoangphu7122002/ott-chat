/* global self */
/* D-190, D-191: this worker answers a notification click and shows a Web Push message.
 *
 * No fetch handler, no cache, no sync: it cannot serve a stale bundle (D-188). It exists because an
 * installed PWA (iOS, Android) can show a notification only through a service worker registration,
 * and because a push can only arrive here, while the app is closed (FR-8.6).
 *
 * The push payload is what the server sends (services/notification, `webPushBody`):
 *   { type: 'message', title, body, tag, data: { type, conversationId, messageId } }
 * the same facts the Android app gets over FCM. `tag` is the conversation, so a burst collapses to
 * one notification; a tap opens /c/<conversationId>. */
self.addEventListener('install', () => {
  void self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

var CONVERSATION_ID = /^[A-Za-z0-9_-]{1,128}$/;

/** The payload as an object; anything unreadable still yields a notification (see handlePush). */
function readPayload(event) {
  try {
    var parsed = event.data ? event.data.json() : null;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function text(value, fallback) {
  return typeof value === 'string' && value !== '' ? value : fallback;
}

/**
 * A visible window already shows the message (the app's own layer, D-190, or the open thread), so
 * showing it again would double-notify. A hidden or unfocused-and-hidden one does not count.
 *
 * Every other push shows something: iOS (and Chrome) treat a push that shows nothing as abuse and
 * may revoke the permission. The server sends no push to a person with an open socket, so this
 * skip is the rare overlap (a socket that dropped while the window stayed open), not the rule.
 */
async function handlePush(event) {
  var payload = readPayload(event);
  var windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  if (
    windows.some(function (client) {
      return client.visibilityState === 'visible';
    })
  ) {
    return;
  }
  var data = payload.data && typeof payload.data === 'object' ? payload.data : {};
  var conversationId =
    typeof data.conversationId === 'string' && CONVERSATION_ID.test(data.conversationId)
      ? data.conversationId
      : null;
  var tag = text(payload.tag, conversationId === null ? undefined : conversationId);
  var options = {
    body: text(payload.body, 'New message'),
    icon: '/icon-192.png',
    data: { conversationId: conversationId },
  };
  if (tag !== undefined) {
    options.tag = tag;
    // A newer message in the same conversation replaces the old one and still alerts.
    options.renotify = true;
  }
  await self.registration.showNotification(text(payload.title, 'ott chat'), options);
}

self.addEventListener('push', (event) => {
  event.waitUntil(handlePush(event));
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
